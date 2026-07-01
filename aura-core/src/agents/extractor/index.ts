import axios from 'axios';
import { JSDOM } from 'jsdom';
import { Readability } from '@mozilla/readability';
import * as cheerio from 'cheerio';
import pLimit from 'p-limit';
import { BaseAgent, type AgentResult } from '../../agent-sdk/base-agent.js';
import { retry } from '../../agent-sdk/retry.js';
import { rawArticlesRepo, processedRepo, type RawArticle } from '../../database/repositories.js';
import { slugify } from '../../utils/hash.js';
import { env } from '../../config/env.js';

const UA = 'Mozilla/5.0 (compatible; AuraNewsBot/1.0; +https://aura.app)';

export class ExtractionAgent extends BaseAgent {
  public readonly name = 'extraction';

  protected async execute(context: Record<string, unknown>): Promise<AgentResult> {
    const batch = (context.batchSize as number) ?? 15;
    const rawList: RawArticle[] = await rawArticlesRepo.listByStatus('discovered', batch);
    if (rawList.length === 0) {
      return { itemsProcessed: 0, itemsSuccess: 0, itemsFailed: 0, metadata: { note: 'no pending raw articles' } };
    }

    let ok = 0;
    let failed = 0;
    const limit = pLimit(4);

    await Promise.all(
      rawList.map((raw) =>
        limit(async () => {
          try {
            const html = await retry(
              () =>
                axios
                  .get<string>(raw.url, {
                    timeout: 20_000,
                    headers: {
                      'User-Agent': UA,
                      Accept: 'text/html,application/xhtml+xml',
                      'Accept-Language': 'en-IN,en;q=0.9',
                    },
                    responseType: 'text',
                    maxRedirects: 5,
                    validateStatus: (s) => s < 400,
                  })
                  .then((r) => r.data),
              {
                maxAttempts: 2,
                baseDelayMs: 400,
                shouldRetry: (err) => {
                  if (!axios.isAxiosError(err)) return true;
                  const s = err.response?.status;
                  // Don't retry permanent client errors — the URL is dead or blocked.
                  return !(s === 403 || s === 404 || s === 410 || s === 451);
                },
              },
            );

            const extracted = extractContent(html, raw.url);
            const contentLen = extracted.textContent?.length ?? 0;
            if (contentLen < env.MIN_CONTENT_LENGTH) {
              await rawArticlesRepo.updateStatus(raw.id!, 'extraction_failed', {
                reason: 'content_too_short',
                length: contentLen,
              });
              failed += 1;
              return;
            }

            const title = extracted.title || raw.title;
            const slug = `${slugify(title)}-${(raw.id ?? '').slice(0, 8)}`;

            await processedRepo.create({
              raw_id: raw.id,
              title,
              slug,
              content: extracted.textContent!.slice(0, 20_000),
              author: extracted.byline ?? raw.author ?? null,
              published_at: raw.published_at,
              extracted_at: new Date().toISOString(),
              image_url: extracted.leadImage ?? raw.image_url ?? null,
              language: raw.language ?? 'en',
              state: raw.state ?? null,
              status: 'extracted',
            });

            await rawArticlesRepo.updateStatus(raw.id!, 'extracted', {
              length: contentLen,
              byline: extracted.byline ?? null,
            });
            ok += 1;
          } catch (err) {
            failed += 1;
            this.log.warn({ url: raw.url, err: (err as Error).message }, 'Extraction failed');
            await rawArticlesRepo
              .updateStatus(raw.id!, 'extraction_failed', { error: (err as Error).message })
              .catch(() => undefined);
          }
        }),
      ),
    );

    return { itemsProcessed: rawList.length, itemsSuccess: ok, itemsFailed: failed };
  }
}

interface Extracted {
  title: string | null;
  textContent: string | null;
  byline: string | null;
  leadImage: string | null;
}

function extractContent(html: string, url: string): Extracted {
  try {
    const dom = new JSDOM(html, { url });
    const reader = new Readability(dom.window.document);
    const article = reader.parse();
    if (article && article.textContent && article.textContent.trim().length > 0) {
      const $ = cheerio.load(html);
      const lead =
        $('meta[property="og:image"]').attr('content') ??
        $('meta[name="twitter:image"]').attr('content') ??
        $('article img').first().attr('src') ??
        null;
      return {
        title: article.title ?? null,
        textContent: article.textContent.replace(/\s+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim(),
        byline: article.byline ?? null,
        leadImage: lead ?? null,
      };
    }
  } catch {
    // fall back to cheerio
  }
  const $ = cheerio.load(html);
  $('script, style, noscript, iframe, header, footer, nav, aside').remove();
  const title = $('meta[property="og:title"]').attr('content') ?? $('title').first().text() ?? null;
  const text = $('article').text() || $('main').text() || $('body').text();
  const lead =
    $('meta[property="og:image"]').attr('content') ?? $('meta[name="twitter:image"]').attr('content') ?? null;
  return { title: title?.trim() ?? null, textContent: text.replace(/\s+/g, ' ').trim(), byline: null, leadImage: lead ?? null };
}
