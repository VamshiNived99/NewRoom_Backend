import { BaseAgent, type AgentResult } from '../../agent-sdk/base-agent.js';

/**
 * Placeholder agents for future functional modules.
 * Each records a no-op run so the admin dashboard can see them exist.
 */

class PlaceholderAgent extends BaseAgent {
  public readonly name: string;
  constructor(name: string) {
    super();
    this.name = name;
  }
  protected async execute(): Promise<AgentResult> {
    return {
      itemsProcessed: 0,
      itemsSuccess: 0,
      itemsFailed: 0,
      metadata: { placeholder: true, note: `${this.name} not yet implemented` },
    };
  }
}

export class WeatherAgent extends PlaceholderAgent { constructor() { super('weather'); } }
export class JobsAgent extends PlaceholderAgent { constructor() { super('jobs'); } }
export class SportsAgent extends PlaceholderAgent { constructor() { super('sports'); } }
export class FinanceAgent extends PlaceholderAgent { constructor() { super('finance'); } }
export class ElectionAgent extends PlaceholderAgent { constructor() { super('election'); } }
export class NotificationAgent extends PlaceholderAgent { constructor() { super('notification'); } }
