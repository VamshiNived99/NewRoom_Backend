/**
 * In-memory metrics store. Optionally persisted to metrics table.
 */
class MetricsImpl {
  private counters = new Map<string, number>();
  private gauges = new Map<string, number>();
  private histograms = new Map<string, number[]>();

  incr(name: string, by = 1, tags?: Record<string, string>) {
    const key = this.key(name, tags);
    this.counters.set(key, (this.counters.get(key) ?? 0) + by);
  }

  gauge(name: string, value: number, tags?: Record<string, string>) {
    this.gauges.set(this.key(name, tags), value);
  }

  timing(name: string, ms: number, tags?: Record<string, string>) {
    const key = this.key(name, tags);
    const arr = this.histograms.get(key) ?? [];
    arr.push(ms);
    if (arr.length > 500) arr.shift();
    this.histograms.set(key, arr);
  }

  snapshot() {
    const histSummary: Record<string, { count: number; avg: number; p50: number; p95: number }> = {};
    for (const [k, arr] of this.histograms.entries()) {
      if (arr.length === 0) continue;
      const sorted = [...arr].sort((a, b) => a - b);
      const p = (q: number) => sorted[Math.min(Math.floor(q * sorted.length), sorted.length - 1)] ?? 0;
      histSummary[k] = {
        count: sorted.length,
        avg: sorted.reduce((a, b) => a + b, 0) / sorted.length,
        p50: p(0.5),
        p95: p(0.95),
      };
    }
    return {
      counters: Object.fromEntries(this.counters.entries()),
      gauges: Object.fromEntries(this.gauges.entries()),
      timings: histSummary,
    };
  }

  reset() {
    this.counters.clear();
    this.gauges.clear();
    this.histograms.clear();
  }

  private key(name: string, tags?: Record<string, string>): string {
    if (!tags) return name;
    const t = Object.entries(tags)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([k, v]) => `${k}=${v}`)
      .join(',');
    return `${name}{${t}}`;
  }
}

export const metrics = new MetricsImpl();
