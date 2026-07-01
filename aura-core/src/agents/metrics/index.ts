import { BaseAgent, type AgentResult } from '../../agent-sdk/base-agent.js';
import { metrics } from '../../agent-sdk/metrics.js';
import { rawArticlesRepo, processedRepo, aiLogsRepo } from '../../database/repositories.js';

export class MetricsAgent extends BaseAgent {
  public readonly name = 'metrics';

  protected async execute(): Promise<AgentResult> {
    const [rawTotal, procTotal, published, aiUsage] = await Promise.all([
      rawArticlesRepo.count().catch(() => 0),
      processedRepo.count().catch(() => 0),
      processedRepo.count('published').catch(() => 0),
      aiLogsRepo.usageByProvider().catch(() => ({})),
    ]);

    metrics.gauge('articles.raw.total', rawTotal);
    metrics.gauge('articles.processed.total', procTotal);
    metrics.gauge('articles.published.total', published);

    return {
      itemsProcessed: 1,
      itemsSuccess: 1,
      itemsFailed: 0,
      metadata: {
        counts: { raw: rawTotal, processed: procTotal, published },
        aiUsage,
        snapshot: metrics.snapshot(),
      },
    };
  }
}
