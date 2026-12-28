# SupplySphere — 15 Mandatory Assessments Index

| # | Assessment | Key Implementation Paths | Verification / Evidence |
|---|---|---|---|
| **01** | Manufacturing Frontend | `apps/web/src/app/page.tsx`, `components/ui.tsx`, `lib/schemas.ts`, `lib/api-client.ts` | `apps/web/src/__tests__/schemas.test.ts`, `tests/e2e/supplysphere.spec.ts` |
| **02** | Manufacturing Backend APIs | `services/api/src/app.mjs`, `services/api/src/services/*.mjs` | `tests/api/supplysphere.test.mjs`, `docs/evidence/test-report-api.txt` |
| **03** | Supply Chain Database | `database/migrations/001..006.sql`, `database/rollbacks/`, `services/api/src/db/` | `scripts/validate_migrations.mjs`, ledger immutability & constraint tests |
| **04** | Industrial Authorization | `services/api/src/middleware/auth.mjs`, `services/api/src/services/auth.service.mjs` | Refresh rotation/reuse tests, supplier scoping, PO & adjustment approval-limit tests |
| **05** | Python MRP & Planning | `services/planning-service/app/main.py` | `test_planning.py` (9/9 passed), `benchmark-planning.json` (184.68 ms) |
| **06** | FastAPI Operations Analytics | `services/analytics-service/app/main.py` | `test_analytics.py` (7/7 passed), `benchmark-analytics.json` (175.33 ms) |
| **07** | Production Workflow Engine | `services/api/src/services/production.service.mjs`, `quality.service.mjs`, `dispatch.service.mjs` | Full WO reserve→release→complete→QC release→dispatch & traceability tests |
| **08** | Supply Chain Integrations | `services/api/src/services/integrations.service.mjs` | HMAC webhook, replay dedup, mock carrier retry, barcode parser, CSV/EDI import tests |
| **09** | Docker Manufacturing Stack | `infra/docker/*.Dockerfile`, `docker-compose.yml`, `staging`, `prod` | Multi-stage non-root Dockerfiles, healthchecks, named volumes |
| **10** | Git Domain Governance | `.github/CODEOWNERS`, `PULL_REQUEST_TEMPLATE.md`, `docs/git-governance.md` | Conventional commit history, migration validator, release tag `v1.0.0` |
| **11** | Manufacturing CI/CD | `.github/workflows/ci.yml`, `security.yml`, `release.yml` | Automated tests, schema/secret checks, non-root check, approval-gated prod release |
| **12** | Inventory & Production Testing | `tests/api/supplysphere.test.mjs` | Concurrent reservation (`Promise.all`), BOM math, UOM conv, duplicate GRN, genealogy, QC hold |
| **13** | Manufacturing API Docs | `docs/api/openapi.json`, `docs/api/supplysphere.postman_collection.json` | Complete REST + FastAPI OpenAPI 3.1 contracts & Postman v2.1 collection |
| **14** | Manufacturing Deployment | `infra/nginx/nginx.conf`, `infra/prometheus/`, `infra/scripts/backup.sh`, `restore.sh`, `docs/deployment.md` | Private internal network, TLS reverse proxy, Prometheus alerts, SHA-256 backups |
| **15** | Manufacturing Incident Simulation | `docs/incidents/runbooks.md`, `scripts/run_incident_simulation.mjs` | `docs/evidence/incident-simulation-report.json` (all 6 incidents verified) |

> **Transparency Note:** See [docs/known-limitations.md](../known-limitations.md) for clearly disclosed local sandbox adapters and mocked external carriers.
