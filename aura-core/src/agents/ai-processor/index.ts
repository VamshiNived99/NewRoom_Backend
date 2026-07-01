import { BaseAgent, type AgentResult } from '../../agent-sdk/base-agent.js';
import { processedRepo, type ProcessedArticle } from '../../database/repositories.js';
import { enrichArticle } from '../../ai/prompts.js';
import { loadStateConfig } from '../../config/state-loader.js';
import { jaccardSimilarity } from '../../utils/hash.js';

export class AIProcessorAgent extends BaseAgent {
  public readonly name = 'ai-processor';

  protected async execute(context: Record<string, unknown>): Promise<AgentResult> {
    const batch = (context.batchSize as number) ?? 10;
    const pending: ProcessedArticle[] = await processedRepo.listByStatus('extracted', batch);
    if (pending.length === 0) {
      return { itemsProcessed: 0, itemsSuccess: 0, itemsFailed: 0, metadata: { note: 'no extracted articles' } };
    }

    let ok = 0;
    let failed = 0;

    // Load recent titles once for duplicate similarity check
    const recentTitles = await processedRepo.recentTitles(200).catch(() => []);

    for (const article of pending) {
      try {
        const stateCfg = article.state ? await loadStateConfig(article.state) : null;

        const enrichment = await enrichArticle({
          title: article.title,
          content: article.content ?? '',
          hintState: article.state ?? undefined,
          districts: stateCfg?.districts,
        });

        // Simple duplicate similarity vs recent titles (excluding itself)
        let maxSim = 0;
        for (const t of recentTitles) {
          if (t.id === article.id) continue;
          const s = jaccardSimilarity(article.title, t.title);
          if (s > maxSim) maxSim = s;
        }

        await processedRepo.update(article.id!, {
          summary_en: enrichment.summary_en,
          category: enrichment.category,
          subcategory: enrichment.subcategory,
          keywords: enrichment.keywords,
          tags: enrichment.tags,
          reading_time: enrichment.reading_time,
          importance_score: enrichment.importance_score,
          district: enrichment.district,
          state: enrichment.state ?? article.state,
          entities: enrichment.entities,
          seo_title: enrichment.seo_title,
          seo_description: enrichment.seo_description,
          sentiment: enrichment.sentiment,
          fact_confidence: enrichment.fact_confidence,
          duplicate_similarity: maxSim,
          status: 'ai_processed',
        });
        ok += 1;
      } catch (err) {
        failed += 1;
        this.log.warn({ id: article.id, err: (err as Error).message }, 'AI processing failed');
        await processedRepo
          .update(article.id!, { status: 'ai_failed', rejection_reason: (err as Error).message.slice(0, 250) })
          .catch(() => undefined);
      }
    }

    return { itemsProcessed: pending.length, itemsSuccess: ok, itemsFailed: failed };
  }
}
