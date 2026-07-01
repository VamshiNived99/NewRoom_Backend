import { supabase } from './client.js';

export interface FeedHealthRow {
  feed_id: string;
  ok: boolean;
  http_status?: number | null;
  error?: string | null;
  response_ms?: number | null;
  items_fetched?: number;
  items_inserted?: number;
}

export const feedHealthRepo = {
  async record(row: FeedHealthRow): Promise<void> {
    const { error } = await supabase.from('feed_health').insert(row);
    if (error) {
      // best-effort — never let feed_health logging break discovery
      // eslint-disable-next-line no-console
      console.warn('feed_health insert failed:', error.message);
    }
  },
  async recent(limit = 100) {
    const { data, error } = await supabase
      .from('feed_health')
      .select('*, news_sources(name, state)')
      .order('recorded_at', { ascending: false })
      .limit(limit);
    if (error) throw new Error(error.message);
    return data ?? [];
  },
  async statsBySource(): Promise<Record<string, { total: number; ok: number; avg_ms: number }>> {
    const { data, error } = await supabase
      .from('feed_health')
      .select('feed_id, ok, response_ms')
      .gte('recorded_at', new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString())
      .limit(5000);
    if (error) throw new Error(error.message);
    const acc: Record<string, { total: number; ok: number; sum_ms: number; count_ms: number }> = {};
    for (const row of (data ?? []) as Array<{ feed_id: string; ok: boolean; response_ms: number | null }>) {
      const k = row.feed_id;
      acc[k] ??= { total: 0, ok: 0, sum_ms: 0, count_ms: 0 };
      acc[k].total += 1;
      if (row.ok) acc[k].ok += 1;
      if (typeof row.response_ms === 'number') {
        acc[k].sum_ms += row.response_ms;
        acc[k].count_ms += 1;
      }
    }
    const out: Record<string, { total: number; ok: number; avg_ms: number }> = {};
    for (const [k, v] of Object.entries(acc)) {
      out[k] = { total: v.total, ok: v.ok, avg_ms: v.count_ms > 0 ? Math.round(v.sum_ms / v.count_ms) : 0 };
    }
    return out;
  },
};
