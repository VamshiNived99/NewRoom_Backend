import axios from 'axios';
import { env } from '../../config/env.js';
import type { AIProvider, GenerateOptions, GenerateResult } from '../types.js';

/**
 * Direct Google Gemini API provider. Only available if GEMINI_API_KEY is set.
 * Uses the v1beta REST endpoint (no SDK, no dependency lock-in).
 */
export class GeminiProvider implements AIProvider {
  public readonly name = 'gemini';
  private model = 'gemini-2.5-flash';
  private endpoint = 'https://generativelanguage.googleapis.com/v1beta/models';

  available(): boolean {
    return !!env.GEMINI_API_KEY;
  }

  async generate(opts: GenerateOptions): Promise<GenerateResult> {
    if (!this.available()) throw new Error('GEMINI_API_KEY not set');
    const url = `${this.endpoint}/${this.model}:generateContent?key=${env.GEMINI_API_KEY}`;
    const body = {
      contents: [{ role: 'user', parts: [{ text: opts.prompt }] }],
      systemInstruction: opts.system ? { parts: [{ text: opts.system }] } : undefined,
      generationConfig: {
        temperature: opts.temperature ?? 0.3,
        maxOutputTokens: opts.maxTokens ?? 1024,
        responseMimeType: opts.json ? 'application/json' : 'text/plain',
      },
    };
    const { data } = await axios.post(url, body, { timeout: 45_000 });
    const text =
      data?.candidates?.[0]?.content?.parts?.map((p: { text?: string }) => p.text ?? '').join('') ?? '';
    if (!text) throw new Error('Empty Gemini response');
    return { text, provider: this.name, model: this.model };
  }
}
