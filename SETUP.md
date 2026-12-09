# Setup, Execution & Demo Guide

This guide covers environment configuration, starting the VoltGuard backend and frontend locally, running automated tests, generating the Technical Report PDF, and reproducing the five evaluation scenarios.

For architecture, agent responsibilities, tools, and workflow details, see [README.md](README.md).

---

## 1. Prerequisites

- **Python:** 3.12+ (recommended; tested on CPython 3.12.16)
- **Node.js & npm:** Node 20+ (tested on Node v24.3.0 / npm 11.6.4)
- **Package Manager:** `uv` (recommended) or standard `pip`
- **LLM API Key (Optional for offline evaluation):** A Groq API key for the default `openai/gpt-oss-120b` model, or any OpenAI-compatible API key/model.

---

## 2. Environment & LLM Configuration

Create `backend/.env` from the provided template:

```bash
cd backend
cp .env.example .env
```

### Option A: Default Model — Groq `openai/gpt-oss-120b`
Edit `backend/.env` and set your Groq key:

```env
GROQ_API_KEY=your_groq_api_key_here
LLM_MODEL=openai/gpt-oss-120b
LLM_TEMPERATURE=0.15
USE_OFFLINE_SIMULATOR=false
```

### Option B: Any Custom Model / Provider
VoltGuard supports any Groq model or any OpenAI-compatible endpoint (OpenAI, OpenRouter, Together, local Ollama/vLLM):

- **Via `backend/.env`:**
  ```env
  LLM_API_KEY=your_provider_api_key
  LLM_MODEL=gpt-4o
  LLM_BASE_URL=https://api.openai.com/v1
  ```
- **Via the UI at runtime:** Click **API Key** in the bottom-left sidebar of the web console and enter an API key, optional Model ID, and optional Base URL. Credentials entered in the UI stay in browser memory only and are sent per request via `X-Api-Key`, `X-Llm-Model`, and `X-Llm-Base-Url` headers.

### Option C: Offline Deterministic Mode
To run without external network calls or API keys:

```env
USE_OFFLINE_SIMULATOR=true
```

---

## 3. Installation & Local Startup

### Step 1: Install & Start the FastAPI Backend (`:8000`)

```bash
cd backend
uv venv .venv --python 3.12
source .venv/bin/activate
uv pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

*(If using standard Python `venv` and `pip` instead of `uv`:)*
```bash
cd backend
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
uvicorn app.main:app --reload --port 8000
```

Verify the backend is healthy by checking `http://127.0.0.1:8000/api/health`.

### Step 2: Install & Start the React Frontend (`:5173`)

In a second terminal:

```bash
cd frontend
npm install
npm run dev -- --port 5173
```

Open **http://localhost:5173/** in your browser. Vite proxies all `/api/*` requests to `http://127.0.0.1:8000`.

---

## 4. Verification & Report Generation

### Run the Automated Test Suite (`pytest`)
From `backend/`:

```bash
.venv/bin/python -m pytest -v
```

This runs 5 test suites (`tests/test_voltguard.py`) covering:
- Hybrid BM25 + TF-IDF RAG retrieval and citation accuracy
- Weather API failure injection and `SOP-05 §1.2` fallback
- SciPy HiGHS LP thermal-derating and V2G constraints
- All 5 end-to-end LangGraph evaluation scenarios
- FastAPI incident lifecycle + Switching Order PDF download

### Build the Frontend Production Bundle
From `frontend/`:

```bash
npm run build
```

### Regenerate the Technical Documentation PDF
From `backend/`:

```bash
.venv/bin/python -m app.eval.generate_technical_report
```

Output is written to `backend/reports/VoltGuard_Technical_Report.pdf`.

---

## 5. Reproducing the Five Live Demonstrations

Open **http://localhost:5173/** and use the preset buttons in the **Dispatch Console** or the sidebar controls:

1. **Ambiguous Outage (Requirement Clarification):**
   - Select **Ambiguous Outage** and click **Run Triage**.
   - The system pauses at `Intake` and asks for stabilization horizon, Residential Block C policy, and EV V2G permission before planning.
