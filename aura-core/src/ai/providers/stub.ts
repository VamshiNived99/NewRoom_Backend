import type { AIProvider, GenerateOptions, GenerateResult } from '../types.js';

/**
 * Fallback provider that returns deterministic mock output so the pipeline
 * can run end-to-end without any external AI keys.
 * Used ONLY as last resort — real providers should always be preferred.
 */
export class StubProvider implements AIProvider {
  public readonly name = 'stub';

  available(): boolean {
    return true;
  }

  async generate(opts: GenerateOptions): Promise<GenerateResult> {
    if (opts.json) {
      return {
        text: JSON.stringify(this.mockJsonFor(opts.promptType ?? '', opts.prompt)),
        provider: this.name,
        model: 'stub',
      };
    }
    return { text: this.summarise(opts.prompt), provider: this.name, model: 'stub' };
  }

  private summarise(text: string): string {
    const sentences = text.replace(/\s+/g, ' ').split(/(?<=[.!?])\s+/).filter(Boolean);
    return sentences.slice(0, 3).join(' ').slice(0, 400);
  }

  private mockJsonFor(type: string, prompt: string): Record<string, unknown> {
    const t = type.toLowerCase();
    if (t.includes('full') || t === '') {
      return {
        summary_en: this.summarise(prompt),
        category: 'general',
        subcategory: 'news',
        keywords: this.extractKeywords(prompt),
        tags: this.extractKeywords(prompt).slice(0, 5),
        reading_time: Math.max(1, Math.round(prompt.split(/\s+/).length / 200)),
        importance_score: 5,
        district: null,
        state: 'telangana',
        entities: [],
        seo_title: this.summarise(prompt).slice(0, 60),
        seo_description: this.summarise(prompt).slice(0, 155),
        sentiment: 'neutral',
        headline: this.summarise(prompt).slice(0, 80),
        fact_confidence: 0.5,
      };
    }
    if (t === 'translation') {
      return { translation: this.summarise(prompt) };
    }
    return { result: this.summarise(prompt) };
  }

  private extractKeywords(text: string): string[] {
    const words = text.toLowerCase().split(/\W+/).filter((w) => w.length > 4);
    const counts = new Map<string, number>();
    for (const w of words) counts.set(w, (counts.get(w) ?? 0) + 1);
    return Array.from(counts.entries())
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([w]) => w);
  }
}
