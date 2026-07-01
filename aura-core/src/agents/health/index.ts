import { BaseAgent, type AgentResult } from '../../agent-sdk/base-agent.js';
import { testDbConnection } from '../../database/client.js';
import { aiManager } from '../../ai/provider-manager.js';

export class HealthAgent extends BaseAgent {
  public readonly name = 'health';

  protected async execute(): Promise<AgentResult> {
    const db = await testDbConnection();
    const providers = aiManager.status();
    return {
      itemsProcessed: 1,
      itemsSuccess: db.ok ? 1 : 0,
      itemsFailed: db.ok ? 0 : 1,
      metadata: {
        db,
        providers,
        uptimeSec: Math.round(process.uptime()),
        memoryMB: Math.round(process.memoryUsage().rss / 1024 / 1024),
        node: process.version,
      },
    };
  }
}
