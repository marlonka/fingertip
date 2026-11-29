import { z } from 'zod';
import {
  httpsUrlSchema,
  transitAlertSchema,
  verifiedCitationSchema,
  type AppLocale,
  type TransitAlert,
  type VerifiedCitation,
} from '@fingertip/shared';
import { SafeHttpClient, isPrivateOrMetadataIp } from '../lib/httpClient.js';
import type { AppLogger } from '../lib/logger.js';
import { BoundedTtlMap, SingleFlight } from '../lib/singleFlight.js';

const TAVILY_HOST = 'api.tavily.com';
const TAVILY_SEARCH_URL = 'https://api.tavily.com/search';
const TAVILY_EXTRACT_URL = 'https://api.tavily.com/extract';

const SEARCH_TIMEOUT_MS = 4_500;
const EXTRACT_TIMEOUT_MS = 2_000;
const EXTRACT_SERVER_TIMEOUT_SECONDS = 1.7;
const MAX_SEARCH_RESPONSE_BYTES = 2 * 1024 * 1024;
const MAX_EXTRACT_RESPONSE_BYTES = 1 * 1024 * 1024;
const MAX_QUERY_CHARS = 380;
const CACHE_MAX_ENTRIES = 64;
const SEARCH_CACHE_TTL_MS = 2 * 60 * 1000;
const BVG_CACHE_TTL_MS = 5 * 60 * 1000;

const LOW_SIGNAL_DOMAINS: readonly string[] = [
  'reddit.com',
  'quora.com',
  'pinterest.com',
  'tiktok.com',
  'facebook.com',
];

export interface TavilyServiceOptions {
  readonly apiKey?: string;
  readonly logger?: AppLogger;
  readonly fetchImpl?: typeof fetch;
}

export interface TavilySearchOptions {
  readonly language?: AppLocale;
  readonly timeRange?: 'day' | 'week' | 'month' | 'year';
  readonly includeExtract?: boolean;
  readonly signal?: AbortSignal;
}

export interface TavilyContextBundle {
  readonly citations: VerifiedCitation[];
  readonly summarySnippets: string[];
  readonly extractedExcerpt?: string;
  readonly usedExtract: boolean;
}

export interface BerlinBvgAlertsResult {
  readonly alerts: TransitAlert[];
  readonly citations: VerifiedCitation[];
}

const tavilySearchResultSchema = z.object({
  title: z.string().optional(),
  url: z.string(),
  content: z.string().optional(),
  score: z.number().optional(),
  published_date: z.string().optional(),
});

const tavilySearchResponseSchema = z.object({
  query: z.string().optional(),
  results: z.array(tavilySearchResultSchema).default([]),
});

const tavilyExtractResultSchema = z.object({
  url: z.string(),
  raw_content: z.string().optional(),
});

const tavilyExtractResponseSchema = z.object({
  results: z.array(tavilyExtractResultSchema).default([]),
});

type RawTavilyHit = z.infer<typeof tavilySearchResultSchema>;

function clampQuery(raw: string): string {
  const normalized = raw.replace(/\s+/g, ' ').trim();
  if (normalized.length <= MAX_QUERY_CHARS) {
    return normalized;
  }
  return normalized.slice(0, MAX_QUERY_CHARS).trim();
}

function clampSnippet(raw: string, maxChars = 560): string {
  const normalized = raw.replace(/\s+/g, ' ').trim();
  if (normalized.length <= maxChars) {
    return normalized;
  }
  return `${normalized.slice(0, maxChars - 3).trim()}...`;
}

function normalizePublicHttpsUrl(rawUrl: string): string | null {
  const checked = httpsUrlSchema.safeParse(rawUrl);
  if (!checked.success) {
    return null;
  }
  try {
    const parsed = new URL(checked.data);
    if (parsed.protocol !== 'https:') {
      return null;
    }
    if (parsed.username.length > 0 || parsed.password.length > 0) {
      return null;
    }
    const hostname = parsed.hostname.toLowerCase();
    if (
      hostname === 'localhost' ||
      hostname.endsWith('.localhost') ||
      hostname.endsWith('.local') ||
      hostname.endsWith('.internal') ||
      isPrivateOrMetadataIp(hostname)
    ) {
      return null;
    }
    parsed.hash = '';
    return parsed.toString();
  } catch {
    return null;
  }
}

