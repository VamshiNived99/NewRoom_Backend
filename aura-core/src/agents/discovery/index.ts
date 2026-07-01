import Parser from 'rss-parser';
import axios, { AxiosError } from 'axios';
import pLimit from 'p-limit';
import { BaseAgent, type AgentResult } from '../../agent-sdk/base-agent.js';
import { retry } from '../../agent-sdk/retry.js';
import { metrics } from '../../agent-sdk/metrics.js';
import { sourcesRepo, rawArticlesRepo, type NewsSource, type RawArticle } from '../../database/repositories.js';
import { loadStateConfig, loadAllStates } from '../../config/state-loader.js';
import { enabledStates, isAllStatesEnabled } from '../../config/env.js';
import { normalizeUrl, isValidHttpUrl } from '../../utils/url.js';
import { sha256 } from '../../utils/hash.js';

const UA = 'Mozilla/5.0 (compatible; AuraNewsBot/1.0; +https://aura.app)';

// rss-parser handles RSS 2.0 / Atom / RDF. We call parseString on already-
// decompressed text so gzip/deflate encoding is never a problem.
const parser = new Parser({ timeout: 20_000 });

/**
 * Fetches a feed URL using axios (which auto-decompresses gzip/deflate),
 * follows redirects, and parses the body with rss-parser. Handles common
 * anti-bot 403 by falling back to a browser-like Accept header on retry.
 */
async function fetchFeed(url: string): Promise<Parser.Output<unknown>> {
  const attempt = async (accept: string) => {
    const { data, headers } = await axios.get<string>(url, {
      timeout: 20_000,
      responseType: 'text',
      maxRedirects: 5,
      decompress: true,
      headers: {
        'User-Agent': UA,
        Accept: accept,
        'Accept-Language': 'en-IN,en;q=0.9',
      },
      validateStatus: (s) => s < 400,
    });
    const ct = String(headers['content-type'] ?? '').toLowerCase();
    if (typeof data !== 'string' || data.length === 0) {
      throw new Error(`Empty feed body (content-type=${ct})`);
    }
    return parser.parseString(data);
  };
  try {
    return await attempt('application/rss+xml, application/atom+xml, application/xml, text/xml, */*');
  } catch (err) {
    // On XML parse issues or 403, retry once with a browser-y Accept header.
    if (err instanceof AxiosError && err.response?.status === 403) {
      return attempt('text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8');
    }
    throw err;
  }
}

export class DiscoveryAgent extends BaseAgent {
  public readonly name = 'discovery';

  protected async execute(context: Record<string, unknown>): Promise<AgentResult> {
    // Resolve which states this run should cover.
    // Priority: explicit context.states -> env enabled list -> all JSON files.
    let statesToProcess: string[];
    if (Array.isArray(context.states) && context.states.length > 0) {
      statesToProcess = (context.states as string[]).map((s) => s.toLowerCase());
    } else if (isAllStatesEnabled) {
      statesToProcess = (await loadAllStates()).map((s) => s.state);
    } else {
      statesToProcess = enabledStates ?? [];
    }
    this.log.info({ statesCount: statesToProcess.length }, 'Discovery starting');

    // 1. Seed sources for each state (idempotent upsert)
    let seededSources = 0;
    for (const state of statesToProcess) {
      const cfg = await loadStateConfig(state);
      if (!cfg) {
        this.log.warn({ state }, 'State config not found; skipping seed');
        continue;
      }
      const rows: NewsSource[] = cfg.rssFeeds.map((f) => ({
        state: cfg.state,
        name: f.name,
        url: f.url,
        type: 'rss',
        category: f.category ?? null,
        language: cfg.language,
        priority: f.priority ?? 5,
        is_active: true,
      }));
      if (rows.length > 0) {
        try {
          const n = await sourcesRepo.upsertMany(rows);
          seededSources += n;
        } catch (err) {
          this.log.warn({ err: (err as Error).message, state }, 'Failed to seed sources');
        }
      }
    }

    // 2. Fetch active sources for these states from DB
    const sources: NewsSource[] = [];
    for (const state of statesToProcess) {
      try {
        const list = await sourcesRepo.listActive(state);
        sources.push(...list);
      } catch (err) {
        this.log.warn({ state, err: (err as Error).message }, 'Failed to list active sources');
      }
    }

    if (sources.length === 0) {
      this.log.warn('No sources to fetch (empty state list or DB empty)');
      return { itemsProcessed: 0, itemsSuccess: 0, itemsFailed: 0, metadata: { note: 'no sources', states: statesToProcess, seededSources } };
    }

    // 3. Concurrent fetch with per-feed retry and isolation
    let inserted = 0;
    let duplicates = 0;
    let feedFailed = 0;
    let feedOk = 0;
    const failedFeeds: Array<{ name: string; state: string; error: string }> = [];

    const limit = pLimit(6);
    await Promise.all(
      sources.map((src) =>
        limit(async () => {
          const feedStart = Date.now();
          try {
            const feed = await retry(() => fetchFeed(src.url), {
              maxAttempts: 3,
              baseDelayMs: 500,
              maxDelayMs: 4000,
              shouldRetry: (err) => {
                if (!axios.isAxiosError(err)) return true;
                const s = err.response?.status;
                // Skip retries for permanent failures.
                return !(s === 404 || s === 410 || s === 451);
              },
            });
            const items = (feed.items ?? []).filter((it) => it.link && isValidHttpUrl(it.link!));
            const rows: RawArticle[] = items.map((it) => {
              const normUrl = normalizeUrl(it.link!);
              return {
                source_id: src.id,
                state: src.state,
                title: (it.title ?? 'Untitled').slice(0, 500),
                url: normUrl,
                url_hash: sha256(normUrl),
                description: (it.contentSnippet ?? it.summary ?? '').slice(0, 2000),
                content_snippet: (it.content ?? '').slice(0, 3000),
                author: (it.creator ?? it.author ?? null) as string | null,
                image_url: (it.enclosure?.url as string | undefined) ?? null,
                published_at: (it.isoDate ?? it.pubDate ?? null) as string | null,
                status: 'discovered',
                language: src.language ?? null,
                metadata: { feed: src.name },
              };
            });
            const res = await rawArticlesRepo.insertIfNew(rows);
            inserted += res.inserted;
            duplicates += res.duplicates;
            feedOk += 1;
            metrics.incr('discovery.feeds.success', 1, { state: src.state });
            metrics.timing('discovery.feed.ms', Date.now() - feedStart, { name: src.name });
            if (src.id) await sourcesRepo.markFetched(src.id, true).catch(() => undefined);
            this.log.info({ state: src.state, source: src.name, items: items.length, inserted: res.inserted, duplicates: res.duplicates }, 'Feed OK');
          } catch (err) {
            feedFailed += 1;
            const message = (err as Error).message;
            failedFeeds.push({ name: src.name, state: src.state, error: message.slice(0, 200) });
            metrics.incr('discovery.feeds.failed', 1, { state: src.state });
            if (src.id) await sourcesRepo.markFetched(src.id, false).catch(() => undefined);
            this.log.warn({ state: src.state, source: src.name, err: message }, 'Feed FAILED');
          }
        }),
      ),
    );

    return {
      itemsProcessed: sources.length,
      itemsSuccess: feedOk,
      itemsFailed: feedFailed,
      metadata: {
        states: statesToProcess,
        seededSources,
        feeds: sources.length,
        inserted,
        duplicates,
        failedFeeds: failedFeeds.slice(0, 20),
      },
    };
  }
}
