"""
Aura Core - Python proxy + Emergent LLM bridge

This FastAPI server does three jobs:
1. Spawns the Node.js Fastify service (`aura-core`) as a subprocess on startup.
2. Reverse-proxies /api/* to that Node process on 127.0.0.1:3001 (so the
   existing supervisor + Kubernetes ingress continue to work unchanged).
3. Exposes /internal/ai/generate — an internal-only endpoint the Node process
   calls to run Gemini via the Emergent Universal LLM key
   (using the emergentintegrations library).
"""
from fastapi import FastAPI, Request, Response
from fastapi.responses import JSONResponse
from starlette.middleware.cors import CORSMiddleware
from dotenv import load_dotenv
from pathlib import Path
import os
import asyncio
import subprocess
import signal
import logging
import time
import httpx

from emergentintegrations.llm.chat import LlmChat, UserMessage

ROOT_DIR = Path(__file__).parent
load_dotenv(ROOT_DIR / ".env")

logging.basicConfig(level=logging.INFO, format="%(asctime)s - %(name)s - %(levelname)s - %(message)s")
log = logging.getLogger("aura.proxy")

NODE_PORT = int(os.environ.get("AURA_NODE_PORT", "3001"))
NODE_HOST = os.environ.get("AURA_NODE_HOST", "127.0.0.1")
NODE_UPSTREAM = f"http://{NODE_HOST}:{NODE_PORT}"
NODE_CWD = os.environ.get("AURA_NODE_CWD", "/app/aura-core")
EMERGENT_LLM_KEY = os.environ.get("EMERGENT_LLM_KEY", "")

