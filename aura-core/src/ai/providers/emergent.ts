import axios from 'axios';
import { env } from '../../config/env.js';
import { childLogger } from '../../logger/index.js';
import type { AIProvider, GenerateOptions, GenerateResult } from '../types.js';

const log = childLogger('ai:emergent');

/**
 * Emergent LLM provider - calls back into the Python FastAPI process
 * which uses emergentintegrations + Emergent Universal Key. This gives
 * us free lifetime Gemini access without exposing keys to Node.
 */
export class EmergentProvider implements AIProvider {
  public readonly name = 'emergent';
  private endpoint = env.EMERGENT_AI_URL;
  private model = 'gemini-2.5-flash';

  available(): boolean {
    return !!this.endpoint;
  }

  async generate(opts: GenerateOptions): Promise<GenerateResult> {
    const payload = {
      system: opts.system ?? 'You are a helpful assistant.',
      prompt: opts.prompt,
      json: opts.json ?? false,
      max_tokens: opts.maxTokens ?? 1024,
      temperature: opts.temperature ?? 0.3,
      model: this.model,
      provider: 'gemini',
    };
    const started = Date.now();
    try {
      const { data } = await axios.post(this.endpoint, payload, { timeout: 45_000 });
      if (!data || typeof data.text !== 'string') {
        throw new Error(`Invalid response from Emergent AI: ${JSON.stringify(data).slice(0, 200)}`);
      }
      log.debug({ ms: Date.now() - started, chars: data.text.length }, 'emergent generate ok');
      return { text: data.text, provider: this.name, model: data.model ?? this.model };
    } catch (err) {
      const message = axios.isAxiosError(err)
        ? `${err.response?.status ?? ''} ${err.response?.data ? JSON.stringify(err.response.data).slice(0, 200) : err.message}`
        : (err as Error).message;
      log.warn({ err: message }, 'emergent generate failed');
      throw new Error(`emergent provider error: ${message}`);
    }
  }
}
