import { z } from 'zod';

export interface GenerateOptions {
  system?: string;
  prompt: string;
  promptType?: string;
  json?: boolean;
  maxTokens?: number;
  temperature?: number;
}

export interface GenerateResult {
  text: string;
  provider: string;
  model?: string;
}

export interface AIProvider {
  readonly name: string;
  available(): boolean;
  generate(opts: GenerateOptions): Promise<GenerateResult>;
}

/**
 * Try to extract the first JSON object/array from a string.
 * LLMs often wrap JSON in code fences or add prose.
 */
export function extractJson<T>(raw: string): T | null {
  if (!raw) return null;
  const clean = raw.trim();
  // Strip code fences
  const noFence = clean.replace(/^```(?:json)?\n?/i, '').replace(/```\s*$/i, '').trim();
  const candidates: string[] = [noFence];
  const objMatch = noFence.match(/\{[\s\S]*\}/);
  if (objMatch) candidates.push(objMatch[0]);
  const arrMatch = noFence.match(/\[[\s\S]*\]/);
  if (arrMatch) candidates.push(arrMatch[0]);
  for (const c of candidates) {
    try {
      return JSON.parse(c) as T;
    } catch {
      /* try next */
    }
  }
  return null;
}

export const aiTaskSchema = z.enum([
  'summary',
  'translation',
  'category',
  'keywords',
  'importance',
  'district',
  'entities',
  'seo',
  'sentiment',
  'headline',
  'full',
]);
export type AITaskType = z.infer<typeof aiTaskSchema>;
