import { BaseAgent, type AgentResult } from '../../agent-sdk/base-agent.js';
import { processedRepo, type ProcessedArticle } from '../../database/repositories.js';

export class PublisherAgent extends BaseAgent {
  public readonly name = 'publisher';

  protected async execute(context: Record<string, unknown>): Promise<AgentResult> {
    const batch = (context.batchSize as number) ?? 25;
    const pending: ProcessedArticle[] = await processedRepo.listByStatus('quality_passed', batch);
    if (pending.length === 0) {
      return { itemsProcessed: 0, itemsSuccess: 0, itemsFailed: 0, metadata: { note: 'nothing to publish' } };
    }

    let published = 0;
    let failed = 0;
    for (const a of pending) {
      try {
        await processedRepo.update(a.id!, {
          status: 'published',
          published_at_platform: new Date().toISOString(),
        });
        published += 1;
      } catch (err) {
        failed += 1;
        this.log.warn({ id: a.id, err: (err as Error).message }, 'Publish failed');
      }
    }
    return { itemsProcessed: pending.length, itemsSuccess: published, itemsFailed: failed, metadata: { published } };
  }
}
