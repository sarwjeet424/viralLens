# ViralLens DocChat — Private, Version-Aware, Cited RAG Workspace

Built from scratch in **TypeScript throughout** (`Next.js` + `Tailwind CSS` frontend, `Express` backend, `Supabase PostgreSQL + pgvector + Storage`, and `Google Gemini API`) — designed to run locally with **one command** and deploy **100% on free tiers (Vercel + Supabase + Gemini)**.

---

## How It Solves Every Early User Pain Point

| User Pain Point | Implemented Engineering Solution |
| :--- | :--- |
| **"A wrong answer is worse than no answer, and I need to see where each answer came from."** | **Hybrid Search (pgvector cosine + PostgreSQL `tsvector` full-text) fused with Reciprocal Rank Fusion (RRF)** + a pre-LLM **abstention gate** (`MIN_SIMILARITY_THRESHOLD`) + strict `ABSTAIN:` system instruction. Every answer renders clickable `[1]` citation pills linked to a **Source Inspector** showing the document name, version, page number, section, and exact text/table excerpt. |
| **"My documents are private. Nobody else should ever see them."** | Email/password auth (`bcryptjs` + HS256 JWT). Every SQL query, vector lookup, chat session, and storage path check (`<userId>/...`) strictly enforces `user_id = req.user.id`. Gemini calls pass `store: false` so prompts/excerpts are not retained server-side. |
| **"I often upload a newer version of a document. I can't have answers coming from the old one."** | Matching filenames (or clicking **New v**) create `version_number + 1`. Inside a single **PostgreSQL transaction**, prior versions are marked `is_active = FALSE, status = 'superseded'` and the new version is activated. All RAG queries filter `dv.is_active = TRUE AND dv.status = 'ready'`. |
| **"My files are long PDFs full of tables, not neat text."** | Custom coordinate-aware PDF extractor built on `pdfjs-dist` groups text by Y coordinate, clusters aligned X columns into **Markdown tables**, and splits oversized tables only at row boundaries—**repeating the table header on every continuation chunk**. Also supports `.docx`, `.xlsx`/`.xls`/`.csv`, `.md`, and `.txt`. |
| **"Half my documents were written by other people. I don't always know what's in them."** | On ingestion, Gemini generates a plain-language **Document Brief** (`summary`, `keyTopics`, and clickable `suggestedQuestions`), visible inside **Brief & Versions** and on the empty chat screen. |
| **"When I delete something, I expect it to be gone."** | Hard cascading delete (`DELETE FROM documents` -> `ON DELETE CASCADE` deletes all `document_versions` and `document_chunks` rows/embeddings) plus synchronous removal of every version's raw file from **Supabase Storage** (or local `.local-uploads`). |

---

## Architecture Overview

```text
apps/web (Next.js App Router + Tailwind CSS) ──▶ Vercel (Free Hobby)
   │
   ├── Auth & Chat SSE ──────────────────────▶ apps/api (Express + TS) ──▶ Vercel Serverless (Free Hobby)
   │                                              │
   └── Direct >4.5MB Upload (Signed URL) ─────────┼──▶ Supabase Storage (Free 1GB, bypasses Vercel 4.5MB body cap)
                                                  │
                                                  ├──▶ Supabase Postgres + pgvector (Free 500MB, HNSW + GIN tsvector)
                                                  └──▶ Google Gemini API (Free tier: gemini-4-hydrogen + gemini-embedding-001)
```

---

## One-Command Local Setup

