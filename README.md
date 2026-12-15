# SANADI MUSTANADI — سندي مستندي

> اقرأ بلغتك، وافهم العالم بلغاته.
> Read in Your Language. Understand the World.

A production-oriented AI-powered multilingual digital library and collaborative translation ecosystem.

## Features

- Structured document ingestion for DOCX, legacy Word DOC, PDF, LaTeX, ZIP projects, Markdown, TXT and HTML. Legacy binary `.doc` files use a pure-JS OLE parser with `antiword`/`catdoc` fallbacks, and mislabeled DOCX/RTF/HTML/text uploads are detected from their bytes. A `.zip` upload is treated as a LaTeX project: the worker picks the project root (`main.tex` first), expands `\input`/`\include` recursively, strips comments, and extracts every `\includegraphics` from its resolved path so the original figures appear in the reader in source order. LaTeX commands never enter translation units—formatting wrappers keep only their visible text, citations/references keep their key, math becomes readable Unicode, item environments become lists, and verbatim stays non-translatable code—while the uploaded project itself is never rewritten, so its commands remain unchanged in the LaTeX workspace. The workspace and compiler stage the same uploaded project files (included `.tex`, images and styles), so relative paths keep working.
- Stable UUIDs and hierarchical relationships for every content block. DOCX frames/text boxes keep their geometry, tables stay tables, and embedded images stay images with permission-checked inline URLs and local OCR metadata.
- Modular AI translation (OpenAI, Anthropic, Gemini) with a clearly labeled development mock.
- Translation Memory with exact, normalized, lexical and pgvector similarity matching; OpenAI embeddings when configured, clearly labeled local vectors otherwise. The `/{locale}/memory` page now lists the actual approved, reusable segments with document links, provider/model/translator attribution, quality, reuse count and language-pair filters, plus a sentence search that reports match type and score.
- Collaborative evaluation: 1–5 star ratings, manual translation suggestions with the proposer's name, votes, critical reports and configurable approval policy. Several users can suggest a translation for the same source paragraph; each submitter edits only their own suggestion, which is autosaved while typing, on blur and when leaving the paragraph. When a translator/reviewer approves one suggestion, that text becomes the canonical approved version, all other suggestions on the paragraph are closed, and no further suggestions or manual rewrites are accepted. A rejected suggestion can be revised and reopened for review.
- Translator earnings ledger: approved human translations earn a configurable per-language-pair price; accepted corrections earn a configurable share (25% by default). Administrators set both the USD amount and how many source words it covers, so a rate can be `$1 / 100 words`, `$5 / 20 words`, or any other pair—the denominator is no longer fixed. Each new ledger row snapshots that amount, word base and factor, so later price changes never rewrite past earnings. Balances remain outstanding until an administrator settles them with a note, and every rate/settlement change is audited. AI output is never paid as human work. No payment provider is contacted. Users can inspect their own balance, rates and ledger at `/{locale}/balance` (linked from the header and dashboard). For demonstrations, `npm run db:demo-credits` creates three idempotent `TRANSLATOR` accounts with synthetic outstanding/settled ledger rows: `layla@sanadi.local` and `omar@sanadi.local` use `Translator12345!`; `fatima@sanadi.local` uses `Corrector12345!`. The rows use stable `demo:...` source IDs, are not linked to real documents or translations, and re-running the script never duplicates earnings or settlement audits.
- Reader with original, translated and parallel modes, RTL/LTR support and inline review. Uploading a document and requesting an AI translation now continues automatically into the two-column paragraph reader. Parallel reading renders each source block and its translation as one labeled two-column grid row, so the original and translation columns stay side by side and row-aligned even when one side is longer. Hovering a paragraph opens two temporary side frames with the full source text and full translation, which disappear on mouse-out. The review/suggestion panel stays pinned while the document scrolls, and selecting either paragraph of a parallel pair highlights both the source and its translation.
- Downloads of original and translated PDF/DOCX/TXT/Markdown plus bilingual PDF.
- Copyright visibility, per-document permissions and copyright takedown workflow.
- Arabic (default), English and French interface with independent document language.
- Dashboard document management (edit/delete next to Details), category-grouped home library, and global notifications for user actions. Library text search combines with language and category filters using `AND`, and the language filter matches documents written in that language **or** published with a translation into it. Once every translatable paragraph of a public document is approved, that language is published automatically and library cards show an approved original/translation pair beside the title; no partial translation is presented as completed. Uploads can include a validated JPEG/PNG/WebP cover (magic-byte checked, max 5 MB); it is stored in SILO and shown on library cards and the category-grouped home shelves through short-lived inline signed URLs.
- Password recovery with hashed, expiring, single-use reset links delivered over real SMTP; when SMTP is not configured the local recovery link is shown explicitly instead of pretending an email was sent.

