import { supabase } from './client.js';
import { childLogger } from '../logger/index.js';

const log = childLogger('repositories');

export interface NewsSource {
  id?: string;
  state: string;
  name: string;
  url: string;
  type: string;
  category?: string | null;
  language?: string | null;
  is_active?: boolean;
  priority?: number;
  last_fetched_at?: string | null;
  last_success_at?: string | null;
  failure_count?: number;
  blocked?: boolean;
  last_http_status?: number | null;
  last_error?: string | null;
  blocked_at?: string | null;
  avg_response_ms?: number | null;
  metadata?: Record<string, unknown>;
}

export interface RawArticle {
  id?: string;
  source_id?: string | null;
  state?: string | null;
  title: string;
  url: string;
  url_hash: string;
  description?: string | null;
  content_snippet?: string | null;
  author?: string | null;
  image_url?: string | null;
  published_at?: string | null;
  status?: string;
  language?: string | null;
  metadata?: Record<string, unknown>;
}

export interface ProcessedArticle {
  id?: string;
  raw_id?: string;
  title: string;
  slug?: string | null;
  content?: string | null;
  author?: string | null;
  published_at?: string | null;
  extracted_at?: string | null;
  image_url?: string | null;
  language?: string;
  summary_en?: string | null;
  category?: string | null;
  subcategory?: string | null;
  keywords?: string[] | null;
  tags?: string[] | null;
  reading_time?: number | null;
  importance_score?: number | null;
  district?: string | null;
  state?: string | null;
  entities?: unknown[];
  seo_title?: string | null;
  seo_description?: string | null;
  sentiment?: string | null;
  duplicate_similarity?: number | null;
  fact_confidence?: number | null;
  quality_score?: number | null;
  status?: string;
  rejection_reason?: string | null;
  published_at_platform?: string | null;
}

export const sourcesRepo = {
  async upsertMany(rows: NewsSource[]): Promise<number> {
    if (rows.length === 0) return 0;
    const { error, count } = await supabase
      .from('news_sources')
      .upsert(rows, { onConflict: 'state,url', count: 'exact', ignoreDuplicates: false });
    if (error) {
      log.error({ error }, 'sourcesRepo.upsertMany failed');
      throw new Error(error.message);
    }
    return count ?? rows.length;
  },
  async listActive(state?: string): Promise<NewsSource[]> {
    let q = supabase.from('news_sources').select('*').eq('is_active', true).order('priority', { ascending: false });
    if (state) q = q.eq('state', state);
    const { data, error } = await q;
    if (error) throw new Error(error.message);
    return (data ?? []) as NewsSource[];
  },
  async list(): Promise<NewsSource[]> {
    const { data, error } = await supabase.from('news_sources').select('*').order('priority', { ascending: false });
    if (error) throw new Error(error.message);
    return (data ?? []) as NewsSource[];
  },
  async create(row: NewsSource): Promise<NewsSource> {
    const { data, error } = await supabase.from('news_sources').insert(row).select().single();
    if (error) throw new Error(error.message);
    return data as NewsSource;
  },
  async update(id: string, patch: Partial<NewsSource>): Promise<NewsSource> {
    const { data, error } = await supabase.from('news_sources').update(patch).eq('id', id).select().single();
    if (error) throw new Error(error.message);
    return data as NewsSource;
  },
  async remove(id: string): Promise<void> {
    const { error } = await supabase.from('news_sources').delete().eq('id', id);
    if (error) throw new Error(error.message);
  },
  async markFetched(id: string, ok: boolean, httpStatus?: number, error?: string): Promise<void> {
    const now = new Date().toISOString();
    if (ok) {
      await supabase
        .from('news_sources')
        .update({
          last_fetched_at: now,
          last_success_at: now,
          failure_count: 0,
          last_http_status: httpStatus ?? 200,
          last_error: null,
          blocked: false,
          blocked_at: null,
        })
        .eq('id', id);
      return;
    }
    // Failure path: increment count and auto-block on permanent HTTP errors
    const failures = (await this.getFailureCount(id)) + 1;
    // Permanent-block criteria: 5+ consecutive failures OR any 403/451
    const permanent = httpStatus === 403 || httpStatus === 451 || failures >= 5;
    const patch: Partial<NewsSource> & { blocked_at?: string | null } = {
      last_fetched_at: now,
      failure_count: failures,
      last_http_status: httpStatus ?? null,
      last_error: (error ?? '').slice(0, 500),
    };
    if (permanent) {
      patch.blocked = true;
      patch.blocked_at = now;
    }
    await supabase.from('news_sources').update(patch).eq('id', id);
  },
  async unblock(id: string): Promise<void> {
    await supabase
      .from('news_sources')
      .update({ blocked: false, blocked_at: null, failure_count: 0, last_error: null })
      .eq('id', id);
  },
  async setActive(id: string, isActive: boolean): Promise<void> {
    await supabase.from('news_sources').update({ is_active: isActive }).eq('id', id);
  },
  /**
   * Returns sources ripe for a retry: unblocked, or blocked-more-than-24h-ago.
   */
  async listFetchable(state?: string): Promise<NewsSource[]> {
    const cutoff = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    let q = supabase.from('news_sources').select('*').eq('is_active', true).order('priority', { ascending: false });
    if (state) q = q.eq('state', state);
    // In Supabase: blocked=false OR (blocked=true AND blocked_at<cutoff)
    q = q.or(`blocked.is.false,and(blocked.eq.true,blocked_at.lt.${cutoff})`);
    const { data, error } = await q;
    if (error) throw new Error(error.message);
    return (data ?? []) as NewsSource[];
  },
  async getFailureCount(id: string): Promise<number> {
    const { data } = await supabase.from('news_sources').select('failure_count').eq('id', id).single();
    return (data?.failure_count as number) ?? 0;
  },
};

