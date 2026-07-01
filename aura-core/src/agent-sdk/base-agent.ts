import { agentRunsRepo } from '../database/repositories.js';
import { childLogger } from '../logger/index.js';
import type { Logger } from 'pino';

export interface AgentResult {
  itemsProcessed: number;
  itemsSuccess: number;
  itemsFailed: number;
  metadata?: Record<string, unknown>;
}

export abstract class BaseAgent {
  public abstract readonly name: string;
  protected log: Logger;

  constructor() {
    this.log = childLogger(this.constructor.name);
  }

  /**
   * Subclasses implement the actual work.
   * Return counts + optional metadata; base class handles persistence & timing.
   */
  protected abstract execute(context: Record<string, unknown>): Promise<AgentResult>;

  /**
   * Public entry-point. Logs to agent_runs table, times execution,
   * surfaces exceptions as run failures.
   */
  public async run(context: Record<string, unknown> = {}): Promise<{ ok: boolean; runId: string | null; result?: AgentResult; error?: string; durationMs: number }> {
    const start = Date.now();
    let runId: string | null = null;
    try {
      runId = await agentRunsRepo.start(this.name, context);
    } catch (err) {
      this.log.warn({ err: (err as Error).message }, 'Failed to persist run start');
    }
    try {
      this.log.info({ context }, `Agent ${this.name} started`);
      const result = await this.execute(context);
      const duration = Date.now() - start;
      if (runId) {
        await agentRunsRepo
          .finish(runId, {
            status: 'success',
            items_processed: result.itemsProcessed,
            items_success: result.itemsSuccess,
            items_failed: result.itemsFailed,
            metadata: result.metadata ?? {},
          })
          .catch((e) => this.log.warn({ err: e.message }, 'finish run failed'));
      }
      this.log.info({ result, durationMs: duration }, `Agent ${this.name} completed`);
      return { ok: true, runId, result, durationMs: duration };
    } catch (err) {
      const duration = Date.now() - start;
      const message = (err as Error).message ?? 'unknown error';
      this.log.error({ err: message, durationMs: duration }, `Agent ${this.name} failed`);
      if (runId) {
        await agentRunsRepo
          .finish(runId, { status: 'failed', error: message })
          .catch((e) => this.log.warn({ err: e.message }, 'finish run failed'));
      }
      return { ok: false, runId, error: message, durationMs: duration };
    }
  }
}