2. **41°C Thermal Veto & Replanning Loop:**
   - Select **41°C Thermal Veto** and click **Run Triage**.
   - Inspect **Agent Collaboration Log** and **Plan & Tool Trace**: Pass 1 violates `SOP-02 §2.1` (`650 kW > 520 kW` at `41°C`), Compliance issues a `VETO`, and Commander inserts `T4-R1`/`T5-R1` with thermal derating + EV V2G before pausing at the **Operator Authorization Required** gate.
   - Click **Approve & Execute** to commit breaker states into SQLite SCADA and download the generated Switching Order PDF.
3. **External Weather API Timeout Recovery:**
   - Select **Weather API Timeout** (or check **Simulate weather API timeout**) and click **Run Triage**.
   - Open **Plan & Tool Trace** to confirm `weather_solar_forecast` logged `ERROR` followed by `compute_conservative_pv_fallback` (`FALLBACK`, `-35%` PV per `SOP-05 §1.2`).
4. **Conflicting SCADA Meters + HITL Constraint Modification:**
   - Select **SCADA Meter Conflict** and click **Run Triage**.
   - At the **Operator Authorization Required** gate, click **Disable V2G & Replan** or **Allow Shed Block C** (or enter a custom directive) to watch the agents re-solve the dispatch around updated human constraints.
5. **Mid-Execution Battery Inverter Fault (`BESS-2` Trip):**
   - Run **41°C Thermal Veto** until it pauses at the HITL gate.
   - Click **Trip BESS-2 Inverter** under **Fault Simulation** in the left sidebar.
   - Observe the DAG adapt around the `FAULT` state on `BESS-2`, then open **Grid & Forecast** to inspect the updated single-line bus schematic and dispatch matrix.

Note: the sidebar's **Fault Simulation** buttons call `/api/scada/inject/{key}` directly and mutate the live SQLite SCADA store immediately (check the asset's status tag in **Substation SCADA State**) — they work with or without an active incident. The header's red "Asset fault" banner, however, only lights up from an *incident's own* diagnostics, so injecting a fault with no incident running updates the SCADA panel but not that banner; the fault is still picked up correctly the next time you run a triage.

---

## 6. Deployment

**Live deployment (Render, free tier):** https://voltguard-96uj.onrender.com/
**Source:** https://github.com/ashmitdhown/VoltGuard

The backend (`app/main.py`) mounts the built frontend (`frontend/dist`) as static files at `/`, registered after every `/api/*` route — so one deployed web service serves the whole app on a single origin, and the frontend's existing relative `fetch("/api/...")` calls keep working unmodified (no CORS or separate-domain setup needed).

### Recommended: single service on Render (or Railway / Fly.io / any PaaS that runs a Python web process)

1. Push this repo to GitHub.
2. Create a new **Web Service** from the repo on [Render](https://render.com) (or equivalent).
3. **Build Command:**
   ```bash
   cd frontend && npm install && npm run build && cd ../backend && pip install -r requirements.txt
   ```
4. **Start Command:**
   ```bash
   cd backend && uvicorn app.main:app --host 0.0.0.0 --port $PORT
   ```
5. **Environment variables** (Render → Environment tab): set `GROQ_API_KEY` (or `LLM_API_KEY` + `LLM_MODEL` + `LLM_BASE_URL` for another provider), matching `backend/.env.example`. Never commit `backend/.env` itself.
6. Deploy. Render builds the frontend into `frontend/dist`, which `app.main` then serves at `/`, with the API live at the same origin under `/api/*`.

SQLite (the SCADA store) and `backend/reports/` are on the service's local disk, which most free-tier PaaS plans reset on redeploy — fine for a demo/submission link; for persistence across deploys, attach a persistent disk/volume to `backend/data` and `backend/reports`, or swap SQLite for a managed Postgres instance later.

### Alternative: split frontend/backend (two services)

If you'd rather deploy them separately (e.g. frontend on Vercel/Netlify, backend on Render):
1. Deploy `backend/` as its own web service (same start command as above, skip the frontend build step).
2. Deploy `frontend/` as a static site build (`npm run build`, publish `dist/`).
3. Because the frontend's `fetch` calls are relative (`/api/...`), they'll hit the *frontend's own* origin, not the backend — you'd need to either proxy `/api/*` from the frontend host to the backend URL (most static hosts support a rewrite/proxy rule), or change the frontend fetch calls to an absolute backend URL. The single-service path above avoids this entirely and is the simpler option for this project.

### Running locally without deploying

Just follow Sections 2–3 above (`uvicorn` + `npm run dev`) — no build or deployment needed for local use or grading via screen share/recording.
