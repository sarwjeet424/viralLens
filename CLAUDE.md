# CLAUDE.md — AI Setup, Prompts & Catch Log

## Project Mandate
Build **ViralLens DocChat** from scratch in TypeScript (`Next.js + Tailwind CSS` frontend, `Express` backend, `Supabase PostgreSQL + pgvector + Storage`, `Google Gemini API`) with zero ready-made RAG templates or secrets in git.

## Engineering Rules Used During Development
1. **Strict Multi-Tenant Privacy:** Every DB query (`documents`, `document_versions`, `document_chunks`, `chat_sessions`, `chat_messages`) and storage path check MUST filter by `user_id = req.user.id` derived solely from the verified JWT—never from request params/body.
2. **Version Supremacy:** Retrieval queries MUST join `document_versions` with `dv.is_active = TRUE AND dv.status = 'ready'`. New uploads for an existing document cut over atomically inside a PostgreSQL transaction.
3. **Abstention Over Hallucination:** Hybrid search (vector + `tsvector` fused via RRF) gates on a minimum similarity/lexical score before calling the LLM, and the system prompt mandates starting with `ABSTAIN:` if the retrieved chunks lack the answer.
4. **Table-Aware Extraction:** PDF parsing must use `pdfjs-dist` X/Y coordinates to preserve multi-column tables as Markdown tables and repeat table headers when chunking large tables.
5. **Hard Deletion:** `DELETE /api/documents/:id` cascades through Postgres (`ON DELETE CASCADE`) and removes every version's raw file from Supabase Storage / disk.
6. **100% Free-Tier Vercel Deployment:** Bypass Vercel's 4.5 MB serverless payload limit with Supabase Storage signed upload URLs, cap `pg.Pool` at `max: 3` on Vercel, and keep `maxDuration: 60` in `apps/api/vercel.json`.

## Core Prompts Used
- **Architecture & Free-Tier Vercel Constraint Prompt:**
  > "Design a TypeScript monorepo (`apps/web` Next.js + Tailwind, `apps/api` Express, `packages/shared`) deployable 100% on Vercel free tier + Supabase free tier (`pgvector` + Storage) + Gemini API free tier, solving: cited grounded answers with abstention, strict user privacy, atomic document versioning, PDF table extraction, auto-summaries for unfamiliar docs, and true hard deletion."
- **PDF Table Reconstruction Prompt:**
  > "Implement a coordinate-aware PDF extractor using `pdfjs-dist/legacy/build/pdf.mjs` that groups text items by Y coordinate, clusters aligned X columns into Markdown tables, and splits oversized tables only on row boundaries while repeating the header row on every chunk."
- **UI & Accessibility Prompt:**
  > "Build a 3-pane RAG workspace with SSE streaming, clickable `[n]` inline citations opening a Source Inspector that renders extracted Markdown tables, native `<dialog>` modals for document briefs/version history and hard-delete confirmation, and IME-safe chat submission."

## One Place the AI Was Wrong — and How We Caught It
1. **Supabase Signed Upload URL Payload Format (Caught via `node_modules` Inspection):**
   - **What went wrong initially:** When designing the direct browser-to-Supabase upload flow (to bypass Vercel's 4.5 MB function payload limit), the initial assumption was to `fetch(signedUrl, { method: 'PUT', body: file, headers: { 'content-type': file.type } })` with a raw file body.
   - **How we caught it:** Before writing `apps/web/src/lib/api.ts`, we inspected the actual installed `@supabase/storage-js` source (`node_modules/.pnpm/@supabase+storage-js@2.120.0/.../dist/index.mjs`, `uploadToSignedUrl` and `prepareUploadFormData`). It revealed that when uploading a `Blob`/`File` to a Supabase signed upload URL, Supabase Storage expects a `PUT` request carrying `FormData` with `cacheControl` and `""` (empty string key) for the file—not a raw binary body. Fixing this before deployment prevented 400 upload errors in production.
2. **Gemini SDK Version & Model Deprecation (Caught via MCP Docs + Registry Check):**
   - **What went wrong initially:** Using `^1.0.0` in `package.json` resolved `@google/genai` to `1.52.0` instead of the current `3.9.0` GA Interactions API release, and earlier training weights leaned toward `gemini-2.5-*` models which are deprecated in favor of `gemini-4-hydrogen` and `gemini-embedding-001`.
   - **How we caught it:** We verified the `gemini-api-dev` skill and `pnpm view @google/genai dist-tags`, bumped `@google/genai` to `^3.9.0`, and verified the exact TypeScript interfaces in `dist/genai.d.ts` (`store: false`, `interactions.create({ stream: true })`, and `models.embedContent` with `outputDimensionality: 768`).
