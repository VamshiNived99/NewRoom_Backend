import Parser from 'rss-parser';
import pLimit from 'p-limit';
import { BaseAgent, type AgentResult } from '../../agent-sdk/base-agent.js';
import { retry } from '../../agent-sdk/retry.js';
import { metrics } from '../../agent-sdk/metrics.js';
import { sourcesRepo, rawArticlesRepo, type NewsSource, type RawArticle } from '../../database/repositories.js';
import { loadStateConfig } from '../../config/state-loader.js';
import { enabledStates } from '../../config/env.js';
import { normalizeUrl, isValidHttpUrl } from '../../utils/url.js';
import { sha256 } from '../../utils/hash.js';

const parser = new Parser({
  timeout: 20_000,
  headers: {
    'User-Agent': 'Mozilla/5.0 (compatible; AuraNewsBot/1.0; +https://aura.app)',
    Accept: 'application/rss+xml, application/xml, text/xml, */*',
  },
});

export class DiscoveryAgent extends BaseAgent {
  public readonly name = 'discovery';

  protected async execute(): Promise<AgentResult> {
    let inserted = 0;
    let duplicates = 0;
    let feedFailed = 0;
    let feedOk = 0;

    // Ensure sources for enabled states are seeded
    for (const state of enabledStates) {
      const cfg = await loadStateConfig(state);
      if (!cfg) continue;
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
          await sourcesRepo.upsertMany(rows);
        } catch (err) {
          this.log.warn({ err: (err as Error).message, state }, 'Failed to seed sources');
        }
      }
    }

    // Fetch active sources
    const sources: NewsSource[] = [];
    for (const state of enabledStates) {
      const list = await sourcesRepo.listActive(state).catch(() => []);
      sources.push(...list);
    }

    const limit = pLimit(4);
    const results = await Promise.all(
      sources.map((src) =>
        limit(async () => {
          const feedStart = Date.now();
          try {
            const feed = await retry(() => parser.parseURL(src.url), {
              maxAttempts: 2,
              baseDelayMs: 500,
            });
            const items = (feed.items ?? []).filter((it) => it.link && isValidHttpUrl(it.link));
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
                author: it.creator ?? it.author ?? null,
                image_url: (it.enclosure?.url as string | undefined) ?? null,
                published_at: it.isoDate ?? it.pubDate ?? null,
                status: 'discovered',
                language: src.language ?? null,
                metadata: { feed: src.name },
              };
            });
            const res = await rawArticlesRepo.insertIfNew(rows);
            inserted += res.inserted;
            duplicates += res.duplicates;
            feedOk += 1;
            metrics.incr('discovery.feeds.success');
            metrics.timing('discovery.feed.ms', Date.now() - feedStart, { name: src.name });
            if (src.id) await sourcesRepo.markFetched(src.id, true).catch(() => undefined);
            this.log.info({ source: src.name, items: items.length, inserted: res.inserted, duplicates: res.duplicates }, 'Feed processed');
            return { ok: true, name: src.name, count: items.length };
          } catch (err) {
            feedFailed += 1;
            metrics.incr('discovery.feeds.failed');
            if (src.id) await sourcesRepo.markFetched(src.id, false).catch(() => undefined);
            this.log.warn({ source: src.name, err: (err as Error).message }, 'Feed failed');
            return { ok: false, name: src.name, err: (err as Error).message };
          }
        }),
      ),
    );

    return {
      itemsProcessed: sources.length,
      itemsSuccess: feedOk,
      itemsFailed: feedFailed,
      metadata: { inserted, duplicates, feeds: results.length, states: enabledStates },
    };
  }
}
