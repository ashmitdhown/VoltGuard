# VoltGuard — Autonomous Microgrid Blackout & Critical-Load Triage Commander

VoltGuard is a **multi-agent Agentic AI operations system** built with **LangGraph**, **Groq (`openai/gpt-oss-120b`)**, **Hybrid RAG**, **SciPy HiGHS Linear Programming**, **SQLite SCADA**, **FastAPI**, and a **React + Vite Glass-Box Control Room UI**.

During heatwaves, storms, or feeder faults, VoltGuard orchestrates four specialized agents to stabilize a community microgrid (Oakridge Regional Clinic, Vaccine Cold-Storage Vault, Municipal Water Pump, 911 Dispatch, Residential Senior Block C, Commercial Strip, and EV Transit Depot) while obeying strict thermal derating, SLA, and municipal generator ordinances—and pausing for **Human-in-the-Loop (HITL)** operator authorization before touching physical circuit breakers.

---

## Key Agentic Capabilities

1. **Requirement Understanding & Ambiguity Detection (`intake_analyzer`)**: Parses natural-language incident reports, detects missing parameters (outage horizon, Residential Block C protection policy, V2G permission), and asks targeted follow-up questions before planning.
2. **Hybrid RAG with Strict Citations (`backend/app/rag/knowledge_base.py`)**: Indexes 5 municipal & IEEE-aligned SOP manuals (`backend/data/kb/SOP-01..05`) using fused **BM25 + TF-IDF Cosine** retrieval. Every safety rule cites exact `[SOP-XX §Y.Z]` clauses.
3. **4 Specialized Collaborating Agents (`backend/app/agents/graph.py`)**:
   - **Commander / Planner**: Builds and dynamically rewires the 7+ node **Task Dependency DAG** on vetoes, faults, or human directives.
   - **Grid Telemetry & Optimization Engineer**: Inspects SQLite SCADA, detects >10% meter conflicts, calls weather/solar forecast APIs (falling back to SOP-05 §1.2 P10 `-35% PV` on timeout), and solves a multi-period LP power-dispatch schedule.
   - **Compliance & Risk Auditor**: Audits schedules against RAG SOPs and issues structured **VETO** decisions (e.g., catching 41°C Transformer T2 overload > 520 kW) that trigger non-linear replanning.
   - **Field Dispatch & Comms Agent**: Commits approved breaker states into SQLite SCADA, drafts advisories, and generates downloadable Switching Order PDFs.
4. **4+ Functional Tools (`backend/app/tools/`)**:
   - `query_scada_telemetry` & `execute_switching_order` (SQLite read/write)
   - `weather_solar_forecast` + `compute_conservative_pv_fallback` (with injectable HTTP 504 timeout)
   - `power_dispatch_optimizer` (`scipy.optimize.linprog` HiGHS multi-period LP)
   - `generate_switching_order_pdf` (`fpdf2` PDF + Markdown exporter)
5. **Human-in-the-Loop (HITL) Gate**: Uses LangGraph `interrupt()` + `MemorySaver` to suspend execution before any breaker mutation so operators can **Approve**, **Modify Constraints**, or **Reject**.
6. **Glass-Box UI & 5-Scenario Evaluation Lab**: Live visualization of the Task DAG, Agent Message Bus, Tool Traces, RAG Citations, Hourly Power Dispatch Chart, Mid-Run Fault Injector, and automated 5-scenario benchmark suite.

---

## Project Structure

```text
LLM-Project/
├── backend/
│   ├── app/
│   │   ├── agents/          # LangGraph state, Groq gpt-oss-120b client, 4-agent graph & runner
│   │   ├── db/              # SQLite SCADA tables, seed state, fault injection & breaker commits
│   │   ├── eval/            # 5-scenario evaluation suite & Technical Report PDF generator
│   │   ├── rag/             # Hybrid BM25 + TF-IDF cosine retriever
│   │   ├── tools/           # SCADA tools, weather/solar API, LP optimizer, PDF generator
│   │   ├── config.py        # Environment settings
│   │   └── main.py          # FastAPI + SSE server
│   ├── data/kb/             # 5 authoritative SOP markdown documents (SOP-01 .. SOP-05)
│   ├── reports/             # Generated Switching Order PDFs & Technical Report PDF
│   ├── tests/               # Pytest automated verification suite
│   ├── .env.example
│   └── requirements.txt
└── frontend/                # React + Vite Glass-Box Control Room dashboard
```

---

## Setup & Local Run Instructions

### 1. Configure Environment (No API Keys Committed)
```bash
cd backend
cp .env.example .env
```
Edit `backend/.env` and set your Groq API key (default model is `openai/gpt-oss-120b`). To use **any other model/provider**, either set `LLM_API_KEY`, `LLM_MODEL`, and optional `LLM_BASE_URL` in `backend/.env` or enter your API key + Model ID directly in the UI's **API Key** modal at runtime (or leave `USE_OFFLINE_SIMULATOR=true` for offline deterministic evaluation):
```env
GROQ_API_KEY=your_groq_api_key_here
LLM_MODEL=openai/gpt-oss-120b
# Optional for OpenAI / OpenRouter / Ollama / custom models:
# LLM_API_KEY=your_provider_api_key
# LLM_BASE_URL=https://api.openai.com/v1
```

### 2. Install & Start the Backend (FastAPI on `:8000`)
```bash
cd backend
uv venv .venv --python 3.12   # or python3 -m venv .venv
source .venv/bin/activate
uv pip install -r requirements.txt   # or pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

### 3. Install & Start the Frontend (Vite on `:5173`)
In a second terminal:
```bash
cd frontend
npm install
npm run dev
```
Open **http://localhost:5173** in your browser.

---

## Reproducing Demonstrations & Tests

### Run Automated Tests (`pytest`)
```bash
cd backend
.venv/bin/python -m pytest -v
```

### Generate the Technical Documentation PDF
```bash
cd backend
.venv/bin/python -m app.eval.generate_technical_report
```
Output: `backend/reports/VoltGuard_Technical_Report.pdf`

### Live Demo Scenarios in the UI
Use the **Demo Scenario Presets** in the left panel or click **Evaluation Lab** in the top bar:
1. **Ambiguous Outage**: Shows missing-info detection and interactive clarifying questions.
2. **41°C Heatwave Thermal Veto Loop**: Shows Pass 1 violating `[SOP-02 §2.1]` (520 kW T2 cap) -> Compliance **VETO** -> Commander DAG adaptation -> Pass 2 V2G-assisted compliant dispatch -> HITL Approve -> Switching Order PDF.
3. **Weather API Timeout**: Check *"Simulate Weather/Solar API Timeout"* to watch `WEATHER_API_TIMEOUT` trigger `[SOP-05 §1.2]` conservative `-35% PV` fallback.
4. **Conflicting SCADA Meters + HITL Modify**: Bus meter disagrees with smart meters by >10%; at the HITL Gate, toggle V2G / enter directives to watch live replanning.
5. **Mid-Execution BESS-2 Fault**: Click **Trip BESS-2 Inverter** while at the HITL Gate to force immediate DAG rewiring around the dead battery bank.
