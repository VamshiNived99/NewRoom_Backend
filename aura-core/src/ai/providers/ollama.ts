import axios from 'axios';
import { env } from '../../config/env.js';
import type { AIProvider, GenerateOptions, GenerateResult } from '../types.js';

/**
 * Local Ollama provider. Requires OLLAMA_URL (e.g. http://localhost:11434) + OLLAMA_MODEL.
 */
export class OllamaProvider implements AIProvider {
  public readonly name = 'ollama';

  available(): boolean {
    return !!env.OLLAMA_URL;
  }

  async generate(opts: GenerateOptions): Promise<GenerateResult> {
    if (!this.available()) throw new Error('OLLAMA_URL not set');
    const url = `${env.OLLAMA_URL.replace(/\/+$/, '')}/api/generate`;
    const prompt = opts.system ? `${opts.system}\n\n${opts.prompt}` : opts.prompt;
    const body = {
      model: env.OLLAMA_MODEL,
      prompt,
      stream: false,
      format: opts.json ? 'json' : undefined,
      options: { temperature: opts.temperature ?? 0.3, num_predict: opts.maxTokens ?? 1024 },
    };
    const { data } = await axios.post(url, body, { timeout: 60_000 });
    const text: string = data?.response ?? '';
    if (!text) throw new Error('Empty Ollama response');
    return { text, provider: this.name, model: env.OLLAMA_MODEL };
  }
}
