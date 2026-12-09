# VoltGuard

VoltGuard is a multi-agent microgrid dispatch and load-triage application for community power systems experiencing upstream feeder faults, extreme heatwaves, or generation outages. Instead of generating free-form advice, it coordinates four specialized software agents over a shared state graph, solves a multi-period Linear Program against live substation telemetry, audits every dispatch schedule against indexed operating manuals, and pauses for explicit operator authorization before writing breaker changes.

For installation, API key configuration, local startup, and demo reproduction steps, see [SETUP.md](SETUP.md).

**Live deployment:** https://voltguard-96uj.onrender.com/
**Source code:** https://github.com/ashmitdhown/VoltGuard

> Note: the live deployment runs on Render's free tier, so it spins down after ~15 minutes of inactivity. The first request after idle can take 30–60 seconds to wake the service.

---

## Problem Scope

During grid disturbances, a community microgrid operator must balance available supply (tie transformer import, rooftop solar PV, battery energy storage, backup diesel, and electric-bus Vehicle-to-Grid export) against seven prioritized load feeders serving a hospital clinic, vaccine cold storage, municipal water pumps, emergency dispatch, senior residential housing, an EV depot, and commercial retail.

A single-turn chatbot or linear prompt pipeline breaks down on this problem for three reasons:
1. **Hard physical coupling:** Equipment ratings change dynamically with ambient temperature (for example, Transformer `T2` derates from `650 kW` at `<= 30°C` to `520 kW` at `40–44°C`), and battery dispatch across hours is coupled by state-of-charge reserves.
2. **External uncertainty:** Weather and irradiance APIs time out, and SCADA bus meters occasionally disagree with downstream smart meters.
3. **Irreversible operational risk:** Shedding a residential feeder or discharging transit fleet batteries requires auditable regulatory citations and explicit human sign-off.

---

## Implemented Capabilities

### 1. Requirement Understanding & Clarification (`intake_analyzer_node`)
Located in `backend/app/agents/graph.py`. Natural-language incident reports are parsed through deterministic pattern extraction combined with structured JSON extraction from the LLM. When critical operating parameters are missing—such as target stabilization duration, whether Residential Block C (`FEEDER-C1`) must stay protected in eco-cooling mode, or whether EV depot V2G export is permitted—the graph halts in `CLARIFICATION_REQUIRED` and surfaces targeted follow-up options to the operator before planning begins.

### 2. Hybrid Retrieval-Augmented Generation (`HybridKnowledgeBase`)
Located in `backend/app/rag/knowledge_base.py`. Five municipal and engineering Standard Operating Procedures (`backend/data/kb/SOP-01` through `SOP-05`) are parsed at section granularity into 19 indexed chunks. Retrieval combines:
- **BM25 (`BM25Okapi`)** lexical scoring (`0.52` weight) to preserve exact equipment tags (`T2`, `BESS-1`, `DG-1`, `FEEDER-C1`) and section numbers.
- **Bigram TF-IDF cosine similarity** (`0.48` weight) for policy phrasing.

Every compliance decision cites exact section identifiers (such as `[SOP-02 §2.1]` or `[SOP-05 §1.2]`), and the **SOP Regulations** page exposes both fusion scores and source passages for inspection.

### 3. Four-Agent Collaboration Architecture
Implemented as a stateful LangGraph `StateGraph` (`backend/app/agents/graph.py`) rather than a fixed chain:
- **Commander (`commander_planner_node`):** Decomposes the incident into a 7-node dependency DAG (`T1`–`T7`), tracks execution status, and inserts adaptation tasks (`T4-R*`, `T5-R*`) when compliance vetoes a plan, a tool fails, or an operator alters constraints.
- **Grid Engineer (`grid_engineer_node`):** Queries live SCADA state, retrieves weather/solar forecasts (switching to a conservative `-35%` PV baseline on API error), and solves the hourly dispatch optimization problem.
- **Compliance Auditor (`compliance_auditor_node`):** Runs targeted RAG queries over the SOP corpus, checks every hourly slot against thermal limits, Tier-1 SLAs, heatwave protection rules, and diesel fuel reserves, and issues either `APPROVED` or a structured `VETOED` verdict that routes execution back to the Commander.
- **Field Dispatch (`field_dispatch_node`):** Executes only after human approval; commits breaker states and asset dispatches to SQLite, drafts facility notices, and exports Switching Order documents.