app = FastAPI(title="Aura Core Proxy", version="0.1.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=os.environ.get("CORS_ORIGINS", "*").split(","),
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

_node_proc: subprocess.Popen | None = None
_client: httpx.AsyncClient | None = None


def _start_node() -> None:
    global _node_proc
    if _node_proc and _node_proc.poll() is None:
        return
    log.info("Starting Aura Core Node.js subprocess: %s", NODE_CWD)
    env = os.environ.copy()
    env.setdefault("PORT", str(NODE_PORT))
    env.setdefault("HOST", NODE_HOST)
    env.setdefault("EMERGENT_AI_URL", f"http://127.0.0.1:8001/internal/ai/generate")
    _node_proc = subprocess.Popen(
        ["/app/aura-core/node_modules/.bin/tsx", "src/index.ts"],
        cwd=NODE_CWD,
        env=env,
        stdout=subprocess.DEVNULL,  # logs go to pino stdout — captured by supervisor via parent
        stderr=subprocess.STDOUT,
        preexec_fn=os.setsid,
    )
    log.info("Node subprocess PID=%s", _node_proc.pid)


import atexit


def _stop_node() -> None:
    global _node_proc
    if _node_proc and _node_proc.poll() is None:
        log.info("Stopping Node subprocess PID=%s", _node_proc.pid)
        try:
            os.killpg(os.getpgid(_node_proc.pid), signal.SIGTERM)
            _node_proc.wait(timeout=10)
        except Exception:
            try:
                os.killpg(os.getpgid(_node_proc.pid), signal.SIGKILL)
            except Exception:
                pass
    _node_proc = None


atexit.register(_stop_node)


def _handle_signal(signum: int, _frame) -> None:  # noqa: ANN001
    log.info("Received signal %s, stopping Node subprocess", signum)
    _stop_node()
    # Re-raise default handler to actually exit
    signal.signal(signum, signal.SIG_DFL)
    os.kill(os.getpid(), signum)


for _sig in (signal.SIGTERM, signal.SIGINT, signal.SIGHUP):
    try:
        signal.signal(_sig, _handle_signal)
    except Exception:
        pass


async def _wait_for_node(max_wait_s: float = 15.0) -> bool:
    deadline = time.time() + max_wait_s
    while time.time() < deadline:
        try:
            assert _client is not None
            r = await _client.get(f"{NODE_UPSTREAM}/api/health", timeout=1.5)
            if r.status_code < 500:
                return True
        except Exception:
            await asyncio.sleep(0.5)
    return False


@app.on_event("startup")
async def on_startup() -> None:
    global _client
    _client = httpx.AsyncClient(timeout=60.0, follow_redirects=False)
    _start_node()
    ok = await _wait_for_node()
    if ok:
        log.info("Node upstream is ready at %s", NODE_UPSTREAM)
    else:
        log.warning("Node upstream did not become ready in time; proxying anyway")


@app.on_event("shutdown")
async def on_shutdown() -> None:
    global _client
    if _client is not None:
        await _client.aclose()
    _stop_node()


# ---------------------------------------------------------------------------
# Internal AI bridge (used by Node.js AI Provider Manager -> 'emergent' provider)
# ---------------------------------------------------------------------------

@app.post("/internal/ai/generate")
async def internal_ai_generate(payload: dict) -> JSONResponse:
    """Bridge Node → Emergent Universal LLM key (Gemini by default)."""
    if not EMERGENT_LLM_KEY:
        return JSONResponse(status_code=503, content={"error": "EMERGENT_LLM_KEY_not_set"})
    system = str(payload.get("system") or "You are a helpful assistant.")
    prompt = str(payload.get("prompt") or "")
    if not prompt:
        return JSONResponse(status_code=400, content={"error": "prompt_required"})
    want_json = bool(payload.get("json", False))
    provider = str(payload.get("provider") or "gemini")
    model = str(payload.get("model") or "gemini-2.5-flash")
    session_id = f"aura-{int(time.time() * 1000)}"

    system_msg = system + ("\n\nRespond with STRICT JSON only. No prose, no markdown fences." if want_json else "")

    try:
        chat = LlmChat(
            api_key=EMERGENT_LLM_KEY,
            session_id=session_id,
            system_message=system_msg,
        ).with_model(provider, model)
        text = await chat.send_message(UserMessage(text=prompt))
        if isinstance(text, dict):
            text = text.get("content") or text.get("text") or str(text)
        return JSONResponse({"text": str(text), "model": model, "provider": provider})
    except Exception as e:  # noqa: BLE001
        log.exception("Emergent AI call failed")
        return JSONResponse(status_code=502, content={"error": "emergent_ai_error", "detail": str(e)})


@app.get("/internal/health")
async def internal_health() -> dict:
    up = _node_proc is not None and _node_proc.poll() is None
    return {
        "node_running": up,
        "node_pid": _node_proc.pid if _node_proc else None,
        "emergent_key_set": bool(EMERGENT_LLM_KEY),
    }


@app.get("/internal/db/setup-sql")
async def db_setup_sql() -> Response:
    """Returns the initial migration SQL for the operator to paste into
    Supabase SQL editor (https://supabase.com/dashboard/project/_/sql)."""
    sql_path = Path("/app/aura-core/src/database/migrations/001_init.sql")
    if not sql_path.exists():
        return JSONResponse(status_code=500, content={"error": "migration_missing"})
    return Response(content=sql_path.read_text(), media_type="text/plain")


@app.post("/internal/db/execute-sql")
async def db_execute_sql(payload: dict) -> JSONResponse:
    """Attempts to execute raw SQL against Supabase Postgres.
    Accepts either DATABASE_URL from env, or {db_password: "..."} in payload
    (constructed from SUPABASE_URL project ref)."""
    sql = str(payload.get("sql") or "").strip()
    if not sql:
        return JSONResponse(status_code=400, content={"error": "sql_required"})

    db_url = os.environ.get("DATABASE_URL") or ""
    db_password = payload.get("db_password")
    if not db_url and db_password:
        from urllib.parse import quote as _urlquote
        supa = os.environ.get("SUPABASE_URL", "")
        m = supa.replace("https://", "").split(".")
        if len(m) >= 3:
            project_ref = m[0]
            pw = _urlquote(str(db_password), safe="")
            region_hint = payload.get("region") or os.environ.get("SUPABASE_REGION")
            regions = [region_hint] if region_hint else []
            regions.extend([
                "aws-1-ap-southeast-1", "aws-0-ap-south-1", "aws-1-ap-south-1",
                "aws-0-ap-southeast-1", "aws-0-us-east-1", "aws-1-us-east-1",
                "aws-0-eu-central-1", "aws-0-eu-west-1", "aws-0-us-west-2",
                "aws-0-ap-northeast-1", "aws-0-ap-northeast-2",
            ])
            # Deduplicate while preserving order
            seen = set(); ordered = []
            for r in regions:
                if r and r not in seen:
                    seen.add(r); ordered.append(r)
            # Try each; first successful connection wins.
            import psycopg  # local import
            for r in ordered:
                candidate = f"postgresql://postgres.{project_ref}:{pw}@{r}.pooler.supabase.com:6543/postgres?sslmode=require&connect_timeout=6"
                try:
                    with psycopg.connect(candidate) as c:
                        with c.cursor() as cur:
                            cur.execute("select 1")
                    db_url = candidate
                    log.info("Resolved Supabase pooler region: %s", r)
                    break
                except Exception:
                    continue
    if not db_url:
        return JSONResponse(status_code=503, content={
            "error": "no_database_url",
            "hint": "Provide {db_password} in body, or set DATABASE_URL in backend/.env. "
                    "Alternatively paste the SQL from GET /internal/db/setup-sql into the Supabase SQL editor.",
        })
    try:
        import psycopg
        with psycopg.connect(db_url, autocommit=True, connect_timeout=15) as conn:
            with conn.cursor() as cur:
                cur.execute(sql)
        return JSONResponse({"ok": True})
    except Exception as e:  # noqa: BLE001
        log.exception("execute-sql failed")
        return JSONResponse(status_code=500, content={"error": "execute_failed", "detail": str(e)})


# ---------------------------------------------------------------------------
# Reverse proxy: /api/* -> node
# ---------------------------------------------------------------------------

@app.api_route("/api/{path:path}", methods=["GET", "POST", "PUT", "DELETE", "PATCH", "OPTIONS"])
async def proxy_api(path: str, request: Request) -> Response:
    assert _client is not None
    target = f"{NODE_UPSTREAM}/api/{path}"
    body = await request.body()
    # Strip hop-by-hop headers
    headers = {k: v for k, v in request.headers.items() if k.lower() not in {"host", "content-length", "connection", "accept-encoding"}}
    # Long timeout for pipeline runs (discovery + extraction of dozens of feeds)
    is_long = path.startswith("agents/run")
    timeout = 600.0 if is_long else 60.0
    try:
        r = await _client.request(
            request.method,
            target,
            params=dict(request.query_params),
            content=body if body else None,
            headers=headers,
            timeout=timeout,
        )
    except httpx.ConnectError:
        return JSONResponse(status_code=503, content={"error": "node_upstream_unavailable"})
    except httpx.RequestError as e:
        return JSONResponse(status_code=502, content={"error": "proxy_error", "detail": str(e)})

    resp_headers = {k: v for k, v in r.headers.items() if k.lower() not in {"content-length", "content-encoding", "transfer-encoding", "connection"}}
    return Response(content=r.content, status_code=r.status_code, headers=resp_headers, media_type=r.headers.get("content-type"))


@app.get("/")
async def root() -> dict:
    return {"service": "aura-core-proxy", "status": "ok", "upstream": NODE_UPSTREAM}
