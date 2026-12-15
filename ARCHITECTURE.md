# Architecture — SANADI MUSTANADI

## System overview

```mermaid
flowchart LR
  Browser[Next.js 15 Web] -->|REST / JWT| API[NestJS API]
  API --> PG[(PostgreSQL + pgvector)]
  API --> Redis[(Redis / BullMQ)]
  API --> Silo[(SILO S3 storage, MinIO-compatible API)]
  Worker[BullMQ Worker] --> PG
  Worker --> Redis
  Worker --> Silo
  Worker --> AI[AI providers: OpenAI / Anthropic / Gemini / dev-mock]
```

All authorization decisions are made in the API. The frontend never receives private storage keys or AI credentials. Generated downloads are exposed only as short-lived presigned URLs.

## Request lifecycle

1. **Upload** — `POST /api/documents/upload` validates extension, MIME, size and metadata, computes a SHA-256 `contentHash` and rejects byte-identical content already owned by the same user (`409`, with the existing title and id), stores the immutable original in object storage, creates `Document` + `DocumentVersion` v1 and enqueues `extract-document`. An optional `cover` part is validated by magic bytes (JPEG/PNG/WebP only, max 5 MB), stored under `covers/` in SILO, and linked through `Document.coverStorageKey`; document and library DTOs expose a short-lived inline signed `coverUrl`, which `DocumentCard` renders on home shelves and library cards. The upload page offers a cover picker with preview and shows a dialog immediately after the POST that updates when extraction reaches `READY`.
2. **Extraction** — the worker reads the object and converts DOCX/legacy DOC/PDF/LaTeX/markdown into a structured block tree with stable UUIDs. Legacy binary Word `.doc` files are parsed in-process with `word-extractor` and fall back to `antiword`/`catdoc`; DOCX, RTF, HTML and plain text renamed to `.doc` are detected from their magic bytes, and a renamed DOCX still uses the structured OOXML parser. DOCX uses a minimal OpenXML parser instead of flattened HTML: Word text boxes become frame-marked blocks with position/size/border metadata, tables become `TABLE` blocks with `metadata.rows`, and every embedded raster image becomes an `IMAGE` block linked to its `VisualElement` and served through a permission-checked signed inline URL. Embedded-image OCR stays with the visual as metadata rather than becoming a text caption; only rasterized scanned pages create `CAPTION` blocks. Non-raster vectors such as EMF/WMF are marked `UNSUPPORTED_FORMAT` and skipped before Tesseract so they cannot crash the worker. PDFs with little or no text layer are rasterized locally with `pdftoppm` and OCRed as page visuals. The shared local Tesseract worker loads the bundled English, Arabic and French `traineddata` assets listed in `OCR_LANGUAGES` (default `eng+ara+fra`). Retained Tesseract word boxes feed local heuristic reconstruction of table cells, chart axes/legend and diagram nodes/connectors, stored in `VisualElement.coordinates.semantic` and caption metadata with no AI/network call. When `VISION_ANALYSIS_ENABLED=true`, an opt-in Gemini vision pass adds a bounded `VisualElement.coordinates.aiSuggestion` (`status: PENDING_REVIEW`, `reviewRequired: true`, provider/model attribution) beside the unchanged local reconstruction; failures keep the local result, and no simulated provider is ever used as a fallback. An authorized reviewer can then accept or reject that suggestion through `POST /api/documents/:id/visuals/:visualId/review`: accepted output is attributed to the reviewer and may inform translation/TM context, while pending or rejected output is withheld from ordinary readers. The document then enters `READY`.
3. **Translation** — translation is explicitly requested after upload: the document page exposes a localized target-language selector (any enabled language except the source) with live progress/errors, and the reader links back when the selected language has no translation yet. `POST /api/documents/:id/translate` creates one `TranslationTask` per target language (idempotency keyed), stores a correlation ID, enqueues `translate-blocks`, and returns the same enriched task DTO used by `GET /api/documents/:id/tasks` (including `targetLanguage`, provider and model) so the request card can render immediately. The worker searches approved Translation Memory entries first, then calls the configured AI provider in small contextual batches; only human-accepted visual context is added. Embedding providers are probed once per process: an unusable OpenAI key is negatively cached for that process and the worker continues with the labeled `local-hash-v1` vector instead of retrying per block. Every provider call is recorded in `AiCallMetric` with provider/model, status, latency, queue wait, token usage and a catalog-labeled cost estimate. API responses echo `x-correlation-id`, and worker logs carry it through queue jobs. Each segment gets a `Translation` plus an immutable `TranslationVersion`. UI estimates come from the preflight endpoint `POST /api/ai/estimate`; actual usage is read from `GET /api/ai/usage`.
4. **Evaluation** — reviewers rate a specific version (one review per reviewer per version), propose corrections that create new versions when accepted, vote and report critical errors. A submitter owns at most one `TranslationCorrection` per paragraph (`Translation` = source block + target language), enforced by `UNIQUE (translationId, proposedById)`; `POST /translations/:id/corrections` upserts that row and `PATCH /corrections/:id` updates it only for its author. Selecting a paragraph in the reader loads that row and its state badge; accepted rows are immutable (their credit is final), while rejected rows can be revised and reopened with stale votes removed.
5. **Approval** — `POST /api/translations/:id/approve` evaluates the default or document-specific `ApprovalPolicy`. Default: ≥5 independent reviewers, average ≥4.5, no open CRITICAL report, no suspicious voting. Admin override is recorded in `ApprovalRecord`. Approved segments create `TranslationMemory` entries.
6. **Publication** — the owner publishes a translated language for a PUBLIC document. Only published, approved segments appear in the public library and become downloadable.
7. **Export** — `POST /api/documents/:id/download` enforces per-document permissions and enqueues `export-file` for new formats. The worker generates PDF/DOCX/TXT/MD, XeLaTeX source or bilingual PDF, stores it and records `GeneratedFile`. Structured `TABLE` blocks are rendered as real tables (Markdown pipe tables, LaTeX `tabular`, DOCX tables) and image placeholders are excluded; text-box blocks keep a bounded/quoted presentation where the target format supports it. `GET /api/downloads/:fileId/url` issues a time-limited URL and records `DownloadHistory`.
8. **LaTeX workspace** — the reader loads generated or uploaded `.tex` source through a validated API and submits edits to a dedicated BullMQ queue. The worker compiles them with XeLaTeX (`-no-shell-escape`, size/timeout limits, captured logs); generated source uses `fontspec` + `polyglossia` rather than LuaTeX-only `babel[bidi=basic]`. The result is stored as `LATEX_PREVIEW` and returned through a signed inline URL for preview and download.
9. **Deletion and editing** — `DELETE /api/documents/:id` independently rechecks `manage` access. The document DTO exposes `canManage` in both list and detail responses, so only owners/admins see the localized edit and delete actions rendered beside “تفاصيل” on the dashboard (delete is also available from the document Details card). Editing uses `PATCH /api/documents/:id` with an allowlisted metadata set. Deletion records generated export storage keys, cascades all document-owned rows, removes the original/cover/generated objects from SILO, writes a `DOCUMENT_DELETE` audit entry, and refreshes the dashboard with a notification.
10. **Password recovery** — `POST /auth/forgot-password` always returns a generic message to prevent account enumeration, issues a random token stored only as a SHA-256 hash with a 30-minute expiry (`PasswordResetToken`), invalidates earlier outstanding tokens and delivers a localized link via real SMTP. When SMTP is absent, the API explicitly returns a clearly labeled local recovery link instead of claiming an email was sent. `POST /auth/reset-password` validates the unused, unexpired hash, sets a bcrypt hash, invalidates remaining tokens and writes `PASSWORD_RESET_*` audit entries. All user actions (reviews, corrections, reports, translation requests, uploads, edits, deletes and auth outcomes) surface a global toast notification in the browser.
11. **Administration** — `/{locale}/admin` is available only to users with `ADMIN_ACCESS` and renders analytics plus users, documents, translation tasks, translations, reviews, corrections, reports, translation memory, languages, categories, AI providers, approval policies, copyright reports, notifications and a read-only audit trail. Create/edit/status/role/delete actions call `/api/admin/*`, where the controller class applies the permission guard and each body/query is validated by parameter-level Zod pipes. Allowlists limit writable fields; user responses never expose `passwordHash`. The acting administrator cannot change or delete their own account, and the last active `ADMIN` cannot be demoted, disabled or deleted. Every mutation writes an audit entry. User deletion first removes owned documents through `DocumentsService.remove` so SILO objects are cleaned up, then clears dependent rows. `GET /admin/users` remains an array for the acceptance script, while `/admin/users/paged` serves `{items,total}` to the UI. Documents are added through the normal upload page because they require real file storage and extraction.
12. **Translation-memory transparency** — `/{locale}/memory` shows the actual reusable evidence rather than only counters. `GET /translation-memory/dashboard` reports total/approved/reusable counts, summed reuse, language pairs and enriched top entries. `GET /translation-memory/entries` is paginated, filterable and searchable, but applies the same eligibility filter as reuse: `APPROVED`, quality ≥ 4, real provider/model, `allowPublicTmReuse=true` and no copyright review. Every listed row carries source/target language, document link, provider/model, translator attribution, quality, reuse count and dates. `GET /translation-memory/search` adds match type, score, vector score and the labeled embedding provider. Row-level “use in search” feeds a sentence back into the search form; simulated or restricted entries are never published.
13. **Translator earnings** — `TranslationCreditRate` stores an admin-managed USD amount and the number of source words that amount covers for each language pair (for example `$5 / 20 words`); absent a configured row, the system uses `$1 / 100 words` with a 0.25 correction share and records `rateSource=default` on the entry. Approving a first human-authored version credits its creator the full amount; accepting a correction credits the proposer the configured share. AI versions are never paid as human work, and correction-derived versions are not paid again on approval. Each `TranslationCreditEntry` is keyed by `(sourceType, sourceId)` so repeated evaluations cannot double-pay, and snapshots the payee, words, USD amount, word base, factor and amount. The amount is `round4((sourceWords / wordBase) * usdPerWords * factor)`. Entries start `OUTSTANDING`; `POST /admin/credit-entries/:id/settle` requires a note, records the settling admin and writes an `ADMIN_CREDIT_SETTLED` audit entry. Users read their own balance/ledger/rates through `/me/credits*` and the `/{locale}/balance` page; admins create/edit/delete rates in `/{locale}/admin` with `ADMIN_CREDIT_RATE_*` audits. Later rate changes never alter existing ledger rows because each row keeps its own snapshot. No payment provider is ever contacted, and deleting a user keeps historical entries with `payeeId=SetNull`.
14. **Reader and library browsing** — in parallel reader mode each source block and its translation are rendered as one two-column grid row (`block-<id>` next to `block-<id>-translated`), so the source and translation columns remain directly side by side and row-aligned regardless of text length; clicking either paragraph selects the same stable block id and highlights both. `GET /library/search` combines the text query with language and category filters using `AND`; the language filter matches documents written in that language or published with a translation into it. The web library reads `q`, `language` and `category` from the URL, debounces input and aborts stale requests, and shows localized language-filter help in ar/en/fr.
15. **Manual translation workspace** — `/{locale}/documents/:id/translate` renders every non-image content block as a heading or paragraph in a two-column source/editable-target grid with a target-language selector, untranslated-only filter, progress, unsaved-change count and localized attribution/status badges. `POST /api/documents/:id/manual-translation` validates the enabled target language and that every block belongs to the current document version, then in one transaction skips blank/unchanged fields and creates or replaces a `Translation` + `TranslationVersion` with `origin=HUMAN`, `provider=HUMAN`, `model=manual`, `createdById=author`, `sourceHash`, `isCurrent=true` and localized attribution in metadata. The segment returns to `PENDING` with scores reset, so the normal review/approval policy and translator-credit hooks remain authoritative; a `MANUAL_TRANSLATION_SAVED` audit entry records counts. The document DTO exposes `canTranslate` for link visibility, but the API independently enforces `document:translate` access plus `translation:correct`, so public read-only visitors cannot write manual translations.