### 4. Functional Tool Integrations (`backend/app/tools/`)
When running with a live LLM, the Grid Engineer and Compliance Auditor use LangChain `bind_tools()` (`VoltGuardLLM.run_tool_calling_loop` in `backend/app/agents/llm_client.py`) to dynamically select tools and query arguments, coupled with quantitative constraint verification:
- **SCADA Database Tools (`scada_tools.py`, `db/scada_db.py`):** Reads and updates feeder breaker states (`CLOSED`, `ECO_THROTTLED`, `OPEN_SHED`, `V2G_EXPORT`), asset telemetry, and an immutable audit log in SQLite. Automatically detects `>10%` bus-vs-smart-meter discrepancies (`SOP-05 §2.1`).
- **Weather & Solar Forecast Tool (`weather_tool.py`):** Produces hourly ambient temperature and PV generation profiles, supports injectable HTTP 504 timeout simulation, and provides `compute_conservative_pv_fallback` (`SOP-05 §1.2`).
- **Multi-Period Power Dispatch Optimizer (`power_optimizer.py`):** Formulates and solves a Linear Program via `scipy.optimize.linprog` (HiGHS solver) across hourly slots subject to temperature-derated transformer limits, BESS inverter limits, minimum SoC floors (`15%` / `10%`), diesel fuel reserves (`20%`), diesel runtime/nighttime caps, V2G energy budgets (`350 kWh`), and tiered unserved-load penalties.
- **Document Exporter (`doc_generator.py`):** Generates downloadable Switching Order PDFs (`fpdf2`) and Markdown audit logs in `backend/reports/`.

### 5. Non-Linear Planning & Dynamic Adaptation
The Commander maintains an explicit `task_dag` list in shared state (`backend/app/agents/state.py`). When an initial nominal dispatch (`650 kW` T2 cap) triggers a `41°C` thermal violation (`520 kW` limit per `SOP-02 §2.1`), the Compliance Auditor vetoes `T5`, and the conditional edge `route_after_audit` loops back to `commander_planner`. The Commander marks prior downstream tasks as `replanned`, activates `apply_thermal_derating` and `allow_v2g`, and appends `T4-R1` and `T5-R1` into the DAG. Mid-run faults (`BESS2_FAULT`, `WEATHER_TIMEOUT`, `METER_CONFLICT`, `LOW_DIESEL`) trigger the same dynamic replanning loop.

### 6. Human-in-the-Loop Governance (`hitl_gate_node`)
Execution suspends natively at `hitl_gate_node` via LangGraph `interrupt()` backed by `MemorySaver` before any physical switching command touches SQLite. The operator reviews affected feeders, compliance advisories, and the hourly power balance, then submits:
- **Approve:** Resumes execution into `field_dispatch_node`.
- **Modify:** Passes updated constraints (such as disabling V2G or allowing Block C curtailment) or free-text directives back to `commander_planner` for a fresh optimization pass.
- **Reject:** Halts execution and returns to replanning with operator feedback.

### 7. Five-Scenario Evaluation Harness (`backend/app/eval/`)
Automated scenarios in `backend/app/eval/scenarios.py` verify:
1. `S1_INCOMPLETE_INFO` — underspecified input triggers clarification Q&A.
2. `S2_THERMAL_VETO_REPLAN` — `41°C` thermal overload triggers Compliance veto and V2G replanning.
3. `S3_WEATHER_API_FAILURE` — simulated HTTP 504 triggers `SOP-05 §1.2` conservative P10 PV fallback.
4. `S4_SENSOR_CONFLICT_HITL_MODIFY` — `>10%` meter discrepancy scaling plus mid-gate operator constraint reversal.
5. `S5_MID_RUN_BESS2_FAULT` — `BESS-2` inverter trip injected at the HITL gate forces DAG rewiring around the failed unit.

---

## Technology Stack

| Layer | Technology | Role |
| :--- | :--- | :--- |
| **Orchestration** | LangGraph (`StateGraph`, `MemorySaver`, `interrupt`) | Multi-agent routing, dynamic replanning cycles, HITL pause/resume |
| **LLM Inference** | Groq Cloud `openai/gpt-oss-120b` via `langchain-groq` (default) | Intake parsing, planning summaries, engineering logs, audit verdicts, advisories |
| **Custom Model Support** | `httpx` OpenAI-compatible client + runtime headers | Optional override for any Groq model, OpenAI, OpenRouter, or local vLLM/Ollama |
| **RAG Pipeline** | `rank-bm25` + `scikit-learn` TF-IDF (`TfidfVectorizer`) | Hybrid lexical + vector section retrieval with score fusion |
| **Mathematical Solver** | `scipy.optimize.linprog` (HiGHS) + `numpy` | Multi-period microgrid dispatch LP under physical & policy constraints |
| **Backend & Storage** | FastAPI, Uvicorn, Pydantic v2, SQLite | REST + SSE endpoints, persistent SCADA feeder/asset/audit tables |
| **Document Export** | `fpdf2` | Switching Order PDFs and Technical Report PDF generation |
| **Frontend UI** | React 18, Vite, Lucide Icons, custom SVG charts/schematics | 5-page Operations Console, interactive DAG, single-line bus schematic, Evaluation UI |

