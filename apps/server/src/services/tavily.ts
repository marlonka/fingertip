import { z } from 'zod';
import { httpsUrlSchema, verifiedCitationSchema, type AppLocale, type VerifiedCitation } from '@fingertip/shared';
import { SafeHttpClient, isPrivateOrMetadataIp } from '../lib/httpClient.js';
import type { AppLogger } from '../lib/logger.js';
import { BoundedTtlMap, SingleFlight } from '../lib/singleFlight.js';

const TAVILY_HOST = 'api.tavily.com';
const SEARCH_TIMEOUT_MS = 4_500;
const MAX_SEARCH_BYTES = 2 * 1024 * 1024;
const SEARCH_CACHE_TTL_MS = 2 * 60 * 1000;
const LOW_SIGNAL_DOMAINS = ['reddit.com', 'quora.com', 'pinterest.com', 'tiktok.com', 'facebook.com'] as const;

export interface TavilyServiceOptions { readonly apiKey?: string; readonly logger?: AppLogger; readonly fetchImpl?: typeof fetch }
export interface TavilySearchOptions {
  readonly language?: AppLocale; readonly timeRange?: 'day' | 'week' | 'month' | 'year';
  readonly includeExtract?: boolean; readonly signal?: AbortSignal;
}
export interface TavilyContextBundle {
  readonly citations: VerifiedCitation[]; readonly summarySnippets: string[];
  readonly extractedExcerpt?: string; readonly usedExtract: boolean;
}

const searchHitSchema = z.object({
  title: z.string().optional(), url: z.string(), content: z.string().optional(),
  score: z.number().optional(), published_date: z.string().optional(),
});
const searchResSchema = z.object({ results: z.array(searchHitSchema).default([]) });
const extractResSchema = z.object({ results: z.array(z.object({ url: z.string(), raw_content: z.string().optional() })).default([]) });
type RawTavilyHit = z.infer<typeof searchHitSchema>;

const clampQuery = (raw: string): string => raw.replace(/\s+/g, ' ').trim().slice(0, 380).trim();
const clampSnippet = (raw: string, max = 560): string => {
  const s = raw.replace(/\s+/g, ' ').trim();
  return s.length <= max ? s : `${s.slice(0, max - 3).trim()}...`;
};

function normalizePublicHttpsUrl(rawUrl: string): string | null {
  const checked = httpsUrlSchema.safeParse(rawUrl);
  if (!checked.success) return null;
  try {
    const u = new URL(checked.data);
    const host = u.hostname.toLowerCase();
    if (u.protocol !== 'https:' || u.username || u.password || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal') || isPrivateOrMetadataIp(host)) {
      return null;
    }
    u.hash = '';
    return u.toString();
  } catch {
    return null;
  }
}

function buildValidatedCitation(hit: RawTavilyHit): VerifiedCitation | null {
  const url = normalizePublicHttpsUrl(hit.url);
  if (!url) return null;
  const host = new URL(url).hostname;
  const title = (hit.title ?? host).replace(/\s+/g, ' ').trim().slice(0, 190) || host;
  const publishedDate = hit.published_date?.trim().slice(0, 40);
  const parsed = verifiedCitationSchema.safeParse({ title, url, snippet: clampSnippet(hit.content ?? title) || title, ...(publishedDate ? { publishedDate } : {}) });
  return parsed.success ? parsed.data : null;
}

export class TavilyService {
  private readonly apiKey: string;
  private readonly logger?: AppLogger;
  private readonly httpClient: SafeHttpClient;
  private readonly searchFlight = new SingleFlight<TavilyContextBundle>();
  private readonly searchCache = new BoundedTtlMap<TavilyContextBundle>(64, SEARCH_CACHE_TTL_MS);

  constructor(options: TavilyServiceOptions = {}) {
    this.apiKey = (options.apiKey ?? process.env['TAVILY_API_KEY'] ?? '').trim();
    this.logger = options.logger;
    this.httpClient = new SafeHttpClient({
      allowedHosts: [TAVILY_HOST], defaultTimeoutMs: SEARCH_TIMEOUT_MS,
      defaultMaxResponseBytes: MAX_SEARCH_BYTES, allowHttpLocalhost: false, fetchImpl: options.fetchImpl,
    });
  }

  isConfigured(): boolean { return this.apiKey.length > 0; }