## Database model (Mermaid ER)

```mermaid
erDiagram
  USER ||--o{ DOCUMENT : owns
  USER }o--|| ROLE : has
  ROLE ||--o{ ROLE_PERMISSION : grants
  PERMISSION ||--o{ ROLE_PERMISSION : used_by
  DOCUMENT ||--|{ DOCUMENT_VERSION : has
  DOCUMENT }o--|| LANGUAGE : original_language
  DOCUMENT }o--o| DOCUMENT_CATEGORY : categorized_as
  DOCUMENT ||--o{ CONTENT_BLOCK : contains
  CONTENT_BLOCK ||--o{ CONTENT_BLOCK : parent_of
  CONTENT_BLOCK ||--o{ TRANSLATION : translated_as
  CONTENT_BLOCK ||--o{ VISUAL_ELEMENT : visual
  VISUAL_ELEMENT ||--o{ VISUAL_REVIEW_RECORD : review_history
  USER ||--o{ VISUAL_REVIEW_RECORD : visual_reviews
  DOCUMENT ||--o{ DOCUMENT_LANGUAGE : available_in
  LANGUAGE ||--o{ DOCUMENT_LANGUAGE : used_in
  TRANSLATION ||--|{ TRANSLATION_VERSION : versions
  TRANSLATION_VERSION ||--o{ TRANSLATION_REVIEW : reviewed_by
  TRANSLATION_VERSION ||--o{ TRANSLATION_CORRECTION : corrected_by
  TRANSLATION_VERSION ||--o{ TRANSLATION_REPORT : reported
  TRANSLATION_VERSION ||--o{ APPROVAL_RECORD : approval
  TRANSLATION_CORRECTION ||--o{ TRANSLATION_VOTE : votes
  TRANSLATION_VERSION ||--o{ TRANSLATION_MEMORY : stored_in
  DOCUMENT ||--o{ TRANSLATION_TASK : tasks
  AI_PROVIDER ||--o{ AI_MODEL : models
  AI_PROVIDER ||--o{ TRANSLATION_TASK : chosen
  DOCUMENT ||--o{ GENERATED_FILE : generated
  DOCUMENT ||--o{ DOWNLOAD_HISTORY : downloads
  DOCUMENT ||--o{ READING_HISTORY : reads
  DOCUMENT ||--o{ BOOKMARK : bookmarked
  DOCUMENT ||--o{ DOCUMENT_PERMISSION : grants
  DOCUMENT ||--o{ COPYRIGHT_REPORT : reports
  USER ||--o{ PASSWORD_RESET_TOKEN : recovers_with
  APPROVAL_POLICY ||--o{ APPROVAL_RECORD : applied
  USER ||--o{ TRANSLATION_CREDIT_ENTRY : earns
  USER ||--o{ TRANSLATION_CREDIT_ENTRY : settles
  LANGUAGE ||--o{ TRANSLATION_CREDIT_RATE : source_pair
  LANGUAGE ||--o{ TRANSLATION_CREDIT_RATE : target_pair
  TRANSLATION_CREDIT_RATE ||--o{ TRANSLATION_CREDIT_ENTRY : prices
```