---

## System Workflow

```text
Operator Prompt
      │
      ▼
[1. Intake Analyzer] ──(missing horizon / Block C / V2G)──► [Clarification Pause]
      │                                                               │
      │ (parameters complete) ◄───────────────────────────────────────┘
      ▼
[2. Commander Planner] ◄───────────────────────┐
      │ (builds/adapts task_dag)               │
      ▼                                        │ (VETOED / INFEASIBLE / HITL MODIFY)
[3. Grid Engineer]                             │
      │  ├─ query_scada_telemetry (SQLite)     │
      │  ├─ weather_solar_forecast (+P10)      │
      │  └─ power_dispatch_optimizer (HiGHS)   │
      ▼                                        │
[4. Compliance Auditor] ───────────────────────┘
      │  └─ Hybrid RAG search (SOP-01..SOP-05)
      │
      │ (APPROVED)
      ▼
[5. HITL Authorization Gate] ── LangGraph interrupt() ──► Operator Approve / Modify / Reject
      │ (APPROVE)
      ▼
[6. Field Dispatch]
      ├─ execute_switching_order (SQLite commit)
      └─ generate_switching_order_pdf (.pdf + .md)
```

---

## Repository Structure

```text
LLM-Project/
├── README.md                              # System architecture, capabilities, and workflow
├── SETUP.md                               # Environment setup, local run, and demo guide
├── .gitignore
├── backend/
│   ├── .env.example                       # Environment template (no secrets)
│   ├── pyproject.toml                     # Pytest configuration
│   ├── requirements.txt
│   ├── app/
│   │   ├── config.py                      # Settings and model configuration
│   │   ├── main.py                        # FastAPI application and SSE endpoints
│   │   ├── agents/
│   │   │   ├── state.py                   # TypedDict state, TaskNode, AgentMessage, ToolTrace
│   │   │   ├── llm_client.py              # Groq default + OpenAI-compatible client
│   │   │   ├── graph.py                   # 6-node LangGraph multi-agent workflow
│   │   │   └── runner.py                  # IncidentSessionManager & state sanitization
│   │   ├── db/
│   │   │   └── scada_db.py                # SQLite schema, seed state, fault injection, commits
│   │   ├── rag/
│   │   │   └── knowledge_base.py          # Hybrid BM25 + TF-IDF section retriever
│   │   ├── tools/
│   │   │   ├── scada_tools.py             # SCADA diagnostics & execution tools
│   │   │   ├── weather_tool.py            # Forecast API & SOP-05 P10 fallback
│   │   │   ├── power_optimizer.py         # SciPy HiGHS multi-period LP solver
│   │   │   └── doc_generator.py           # Switching Order PDF & Markdown generator
│   │   └── eval/
│   │       ├── scenarios.py               # 5-scenario evaluation suite
│   │       └── generate_technical_report.py
│   ├── data/kb/                           # SOP-01 .. SOP-05 markdown corpus
│   ├── reports/                           # Generated Switching Orders & Technical Report PDF
│   └── tests/
│       └── test_voltguard.py              # Automated pytest verification suite
└── frontend/
    ├── index.html
    ├── package.json
    ├── vite.config.js                     # Proxies /api to FastAPI :8000
    └── src/
        ├── App.jsx                        # Main 5-page console & state controller
        ├── index.css                      # Industrial light workbench stylesheet
        └── components/
            ├── PhasePipeline.jsx          # 6-stage stepper & active fault alerts
            ├── TaskDagPanel.jsx           # Interactive SVG dependency graph & table
            ├── PowerChart.jsx             # Stacked dispatch chart & BESS SoC curve
            ├── MicrogridPanel.jsx         # Feeder breaker table & asset gauges
            ├── MicrogridSchematic.jsx     # Single-line substation bus SVG diagram
            ├── PlanTracePage.jsx          # Plan & Tool Trace view
            ├── GridForecastPage.jsx       # Grid & Forecast view
            ├── SopRegulationsPage.jsx     # 2-column SOP search & citation explorer
            └── EvaluationPage.jsx         # 5-scenario evaluation benchmark view
```

---

## API Endpoints

