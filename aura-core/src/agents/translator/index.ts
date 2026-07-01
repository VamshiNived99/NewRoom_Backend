import { BaseAgent, type AgentResult } from '../../agent-sdk/base-agent.js';
import { processedRepo, translationsRepo, type ProcessedArticle } from '../../database/repositories.js';
import { translateSummary } from '../../ai/prompts.js';
import { defaultLanguages } from '../../config/env.js';

export class TranslatorAgent extends BaseAgent {
  public readonly name = 'translator';

  protected async execute(context: Record<string, unknown>): Promise<AgentResult> {
    const batch = (context.batchSize as number) ?? 8;
    const pending: ProcessedArticle[] = await processedRepo.listByStatus('ai_processed', batch);
    if (pending.length === 0) {
      return { itemsProcessed: 0, itemsSuccess: 0, itemsFailed: 0, metadata: { note: 'no articles to translate' } };
    }

    let ok = 0;
    let failed = 0;

    for (const article of pending) {
      try {
        const rows: Array<{ article_id: string; language: string; title: string; summary: string }> = [];
        for (const lang of defaultLanguages) {
          try {
            const t = await translateSummary({
              title: article.seo_title ?? article.title,
              summary_en: article.summary_en ?? article.title,
              targetLang: lang,
            });
            rows.push({ article_id: article.id!, language: lang, title: t.title.slice(0, 300), summary: t.summary.slice(0, 800) });
          } catch (err) {
            this.log.warn({ id: article.id, lang, err: (err as Error).message }, 'Translation failed for language');
          }
        }
        if (rows.length > 0) {
          await translationsRepo.upsertMany(rows);
        }
        await processedRepo.update(article.id!, { status: 'translated' });
        ok += 1;
      } catch (err) {
        failed += 1;
        this.log.warn({ id: article.id, err: (err as Error).message }, 'Translator agent item failed');
      }
    }

    return { itemsProcessed: pending.length, itemsSuccess: ok, itemsFailed: failed };
  }
}