## Repository layout

```
apps/web      Next.js 15 frontend (App Router, Arabic RTL default)
apps/api      NestJS REST API, RBAC, OpenAPI at /api/docs
apps/worker   BullMQ workers: extraction, translation, export
packages/db   Prisma schema, migrations, seed
packages/shared  Zod contracts and shared constants
```

## Quick start

```bash
# Node 20+ required
npm install
cp .env.example .env

# Full local stack (PostgreSQL+pgvector, Redis, SILO S3, API, worker, web)
docker compose -f docker-compose.full.yml up -d --build

# Unit tests and the 25-step acceptance journey
npm test
npm run test:e2e
```

The `migrate` service applies committed Prisma migrations and runs the seed automatically; no separate `db push` is used. For local development without Docker, run `npm run db:generate`, `npm run db:migrate` and `npm run db:seed`, then start the API, worker and web in separate terminals.

The S3 service is PGSTY SILO (a maintained MinIO-compatible server pinned by digest). It keeps the `minio` Compose service name and ports `9000`/`9001`, so `S3_ENDPOINT` and the application code are unchanged. The container uses its native `silo healthcheck ready` readiness probe.

Open http://localhost:3000/ar. API docs: http://localhost:4000/api/docs. Health: http://localhost:4000/api/health (returns `200` when PostgreSQL, Redis and SILO are all reachable, otherwise `503`).

### Prebuilt Docker Hub images

The published images can be run without building from source:

```bash
cp .env.example .env      # fill in at least S3_SECRET_KEY and your AI provider keys
docker compose -f docker-compose.hub.yml up -d
```

| Image | Purpose |
|---|---|
| `dockertest39/sanadi-mustanadi-api:latest` | NestJS API (port 4000) |
| `dockertest39/sanadi-mustanadi-web:latest` | Next.js web app (port 3000) |
| `dockertest39/sanadi-mustanadi-worker:latest` | BullMQ worker: extraction, translation, export |

Each image is also published under the date tag `2026-12-09`:

| Image | `2026-12-09` index digest | Compressed (amd64) |
|---|---|---|
| `dockertest39/sanadi-mustanadi-api` | `sha256:f5e5a2b9b3dfbebff467e359996327511088372cfa076d3a65705e5844125e62` | 371.6 MB, 11 layers |
| `dockertest39/sanadi-mustanadi-web` | `sha256:d967068ded045676e25d4c74a6961259b34bd32734b1cf19bb647bdfbb2eda95` | 338.5 MB, 11 layers |
| `dockertest39/sanadi-mustanadi-worker` | `sha256:cd405192b5eea7b6cce544420be4ed4d7b1d46d7f796b910aa479171fd2d13ec` | 834.2 MB, 16 layers |

`docker-compose.hub.yml` starts PostgreSQL+pgvector, Redis and SILO alongside the application images, and its `migrate` service runs `prisma migrate deploy` plus the seed before the API and worker start. It is a drop-in alternative to `docker-compose.full.yml`. Set `SANADI_IMAGE_TAG=2026-12-09` to pin a release instead of `latest`; the images were built from the same canonical Dockerfiles used by `docker-compose.full.yml`.

Demo accounts (change before any deployment):

| Role | Email | Password |
|---|---|---|
| Admin | admin@sanadi.local | Admin12345! |
| Reviewer | reviewer@sanadi.local | Reviewer12345! |
| User | user@sanadi.local | User12345! |

## Development mode

The default is `AI_PROVIDER=gemini` with a real free-tier key. `AI_PROVIDER=dev-mock` is available only when explicitly selected; it produces deterministic placeholder text prefixed with an explicit demo label and **must not be presented as real AI translation**. Set `OPENAI_API_KEY`, `ANTHROPIC_API_KEY` or `GEMINI_API_KEY` in the backend `.env` and select the provider in the admin UI to use real translation. Keys are never sent to the browser.

PDF ingestion keeps visuals instead of only text: each page is read with poppler `pdftotext` (reliable reading order and Arabic bidi, with form-feed page boundaries), embedded raster figures are extracted with `pdfimages` and re-linked to their page in source order, and vector-only pages (Word charts, SmartArt, diagrams, path-drawn tables) are rendered with `pdftoppm` so no chart disappears from the reader or from exports. Tiny masks/icons, enormous page/image counts and files without poppler fall back safely; scanned PDFs with little or no selectable text are rasterized locally by `pdftoppm` in the worker image and processed by the same offline OCR engine used for embedded images. Limits and behavior are configured with `PDF_IMAGE_MAX_PAGES`, `PDF_IMAGE_MAX_IMAGES`, `PDF_MIN_IMAGE_DIMENSION`, `PDF_MIN_IMAGE_AREA`, `PDF_VECTOR_PAGE_RENDER`, `PDF_VECTOR_PAGE_MAX_PAGES`, `PDF_VECTOR_PAGE_MIN_PATHS`, `PDF_VECTOR_PAGE_DPI`, `SCANNED_PDF_OCR_ENABLED`, `SCANNED_PDF_MIN_TEXT_CHARS`, `SCANNED_PDF_MAX_PAGES` and `SCANNED_PDF_DPI`.

