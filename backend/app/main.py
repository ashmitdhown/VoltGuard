"""FastAPI server for VoltGuard with SSE live agent streaming & Scenario Lab."""

from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from fastapi import FastAPI, Header, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from app.agents.runner import get_session_manager
from app.config import get_settings
from app.db.scada_db import get_full_scada_snapshot, init_db, inject_scada_scenario
from app.eval.scenarios import EVAL_SCENARIOS, run_evaluation_suite
from app.rag.knowledge_base import get_knowledge_base


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db(reset=False)
    get_knowledge_base()
    yield


app = FastAPI(
    title="VoltGuard — Autonomous Microgrid Triage Commander",
    version="1.0.0",
    description="Multi-agent LangGraph + RAG + LP Power Optimizer powered by Groq openai/gpt-oss-120b.",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class StartIncidentRequest(BaseModel):
    user_input: str = Field(..., min_length=3)
    clarifications: dict[str, Any] = Field(default_factory=dict)
    simulate_weather_failure: bool = False
    force_initial_unconstrained_pass: bool = True
    scada_preset: str | None = None
    force_offline: bool | None = None


class ClarificationRequest(BaseModel):
    answers: dict[str, Any]


class HITLRequest(BaseModel):
    decision: str  # APPROVE | MODIFY | REJECT
    feedback: str = ""
    constraints: dict[str, Any] = Field(default_factory=dict)


class FaultRequest(BaseModel):
    fault_key: str


@app.get("/api/health")
def health_check() -> dict[str, Any]:
    settings = get_settings()
    active_key = (settings.llm_api_key or settings.groq_api_key or "").strip()
    has_env_key = bool(active_key and active_key != "your_groq_api_key_here")
    return {
        "status": "ok",
        "model": settings.llm_model,
        "has_env_groq_key": has_env_key,
        "use_offline_simulator": settings.use_offline_simulator,
        "kb_chunks": len(get_knowledge_base().chunks),
    }


@app.get("/api/scada")
def get_scada() -> dict[str, Any]:
    return get_full_scada_snapshot()


@app.post("/api/scada/inject/{scenario_key}")
def inject_scada(scenario_key: str) -> dict[str, Any]:
    return inject_scada_scenario(scenario_key)


@app.get("/api/kb/docs")
def list_kb_docs() -> dict[str, Any]:
    kb = get_knowledge_base()
    return {"documents": kb.list_documents(), "total_chunks": len(kb.chunks)}


@app.get("/api/kb/search")
def search_kb(q: str, top_k: int = 5) -> dict[str, Any]:
    kb = get_knowledge_base()
    return {"query": q, "results": kb.search(q, top_k=top_k)}


@app.post("/api/incidents")
def create_incident(
    req: StartIncidentRequest,
    x_api_key: str | None = Header(default=None),
    x_groq_api_key: str | None = Header(default=None),
    x_llm_model: str | None = Header(default=None),
    x_llm_base_url: str | None = Header(default=None),
) -> dict[str, Any]:
    mgr = get_session_manager()
    effective_key = x_api_key or x_groq_api_key
    return mgr.start_incident(
        user_input=req.user_input,
        clarifications=req.clarifications,
        simulate_weather_failure=req.simulate_weather_failure,
        force_initial_unconstrained_pass=req.force_initial_unconstrained_pass,
        scada_preset=req.scada_preset,
        runtime_api_key=effective_key,
        runtime_model=x_llm_model,
        runtime_base_url=x_llm_base_url,
        force_offline=req.force_offline,
    )


@app.get("/api/incidents/{incident_id}")
def get_incident(incident_id: str) -> dict[str, Any]:
    mgr = get_session_manager()
    state = mgr.get_state(incident_id)
    if not state:
        raise HTTPException(status_code=404, detail="Incident not found")
    return state


@app.get("/api/incidents/{incident_id}/stream")
async def stream_incident(incident_id: str) -> StreamingResponse:
    mgr = get_session_manager()
    return StreamingResponse(mgr.subscribe(incident_id), media_type="text/event-stream")


@app.post("/api/incidents/{incident_id}/clarify")
def clarify_incident(incident_id: str, req: ClarificationRequest) -> dict[str, Any]:
    mgr = get_session_manager()
    try:
        return mgr.submit_clarifications(incident_id, req.answers)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc))


@app.post("/api/incidents/{incident_id}/hitl")
def hitl_incident(incident_id: str, req: HITLRequest) -> dict[str, Any]:
    mgr = get_session_manager()
    try:
        return mgr.submit_hitl_decision(
            incident_id=incident_id,
            decision=req.decision,
            feedback=req.feedback,
            constraints=req.constraints,
        )
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc))


@app.post("/api/incidents/{incident_id}/fault")
def fault_incident(incident_id: str, req: FaultRequest) -> dict[str, Any]:
    mgr = get_session_manager()
    try:
        return mgr.inject_mid_run_fault(incident_id, req.fault_key)
    except KeyError as exc:
        raise HTTPException(status_code=404, detail=str(exc))


@app.get("/api/reports/{filename}")
def download_report(filename: str) -> FileResponse:
    settings = get_settings()
    reports_dir = settings.resolve_path(settings.reports_dir)
    safe_name = Path(filename).name
    target = reports_dir / safe_name
    if not target.exists():
        raise HTTPException(status_code=404, detail="Report not found")
    media = "application/pdf" if safe_name.endswith(".pdf") else "text/markdown"
    return FileResponse(path=str(target), filename=safe_name, media_type=media)


@app.get("/api/eval/scenarios")
def list_eval_scenarios() -> dict[str, Any]:
    return {"scenarios": EVAL_SCENARIOS}


@app.post("/api/eval/run")
def run_eval(force_offline: bool = True) -> dict[str, Any]:
    return run_evaluation_suite(force_offline=force_offline)


# Serve the built React frontend (frontend/dist) from this same origin, so the
# deployed app is a single service and the frontend's relative /api/* fetches
# keep working unmodified. Mounted last so it never shadows the /api routes
# above — Starlette matches routes in registration order. No-op locally when
# the frontend hasn't been built (dist/ absent): `npm run dev` + the Vite
# proxy keeps working for local development exactly as before.
_FRONTEND_DIST = Path(__file__).resolve().parent.parent.parent / "frontend" / "dist"
if _FRONTEND_DIST.exists():
    app.mount("/", StaticFiles(directory=str(_FRONTEND_DIST), html=True), name="frontend")