function buildValidatedCitation(hit: RawTavilyHit): VerifiedCitation | null {
  const normalizedUrl = normalizePublicHttpsUrl(hit.url);
  if (!normalizedUrl) {
    return null;
  }
  const hostname = new URL(normalizedUrl).hostname;
  const title = (hit.title ?? hostname).replace(/\s+/g, ' ').trim().slice(0, 190) || hostname;
  const snippet = clampSnippet(hit.content ?? title, 560) || title;
  const publishedDate = hit.published_date?.trim().slice(0, 40);

  const parsed = verifiedCitationSchema.safeParse({
    title,
    url: normalizedUrl,
    snippet,
    ...(publishedDate && publishedDate.length > 0 ? { publishedDate } : {}),
  });
  return parsed.success ? parsed.data : null;
}

function inferTransitLine(text: string): string | undefined {
  const match = /\b(U[1-9]|S[1-9][0-9]?|M[1-9][0-9]?|RE[1-9]|RB[1-9][0-9]?)\b/i.exec(text);
  return match?.at(1)?.toUpperCase();
}

function inferAlertStatus(text: string): 'operational' | 'outage' | 'caution' {
  const lower = text.toLowerCase();
  if (
    lower.includes('außer betrieb') ||
    lower.includes('ausser betrieb') ||
    lower.includes('defekt') ||
    lower.includes('out of service') ||
    lower.includes('outage') ||
    lower.includes('störung') ||
    lower.includes('broken')
  ) {
    return 'outage';
  }
  if (
    lower.includes('bauarbeiten') ||
    lower.includes('construction') ||
    lower.includes('einschränkung') ||
    lower.includes('restricted') ||
    lower.includes('caution') ||
    lower.includes('hinweis')
  ) {
    return 'caution';
  }
  return 'operational';
}

export class TavilyService {
  private readonly apiKey: string;
  private readonly logger?: AppLogger;
  private readonly httpClient: SafeHttpClient;
  private readonly searchFlight = new SingleFlight<TavilyContextBundle>();
  private readonly bvgFlight = new SingleFlight<BerlinBvgAlertsResult>();
  private readonly searchCache = new BoundedTtlMap<TavilyContextBundle>(
    CACHE_MAX_ENTRIES,
    SEARCH_CACHE_TTL_MS
  );
  private readonly bvgCache = new BoundedTtlMap<BerlinBvgAlertsResult>(
    CACHE_MAX_ENTRIES,
    BVG_CACHE_TTL_MS
  );

  constructor(options: TavilyServiceOptions = {}) {
    this.apiKey = (options.apiKey ?? process.env['TAVILY_API_KEY'] ?? '').trim();
    this.logger = options.logger;
    this.httpClient = new SafeHttpClient({
      allowedHosts: [TAVILY_HOST],
      defaultTimeoutMs: SEARCH_TIMEOUT_MS,
      defaultMaxResponseBytes: MAX_SEARCH_RESPONSE_BYTES,
      allowHttpLocalhost: false,
      fetchImpl: options.fetchImpl,
    });
  }

  isConfigured(): boolean {
    return this.apiKey.length > 0;
  }

  private async runSearchQuery(
    query: string,
    options: {
      timeRange?: 'day' | 'week' | 'month' | 'year';
      maxResults?: number;
      signal?: AbortSignal;
    } = {}
  ): Promise<RawTavilyHit[]> {
    if (!this.isConfigured()) {
      return [];
    }

    const payload: Record<string, unknown> = {
      query: clampQuery(query),
      search_depth: 'fast',
      chunks_per_source: 3,
      max_results: options.maxResults ?? 5,
      exclude_domains: LOW_SIGNAL_DOMAINS,
    };
    if (options.timeRange) {
      payload['time_range'] = options.timeRange;
    }

    const response = await this.httpClient.fetchJson<unknown>(TAVILY_SEARCH_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(payload),
      timeoutMs: SEARCH_TIMEOUT_MS,
      maxResponseBytes: MAX_SEARCH_RESPONSE_BYTES,
      signal: options.signal,
    });

    if (!response.ok) {
      throw new Error(`Tavily search failed with HTTP ${String(response.status)}`);
    }