  private postJson(path: '/search' | '/extract', body: Record<string, unknown>, timeoutMs: number, maxResponseBytes: number, signal?: AbortSignal) {
    return this.httpClient.fetchJson<unknown>(`https://${TAVILY_HOST}${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${this.apiKey}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      body: JSON.stringify(body),
      timeoutMs,
      maxResponseBytes,
      signal,
    });
  }

  private async runSearchQuery(query: string, opts: { timeRange?: 'day' | 'week' | 'month' | 'year'; maxResults?: number; signal?: AbortSignal } = {}): Promise<RawTavilyHit[]> {
    if (!this.isConfigured()) return [];
    const res = await this.postJson('/search', {
      query: clampQuery(query), search_depth: 'fast', chunks_per_source: 3, max_results: opts.maxResults ?? 5,
      exclude_domains: LOW_SIGNAL_DOMAINS, ...(opts.timeRange ? { time_range: opts.timeRange } : {}),
    }, SEARCH_TIMEOUT_MS, MAX_SEARCH_BYTES, opts.signal);
    if (!res.ok) throw new Error(`Tavily search failed with HTTP ${String(res.status)}`);
    const parsed = searchResSchema.safeParse(res.data);
    return parsed.success ? parsed.data.results : [];
  }

  private async runExtractSingleUrl(url: string, query: string, signal?: AbortSignal): Promise<string | undefined> {
    const safeUrl = this.isConfigured() ? normalizePublicHttpsUrl(url) : null;
    if (!safeUrl) return undefined;
    try {
      const res = await this.postJson('/extract', {
        urls: [safeUrl], extract_depth: 'basic', query: clampQuery(query), chunks_per_source: 3, format: 'text', timeout: 1.7,
      }, 2_000, 1024 * 1024, signal);
      if (!res.ok) return undefined;
      const parsed = extractResSchema.safeParse(res.data);
      const raw = parsed.success ? parsed.data.results.at(0)?.raw_content?.replace(/\s+/g, ' ').trim() : undefined;
      return raw ? raw.slice(0, 1_400) : undefined;
    } catch (err) {
      this.logger?.debug?.({ reason: err instanceof Error ? err.message : 'extract_timeout' }, 'Tavily 2s extract cap reached; falling back to search chunks');
      return undefined;
    }
  }

  async searchParallelContext(topic: string, options: TavilySearchOptions = {}): Promise<TavilyContextBundle> {
    const cleanTopic = clampQuery(topic);
    if (!this.isConfigured() || cleanTopic.length < 2) return { citations: [], summarySnippets: [], usedExtract: false };

    const timeRange = options.timeRange ?? 'year';
    const includeExtract = options.includeExtract ?? true;
    const cacheKey = `${options.language ?? 'en'}|${timeRange}|${includeExtract ? '1' : '0'}|${cleanTopic.toLowerCase()}`;
    const cached = this.searchCache.get(cacheKey);
    if (cached) return cached;

    return this.searchFlight.run(cacheKey, async (sharedSignal) => {
      const settled = await Promise.allSettled([
        this.runSearchQuery(cleanTopic, { timeRange, maxResults: 5, signal: sharedSignal }),
        this.runSearchQuery(`${cleanTopic} verified statistics key facts`, { timeRange, maxResults: 5, signal: sharedSignal }),
      ]);

      const ranked = new Map<string, { score: number; citation: VerifiedCitation }>();
      for (const outcome of settled) {
        if (outcome.status === 'rejected') {
          if (sharedSignal.aborted) throw outcome.reason;
          this.logger?.warn?.({ reason: outcome.reason instanceof Error ? outcome.reason.message : 'search_error' }, 'Parallel Tavily search branch failed');
          continue;
        }
        for (const hit of outcome.value) {
          const citation = buildValidatedCitation(hit);
          if (!citation) continue;
          const score = typeof hit.score === 'number' && Number.isFinite(hit.score) ? hit.score : 0.5;
          const existing = ranked.get(citation.url);
          if (!existing || score > existing.score) ranked.set(citation.url, { score, citation });
        }
      }

      const citations = [...ranked.values()].sort((a, b) => b.score - a.score).slice(0, 6).map((e) => e.citation);
      const top = citations.at(0);
      const extractedExcerpt = includeExtract && top && !sharedSignal.aborted ? await this.runExtractSingleUrl(top.url, cleanTopic, sharedSignal) : undefined;
      const bundle: TavilyContextBundle = {
        citations, summarySnippets: citations.map((c) => `${c.title}: ${c.snippet}`),
        ...(extractedExcerpt ? { extractedExcerpt } : {}), usedExtract: Boolean(extractedExcerpt),
      };
      if (citations.length > 0) this.searchCache.set(cacheKey, bundle, SEARCH_CACHE_TTL_MS);
      return bundle;
    }, options.signal);
  }

  async searchQuestionContext(question: string, plateTitle: string, language: AppLocale): Promise<TavilyContextBundle> {
    const [q, title] = [clampQuery(question), clampQuery(plateTitle)];
    return this.searchParallelContext(title ? `${title} ${q}` : q, { language, timeRange: 'year', includeExtract: false });
  }
}
