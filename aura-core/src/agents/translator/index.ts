import { BaseAgent, type AgentResult } from '../../agent-sdk/base-agent.js';
import { processedRepo, translationsRepo, type ProcessedArticle } from '../../database/repositories.js';
import { translateSummary } from '../../ai/prompts.js';
import { loadStateConfig } from '../../config/state-loader.js';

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
    const translationsPerArticle: Record<string, string> = {};

    for (const article of pending) {
      try {
        // Resolve target language from the article's state config.
        // Fall back to English if no state or state unknown.
        const stateCfg = article.state ? await loadStateConfig(article.state) : null;
        const targetLang = (stateCfg?.language ?? 'en').toLowerCase();
        translationsPerArticle[article.id!] = targetLang;

        const rows: Array<{ article_id: string; language: string; title: string; summary: string }> = [];

        // Always keep the English source as one translation row.
        rows.push({
          article_id: article.id!,
          language: 'en',
          title: (article.seo_title ?? article.title).slice(0, 300),
          summary: (article.summary_en ?? article.title).slice(0, 800),
        });

        // If the state's native language is not English, translate to it.
        if (targetLang && targetLang !== 'en') {
          try {
            const t = await translateSummary({
              title: article.seo_title ?? article.title,
              summary_en: article.summary_en ?? article.title,
              targetLang,
            });
            rows.push({
              article_id: article.id!,
              language: targetLang,
              title: t.title.slice(0, 300),
              summary: t.summary.slice(0, 800),
            });
          } catch (err) {
            this.log.warn({ id: article.id, lang: targetLang, err: (err as Error).message }, 'Native translation failed');
          }
        }

        await translationsRepo.upsertMany(rows);
        await processedRepo.update(article.id!, { status: 'translated' });
        ok += 1;
      } catch (err) {
        failed += 1;
        this.log.warn({ id: article.id, err: (err as Error).message }, 'Translator agent item failed');
      }
    }

    return {
      itemsProcessed: pending.length,
      itemsSuccess: ok,
      itemsFailed: failed,
      metadata: { languages: translationsPerArticle },
    };
  }
}