export const rawArticlesRepo = {
  async insertIfNew(rows: RawArticle[]): Promise<{ inserted: number; duplicates: number }> {
    if (rows.length === 0) return { inserted: 0, duplicates: 0 };
    // Upsert with ignoreDuplicates to skip existing url_hash
    const { data, error } = await supabase
      .from('raw_articles')
      .upsert(rows, { onConflict: 'url_hash', ignoreDuplicates: true })
      .select('id');
    if (error) {
      log.error({ error }, 'rawArticlesRepo.insertIfNew failed');
      throw new Error(error.message);
    }
    const inserted = data?.length ?? 0;
    return { inserted, duplicates: rows.length - inserted };
  },
  async listPending(limit = 25): Promise<RawArticle[]> {
    const { data, error } = await supabase
      .from('raw_articles')
      .select('*')
      .in('status', ['discovered', 'extracted'])
      .order('discovered_at', { ascending: true })
      .limit(limit);
    if (error) throw new Error(error.message);
    return (data ?? []) as RawArticle[];
  },
  async listByStatus(status: string, limit = 25): Promise<RawArticle[]> {
    const { data, error } = await supabase
      .from('raw_articles')
      .select('*')
      .eq('status', status)
      .order('discovered_at', { ascending: true })
      .limit(limit);
    if (error) throw new Error(error.message);
    return (data ?? []) as RawArticle[];
  },
  async updateStatus(id: string, status: string, metadata?: Record<string, unknown>): Promise<void> {
    const patch: Record<string, unknown> = { status };
    if (metadata) patch.metadata = metadata;
    const { error } = await supabase.from('raw_articles').update(patch).eq('id', id);
    if (error) throw new Error(error.message);
  },
  async count(): Promise<number> {
    const { count, error } = await supabase.from('raw_articles').select('*', { count: 'exact', head: true });
    if (error) throw new Error(error.message);
    return count ?? 0;
  },
};

