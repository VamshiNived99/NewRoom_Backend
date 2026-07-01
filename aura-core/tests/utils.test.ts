import { describe, it, expect } from 'vitest';
import { normalizeUrl, isValidHttpUrl } from '../src/utils/url.js';
import { sha256, jaccardSimilarity, slugify } from '../src/utils/hash.js';
import { extractJson } from '../src/ai/types.js';

describe('url utils', () => {
  it('normalises tracking params and trailing slashes', () => {
    expect(normalizeUrl('https://example.com/foo/?utm_source=x&y=1')).toBe('https://example.com/foo?y=1');
  });
  it('validates http urls', () => {
    expect(isValidHttpUrl('https://a.com')).toBe(true);
    expect(isValidHttpUrl('ftp://a.com')).toBe(false);
    expect(isValidHttpUrl('not-a-url')).toBe(false);
  });
});

describe('hash utils', () => {
  it('sha256 stable', () => {
    expect(sha256('hello')).toBe(sha256('hello'));
    expect(sha256('hello')).not.toBe(sha256('world'));
  });
  it('slugify is safe', () => {
    expect(slugify('Hello, World! 2025')).toBe('hello-world-2025');
  });
  it('jaccard 0..1 range', () => {
    expect(jaccardSimilarity('the quick brown fox', 'the quick brown fox')).toBeGreaterThan(0.9);
    expect(jaccardSimilarity('completely different', 'apple banana carrot')).toBe(0);
  });
});

describe('ai json extractor', () => {
  it('parses fenced json', () => {
    const raw = '```json\n{"a": 1}\n```';
    expect(extractJson<{ a: number }>(raw)).toEqual({ a: 1 });
  });
  it('extracts json embedded in prose', () => {
    const raw = 'Sure. Here is the JSON: {"a": 2, "b": "x"} — thanks!';
    expect(extractJson<{ a: number; b: string }>(raw)).toEqual({ a: 2, b: 'x' });
  });
});
