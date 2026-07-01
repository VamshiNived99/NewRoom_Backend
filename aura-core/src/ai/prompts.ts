import { aiManager } from './provider-manager.js';
import { extractJson } from './types.js';
import { childLogger } from '../logger/index.js';

const log = childLogger('ai:prompts');

const LANG_LABEL: Record<string, string> = {
  en: 'English',
  te: 'Telugu',
  hi: 'Hindi',
  ta: 'Tamil',
  kn: 'Kannada',
  ml: 'Malayalam',
};

const FULL_ENRICHMENT_SYSTEM = `You are an expert news editor for Aura, a regional Indian news app.
You output STRICT JSON only. No prose, no markdown fences. Keep summaries neutral and factual.`;

export interface FullEnrichment {
  summary_en: string;
  category: string;
  subcategory: string;
  keywords: string[];
  tags: string[];
  reading_time: number;
  importance_score: number;
  district: string | null;
  state: string | null;
  entities: Array<{ name: string; type: string }>;
  seo_title: string;
  seo_description: string;
  sentiment: 'positive' | 'neutral' | 'negative';
  headline: string;
  fact_confidence: number;
}

export async function enrichArticle(input: { title: string; content: string; hintState?: string; districts?: string[] }): Promise<FullEnrichment> {
  const districtHint = input.districts && input.districts.length > 0 ? `\nKnown districts for context: ${input.districts.slice(0, 40).join(', ')}` : '';
  const stateHint = input.hintState ? `\nLikely state: ${input.hintState}` : '';
  const prompt = `Analyse this news article and return a JSON object with the exact schema below.
${stateHint}${districtHint}

TITLE: ${input.title}

CONTENT:
${input.content.slice(0, 6000)}

Return JSON with exactly these keys:
{
  "summary_en": "3-4 sentence factual English summary (max 400 chars)",
  "category": "one of: politics, sports, business, technology, entertainment, health, education, crime, weather, general, national, international",
  "subcategory": "short specific subcategory",
  "keywords": ["8-12 lowercase single-word keywords"],
  "tags": ["3-6 short tags"],
  "reading_time": <integer minutes>,
  "importance_score": <1-10 integer>,
  "district": "district name from the list, or null",
  "state": "state name in lowercase (e.g. telangana), or null",
  "entities": [{"name": "person/org/place", "type": "person|org|location"}],
  "seo_title": "compelling headline max 60 chars",
  "seo_description": "meta description max 155 chars",
  "sentiment": "positive|neutral|negative",
  "headline": "improved concise headline max 80 chars",
  "fact_confidence": <0.0-1.0 float>
}`;

  const { text } = await aiManager.generate({
    system: FULL_ENRICHMENT_SYSTEM,
    prompt,
    promptType: 'full',
    json: true,
    maxTokens: 1200,
    temperature: 0.2,
  });
  const parsed = extractJson<FullEnrichment>(text);
  if (!parsed) {
    log.warn({ raw: text.slice(0, 200) }, 'enrichArticle: JSON parse failed, using fallback');
    return {
      summary_en: input.content.split(/(?<=[.!?])\s+/).slice(0, 3).join(' ').slice(0, 400),
      category: 'general',
      subcategory: 'news',
      keywords: [],
      tags: [],
      reading_time: Math.max(1, Math.round(input.content.split(/\s+/).length / 200)),
      importance_score: 5,
      district: null,
      state: input.hintState ?? null,
      entities: [],
      seo_title: input.title.slice(0, 60),
      seo_description: input.title.slice(0, 155),
      sentiment: 'neutral',
      headline: input.title,
      fact_confidence: 0.5,
    };
  }
  return parsed;
}

export async function translateSummary(input: { title: string; summary_en: string; targetLang: string }): Promise<{ title: string; summary: string }> {
  const label = LANG_LABEL[input.targetLang] ?? input.targetLang;
  if (input.targetLang === 'en') {
    return { title: input.title, summary: input.summary_en };
  }
  const prompt = `Translate the following English news content to ${label}. Preserve factual accuracy and proper nouns.
Return ONLY JSON: {"title": "...", "summary": "..."}

TITLE: ${input.title}
SUMMARY: ${input.summary_en}`;
  const { text } = await aiManager.generate({
    system: `You are a professional ${label} news translator. Output strict JSON only.`,
    prompt,
    promptType: 'translation',
    json: true,
    maxTokens: 600,
    temperature: 0.2,
  });
  const parsed = extractJson<{ title: string; summary: string }>(text);
  if (!parsed?.title || !parsed?.summary) {
    log.warn({ lang: input.targetLang }, 'translation parse failed, falling back to English');
    return { title: input.title, summary: input.summary_en };
  }
  return parsed;
}