| Method & Path | Purpose |
| :--- | :--- |
| `GET /api/health` | Backend health, active default model, key status, and indexed KB chunk count |
| `GET /api/scada` | Current SQLite feeder allocations, breaker states, assets, telemetry, and audit log |
| `POST /api/scada/inject/{scenario_key}` | Injects `HEATWAVE_41C`, `BESS2_FAULT`, `METER_CONFLICT`, `LOW_DIESEL`, `GRID_ISLANDED`, or `RESET` |
| `GET /api/kb/docs` · `GET /api/kb/search` | Lists SOP documents and runs Hybrid BM25 + TF-IDF queries |
| `POST /api/incidents` | Starts a new LangGraph triage session (accepts optional `X-Api-Key`, `X-Llm-Model`, `X-Llm-Base-Url`) |
| `POST /api/incidents/{id}/clarify` | Submits answers to follow-up intake questions and resumes planning |
| `POST /api/incidents/{id}/hitl` | Resumes the HITL `interrupt()` with `APPROVE`, `MODIFY`, or `REJECT` |
| `POST /api/incidents/{id}/fault` | Injects a live fault mid-incident (`BESS2_FAULT`, `WEATHER_TIMEOUT`, etc.) to trigger replanning |
| `GET /api/incidents/{id}/stream` | Server-Sent Events (SSE) stream for incident state updates |
| `GET /api/reports/{filename}` | Downloads generated Switching Order `.pdf` or `.md` files |
| `GET /api/eval/scenarios` · `POST /api/eval/run` | Lists and executes the 5-scenario evaluation suite |

---

## Requirement-to-Implementation Matrix

| Requirement | Implementation | Verification |
| :--- | :--- | :--- |
| **1. Requirement Understanding** | `intake_analyzer_node` (`backend/app/agents/graph.py`) detects missing horizon, Block C, and V2G constraints and pauses for user answers | `S1_INCOMPLETE_INFO` in `scenarios.py` |
| **2. RAG with Citations** | `HybridKnowledgeBase` (`backend/app/rag/knowledge_base.py`) indexes 19 chunks across `SOP-01`..`SOP-05` using BM25 + TF-IDF cosine fusion | `test_rag_hybrid_retrieval_citations` |
| **3. Multi-Agent Collaboration** | 4 specialized agents (`Commander`, `Grid Engineer`, `Compliance Auditor`, `Field Dispatch`) exchanging structured proposals, vetoes, and adaptations | `S2_THERMAL_VETO_REPLAN` (`VETO` → replan) |
| **4. Tool Calling** | `query_scada_telemetry`, `weather_solar_forecast` (+ P10 fallback), `power_dispatch_optimizer`, `search_sop_knowledge_base`, `execute_switching_order`, `generate_switching_order_pdf` with `bind_tools()` loop | `test_weather_failure_and_conservative_fallback`, `test_lp_solver_respects_thermal_derating_and_v2g` |
| **5. Dynamic Planning & Adaptation** | Explicit `task_dag` (`TaskNode`) with conditional `route_after_audit` and `route_after_hitl` loops inserting `T4-R*`/`T5-R*` adaptation nodes | `S2_THERMAL_VETO_REPLAN`, `S5_MID_RUN_BESS2_FAULT` |
| **6. Human-in-the-Loop** | LangGraph `interrupt()` + `MemorySaver` in `hitl_gate_node` requires explicit Approve / Modify / Reject before SQLite breaker mutations | `S4_SENSOR_CONFLICT_HITL_MODIFY`, `test_fastapi_endpoints_and_pdf_download` |
| **7. Evaluation** | Automated 5-scenario stress suite (`backend/app/eval/scenarios.py`) + interactive **Evaluation Suite** page in the UI | `test_all_five_agentic_evaluation_scenarios` (`5/5` pass) |

---

## Quick Start (Install, Run & Reproduce)

Full environment options (including custom OpenAI-compatible models and offline mode) and step-by-step demo walkthroughs are documented in [SETUP.md](SETUP.md).

```bash
# 1. Configure environment (keep secrets out of git; backend/.env is gitignored)
cd backend && cp .env.example .env
# Edit backend/.env and set GROQ_API_KEY=... (default model: openai/gpt-oss-120b)

# 2. Install and start FastAPI backend (:8000)
uv venv .venv --python 3.12 && source .venv/bin/activate
uv pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000

# 3. In a second terminal, install and start React frontend (:5173)
cd frontend && npm install && npm run dev -- --port 5173

# 4. Run automated 5-scenario verification & regenerate Technical Report PDF
cd backend && .venv/bin/python -m pytest -v
.venv/bin/python -m app.eval.generate_technical_report
```

---

## Acknowledgements

- **LLM & Inference:** `openai/gpt-oss-120b` open-weight MoE model served via [Groq Cloud](https://groq.com/) (`langchain-groq`), with optional override for OpenAI-compatible endpoints.
- **Frameworks & Libraries:** LangGraph, LangChain Core, FastAPI, Uvicorn, Pydantic, SciPy (HiGHS LP solver), NumPy, scikit-learn, `rank-bm25`, `fpdf2`, React, Vite, and Lucide React.
- **Knowledge Base:** Synthetic municipal microgrid SOP corpus (`SOP-01`–`SOP-05`) authored for this project, with transformer thermal derating concepts informed by IEEE C57.91 loading principles.
