import axios from 'axios';
import { env } from '../../config/env.js';
import type { AIProvider, GenerateOptions, GenerateResult } from '../types.js';

/**
 * OpenRouter provider - free models like google/gemini-2.0-flash-exp:free.
 * Compatible OpenAI-style chat completions API.
 */
export class OpenRouterProvider implements AIProvider {
  public readonly name = 'openrouter';
  private endpoint = 'https://openrouter.ai/api/v1/chat/completions';

  available(): boolean {
    return !!env.OPENROUTER_API_KEY;
  }

  async generate(opts: GenerateOptions): Promise<GenerateResult> {
    if (!this.available()) throw new Error('OPENROUTER_API_KEY not set');
    const messages: Array<{ role: string; content: string }> = [];
    if (opts.system) messages.push({ role: 'system', content: opts.system });
    messages.push({ role: 'user', content: opts.prompt });
    const body: Record<string, unknown> = {
      model: env.OPENROUTER_MODEL,
      messages,
      temperature: opts.temperature ?? 0.3,
      max_tokens: opts.maxTokens ?? 1024,
    };
    if (opts.json) body.response_format = { type: 'json_object' };
    const { data } = await axios.post(this.endpoint, body, {
      timeout: 45_000,
      headers: {
        Authorization: `Bearer ${env.OPENROUTER_API_KEY}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': 'https://aura.app',
        'X-Title': 'Aura Core',
      },
    });
    const text: string = data?.choices?.[0]?.message?.content ?? '';
    if (!text) throw new Error('Empty OpenRouter response');
    return { text, provider: this.name, model: env.OPENROUTER_MODEL };
  }
}
