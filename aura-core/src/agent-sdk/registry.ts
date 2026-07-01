import type { BaseAgent } from './base-agent.js';

class AgentRegistry {
  private agents = new Map<string, BaseAgent>();

  register(agent: BaseAgent): void {
    this.agents.set(agent.name, agent);
  }

  get(name: string): BaseAgent | undefined {
    return this.agents.get(name);
  }

  list(): Array<{ name: string }> {
    return Array.from(this.agents.values()).map((a) => ({ name: a.name }));
  }

  async run(name: string, context: Record<string, unknown> = {}) {
    const agent = this.agents.get(name);
    if (!agent) throw new Error(`Agent '${name}' not registered`);
    return agent.run(context);
  }
}

export const agentRegistry = new AgentRegistry();
