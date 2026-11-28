import { z } from 'zod';
import {
  httpsUrlSchema,
  transitAlertSchema,
  verifiedCitationSchema,
  type AppLocale,
  type TransitAlert,
  type VerifiedCitation,
} from '@fingertip/shared';

const TAVILY_SEARCH_URL = 'https://api.tavily.com/search';
const TAVILY_EXTRACT_URL = 'https://api.tavily.com/extract';

const SEARCH_TIMEOUT_MS = 4_500;
const EXTRACT_TIMEOUT_MS = 2_000;
const MAX_QUERY_CHARS = 380;

const LOW_SIGNAL_DOMAINS: readonly string[] = [
  'reddit.com',
  'quora.com',
  'pinterest.com',
  'tiktok.com',
  'facebook.com',
];

export interface ServiceLogger {
  info?: (obj: Record<string, unknown>, msg?: string) => void;
  warn?: (obj: Record<string, unknown>, msg?: string) => void;
  error?: (obj: Record<string, unknown>, msg?: string) => void;
  debug?: (obj: Record<string, unknown>, msg?: string) => void;
}

export interface TavilyServiceOptions {
  readonly apiKey?: string;
  readonly logger?: ServiceLogger;
  readonly fetchImpl?: typeof fetch;
}

export interface TavilySearchOptions {
  readonly language?: AppLocale;
  readonly timeRange?: 'day' | 'week' | 'month' | 'year';
  readonly includeExtract?: boolean;
  readonly focusHint?: string;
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

function normalizeUrlKey(rawUrl: string): string | null {
  const checked = httpsUrlSchema.safeParse(rawUrl);
  if (!checked.success) {
    return null;
  }
  try {
    const parsed = new URL(checked.data);
    parsed.hash = '';
    return parsed.toString();
  } catch {
    return null;
  }
}

function buildValidatedCitation(hit: RawTavilyHit): VerifiedCitation | null {
  const normalizedUrl = normalizeUrlKey(hit.url);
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
  private readonly logger?: ServiceLogger;
  private readonly fetchImpl: typeof fetch;

  constructor(options: TavilyServiceOptions = {}) {
    this.apiKey = (options.apiKey ?? process.env['TAVILY_API_KEY'] ?? '').trim();
    this.logger = options.logger;
    this.fetchImpl = options.fetchImpl ?? fetch;
  }

  isConfigured(): boolean {
    return this.apiKey.length > 0;
  }

  private async runSearchQuery(
    query: string,
    options: {
      timeRange?: 'day' | 'week' | 'month' | 'year';
      maxResults?: number;
      includeDomains?: readonly string[];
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
    if (options.includeDomains && options.includeDomains.length > 0) {
      payload['include_domains'] = options.includeDomains;
    }

    const response = await this.fetchImpl(TAVILY_SEARCH_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.apiKey}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(payload),
      redirect: 'error',
      signal: AbortSignal.timeout(SEARCH_TIMEOUT_MS),
    });

    if (!response.ok) {
      throw new Error(`Tavily search failed with HTTP ${String(response.status)}`);
    }

    const json: unknown = await response.json();
    const parsed = tavilySearchResponseSchema.safeParse(json);
    if (!parsed.success) {
      return [];
    }
    return parsed.data.results;
  }

  private async runExtractSingleUrl(url: string, query: string): Promise<string | undefined> {
    if (!this.isConfigured()) {
      return undefined;
    }
    const validUrl = httpsUrlSchema.safeParse(url);
    if (!validUrl.success) {
      return undefined;
    }

    try {
      const response = await this.fetchImpl(TAVILY_EXTRACT_URL, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${this.apiKey}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          urls: [validUrl.data],
          extract_depth: 'basic',
          query: clampQuery(query),
          chunks_per_source: 3,
          format: 'text',
          timeout: 2.0,
        }),
        redirect: 'error',
        signal: AbortSignal.timeout(EXTRACT_TIMEOUT_MS),
      });

      if (!response.ok) {
        return undefined;
      }

      const json: unknown = await response.json();
      const parsed = tavilyExtractResponseSchema.safeParse(json);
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

    const focus = options.focusHint?.trim();
    const isGerman = options.language === 'de';
    const primaryQuery = focus ? `${cleanTopic} ${focus}` : cleanTopic;
    const secondaryQuery = isGerman
      ? `${cleanTopic} aktuelle Zahlen Daten Fakten`
      : `${cleanTopic} verified statistics key facts`;

    const settled = await Promise.allSettled([
      this.runSearchQuery(primaryQuery, {
        timeRange: options.timeRange ?? 'year',
        maxResults: 5,
      }),
      this.runSearchQuery(secondaryQuery, {
        timeRange: options.timeRange ?? 'year',
        maxResults: 5,
      }),
    ]);

    const rankedByUrl = new Map<string, { score: number; citation: VerifiedCitation }>();
    for (const outcome of settled) {
      if (outcome.status === 'rejected') {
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
        const score = typeof hit.score === 'number' && Number.isFinite(hit.score) ? hit.score : 0.5;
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
    if ((options.includeExtract ?? true) && topCitation) {
      extractedExcerpt = await this.runExtractSingleUrl(topCitation.url, cleanTopic);
      usedExtract = Boolean(extractedExcerpt);
    }

    return {
      citations,
      summarySnippets,
      ...(extractedExcerpt ? { extractedExcerpt } : {}),
      usedExtract,
    };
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

  async searchBerlinBvgAlerts(destination: string): Promise<BerlinBvgAlertsResult> {
    if (!this.isConfigured()) {
      return { alerts: [], citations: [] };
    }

    const cleanDest = clampQuery(destination);
    const queryDe = `BVG Berlin Aufzug Störung barrierefrei ${cleanDest}`;
    const queryEn = `Berlin S-Bahn U-Bahn elevator outage accessibility ${cleanDest}`;

    const settled = await Promise.allSettled([
      this.runSearchQuery(queryDe, { timeRange: 'month', maxResults: 4 }),
      this.runSearchQuery(queryEn, { timeRange: 'month', maxResults: 4 }),
    ]);

    const citationByUrl = new Map<string, VerifiedCitation>();
    const alerts: TransitAlert[] = [];
    const fetchedAt = new Date().toISOString();

    for (const outcome of settled) {
      if (outcome.status === 'rejected') {
        this.logger?.warn?.(
          { reason: outcome.reason instanceof Error ? outcome.reason.message : 'bvg_search_error' },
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

    return {
      alerts,
      citations: Array.from(citationByUrl.values()).slice(0, 6),
    };
  }
}