export const processedRepo = {
  async create(row: ProcessedArticle): Promise<ProcessedArticle> {
    const { data, error } = await supabase.from('processed_articles').insert(row).select().single();
    if (error) throw new Error(error.message);
    return data as ProcessedArticle;
  },
  async update(id: string, patch: Partial<ProcessedArticle>): Promise<ProcessedArticle> {
    const { data, error } = await supabase.from('processed_articles').update(patch).eq('id', id).select().single();
    if (error) throw new Error(error.message);
    return data as ProcessedArticle;
  },
  async listPublished(opts: { limit?: number; offset?: number; state?: string; category?: string; language?: string } = {}) {
    const { limit = 20, offset = 0, state, category } = opts;
    let q = supabase
      .from('processed_articles')
      .select('*, translations(language,title,summary)', { count: 'exact' })
      .eq('status', 'published')
      .order('published_at_platform', { ascending: false })
      .range(offset, offset + limit - 1);
    if (state) q = q.eq('state', state);
    if (category) q = q.eq('category', category);
    const { data, error, count } = await q;
    if (error) throw new Error(error.message);
    return { data: data ?? [], total: count ?? 0 };
  },
  async findById(id: string) {
    const { data, error } = await supabase
      .from('processed_articles')
      .select('*, translations(language,title,summary)')
      .eq('id', id)
      .maybeSingle();
    if (error) throw new Error(error.message);
    return data;
  },
  async listByStatus(status: string, limit = 25): Promise<ProcessedArticle[]> {
    const { data, error } = await supabase
      .from('processed_articles')
      .select('*')
      .eq('status', status)
      .order('created_at', { ascending: true })
      .limit(limit);
    if (error) throw new Error(error.message);
    return (data ?? []) as ProcessedArticle[];
  },
  async recentTitles(limit = 200): Promise<Array<{ id: string; title: string }>> {
    const { data, error } = await supabase
      .from('processed_articles')
      .select('id, title')
      .order('created_at', { ascending: false })
      .limit(limit);
    if (error) throw new Error(error.message);
    return (data ?? []) as Array<{ id: string; title: string }>;
  },
  async count(status?: string): Promise<number> {
    let q = supabase.from('processed_articles').select('*', { count: 'exact', head: true });
    if (status) q = q.eq('status', status);
    const { count, error } = await q;
    if (error) throw new Error(error.message);
    return count ?? 0;
  },
};

export const translationsRepo = {
  async upsertMany(rows: Array<{ article_id: string; language: string; title: string; summary: string }>) {
    if (rows.length === 0) return 0;
    const { error, count } = await supabase
      .from('translations')
      .upsert(rows, { onConflict: 'article_id,language', count: 'exact' });
    if (error) throw new Error(error.message);
    return count ?? rows.length;
  },
};

export const agentRunsRepo = {
  async start(agent: string, metadata: Record<string, unknown> = {}): Promise<string> {
    const { data, error } = await supabase
      .from('agent_runs')
      .insert({ agent_name: agent, status: 'running', metadata })
      .select('id')
      .single();
    if (error) throw new Error(error.message);
    return data.id as string;
  },
  async finish(
    id: string,
    result: { status: 'success' | 'failed'; items_processed?: number; items_success?: number; items_failed?: number; error?: string; metadata?: Record<string, unknown> },
  ) {
    const completed = new Date();
    const { data: existing } = await supabase.from('agent_runs').select('started_at').eq('id', id).single();
    const startedAt = existing ? new Date(existing.started_at as string) : completed;
    const duration = completed.getTime() - startedAt.getTime();
    const { error } = await supabase
      .from('agent_runs')
      .update({
        status: result.status,
        completed_at: completed.toISOString(),
        duration_ms: duration,
        items_processed: result.items_processed ?? 0,
        items_success: result.items_success ?? 0,
        items_failed: result.items_failed ?? 0,
        error: result.error ?? null,
        metadata: result.metadata ?? {},
      })
      .eq('id', id);
    if (error) throw new Error(error.message);
  },
  async recent(limit = 25) {
    const { data, error } = await supabase
      .from('agent_runs')
      .select('*')
      .order('started_at', { ascending: false })
      .limit(limit);
    if (error) throw new Error(error.message);
    return data ?? [];
  },
};

export const aiLogsRepo = {
  async log(row: { provider: string; model?: string; prompt_type?: string; duration_ms?: number; status: string; error?: string; input_chars?: number; output_chars?: number }) {
    const { error } = await supabase.from('ai_logs').insert(row);
    if (error) log.warn({ error }, 'ai_logs insert failed');
  },
  async recent(limit = 50) {
    const { data, error } = await supabase.from('ai_logs').select('*').order('created_at', { ascending: false }).limit(limit);
    if (error) throw new Error(error.message);
    return data ?? [];
  },
  async usageByProvider() {
    const { data, error } = await supabase.from('ai_logs').select('provider, status').limit(5000);
    if (error) throw new Error(error.message);
    const summary: Record<string, { total: number; success: number; failed: number }> = {};
    for (const r of data ?? []) {
      const p = (r as { provider: string }).provider;
      summary[p] = summary[p] ?? { total: 0, success: 0, failed: 0 };
      summary[p].total += 1;
      if ((r as { status: string }).status === 'success') summary[p].success += 1;
      else summary[p].failed += 1;
    }
    return summary;
  },
};
