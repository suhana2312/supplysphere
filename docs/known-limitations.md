# Known Limitations & Explicitly Disclosed Mocks

Per Section 6 and Section 12 of the SupplySphere assessment handbook, every simulated, mocked, or offline-adapted component is transparently disclosed below:

| Component | Production Target | Local Sandbox / Current State | Reason |
|---|---|---|---|
| **HTTP Router Fallback** (`services/api/src/framework/app.mjs`) | Express 4 (`services/api/package.json`) | Zero-dependency Express-compatible `node:http` router | Evaluation sandbox has no outbound npm network access; Docker builds install real `express`, `cors`, `helmet`, `pg`, `ioredis`. |
| **Database Driver** (`services/api/src/db/sqlite-engine.mjs`) | PostgreSQL 16 (`pg` adapter + `database/migrations/001..006.sql`) | Node 24 built-in `node:sqlite` (`DatabaseSync`) with identical schema, CHECK/UNIQUE/FK constraints, ledger immutability triggers, and serialized `BEGIN IMMEDIATE` transactions | No local PostgreSQL daemon installed in sandbox; `pg-adapter.mjs` activates when `DB_DRIVER=postgres` + `DATABASE_URL`. |
| **Background Queue** (`services/worker/src/worker.mjs`) | Redis 7 + BullMQ | Durable SQLite `job_queue` table with retries, exponential backoff, DLQ, and manual replay | No local Redis daemon installed in sandbox; Docker Compose provisions real Redis 7. |
| **Shipping Carrier API** (`bookShippingLabel`) | Live FedEx/UPS/DHL REST API | Sandbox mock returning synthetic tracking numbers with real timeout, retry backoff, and circuit breaker logic | Educational project; no real carrier credentials or shipments. |
| **Outbound Email / Notifications** | SMTP / SendGrid / SES | Mocked worker handler (`sandbox_mock_email`) | Educational project; synthetic accounts only. |
| **Next.js Frontend Execution** (`apps/web/`) | Running Next.js 15 + React 19 + Tailwind + TanStack Query | Complete typed source code, Zod schemas, Vitest & Playwright specs authored; `npm install && npm run build` requires internet access to fetch npm packages | Offline sandbox prevented fetching `next`/`react` from `registry.npmjs.org`. |
| **Live Cloud Deployment / TLS Certs** | Cloud VM / managed hosting with DNS + Let's Encrypt HTTPS | Full production Docker Compose, Nginx TLS config, Prometheus alerts, and backup/restore scripts provided | No cloud credentials or domain provisioned in this environment. |
