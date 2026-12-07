# WebGenius API - Backend

NestJS backend for WebGenius platform with MongoDB, TypeORM, and v0 API integration for production-ready website generation.

## Admin diagnostics, analytics, and activity

Generations includes status/stack filters, error search and expandable run details. New records capture original/brief UTF-8 sizes and compression duration. Full-stack runs are labeled separately from React. Compression and full-stack planning failures are logged without charging credits. Historical records show missing telemetry as not recorded. Normal run duration starts after compression; preflight failure duration covers the failed preparation phase.

Usage Analytics (`GET /admin/analytics?days=30`, allowed range 1-366) groups runs by UTC day, stack, and user. The UI offers 7/30/90-day windows. Credits charged sums recorded actual credits from successful runs; estimates and failed/running runs are excluded. Provider dollar costs and token totals show unavailable when missing, with coverage counts for partial reports. Current generation integrations do not populate provider billing/token fields; these are not a provider invoice or dollar estimate. Older full-stack records cannot be distinguished from React. The disabled local frontend fallback does not produce standard usage records, and errors after frontend generation outside the website service may lack a separate failure record.

Admin Activity (`GET /admin/activity`) shows the latest 500 account, credit and template mutations. Endpoints retain JWT and admin/superadmin guards. A pending audit entry is saved before each mutation, containing actor/target identity snapshots and allowed metadata; completion records success/failure and HTTP status. Arbitrary request bodies, credentials, prompts and generated code are excluded. If the initial write fails the mutation does not run. If finalization fails after the mutation, the pending entry remains for investigation: pending does not mean failed and must not trigger automatic retries. Logging begins with this release; historical actions are not backfilled. Common credential patterns are redacted from provider errors before persistence/display.

Manual checks: expand a failed generation, change analytics periods, adjust credits with a reason, and verify actor/target/amount/result in Admin Activity. A rejected adjustment should be marked failed without changing the balance. Deleting an account retains historical activity identity snapshots. New telemetry starts with new runs; restart the backend if it is not running in watch mode.

## Long prompt compression

Regular and streaming website generation automatically summarize user prompts larger than 16,000 UTF-8 bytes for all three stacks: Next.js, React/Vite, and static HTML/CSS/JS. Short prompts are passed through unchanged. The original request stays in website/history storage; only the brief is sent to website generation. Images, template source, framework system instructions, and explicit full-stack contract overrides are kept separate from summarization.