Translation is requested explicitly, not started automatically on upload. The document page and reader also link to a manual translation workspace at `/{locale}/documents/{id}/translate`: it shows every heading and paragraph in two aligned columns with an editable translation field beside each source, a target-language selector, an untranslated-only filter, progress and a save button. Saving writes a new `HUMAN` `TranslationVersion` (provider `HUMAN`, model `manual`) with the translator's attribution; unchanged fields are skipped, and the segment goes through the same review/approval and credit rules as any other human work. The link is shown only when the document DTO reports `canTranslate`, and the API independently enforces document access plus `translation:correct`. The document page shows a localized “Translate to Arabic” action for eligible non-Arabic documents with live task progress and errors, and the reader links back to it when the selected language has no translation yet. The worker probes OpenAI embeddings once per process and caches an unusable key, so an unfunded key cannot stall every block before falling back to the labeled local vector.

Owners and administrators see a localized “Delete document” action on the document page. It asks for confirmation, calls `DELETE /api/documents/:id`, cascades database rows, removes the original upload, cover image and generated exports from SILO storage, writes an audit record, and returns to the dashboard. Other users do not see the action, and the backend independently enforces `manage` access.

Optional AI visual review is off by default. Set `VISION_ANALYSIS_ENABLED=true` with a real `GEMINI_API_KEY` to add a labeled `AI suggestion · needs human review` beside the local OCR analysis in the reader. It never replaces the deterministic reconstruction, never falls back to `dev-mock`, and extraction succeeds if the call fails. `VISION_MODEL`, `VISION_MAX_IMAGES` and `VISION_MAX_IMAGE_BYTES` limit the opt-in pass. Reviewers can accept or reject each suggestion; pending/rejected output is hidden from ordinary readers, while accepted output is attributed to the human reviewer before it can inform translation context. The upload page shows a pre-flight token/cost estimate from `POST /api/ai/estimate`; actual provider latency, failures, tokens and catalog-priced estimates are available from `GET /api/ai/usage` and the dashboard. API requests echo an `x-correlation-id` that is propagated into worker logs. Final local verification: `ACCEPTANCE_JOURNEY=PASS` (run `mwzivk6p`, real Gemini); workspace tests 157 passed and `npm run build` passed for db, api, web and worker; browser checks in `/ar`, `/en` and `/fr` confirmed review controls, withheld suggestions for ordinary users, estimate panels and dashboard usage panels with no console errors. Document owners can delete a document from a small trash button beside the “Details” heading; the API enforces `manage` permission, removes database rows and original/cover/generated export objects from SILO, and writes a `DOCUMENT_DELETE` audit entry. The document page can now request translation into any enabled target language (not only Arabic) with a language selector. Uploads show a completion dialog that follows extraction to `READY` and links to the new document. Re-uploading byte-identical content for the same owner is rejected with HTTP 409 and the existing document title and id; migration `20261128000000_document_content_hash` stores that fingerprint. The translation-request card now receives the same enriched task DTO from `POST /api/documents/:id/translate`, so clicking “Translate to Arabic” no longer throws while rendering the new task; a fresh browser request returned HTTP 201 with language/provider attribution, showed live status with no console errors, and completed `818/818` with real Gemini translations and attribution. The reported DOCX fidelity failure was also re-verified: document `cmwzg3thn0043qn01vi5reqk2` reached `READY` with 21 bounded frames, 79 linked images, two reconstructed tables, no image-OCR text captions, and 14 EMF/WMF visuals safely skipped; `scripts/verify-docx.mjs` reproduces the check.

Latest local verification (2026-11-29): `npm test` passed 175 tests (18 shared, 88 API, 12 web, 57 worker) and `npm run build` passed for db, api, web and worker. Browser checks confirmed 897/897 parallel reader pairs aligned in two columns with linked selection and no console errors; `q` + language search returned the correct document in `/ar`, `/en` and `/fr` while the wrong language returned none; a real PNG cover uploaded with a document was served from a signed URL and rendered on all three homepages and library cards. The temporary probe document was deleted and returned `404` afterwards. The manual workspace was verified separately with `MANUAL_TRANSLATION_VERIFY=PASS`: the ar/en/fr pages rendered localized titles and the two-column grid, a plain user received `403`, two human versions were saved with `origin=HUMAN`/`provider=HUMAN`/`model=manual` and attribution, a repeat save skipped both paragraphs, and the `MANUAL_TRANSLATION_SAVED` audit row was present. That probe document was also deleted (`GET` 404).