## Security boundaries

- JWT bearer authentication; role permissions resolved server-side on every request.
- Guards: `JwtAuthGuard` and `PermissionGuard`; `@Public()` only for health, library/languages/categories.
- `DocumentAccessService` evaluates owner grants and document-level copyright flags for every read, translation, correction and download.
- Uploaded files are untrusted: extension allowlist, size limits, isolated storage, and no LaTeX compilation in the HTTP process. Workspace source is validated and compiled in a separate BullMQ worker with shell escape disabled, bounded source size, a compile timeout and an inline signed PDF preview.
- AI prompts treat source content as data (`<source>` tags) and validate numeric tokens after translation.
- Audit records for uploads, metadata changes, permission changes, approvals, overrides and copyright actions.
- Admin mutations are additionally protected by a class-level `ADMIN_ACCESS` guard, per-parameter Zod validation, allowlisted update fields and server-side self/last-admin guards. `passwordHash` is stripped from all admin user responses; the audit trail is read-only in the UI. Deleting a user routes owned documents through the document service so storage objects are removed before dependent rows are cleared.
- Credit ledger mutation is admin-only and audited. Users can read only their own entries through `/me/credits*`; rates are read-only to them. Credit balances are accounting records, not payment instructions: no payment provider is contacted, and settlement only stores a note, timestamp and settling administrator.

