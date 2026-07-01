import Parser from 'rss-parser';
import axios, { AxiosError } from 'axios';
import pLimit from 'p-limit';
import { BaseAgent, type AgentResult } from '../../agent-sdk/base-agent.js';
import { retry } from '../../agent-sdk/retry.js';
import { metrics } from '../../agent-sdk/metrics.js';
import { sourcesRepo, rawArticlesRepo, type NewsSource, type RawArticle } from '../../database/repositories.js';
import { feedHealthRepo } from '../../database/feed-health-repo.js';
import { loadStateConfig, loadAllStates } from '../../config/state-loader.js';
import { enabledStates, isAllStatesEnabled } from '../../config/env.js';
import { normalizeUrl, isValidHttpUrl } from '../../utils/url.js';
import { sha256 } from '../../utils/hash.js';

const UA = 'Mozilla/5.0 (compatible; AuraNewsBot/1.0; +https://aura.app)';
const parser = new Parser({ timeout: 20_000 });

interface FetchResult { feed: Parser.Output<unknown>; status: number; ms: number }

async function fetchFeed(url: string): Promise<FetchResult> {
  const attempt = async (accept: string): Promise<FetchResult> => {
    const started = Date.now();
    const resp = await axios.get<string>(url, {
      timeout: 20_000,
      responseType: 'text',
      maxRedirects: 5,
      decompress: true,
      headers: { 'User-Agent': UA, Accept: accept, 'Accept-Language': 'en-IN,en;q=0.9' },
      validateStatus: (s) => s < 400,
    });
    const ms = Date.now() - started;
    if (typeof resp.data !== 'string' || resp.data.length === 0) throw new Error(`Empty feed body`);
    const feed = await parser.parseString(resp.data);
    return { feed, status: resp.status, ms };
  };
  try {
    return await attempt('application/rss+xml, application/atom+xml, application/xml, text/xml, */*');
  } catch (err) {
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

    // 2. Fetch fetchable sources for these states from DB (skips blocked-recently)
    const sources: NewsSource[] = [];
    for (const state of statesToProcess) {
      try {
        const list = await sourcesRepo.listFetchable(state);
        sources.push(...list);
      } catch (err) {
        this.log.warn({ state, err: (err as Error).message }, 'Failed to list fetchable sources');
      }
    }

    if (sources.length === 0) {
      this.log.warn('No fetchable sources (blocked/inactive or empty state list)');
      return { itemsProcessed: 0, itemsSuccess: 0, itemsFailed: 0, metadata: { note: 'no sources', states: statesToProcess, seededSources } };
    }

    // 3. Concurrent fetch with per-feed retry and health recording
    let inserted = 0;
    let duplicates = 0;
    let feedFailed = 0;
    let feedOk = 0;
    let feedBlocked = 0;
    const failedFeeds: Array<{ name: string; state: string; error: string; status?: number }> = [];

    const limit = pLimit(6);
    await Promise.all(
      sources.map((src) =>
        limit(async () => {
          const feedStart = Date.now();
          try {
            const { feed, status, ms } = await retry(() => fetchFeed(src.url), {
              maxAttempts: 3,
              baseDelayMs: 500,
              maxDelayMs: 4000,
              shouldRetry: (err) => {
                if (!axios.isAxiosError(err)) return true;
                const s = err.response?.status;
                return !(s === 403 || s === 404 || s === 410 || s === 451);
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
            if (src.id) {
              await sourcesRepo.markFetched(src.id, true, status).catch(() => undefined);
              await feedHealthRepo.record({
                feed_id: src.id, ok: true, http_status: status,
                response_ms: ms, items_fetched: items.length, items_inserted: res.inserted,
              });
            }
            this.log.info({ state: src.state, source: src.name, items: items.length, inserted: res.inserted }, 'Feed OK');
          } catch (err) {
            feedFailed += 1;
            const message = (err as Error).message;
            const httpStatus = axios.isAxiosError(err) ? err.response?.status : undefined;
            const isPermanent = httpStatus === 403 || httpStatus === 451 || (src.failure_count ?? 0) >= 4;
            if (isPermanent) feedBlocked += 1;
            failedFeeds.push({ name: src.name, state: src.state, error: message.slice(0, 200), status: httpStatus });
            metrics.incr('discovery.feeds.failed', 1, { state: src.state });
            if (src.id) {
              await sourcesRepo.markFetched(src.id, false, httpStatus, message).catch(() => undefined);
              await feedHealthRepo.record({
                feed_id: src.id, ok: false, http_status: httpStatus ?? null, error: message.slice(0, 300),
                response_ms: Date.now() - feedStart,
              });
            }
            this.log.warn({ state: src.state, source: src.name, status: httpStatus, err: message }, 'Feed FAILED');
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
        blocked: feedBlocked,
        failedFeeds: failedFeeds.slice(0, 20),
      },
    };
  }
}