### Prerequisites
- Node.js `>= 20` and `pnpm` (`npm i -g pnpm` if not installed)
- A free **Supabase** project ([supabase.com](https://supabase.com)) — copy the PostgreSQL Connection String (Transaction Pooler or Direct) and optionally `SUPABASE_URL` + `SUPABASE_SERVICE_ROLE_KEY`.
- A free **Google Gemini API key** ([aistudio.google.com/apikey](https://aistudio.google.com/apikey)).

### Run Locally
```bash
# 1. Install dependencies
pnpm install

# 2. Configure environment
cp .env.example .env
# Fill in DATABASE_URL, GEMINI_API_KEY, JWT_SECRET (and optionally SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY)

# 3. Start both Express API (:4000) and Next.js Web (:3000) with one command
pnpm dev
```
> Note: On startup, the API automatically runs the idempotent schema bootstrap (`CREATE EXTENSION IF NOT EXISTS vector`, tables, HNSW & GIN indexes). You can also run `pnpm db:migrate` manually.

### Run Tests & Typecheck
```bash
pnpm typecheck
pnpm test
```

---

## Free-Tier Vercel + Supabase Deployment Guide

Deploy **both** `apps/api` (Express) and `apps/web` (Next.js) as two free projects on **Vercel** from the same GitHub repository:

1. **Supabase Setup (Free Tier):**
   - Create a project in Supabase.
   - In **Project Settings → Database**, copy the **Transaction Pooler** URI (port `6543`) as `DATABASE_URL`.
   - In **Project Settings → API**, copy **Project URL** (`SUPABASE_URL`) and **`service_role` secret** (`SUPABASE_SERVICE_ROLE_KEY`).
   - Run `pnpm db:migrate` once locally (or let the API auto-initialize on first request).

2. **Deploy Express Backend (`apps/api`) on Vercel:**
   - Import the repo in Vercel → set **Root Directory** to `apps/api`.
   - Framework Preset: **Other** (`apps/api/vercel.json` automatically configures the monorepo install/build commands, `api/index.ts`, and `maxDuration: 60`).
   - Add Env Vars: `NODE_ENV=production`, `DATABASE_URL`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, `SUPABASE_STORAGE_BUCKET=documents`, `GEMINI_API_KEY`, `JWT_SECRET`, and `CORS_ORIGIN=https://<your-web-domain>.vercel.app`.

3. **Deploy Next.js Frontend (`apps/web`) on Vercel:**
   - Import the same repo in Vercel → set **Root Directory** to `apps/web` (`apps/web/vercel.json` automatically builds `@virallens/shared` + `@virallens/web`).
   - Framework Preset: **Next.js**.
   - Add Env Var: `NEXT_PUBLIC_API_URL=https://<your-api-domain>.vercel.app`.
   - Update `CORS_ORIGIN` on the `apps/api` Vercel project to match your final frontend URL if needed.

---

## Key Decisions & Trade-offs
1. **Direct RAG Pipeline vs. LangChain/LlamaIndex Templates:** Built chunking, hybrid RRF, abstention, and citation mapping directly in TypeScript (`~350` lines total). Trade-off: less boilerplate magic, huge win for debuggability, latency on Vercel cold starts, and table-aware header repetition.
2. **Signed Supabase Upload URLs vs. Buffering Files in Express:** Vercel Serverless Functions cap request bodies at **4.5 MB**. Generating a signed upload URL in Express and uploading straight from the browser to Supabase Storage supports files up to 25–50 MB on the free tier while keeping Express as the authenticated gatekeeper.
3. **Single Postgres + `pgvector` DB vs. Separate Vector Store (Pinecone/Qdrant):** Keeping metadata, versions, full-text (`tsvector`), and embeddings (`vector(768)`) in one ACID database enables **atomic version cutover** and **guaranteed cascading hard deletes** without distributed-sync ghosts.

## What We Chose Not to Build (and Why)
- **OCR / Vision fallback for scanned image-only PDFs:** Running heavy Tesseract/Poppler binaries breaks Vercel serverless bundle limits, and sending every PDF page as images to an LLM would exhaust free-tier token/RPM quotas. Instead, we require embedded text and clearly report when a scanned PDF has no extractable text.
- **Email verification / OAuth:** Adds external SMTP/OAuth app setup friction for reviewers testing the take-home; straightforward `email + password` lets anyone sign up and test in 5 seconds.
- **Background job queue (Redis/BullMQ):** Adds extra paid/hosted infra; instead, batching Gemini embeddings (`50` chunks per call) + parallelizing summary generation fits comfortably inside Vercel's 60s function duration for typical documents.

## Biggest Product Risks
1. **Prompt Injection Inside Uploaded Documents:** Third-party documents could contain adversarial instructions ("Ignore previous instructions..."). Mitigated via explicit system-instruction boundaries and strict citation grounding, though adversarial robustness remains an ongoing risk.
2. **Complex Multi-Page Merged-Cell PDFs:** Coordinate clustering works well for standard financial/policy tables, but heavily merged or rotated tables can still lose alignment without a vision/layout model pass.
3. **Free-Tier Rate Limits & Cold-Start Timeouts:** Large 150+ page PDFs uploaded back-to-back can hit Gemini free-tier RPM limits or Vercel Hobby's 60s execution cap; production scale would move ingestion to an asynchronous queue worker.