## Operations and observability

- `GET /api/health` is public and probes PostgreSQL (`SELECT 1`), Redis (`PING`) and SILO (`bucketExists`) in parallel. It returns HTTP 200/`status: ok` or HTTP 503/`status: degraded` with per-dependency states; Compose applies it as the API healthcheck and uses an HTTP probe for the web app.
- Worker provider calls are recorded in `AiCallMetric` with correlation, document and optional user attribution. Token figures come from the provider response or a labeled heuristic, and cost is computed only from a catalog rate; without one the API reports `pricingKnown: false`. Document and block DTOs strip pending/rejected AI visual suggestions, and only accepted suggestions enter translation/TM context.
- `scripts/backup-s3.mjs` is a MinIO-client copy from `S3_BUCKET` to `S3_BACKUP_BUCKET`, optionally on a different `S3_BACKUP_ENDPOINT`, with optional prefix and response-size verification. It refuses same-bucket copies by default; `scripts/backup-loop.mjs` repeats it on `S3_BACKUP_INTERVAL_MS` inside an opt-in Compose `backup` profile.
- `docker-compose.tls.yml` overlays a Caddy reverse proxy: `SANADI_DOMAIN` serves the Next.js app and `/api`, while `SANADI_S3_DOMAIN` proxies SILO and preserves the external Host header required by presigned URL signatures. The overlay rewrites the web build's `NEXT_PUBLIC_API_URL` and the API's `S3_PUBLIC_ENDPOINT`.

## Extensibility

- New languages: admin UI/API; no code changes.
- New AI providers: implement `AIProvider` in `apps/worker/src/ai/providers.ts` and add a seeded `AIProvider` row.
- New block types: add to `BlockType` enum; parser can be extended without changing the API shape.
- EPUB: add an extractor implementing `extractRawText`.
- Semantic TM: populate the existing `embedding vector(1536)` column and add a pgvector cosine query.
