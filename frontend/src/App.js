import { useEffect, useMemo, useState } from "react";
import axios from "axios";
import "@/App.css";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Separator } from "@/components/ui/separator";
import { Toaster, toast } from "sonner";
import {
  Activity, Database, Cpu, RefreshCw, PlayCircle, FileCode2, Globe2, Newspaper,
  AlertTriangle, CheckCircle2, Radio, Languages, Sparkles, Layers, ExternalLink,
} from "lucide-react";

const BACKEND_URL = process.env.REACT_APP_BACKEND_URL;
const API = `${BACKEND_URL}/api`;

const AGENTS = [
  { name: "discovery", label: "Discovery", desc: "Fetch RSS feeds", icon: Radio, color: "text-emerald-600" },
  { name: "extraction", label: "Extraction", desc: "Readability + Cheerio", icon: FileCode2, color: "text-blue-600" },
  { name: "ai-processor", label: "AI Enrichment", desc: "Summary + tags + score", icon: Sparkles, color: "text-purple-600" },
  { name: "translator", label: "Translator", desc: "6 Indian languages", icon: Languages, color: "text-amber-700" },
  { name: "quality", label: "Quality Checker", desc: "Validate before publish", icon: CheckCircle2, color: "text-teal-600" },
  { name: "publisher", label: "Publisher", desc: "Mark as published", icon: Newspaper, color: "text-rose-600" },
  { name: "health", label: "Health", desc: "Probe DB & providers", icon: Activity, color: "text-green-600" },
  { name: "metrics", label: "Metrics", desc: "Refresh counters", icon: Database, color: "text-indigo-600" },
];

function StatDot({ ok, testId }) {
  return (
    <span
      data-testid={testId}
      className={`inline-block h-2.5 w-2.5 rounded-full ${ok ? "bg-emerald-500" : "bg-red-500"}`}
    />
  );
}

/**
 * /api/health.states can be either a legacy array of slugs
 * or the new object shape { enabled, allStates }. Render both.
 */
function formatStates(s) {
  if (Array.isArray(s)) return s.join(", ") || "—";
  if (s && typeof s === "object") {
    if (s.allStates) return "all (36)";
    if (Array.isArray(s.enabled)) return s.enabled.join(", ") || "—";
    return s.enabled || "—";
  }
  return "—";
}