    const parsed = tavilySearchResponseSchema.safeParse(response.data);
    if (!parsed.success) {
      return [];
    }
    return parsed.data.results;
  }

  private async runExtractSingleUrl(
    url: string,
    query: string,
    signal?: AbortSignal
  ): Promise<string | undefined> {
    if (!this.isConfigured()) {
      return undefined;
    }
    const safeUrl = normalizePublicHttpsUrl(url);
    if (!safeUrl) {
      return undefined;
    }

    try {
      const response = await this.httpClient.fetchJson<unknown>(TAVILY_EXTRACT_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          urls: [safeUrl],
          extract_depth: 'basic',
          query: clampQuery(query),
          chunks_per_source: 3,
          format: 'text',
          timeout: EXTRACT_SERVER_TIMEOUT_SECONDS,
        }),
        timeoutMs: EXTRACT_TIMEOUT_MS,
        maxResponseBytes: MAX_EXTRACT_RESPONSE_BYTES,
        signal,
      });

      if (!response.ok) {
        return undefined;
      }

      const parsed = tavilyExtractResponseSchema.safeParse(response.data);
      if (!parsed.success) {
        return undefined;
      }
      const first = parsed.data.results.at(0);
      const raw = first?.raw_content?.replace(/\s+/g, ' ').trim();
      if (!raw || raw.length === 0) {
        return undefined;
      }
      return raw.slice(0, 1_400);
    } catch (err) {
      this.logger?.debug?.(
        { reason: err instanceof Error ? err.message : 'extract_timeout' },
        'Tavily 2s extract cap reached; falling back to search chunks'
      );
      return undefined;
    }
  }

  async searchParallelContext(
    topic: string,
    options: TavilySearchOptions = {}
  ): Promise<TavilyContextBundle> {
    if (!this.isConfigured()) {
      return {
        citations: [],
        summarySnippets: [],
        usedExtract: false,
      };
    }

    const cleanTopic = clampQuery(topic);
    if (cleanTopic.length < 2) {
      return {
        citations: [],
        summarySnippets: [],
        usedExtract: false,
      };
    }

    const lang = options.language ?? 'en';
    const timeRange = options.timeRange ?? 'year';
    const includeExtract = options.includeExtract ?? true;
    const cacheKey = `${lang}|${timeRange}|${includeExtract ? '1' : '0'}|${cleanTopic.toLowerCase()}`;

    const cached = this.searchCache.get(cacheKey);
    if (cached) {
      return cached;
    }

    return this.searchFlight.run(
      cacheKey,
      async (sharedSignal) => {
        const secondaryQuery =
          lang === 'de'
            ? `${cleanTopic} aktuelle Zahlen Daten Fakten`
            : `${cleanTopic} verified statistics key facts`;

        const settled = await Promise.allSettled([
          this.runSearchQuery(cleanTopic, {
            timeRange,
            maxResults: 5,
            signal: sharedSignal,
          }),
          this.runSearchQuery(secondaryQuery, {
            timeRange,
            maxResults: 5,
            signal: sharedSignal,
          }),
        ]);

        const rankedByUrl = new Map<string, { score: number; citation: VerifiedCitation }>();
        for (const outcome of settled) {
          if (outcome.status === 'rejected') {
            if (sharedSignal.aborted) {
              throw outcome.reason;
            }
            this.logger?.warn?.(
              { reason: outcome.reason instanceof Error ? outcome.reason.message : 'search_error' },
              'Parallel Tavily search branch failed'
            );
            continue;
          }
          for (const hit of outcome.value) {
            const citation = buildValidatedCitation(hit);
            if (!citation) {
              continue;
            }
            const score =
              typeof hit.score === 'number' && Number.isFinite(hit.score) ? hit.score : 0.5;
            const existing = rankedByUrl.get(citation.url);
            if (!existing || score > existing.score) {
              rankedByUrl.set(citation.url, { score, citation });
            }
          }
        }

        const sorted = Array.from(rankedByUrl.values())
          .sort((a, b) => b.score - a.score)
          .slice(0, 6);

        const citations = sorted.map((entry) => entry.citation);
        const summarySnippets = citations.map((c) => `${c.title}: ${c.snippet}`);

        let extractedExcerpt: string | undefined;
        let usedExtract = false;
        const topCitation = citations.at(0);
        if (includeExtract && topCitation && !sharedSignal.aborted) {
          extractedExcerpt = await this.runExtractSingleUrl(
            topCitation.url,
            cleanTopic,
            sharedSignal
          );
          usedExtract = Boolean(extractedExcerpt);
        }

        const bundle: TavilyContextBundle = {
          citations,
          summarySnippets,
          ...(extractedExcerpt ? { extractedExcerpt } : {}),
          usedExtract,
        };
        if (citations.length > 0) {
          this.searchCache.set(cacheKey, bundle, SEARCH_CACHE_TTL_MS);
        }
        return bundle;
      },
      options.signal
    );
  }

  async searchQuestionContext(
    question: string,
    plateTitle: string,
    language: AppLocale
  ): Promise<TavilyContextBundle> {
    const cleanQuestion = clampQuery(question);
    const cleanTitle = clampQuery(plateTitle);
    const combined = cleanTitle.length > 0 ? `${cleanTitle} ${cleanQuestion}` : cleanQuestion;
    return this.searchParallelContext(combined, {
      language,
      timeRange: 'year',
      includeExtract: false,
    });
  }

  async searchBerlinBvgAlerts(
    destination: string,
    signal?: AbortSignal
  ): Promise<BerlinBvgAlertsResult> {
    if (!this.isConfigured()) {
      return { alerts: [], citations: [] };
    }

    const cleanDest = clampQuery(destination);
    const cacheKey = `bvg|${cleanDest.toLowerCase()}`;
    const cached = this.bvgCache.get(cacheKey);
    if (cached) {
      return cached;
    }

    return this.bvgFlight.run(
      cacheKey,
      async (sharedSignal) => {
        const queryDe = `BVG Berlin Aufzug Störung barrierefrei ${cleanDest}`;
        const queryEn = `Berlin S-Bahn U-Bahn elevator outage accessibility ${cleanDest}`;

        const settled = await Promise.allSettled([
          this.runSearchQuery(queryDe, { timeRange: 'month', maxResults: 4, signal: sharedSignal }),
          this.runSearchQuery(queryEn, { timeRange: 'month', maxResults: 4, signal: sharedSignal }),
        ]);

        const citationByUrl = new Map<string, VerifiedCitation>();
        const alerts: TransitAlert[] = [];
        const fetchedAt = new Date().toISOString();

        for (const outcome of settled) {
          if (outcome.status === 'rejected') {
            if (sharedSignal.aborted) {
              throw outcome.reason;
            }
            this.logger?.warn?.(
              {
                reason:
                  outcome.reason instanceof Error ? outcome.reason.message : 'bvg_search_error',
              },
              'Tavily BVG alert search branch failed'
            );
            continue;
          }
          for (const hit of outcome.value) {
            const citation = buildValidatedCitation(hit);
            if (!citation) {
              continue;
            }
            if (!citationByUrl.has(citation.url)) {
              citationByUrl.set(citation.url, citation);
            }

            const combinedText = `${citation.title} ${citation.snippet}`;
            const lower = combinedText.toLowerCase();
            const isTransitRelevant =
              lower.includes('bvg') ||
              lower.includes('aufzug') ||
              lower.includes('elevator') ||
              lower.includes('lift') ||
              lower.includes('u-bahn') ||
              lower.includes('s-bahn') ||
              lower.includes('barrierefrei') ||
              lower.includes('step-free') ||
              lower.includes('broken-lifts');

            if (!isTransitRelevant || alerts.length >= 6) {
              continue;
            }

            const line = inferTransitLine(combinedText);
            const parsedAlert = transitAlertSchema.safeParse({
              station: cleanDest.slice(0, 150),
              ...(line ? { line } : {}),
              status: inferAlertStatus(combinedText),
              summary: clampSnippet(citation.snippet, 380),
              sourceUrl: citation.url,
              fetchedAt,
            });
            if (parsedAlert.success) {
              alerts.push(parsedAlert.data);
            }
          }
        }

        const result: BerlinBvgAlertsResult = {
          alerts,
          citations: Array.from(citationByUrl.values()).slice(0, 6),
        };
        if (result.citations.length > 0 || result.alerts.length > 0) {
          this.bvgCache.set(cacheKey, result, BVG_CACHE_TTL_MS);
        }
        return result;
      },
      signal
    );
  }
}