## Operations

Administrators get a full management console at `/{locale}/admin`. It exposes analytics plus paginated, searchable tables for users, documents, translation tasks, translations, reviews, corrections, reports, translation memory, languages, categories, AI providers, approval policies, copyright reports, notifications, the translator credit ledger, language-pair rates and the read-only audit log. Creating users/languages/categories/providers/policies/notifications/rates, editing records, changing roles/statuses/states, settling credits and deleting records all call admin-only `/api/admin/*` endpoints with Zod-validated bodies; every mutation is audited. The acting administrator cannot change or delete their own account, and the last active administrator cannot be demoted, disabled or deleted. Documents can be added from the linked upload page because they require a real file. Deleting a user first removes their owned documents (including SILO objects) and then their dependent records. See `ARCHITECTURE.md` for the safety rules.

Password reset delivery uses SMTP. Configure `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASSWORD` (alias `SMTP_PASS`), `SMTP_FROM_NAME`, `SMTP_FROM_EMAIL` (or a single `SMTP_FROM`) and `PASSWORD_RESET_TTL_MINUTES` (default 30) in `.env`; without `SMTP_HOST` the forgot-password page displays a clearly labeled local recovery link for development. See `.env.example`.

One-shot S3 backup (separate bucket on the same endpoint by default; set `S3_BACKUP_*` for an off-host endpoint):

```bash
npm run backup:s3
# inside the stack: docker compose -f docker-compose.full.yml exec worker node scripts/backup-s3.mjs
```

For repeating backups, an opt-in Compose profile runs the same script on `S3_BACKUP_INTERVAL_MS` (default 24 h):

```bash
docker compose -f docker-compose.full.yml --profile backup up -d
```

Optional HTTPS termination with Caddy (requires DNS for both names and open ports 80/443):

```bash
SANADI_DOMAIN=library.example.com \
SANADI_S3_DOMAIN=files.example.com \
SANADI_EMAIL=admin@example.com \
docker compose -f docker-compose.full.yml -f docker-compose.tls.yml up -d --build
```

The main domain serves the web app and `/api`; the separate S3 domain serves presigned downloads so SILO signature validation keeps working. See `TESTING.md` for health and backup verification commands.

Docker disk maintenance (repeated local `npm run build` / `npm test` runs in ephemeral `node` containers create a large Build Cache; uploaded document objects are comparatively tiny):

```powershell
powershell -ExecutionPolicy Bypass -File .\scripts\docker-cleanup.ps1
```

This prunes only the build cache, stopped containers and dangling images; running services, volumes and uploaded files are untouched.

## Security & Performance Improvements

- **Rate Limiting** — `@nestjs/throttler` limits API requests to 30 per minute per IP (configurable via `APP_GUARD`).
- **Structured Logging** — `PinoLogger` emits JSON logs in production, pretty-printed logs in dev, with `x-correlation-id` propagation.
- **Content Security Policy (CSP)** — helmet CSP headers restrict scripts, styles, fonts, images and connect sources.
- **JWT Secret Guard** — in `NODE_ENV=production`, the API refuses to start if `JWT_SECRET` is missing, default, or shorter than 32 chars.
- **Redis Cache Layer** — `CacheService` caches repeated reads (library search, document metadata) with graceful degradation when Redis is unavailable.
- **Redis Resilience** — `keepAlive`, `maxRetriesPerRequest: null`, `retryStrategy`, and `connectionTimeout` added to Redis connections.
- **Two-Factor Authentication (2FA)** — TOTP-based 2FA with QR code setup via `/api/auth/2fa/*` endpoints (`speakeasy` + `qrcode`).
- **Virus Scanning** — ClamAV integration via `VirusScanService` scans all uploaded files before storage (`CLAMAV_ENABLED=true`).
- **Full-Text Search** — PostgreSQL `tsvector` + GIN index for fast library search (`searchVector` column on `Document`).
- **OpenTelemetry Tracing** — Distributed tracing with OTLP exporter (`ENABLE_TELEMETRY=true`).
- **GitHub Actions CI** — `.github/workflows/ci.yml` runs lint, typecheck, unit tests, security audit, and build on every push/PR.
- **Database Backup** — `npm run backup:db` runs `pg_dump` with gzip compression to `./backups/`.
- **Docker Optimization** — Multi-stage builds, non-root user (`sanadi`), healthcheck endpoint, reduced attack surface.
- **Web UI** — Dark mode (`ThemeProvider`), `Skeleton` loading components, `SkipLink` accessibility, ARIA patterns.

## Documentation

- `ARCHITECTURE.md` — system design, flows, ER diagram
- `PROJECT_STATUS.md` — verified progress and remaining work
- `apps/api` Swagger — full REST contract