function useHealth() {
  const [data, setData] = useState(null);
  const [error, setError] = useState(null);
  const [loading, setLoading] = useState(true);
  const refresh = async () => {
    try {
      const { data } = await axios.get(`${API}/health`, { timeout: 10000 });
      setData(data);
      setError(null);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => {
    refresh();
    const id = setInterval(refresh, 15_000);
    return () => clearInterval(id);
  }, []);
  return { data, error, loading, refresh };
}

function Header({ health, onRefresh }) {
  const ok = health?.status === "ok";
  return (
    <div className="border-b border-neutral-200 bg-white sticky top-0 z-30" data-testid="app-header">
      <div className="mx-auto max-w-7xl px-6 py-4 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="h-9 w-9 rounded-lg bg-neutral-900 text-white grid place-items-center font-black tracking-tight" data-testid="brand-logo">A</div>
          <div>
            <div className="text-lg font-semibold tracking-tight" data-testid="brand-title">Aura Core</div>
            <div className="text-xs text-neutral-500" data-testid="brand-subtitle">AI news backend · admin</div>
          </div>
        </div>
        <div className="flex items-center gap-3">
          <div className="flex items-center gap-2 text-sm text-neutral-600" data-testid="header-status">
            <StatDot ok={ok} testId="header-status-dot" />
            <span data-testid="header-status-text">{health ? (ok ? "All systems normal" : "Degraded") : "Loading…"}</span>
          </div>
          <Button variant="outline" size="sm" onClick={onRefresh} data-testid="refresh-btn">
            <RefreshCw className="h-4 w-4 mr-2" /> Refresh
          </Button>
          <a
            href={`${BACKEND_URL}/api/docs`}
            target="_blank"
            rel="noreferrer"
            data-testid="swagger-link"
            className="text-sm text-neutral-700 hover:text-neutral-900 underline underline-offset-4"
          >
            API docs
          </a>
        </div>
      </div>
    </div>
  );
}

function KpiCard({ label, value, sub, icon: Icon, testId }) {
  return (
    <Card data-testid={testId} className="border-neutral-200">
      <CardHeader className="pb-2">
        <div className="flex items-center justify-between">
          <CardDescription className="text-xs uppercase tracking-wide text-neutral-500">{label}</CardDescription>
          <Icon className="h-4 w-4 text-neutral-400" />
        </div>
      </CardHeader>
      <CardContent>
        <div className="text-3xl font-bold text-neutral-900 tabular-nums" data-testid={`${testId}-value`}>{value ?? "—"}</div>
        {sub && <div className="text-xs text-neutral-500 mt-1" data-testid={`${testId}-sub`}>{sub}</div>}
      </CardContent>
    </Card>
  );
}

function DatabaseSetupBanner({ health, onDbReady }) {
  const dbOk = health?.db?.ok;
  const setupUrl = "https://supabase.com/dashboard/project/nlufykkoeveiyflaifyx/sql/new";
  const [sql, setSql] = useState("");
  const [showSql, setShowSql] = useState(false);
  const [password, setPassword] = useState("");
  const [migrating, setMigrating] = useState(false);
  const loadSql = async () => {
    try {
      const res = await axios.get(`${BACKEND_URL}/internal/db/setup-sql`, { responseType: "text" });
      setSql(res.data);
      setShowSql(true);
      return res.data;
    } catch (e) {
      toast.error("Failed to load migration SQL");
      return "";
    }
  };
  const copySql = async () => {
    const s = sql || (await loadSql());
    try {
      await navigator.clipboard.writeText(s);
      toast.success("Migration SQL copied to clipboard");
    } catch {
      toast.error("Copy failed — select and copy manually");
    }
  };
  const autoMigrate = async () => {
    if (!password) { toast.error("Enter your Supabase DB password"); return; }
    const s = sql || (await loadSql());
    setMigrating(true);
    try {
      const { data } = await axios.post(`${BACKEND_URL}/internal/db/execute-sql`, { sql: s, db_password: password }, { timeout: 60000 });
      if (data?.ok) {
        toast.success("Database migration applied ✓");
        setPassword("");
        onDbReady?.();
      } else {
        toast.error(`Migration failed: ${data?.detail ?? data?.error ?? "unknown"}`);
      }
    } catch (e) {
      toast.error(`Migration error: ${e.response?.data?.detail ?? e.message}`);
    } finally {
      setMigrating(false);
    }
  };
  if (dbOk) return null;
  return (
    <Alert data-testid="db-setup-banner" className="border-amber-400 bg-amber-50 text-amber-900">
      <AlertTriangle className="h-4 w-4 !text-amber-700" />
      <AlertTitle className="font-semibold" data-testid="db-setup-title">Database not initialised</AlertTitle>
      <AlertDescription className="text-amber-900/90">
        Aura Core needs 12 tables in Supabase. Choose one setup path:
        <div className="mt-3 space-y-3">
          <div className="rounded-md border border-amber-300 bg-white/70 p-3">
            <div className="text-xs font-semibold uppercase tracking-wide text-amber-800 mb-2">Option 1 · One-click auto-migrate</div>
            <div className="text-sm text-amber-900/80 mb-2">Paste your Supabase DB password (Project Settings → Database → Connection string). Not stored anywhere.</div>
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="password"
                className="border border-amber-300 rounded-md px-3 py-1.5 text-sm w-64 bg-white focus:outline-none focus:ring-2 focus:ring-amber-400"
                placeholder="Supabase DB password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                data-testid="db-setup-password"
              />
              <Button size="sm" onClick={autoMigrate} disabled={migrating} data-testid="db-setup-migrate">
                {migrating ? "Migrating…" : "Auto-migrate"}
              </Button>
            </div>
          </div>
          <div className="rounded-md border border-amber-300 bg-white/70 p-3">
            <div className="text-xs font-semibold uppercase tracking-wide text-amber-800 mb-2">Option 2 · Manual (SQL editor)</div>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="secondary" onClick={loadSql} data-testid="db-setup-view">View SQL</Button>
              <Button size="sm" variant="secondary" onClick={copySql} data-testid="db-setup-copy">Copy SQL</Button>
              <a href={setupUrl} target="_blank" rel="noreferrer" data-testid="db-setup-open">
                <Button size="sm" variant="default">
                  Open Supabase SQL editor <ExternalLink className="h-3.5 w-3.5 ml-1.5" />
                </Button>
              </a>
            </div>
          </div>
        </div>
        {showSql && sql && (
          <div className="mt-3 rounded-md border border-amber-300 bg-white/70">
            <ScrollArea className="h-64 p-3">
              <pre className="text-xs font-mono text-neutral-800 whitespace-pre-wrap" data-testid="db-setup-sql">{sql}</pre>
            </ScrollArea>
          </div>
        )}
      </AlertDescription>
    </Alert>
  );
}

function ProvidersCard({ providers }) {
  return (
    <Card data-testid="providers-card">
      <CardHeader>
        <CardTitle className="text-base">AI Provider chain</CardTitle>
        <CardDescription>Fallback order for AI calls</CardDescription>
      </CardHeader>
      <CardContent>
        <div className="space-y-2" data-testid="providers-list">
          {(providers ?? []).map((p, i) => (
            <div key={p.name} className="flex items-center justify-between rounded-md border border-neutral-200 px-3 py-2" data-testid={`provider-${p.name}`}>
              <div className="flex items-center gap-3">
                <span className="text-xs font-mono text-neutral-400 w-4">{i + 1}</span>
                <span className="font-medium capitalize">{p.name}</span>
              </div>
              <Badge variant={p.available ? "default" : "secondary"} data-testid={`provider-${p.name}-status`}>
                {p.available ? "available" : "off"}
              </Badge>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

function SchedulerCard({ jobs, onRun }) {
  return (
    <Card data-testid="scheduler-card">
      <CardHeader>
        <CardTitle className="text-base">Scheduler</CardTitle>
        <CardDescription>Cron-driven pipeline stages</CardDescription>
      </CardHeader>
      <CardContent>
        <div className="space-y-2" data-testid="scheduler-jobs">
          {(jobs ?? []).map((j) => (
            <div key={j.name} className="flex items-center justify-between rounded-md border border-neutral-200 px-3 py-2" data-testid={`scheduler-${j.name}`}>
              <div>
                <div className="font-medium capitalize" data-testid={`scheduler-${j.name}-name`}>{j.name}</div>
                <div className="text-xs text-neutral-500 font-mono" data-testid={`scheduler-${j.name}-cron`}>{j.cron}</div>
              </div>
              <div className="flex items-center gap-2">
                {j.lastStatus && (
                  <Badge variant={j.lastStatus === "success" ? "default" : "destructive"} data-testid={`scheduler-${j.name}-status`}>
                    {j.lastStatus}
                  </Badge>
                )}
                <Button size="sm" variant="outline" onClick={() => onRun(j.name)} data-testid={`scheduler-${j.name}-run`}>
                  <PlayCircle className="h-4 w-4 mr-1.5" /> Run
                </Button>
              </div>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

function AgentsPanel({ onRun, onRunAll }) {
  const [busy, setBusy] = useState(false);
  const handleRunAll = async () => {
    setBusy(true);
    try { await onRunAll(); } finally { setBusy(false); }
  };
  return (
    <Card data-testid="agents-panel">
      <CardHeader className="flex flex-row items-start justify-between">
        <div>
          <CardTitle>Pipeline agents</CardTitle>
          <CardDescription>Discovery → Extraction → AI → Translation → Quality → Publisher</CardDescription>
        </div>
        <Button size="sm" onClick={handleRunAll} disabled={busy} data-testid="run-all-btn">
          <PlayCircle className="h-4 w-4 mr-1.5" /> {busy ? "Running…" : "Run full pipeline"}
        </Button>
      </CardHeader>
      <CardContent>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3" data-testid="agent-grid">
          {AGENTS.map((a) => (
            <div key={a.name} className="rounded-lg border border-neutral-200 p-4 hover:border-neutral-300 transition-colors" data-testid={`agent-card-${a.name}`}>
              <div className="flex items-start justify-between mb-3">
                <div className={`h-9 w-9 rounded-md bg-neutral-100 grid place-items-center ${a.color}`}>
                  <a.icon className="h-5 w-5" />
                </div>
                <Button size="sm" variant="ghost" onClick={() => onRun(a.name)} data-testid={`agent-run-${a.name}`}>
                  <PlayCircle className="h-4 w-4 mr-1" /> Run
                </Button>
              </div>
              <div className="font-medium">{a.label}</div>
              <div className="text-xs text-neutral-500 mt-1">{a.desc}</div>
            </div>
          ))}
        </div>
      </CardContent>
    </Card>
  );
}

function StatesPanel({ onRunState }) {
  const [states, setStates] = useState([]);
  const [busy, setBusy] = useState(null);
  const [loading, setLoading] = useState(true);
  const load = async () => {
    setLoading(true);
    try {
      const { data } = await axios.get(`${API}/states`);
      setStates(data.items ?? []);
    } catch { /* ignore */ } finally { setLoading(false); }
  };
  useEffect(() => { load(); }, []);
  const handleRun = async (state) => {
    setBusy(state);
    try { await onRunState(state); } finally { setBusy(null); }
  };
  return (
    <Card data-testid="states-panel">
      <CardHeader>
        <CardTitle>States &amp; UTs ({states.length})</CardTitle>
        <CardDescription>Trigger the full pipeline for a single state</CardDescription>
      </CardHeader>
      <CardContent>
        {loading ? (
          <div className="text-sm text-neutral-500">Loading…</div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-2 max-h-96 overflow-auto pr-1" data-testid="states-grid">
            {states
              .slice()
              .sort((a, b) => (b.priority ?? 0) - (a.priority ?? 0) || a.displayName.localeCompare(b.displayName))
              .map((s) => (
                <div key={s.state} className="flex items-center justify-between rounded-md border border-neutral-200 px-3 py-2" data-testid={`state-row-${s.state}`}>
                  <div className="min-w-0">
                    <div className="text-sm font-medium truncate">{s.displayName}</div>
                    <div className="text-[10px] text-neutral-500 uppercase tracking-wide">{s.language} · {s.feeds} feeds · {s.districts} districts</div>
                  </div>
                  <Button size="sm" variant="ghost" onClick={() => handleRun(s.state)} disabled={busy === s.state} data-testid={`state-run-${s.state}`}>
                    <PlayCircle className="h-4 w-4" />
                  </Button>
                </div>
              ))}
          </div>
        )}
      </CardContent>
    </Card>
  );
}

function ArticlesTab() {
  const [articles, setArticles] = useState([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState(null);
  const load = async () => {
    setLoading(true);
    try {
      const { data } = await axios.get(`${API}/articles?limit=25`);
      setArticles(data.items ?? []);
      setTotal(data.total ?? 0);
      setErr(null);
    } catch (e) {
      setErr(e.response?.data?.message ?? e.message);
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { load(); }, []);
  return (
    <Card data-testid="articles-tab">
      <CardHeader className="flex flex-row items-center justify-between">
        <div>
          <CardTitle>Published articles</CardTitle>
          <CardDescription data-testid="articles-total">Total: {total}</CardDescription>
        </div>
        <Button variant="outline" size="sm" onClick={load} data-testid="articles-refresh"><RefreshCw className="h-4 w-4" /></Button>
      </CardHeader>
      <CardContent>
        {err && <div className="text-sm text-red-600 mb-3" data-testid="articles-error">Error: {err}</div>}
        {loading ? (
          <div className="text-sm text-neutral-500" data-testid="articles-loading">Loading…</div>
        ) : articles.length === 0 ? (
          <div className="text-sm text-neutral-500" data-testid="articles-empty">No published articles yet. Run the pipeline agents to produce content.</div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Title</TableHead>
                <TableHead>Category</TableHead>
                <TableHead>State</TableHead>
                <TableHead>Score</TableHead>
                <TableHead>Published</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {articles.map((a) => (
                <TableRow key={a.id} data-testid={`article-row-${a.id}`}>
                  <TableCell className="max-w-md truncate font-medium">{a.title}</TableCell>
                  <TableCell><Badge variant="secondary">{a.category ?? "—"}</Badge></TableCell>
                  <TableCell className="text-xs">{a.state ?? "—"}</TableCell>
                  <TableCell className="tabular-nums">{a.importance_score ?? "—"}</TableCell>
                  <TableCell className="text-xs text-neutral-500">{a.published_at_platform?.slice(0, 16).replace("T", " ") ?? "—"}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

function RunsTab() {
  const [runs, setRuns] = useState([]);
  const [loading, setLoading] = useState(true);
  const load = async () => {
    setLoading(true);
    try {
      const { data } = await axios.get(`${API}/runs`);
      setRuns(data.items ?? []);
    } catch { /* ignore */ } finally { setLoading(false); }
  };
  useEffect(() => { load(); const id = setInterval(load, 20_000); return () => clearInterval(id); }, []);
  return (
    <Card data-testid="runs-tab">
      <CardHeader>
        <CardTitle>Agent runs (latest 50)</CardTitle>
        <CardDescription>Every execution is persisted</CardDescription>
      </CardHeader>
      <CardContent>
        {loading ? (
          <div className="text-sm text-neutral-500">Loading…</div>
        ) : runs.length === 0 ? (
          <div className="text-sm text-neutral-500" data-testid="runs-empty">No runs recorded (DB may still be initialising).</div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Agent</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Started</TableHead>
                <TableHead>Duration</TableHead>
                <TableHead>Ok/Fail</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {runs.map((r) => (
                <TableRow key={r.id} data-testid={`run-row-${r.id}`}>
                  <TableCell className="font-medium capitalize">{r.agent_name}</TableCell>
                  <TableCell>
                    <Badge variant={r.status === "success" ? "default" : r.status === "failed" ? "destructive" : "secondary"} data-testid={`run-status-${r.id}`}>
                      {r.status}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-xs text-neutral-500">{r.started_at?.slice(0, 19).replace("T", " ")}</TableCell>
                  <TableCell className="text-xs tabular-nums">{r.duration_ms ? `${r.duration_ms} ms` : "—"}</TableCell>
                  <TableCell className="text-xs tabular-nums">{r.items_success ?? 0}/{r.items_failed ?? 0}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

function SourcesTab() {
  const [items, setItems] = useState([]);
  const [loading, setLoading] = useState(true);
  const load = async () => {
    setLoading(true);
    try {
      const { data } = await axios.get(`${API}/sources`);
      setItems(data.items ?? []);
    } catch { /* ignore */ } finally { setLoading(false); }
  };
  useEffect(() => { load(); }, []);
  return (
    <Card data-testid="sources-tab">
      <CardHeader>
        <CardTitle>News sources</CardTitle>
        <CardDescription>Managed automatically from state config — sync on discovery run</CardDescription>
      </CardHeader>
      <CardContent>
        {loading ? (
          <div className="text-sm text-neutral-500">Loading…</div>
        ) : items.length === 0 ? (
          <div className="text-sm text-neutral-500" data-testid="sources-empty">No sources yet. Trigger the discovery agent to seed sources from state config.</div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>State</TableHead>
                <TableHead>Priority</TableHead>
                <TableHead>Active</TableHead>
                <TableHead>Failures</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.map((s) => (
                <TableRow key={s.id} data-testid={`source-row-${s.id}`}>
                  <TableCell className="font-medium max-w-sm truncate">{s.name}</TableCell>
                  <TableCell>{s.state}</TableCell>
                  <TableCell className="tabular-nums">{s.priority}</TableCell>
                  <TableCell><Badge variant={s.is_active ? "default" : "secondary"}>{s.is_active ? "yes" : "no"}</Badge></TableCell>
                  <TableCell className="tabular-nums">{s.failure_count ?? 0}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

function FeedHealthTab() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState(null);
  const [filter, setFilter] = useState("all");
  const load = async () => {
    setLoading(true);
    try {
      const res = await axios.get(`${API}/feeds`);
      setData(res.data);
    } catch { /* ignore */ } finally { setLoading(false); }
  };
  useEffect(() => { load(); const id = setInterval(load, 30_000); return () => clearInterval(id); }, []);
  const action = async (id, verb) => {
    setBusyId(id + verb);
    try {
      await axios.post(`${API}/feeds/${id}/${verb}`);
      toast.success(`${verb} ok`);
      await load();
    } catch (e) {
      toast.error(`${verb} failed: ${e.response?.data?.error ?? e.message}`);
    } finally { setBusyId(null); }
  };
  const items = (data?.items ?? []).filter((i) => filter === "all" || i.status === filter);
  const badgeVariant = (s) => ({ healthy: "default", temporary_failure: "secondary", blocked: "destructive", disabled: "outline", stale: "secondary" }[s] ?? "outline");
  return (
    <Card data-testid="feed-health-tab">
      <CardHeader className="flex flex-row items-center justify-between">
        <div>
          <CardTitle>Feed Health</CardTitle>
          <CardDescription data-testid="feed-health-summary">
            {data ? `${data.total} feeds · ${data.buckets.healthy} healthy · ${data.buckets.blocked} blocked · ${data.buckets.temporary_failure} temporary · ${data.buckets.disabled} disabled · ${data.buckets.stale} stale` : "Loading…"}
          </CardDescription>
        </div>
        <div className="flex items-center gap-2">
          {["all", "healthy", "temporary_failure", "blocked", "disabled", "stale"].map((f) => (
            <Button key={f} size="sm" variant={filter === f ? "default" : "outline"} onClick={() => setFilter(f)} data-testid={`feed-filter-${f}`}>
              {f.replace("_", " ")}
            </Button>
          ))}
          <Button size="sm" variant="outline" onClick={load} data-testid="feed-health-refresh"><RefreshCw className="h-4 w-4" /></Button>
        </div>
      </CardHeader>
      <CardContent>
        {loading ? (
          <div className="text-sm text-neutral-500">Loading…</div>
        ) : items.length === 0 ? (
          <div className="text-sm text-neutral-500" data-testid="feeds-empty">No feeds in "{filter}" state.</div>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Feed</TableHead>
                <TableHead>State</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>HTTP</TableHead>
                <TableHead>Avg ms</TableHead>
                <TableHead>Success 24h</TableHead>
                <TableHead>Last fetch</TableHead>
                <TableHead>Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {items.slice(0, 100).map((f) => (
                <TableRow key={f.id} data-testid={`feed-row-${f.id}`}>
                  <TableCell className="max-w-xs truncate font-medium">{f.name}</TableCell>
                  <TableCell className="text-xs">{f.state}</TableCell>
                  <TableCell>
                    <Badge variant={badgeVariant(f.status)} data-testid={`feed-status-${f.id}`}>{f.status.replace("_", " ")}</Badge>
                  </TableCell>
                  <TableCell className="tabular-nums text-xs">{f.last_http_status ?? "—"}</TableCell>
                  <TableCell className="tabular-nums text-xs">{f.avg_response_ms ?? "—"}</TableCell>
                  <TableCell className="tabular-nums text-xs">{f.success_rate_24h != null ? `${f.success_rate_24h}%` : "—"}</TableCell>
                  <TableCell className="text-xs text-neutral-500">{f.last_fetched_at?.slice(0, 16).replace("T", " ") ?? "—"}</TableCell>
                  <TableCell>
                    <div className="flex gap-1">
                      {f.blocked && (
                        <Button size="sm" variant="ghost" disabled={busyId === f.id + "unblock"} onClick={() => action(f.id, "unblock")} data-testid={`feed-unblock-${f.id}`}>
                          Unblock
                        </Button>
                      )}
                      {f.is_active ? (
                        <Button size="sm" variant="ghost" disabled={busyId === f.id + "disable"} onClick={() => action(f.id, "disable")} data-testid={`feed-disable-${f.id}`}>
                          Disable
                        </Button>
                      ) : (
                        <Button size="sm" variant="ghost" disabled={busyId === f.id + "enable"} onClick={() => action(f.id, "enable")} data-testid={`feed-enable-${f.id}`}>
                          Enable
                        </Button>
                      )}
                    </div>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
    </Card>
  );
}

export default function App() {
  const { data: health, refresh, loading } = useHealth();
  const [stats, setStats] = useState(null);

  const loadStats = async () => {
    try {
      const { data } = await axios.get(`${API}/stats`);
      setStats(data);
    } catch { /* ignore */ }
  };
  useEffect(() => { loadStats(); const id = setInterval(loadStats, 20_000); return () => clearInterval(id); }, []);

  const runAgent = async (name) => {
    toast.info(`Running ${name}…`);
    try {
      const { data } = await axios.post(`${API}/agents/run`, { agent: name });
      if (data.ok) {
        toast.success(`${name} completed: ${data.result?.itemsSuccess ?? 0} ok / ${data.result?.itemsFailed ?? 0} fail`);
      } else {
        toast.error(`${name} failed: ${data.error ?? "unknown"}`);
      }
      loadStats();
      refresh();
    } catch (e) {
      toast.error(`${name} error: ${e.response?.data?.message ?? e.message}`);
    }
  };

  const runAll = async () => {
    toast.info("Full pipeline started (all enabled states)…");
    try {
      const { data } = await axios.post(`${API}/agents/run-all`, {}, { timeout: 30_000 });
      if (data.started) {
        toast.success("Pipeline running in background — watch the Runs tab for progress");
      } else if (data.ok) {
        toast.success("Full pipeline completed");
      } else {
        toast.error(`Pipeline finished with errors — check Runs tab`);
      }
      loadStats(); refresh();
    } catch (e) {
      toast.error(`Pipeline error: ${e.response?.data?.message ?? e.message}`);
    }
  };

  const runForState = async (state) => {
    toast.info(`Pipeline started for ${state}…`);
    try {
      const { data } = await axios.post(`${API}/agents/run/${state}`, {}, { timeout: 30_000 });
      if (data.started) {
        toast.success(`${state}: running in background — watch the Runs tab`);
      } else if (data.ok) {
        const okCount = data.results?.filter((r) => r.ok).length ?? 0;
        toast.success(`${state}: ${okCount}/${data.results?.length ?? 0} stages ok`);
      } else {
        toast.error(`${state}: pipeline finished with errors`);
      }
      loadStats(); refresh();
    } catch (e) {
      toast.error(`${state} error: ${e.response?.data?.message ?? e.message}`);
    }
  };

  const runSchedulerJob = async (name) => {
    toast.info(`Scheduler: running ${name}…`);
    try {
      const { data } = await axios.post(`${API}/scheduler/run/${name}`);
      if (data.ok) toast.success(`Scheduler ${name} ok`);
      else toast.error(`Scheduler ${name}: ${data.error}`);
      refresh();
      loadStats();
    } catch (e) {
      toast.error(`Scheduler error: ${e.response?.data?.message ?? e.message}`);
    }
  };

  const kpis = useMemo(() => ({
    raw: stats?.raw ?? "—",
    processed: stats?.processed ?? "—",
    published: stats?.published ?? "—",
    aiCalls: stats?.metrics?.counters
      ? Object.entries(stats.metrics.counters).filter(([k]) => k.startsWith("ai.calls")).reduce((a, [, v]) => a + v, 0)
      : "—",
  }), [stats]);

  return (
    <div className="min-h-screen bg-neutral-50 text-neutral-900" data-testid="app-root">
      <Toaster position="top-right" richColors />
      <Header health={health} onRefresh={() => { refresh(); loadStats(); }} />
      <main className="mx-auto max-w-7xl px-6 py-6 space-y-6">
        <DatabaseSetupBanner health={health} onDbReady={() => { refresh(); loadStats(); }} />

        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4" data-testid="kpi-row">
          <KpiCard label="Raw articles" value={kpis.raw} sub="Discovered from RSS" icon={Radio} testId="kpi-raw" />
          <KpiCard label="Processed" value={kpis.processed} sub="Extracted + enriched" icon={Layers} testId="kpi-processed" />
          <KpiCard label="Published" value={kpis.published} sub="Live on platform" icon={Newspaper} testId="kpi-published" />
          <KpiCard label="AI calls" value={kpis.aiCalls} sub="Since boot" icon={Cpu} testId="kpi-ai-calls" />
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
          <div className="lg:col-span-2 space-y-4">
            <AgentsPanel onRun={runAgent} onRunAll={runAll} />
            <StatesPanel onRunState={runForState} />
          </div>
          <div className="space-y-4">
            <ProvidersCard providers={health?.providers} />
            <SchedulerCard jobs={health?.scheduler?.jobs} onRun={runSchedulerJob} />
          </div>
        </div>

        <Tabs defaultValue="articles" className="space-y-4" data-testid="tabs">
          <TabsList data-testid="tabs-list">
            <TabsTrigger value="articles" data-testid="tab-articles">Articles</TabsTrigger>
            <TabsTrigger value="runs" data-testid="tab-runs">Runs</TabsTrigger>
            <TabsTrigger value="feeds" data-testid="tab-feeds">Feed Health</TabsTrigger>
            <TabsTrigger value="sources" data-testid="tab-sources">Sources</TabsTrigger>
            <TabsTrigger value="system" data-testid="tab-system">System</TabsTrigger>
          </TabsList>
          <TabsContent value="articles"><ArticlesTab /></TabsContent>
          <TabsContent value="runs"><RunsTab /></TabsContent>
          <TabsContent value="feeds"><FeedHealthTab /></TabsContent>
          <TabsContent value="sources"><SourcesTab /></TabsContent>
          <TabsContent value="system">
            <Card data-testid="system-tab">
              <CardHeader>
                <CardTitle>System info</CardTitle>
                <CardDescription>Live health snapshot</CardDescription>
              </CardHeader>
              <CardContent>
                <div className="grid grid-cols-2 md:grid-cols-4 gap-4 text-sm" data-testid="system-info">
                  <div><div className="text-neutral-500 text-xs">Uptime</div><div className="font-medium">{health?.uptimeSec ?? "—"}s</div></div>
                  <div><div className="text-neutral-500 text-xs">Memory</div><div className="font-medium">{health?.memoryMB ?? "—"} MB</div></div>
                  <div><div className="text-neutral-500 text-xs">Version</div><div className="font-medium">{health?.version ?? "—"}</div></div>
                  <div><div className="text-neutral-500 text-xs">States</div><div className="font-medium">{formatStates(health?.states)}</div></div>
                </div>
                <Separator className="my-4" />
                <pre className="text-xs font-mono bg-neutral-100 rounded-md p-3 overflow-auto max-h-96" data-testid="system-json">
                  {JSON.stringify(health ?? {}, null, 2)}
                </pre>
              </CardContent>
            </Card>
          </TabsContent>
        </Tabs>

        <footer className="text-center text-xs text-neutral-500 py-6" data-testid="footer">
          Aura Core · Fastify + Supabase · <a className="underline" href={`${BACKEND_URL}/api/docs`} target="_blank" rel="noreferrer">OpenAPI docs</a>
        </footer>
      </main>
    </div>
  );
}
