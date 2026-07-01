import { childLogger } from '../logger/index.js';
import { providerPriority } from '../config/env.js';
import { aiLogsRepo } from '../database/repositories.js';
import { metrics } from '../agent-sdk/metrics.js';
import { retry } from '../agent-sdk/retry.js';
import type { AIProvider, GenerateOptions, GenerateResult } from './types.js';
import { EmergentProvider } from './providers/emergent.js';
import { GeminiProvider } from './providers/gemini.js';
import { OpenRouterProvider } from './providers/openrouter.js';
import { OllamaProvider } from './providers/ollama.js';
import { StubProvider } from './providers/stub.js';

const log = childLogger('ai:manager');

class AIProviderManager {
  private providers = new Map<string, AIProvider>();
  private order: string[];

  constructor() {
    this.providers.set('emergent', new EmergentProvider());
    this.providers.set('gemini', new GeminiProvider());
    this.providers.set('openrouter', new OpenRouterProvider());
    this.providers.set('ollama', new OllamaProvider());
    this.providers.set('stub', new StubProvider());
    this.order = providerPriority.filter((n) => this.providers.has(n));
    if (this.order.length === 0) this.order = ['stub'];
    log.info({ order: this.order }, 'AI provider manager initialised');
  }

  status(): Array<{ name: string; available: boolean }> {
    return this.order.map((n) => ({ name: n, available: this.providers.get(n)?.available() ?? false }));
  }

  async generate(opts: GenerateOptions): Promise<GenerateResult> {
    let lastErr: Error | null = null;
    for (const name of this.order) {
      const p = this.providers.get(name)!;
      if (!p.available()) continue;
      const started = Date.now();
      try {
        const result = await retry(() => p.generate(opts), { maxAttempts: 2, baseDelayMs: 400 });
        const duration = Date.now() - started;
        metrics.incr('ai.calls', 1, { provider: name, type: opts.promptType ?? 'unknown' });
        metrics.timing('ai.latency', duration, { provider: name });
        void aiLogsRepo.log({
          provider: name,
          model: result.model,
          prompt_type: opts.promptType,
          duration_ms: duration,
          status: 'success',
          input_chars: opts.prompt.length,
          output_chars: result.text.length,
        });
        return result;
      } catch (err) {
        lastErr = err as Error;
        metrics.incr('ai.errors', 1, { provider: name });
        void aiLogsRepo.log({
          provider: name,
          prompt_type: opts.promptType,
          status: 'failed',
          error: lastErr.message.slice(0, 500),
          input_chars: opts.prompt.length,
        });
        log.warn({ provider: name, err: lastErr.message }, 'Provider failed, trying next');
      }
    }
    throw new Error(`All AI providers failed. Last: ${lastErr?.message ?? 'no providers available'}`);
  }
}

export const aiManager = new AIProviderManager();