The compressor uses the existing `OPENAI_API_KEY` and `OPENAI_BASE_URL` through the [Responses API](https://developers.openai.com/api/reference/resources/responses/methods/create). Its model defaults to `OPENAI_BACKEND_MODEL`, then `gpt-4.1-mini`. Long prompts are split on Unicode boundaries, summarized in original order (up to three concurrent calls), and reduced until the result fits the budget. No input tail is silently cut off. Summarization is lossy: the instructions preserve distinct requirements, literal text, links, design constraints, and corrections, but completeness still depends on the model.

Optional environment settings (defaults):

```env
PROMPT_COMPRESSION_MODEL=gpt-4.1-mini
PROMPT_COMPRESSION_THRESHOLD_BYTES=16000
PROMPT_COMPRESSION_TARGET_BYTES=8000
PROMPT_COMPRESSION_MAX_INPUT_BYTES=512000
PROMPT_COMPRESSION_TIMEOUT_MS=180000
```

The trigger and output budget use UTF-8 bytes as a conservative size measure, rather than assuming every language has the same characters per token. The target must be smaller than the trigger. Provider requests have a 60-second timeout within the total compression deadline. Completed summaries that are shorter than their input are retained and refined in another pass when above the final budget. The intermediate 6 KB target is guidance, not a reason to discard a completed summary that already fits the final 8 KB budget. Empty, incomplete, or non-shrinking output gets up to three attempts; output-token exhaustion doubles the output allowance on each retry (4096, 8192, 16384). Partial responses are never forwarded to generation. A compression failure stops before website generation and generation-credit deduction, with a retryable error. OpenAI summarization calls still incur provider charges and add latency. Prompts above the configured maximum return a clear request-size error. Automated tests mock the provider and do not incur API charges.

The summarizer returns a strict structured JSON response with a `brief` string and a schema-enforced character limit. The backend unwraps this field and checks actual UTF-8 bytes, since Unicode text can use multiple bytes per character. Invalid JSON is retried rather than passed to the generator. The configured compression model must support Responses structured outputs with string `maxLength` (the default `gpt-4.1-mini` does).

Backend terminal logs use a shared trace ID for each compression request. Events include `compression.started`, `compression.pass`, `compression.request`, `compression.response`, `compression.refine`, `compression.retry`, `compression.completed`, and `compression.failed`. They report framework/model, pass/part/attempt, response ID and status, incomplete reason, input/output sizes, token usage, and duration. HTTP errors report status, network code, provider error code/type, and request ID when available. Logs exclude prompt text, summary text, credentials, and provider error bodies.

## Generation stream interruptions

If a generation stream disconnects or closes prematurely after a v0 chat ID has been received, the backend polls that existing chat and saves the result through the normal finalization path. It does not submit another generation. Terminal handling is guarded so overlapping error/close/end events do not finalize or deduct credits twice. The browser receives a progress event and 15-second SSE heartbeat comments while recovery/finalization runs, followed by `website-saved` or `website-error`.

If no chat ID was received or polling fails, the usage record is marked failed and the client gets a clear error. No automatic generation retry is attempted because the provider may already have started work. Check History before submitting another request. This recovery applies to website generation streams; it does not change the website's CSS or visual-design instructions.

## Setup

1. Install dependencies:
```bash
npm install
```

2. Configure environment variables in `.env`:
```env
MONGODB_URI=mongodb://localhost:27017/webgenius
JWT_SECRET=your-secret-key
BACKEND_GENERATOR_URL=https://webgeniuss.onrender.com
BACKEND_PUBLIC_BASE_URL=https://webgeniuss.onrender.com
V0_API_KEY=your-v0-api-key
OPENAI_API_KEY=your-openai-api-key
OPENAI_BACKEND_MODEL=gpt-4.1-mini
# Keys: https://v0.app/chat/settings/keys — optional V0_API_URL, V0_PLATFORM_MODEL_ID
# Website generate/edit: attempt 1 = async + poll; attempts 2+ = sync (long POST) unless V0_WEBSITE_RETRY_WITH_SYNC=0. V0_RESPONSE_MODE only affects GET /website/v0-chat-check.
# Polling: V0_POLL_INITIAL_DELAY_MS (default 12000). V0_POLL_MAX_NOT_FOUND_MS (default 180000) caps total time spent in chat_not_found before retry. V0_POLL_INTERVAL_MS, V0_POLL_MAX_MS, V0_POLL_MAX_BACKOFF_MS, V0_GET_CHAT_TIMEOUT_MS.
# V0_CREATE_USE_AXIOS_FIRST=0 to use SDK fetch first; default axios first for POST /chats. V0_CREATE_ASYNC_TIMEOUT_MS (default 180000), V0_CREATE_TIMEOUT_MS for sync (default 600000)
# Windows: main.ts sets dns ipv4first unless V0_DNS_IPV4_FIRST=0 (helps some Undici fetch failures).
# If v0 still returns 401 after rotating its key, remove stale V0_API_KEY values from Windows User/System environment variables (they override `.env` unless you use load-env override — already enabled in `src/load-env.ts`).
# Debug: set V0_DEBUG_AUTH=1 to log key length and base URL on startup (no secret printed).
# ... see .env.example for all variables
```

3. Start MongoDB (if running locally):
```bash
mongod
```

4. Run the server:
```bash
npm run start:dev
```

## Project Structure

```
src/
├── entities/          # TypeORM entities
├── auth/             # Authentication module
├── user/             # User management
├── prompt/           # Prompt history
├── website/          # Website generation
├── subscription/     # Subscription plans
└── role/             # Role management
```

## API Documentation

See main README.md for API endpoints.
# Full-stack MVP generation

`POST /fullstack/generate` creates a shared application blueprint, asks OpenAI for a small plain Node.js/Express backend, derives the React UI prompt from the same API contract, and sends that UI prompt through the existing v0 pipeline. Both halves are saved on one website record.

Required backend environment variables:

```env
OPENAI_API_KEY=your-openai-api-key
OPENAI_BACKEND_MODEL=gpt-4.1-mini
```

`OPENAI_BACKEND_MODEL` is configurable so model upgrades do not require a code change. The model generates `routes.js`, `package.json`, `data.json`, and optionally `.env.example`. WebGenius adds its tested `server.js`, `auth.js`, and compiled `access-policy.json`; only pinned `express`, `cors`, and `dotenv` dependencies are installed. Keep `V0_API_KEY` configured separately for frontend generation; `OPENAI_API_KEY` also powers experience planning. This endpoint generates and stores the backend before its preview runtime is started.

## Product-specific full-stack planning

New full-stack requests first produce a versioned `fullStackExperience`: functional and design briefs, named pages with public/authenticated access, and an initial destination. Explicit design choices and later corrections take priority. Original long prompts are extracted in ordered chunks before merging, preserving visual requirements alongside backend requirements. Original prompt history remains unchanged. `FULLSTACK_EXPERIENCE_MODEL` optionally overrides the planner model (otherwise `OPENAI_BACKEND_MODEL`, then `gpt-4.1-mini`).

The production frontend uses a strict 5,000 UTF-8 byte user-message budget again. The frontend prompt uses the earlier plain API-line format and small system instructions, with an added product-specific design section. Endpoint methods, paths, access, request fields and complete response shapes are written directly; column tables are not used. All endpoints, request fields, response shapes and access rules remain present. Pages retain their paths, names and access. The remaining budget holds the product-specific design and workflows, summarized together only when necessary. Universal integration rules live in the system instructions. Exact colors and image URLs are checked after summarization; an incomplete or oversized brief fails before submitting to v0. If the contract itself leaves insufficient room for design, split the application rather than silently truncating APIs. Small requests skip summarization. Original prompts and saved experience plans stay unchanged. This restores a size guardrail, not a guarantee of provider latency or visual quality.

Full-stack polling distinguishes provider failure (502) from an unfinished generation (504, `V0_GENERATION_PENDING`). An unfinished response includes `v0ChatId`, also saved in generation diagnostics, and never triggers an automatic duplicate submission. Check that existing chat on the provider before requesting another generation. Smaller prompts and concise shared frontend code reduce overhead; provider completion time is not guaranteed. Planning, compaction, backend, frontend, polling and overall generation timings are logged separately. Frontend-only polling is unchanged.

Public pages open directly; only protected pages receive login gates. Public business APIs use `GET`/`POST /api/public/:ownerId/...`, where the trusted auth store resolves the account ID returned by signup/login. Generated management screens can present share links using that ID. Public reads must filter to published records for that owner; submissions use the server-resolved owner and reject ownership fields from the body. Unknown owners return 404. The platform rebuilds an exact method/path access manifest from the validated contract; all undeclared routes remain protected. Generated handlers still implement publication filtering, field projection and record ownership, so review generated results before production use.

Edits preserve the saved experience. Design-only edits keep APIs; backend edits preserve existing design and access unless a permission change is explicitly requested. Existing projects retain their behavior until edited or regenerated, and missing access remains authenticated. Frontend-only generation is unchanged. Update local and remote backend-generator installations together: remote plans must match the trusted templates and compiled policy. The optional local frontend builder is a development fallback; visual acceptance applies to the normal provider-generated frontend.

Runtime controls:

- `POST /fullstack/:id/backend/start`
- `POST /fullstack/:id/backend/stop`
- `GET /fullstack/:id/backend/status`
- `ALL /fullstack/runtime/:id/api/*` (public preview gateway)

The local runner installs only approved dependencies with lifecycle scripts disabled and launches the generated server with a reduced environment. It is suitable for a controlled MVP/private beta, not strong production isolation.

## Authentication in newly generated full-stack apps

New full-stack backends include the following routes. Through the preview gateway, prefix each path with `/fullstack/runtime/<runtime-id>` (use the project's `backendPreviewUrl`; remote generation may use a different runtime ID).

| Method | Path | Request | Result |
| --- | --- | --- | --- |
| POST | `/api/auth/signup` | `{ email, password, name? }` | 201: `{ user, token, expiresAt }` |
| POST | `/api/auth/login` | `{ email, password }` | 200: `{ user, token, expiresAt }` |
| GET | `/api/auth/me` | Bearer token | 200: `{ user }` |
| POST | `/api/auth/logout` | Bearer token | 200: `{ ok: true }`; revokes that session |

Passwords must contain 12–128 characters. Emails are normalized; duplicate signup returns 409. Invalid credentials return 401 and repeated attempts return 429. `user` contains only `id`, `email`, and `name`. Sessions expire after 24 hours; clients send `Authorization: Bearer <token>`. The platform's JWT is not a generated-app credential. Business routes require authentication before model-written handlers execute unless explicitly declared public in the platform-compiled access manifest; `/api/health` remains public. Generated routes receive `req.user` and are instructed to enforce record ownership for user-specific data.

The supplied auth module uses Node's scrypt with random salts and timing-safe hash comparisons. Account records and hashed session tokens live in `auth-data.json`, separate from business data. Writes are serialized and atomic; corrupt credential files fail closed. Passwords and raw tokens are never saved. The file is created at runtime, remains across ordinary stop/start cycles, and is not part of generated source files. Disk loss or an ephemeral-host redeployment loses these records: durable database storage is still future work. This file store supports one server process per generated app.

The frontend generation contract includes the auth endpoints, in-memory token handling, login/signup screens for protected flows, and handling for expired sessions. Generated users sign in again after refreshing. Use HTTPS when publishing the app outside local development.

Existing generated projects are unchanged; generate a new full-stack project to use this contract. When `BACKEND_GENERATOR_URL` points to another WebGenius installation, update both services together. Remote plans with a different auth template are rejected instead of silently accepting unverified authentication code.

Validation: `npm test -- --runInBand` includes real HTTP tests of the exact shipped server/auth templates, storage inspection, concurrent duplicate signup, session expiry/revocation, restart persistence, generation assembly, and gateway authorization forwarding. These tests use mocked AI responses and do not spend provider credits.

## Vercel deployment for generated frontends

Open a generated project in the dashboard and click **Deploy**. The dialog shows the latest deployment, refreshes building status, and provides an **Open deployed website** link when Vercel reports READY. Clicking **Deploy frontend** publishes source to the configured Vercel account; opening the dialog only reads status. Deploy again after editing to publish the latest code.

Configure these variables on the WebGenius backend and restart it:

```env
VERCEL_TOKEN=your-vercel-access-token
# Optional: target a specific Vercel team
VERCEL_TEAM_ID=team_your_team_id
```

Create the token in Vercel account settings and grant it access to the intended account/team. Keep it on the backend, never in a frontend `VITE_` variable. Deployments use a separate project name `webgenius-<website-id>` for each generated website. The configured Vercel account receives hosting/build usage; WebGenius does not deduct generation credits for deployment. Vercel deployment protection/account rules still determine who can open the resulting URL.

- React/Vite: packages saved components, entry point, styles and build settings. SPA routes fall back to `index.html`; assets keep their normal paths.
- HTML: publishes `index.html`, CSS and JavaScript without an npm build.
- Next.js: retrieves the latest completed full source from the website's v0 chat using the existing `V0_API_KEY`. This preserves native routes and dependencies that are absent from the simplified preview. A missing/incomplete v0 source cannot be deployed through this option.
- Full-stack apps: this publishes the frontend only. Enter a public HTTPS backend base URL (without a trailing `/api`). Vercel rewrites `/api/*` to that backend so relative API calls stay same-origin. For a WebGenius preview runtime, use its complete hosted base, e.g. `https://your-backend.example.com/fullstack/runtime/<runtime-id>`. A local URL is insufficient; the runtime's existing uptime and file-persistence limitations still apply. Use a separately hosted durable backend for production.

The package excludes environment files, private keys, local caches and separately generated backend files. It replaces package lifecycle scripts with the framework build command and uses `npm install --ignore-scripts`. Packages that require install hooks may need a manual deployment. Inline deployment is limited to 500 files and 4 MB; larger projects need the Vercel CLI. Generated code can still fail a Vercel build: inspect its build logs, fix the project, and deploy again.

If the hosted backend enforces an Origin allowlist, add the deployed frontend origin there. For a WebGenius backend, append the deployed origin to its comma-separated `FRONTEND_URL` setting and restart it. The API proxy does not override the backend's own access rules.

Authenticated endpoints: `GET /website/:id/vercel` and `POST /website/:id/vercel` (optional `{ backendUrl }`). Both enforce ownership. State is stored separately in `website_deployments`; only the stored provider deployment ID is polled. Failed network submissions are marked UNKNOWN and never automatically retried. Check Vercel before resubmitting to avoid a duplicate. The submission lock is per process; multi-instance operation needs a distributed lock.

Implementation references: [create deployment](https://vercel.com/docs/rest-api/deployments/create-a-new-deployment), [deployment status](https://vercel.com/docs/rest-api/deployments/get-a-deployment-by-id-or-url), and [external rewrites](https://vercel.com/docs/routing/rewrites). Automated tests mock Vercel/v0 and do not publish externally.
