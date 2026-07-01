import { BaseAgent, type AgentResult } from '../../agent-sdk/base-agent.js';
import { processedRepo, type ProcessedArticle } from '../../database/repositories.js';
import { env } from '../../config/env.js';

export class QualityAgent extends BaseAgent {
  public readonly name = 'quality';

  protected async execute(context: Record<string, unknown>): Promise<AgentResult> {
    const batch = (context.batchSize as number) ?? 20;
    const pending: ProcessedArticle[] = await processedRepo.listByStatus('translated', batch);
    if (pending.length === 0) {
      return { itemsProcessed: 0, itemsSuccess: 0, itemsFailed: 0, metadata: { note: 'no translated articles' } };
    }

    let approved = 0;
    let rejected = 0;

    for (const a of pending) {
      const checks: string[] = [];
      if (!a.summary_en || a.summary_en.length < 20) checks.push('missing_or_short_summary');
      if (!a.category) checks.push('missing_category');
      if (!a.content || a.content.length < env.MIN_CONTENT_LENGTH) checks.push('short_content');
      if ((a.duplicate_similarity ?? 0) > 0.85) checks.push('duplicate');
      if ((a.fact_confidence ?? 0.5) < 0.2) checks.push('low_confidence');

      const qualityScore = Math.max(0, 10 - checks.length * 2);

      if (checks.length === 0) {
        await processedRepo.update(a.id!, { status: 'quality_passed', quality_score: qualityScore });
        approved += 1;
      } else {
        await processedRepo.update(a.id!, {
          status: 'rejected',
          rejection_reason: checks.join(','),
          quality_score: qualityScore,
        });
        rejected += 1;
      }
    }

    return {
      itemsProcessed: pending.length,
      itemsSuccess: approved,
      itemsFailed: rejected,
      metadata: { approved, rejected },
    };
  }
}
