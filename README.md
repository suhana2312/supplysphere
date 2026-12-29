# SupplySphere — Project 15

**Procurement, Warehouse, Production Planning & Quality Management Platform**  
*Version 1.1.0 · Complete 15-Assessment Implementation*

![SupplySphere CI](https://github.com/suhana2312/supplysphere/actions/workflows/ci.yml/badge.svg)
![Security Scans](https://github.com/suhana2312/supplysphere/actions/workflows/security.yml/badge.svg)

## Live Public Links

| Service | Public HTTPS URL | Notes |
|---|---|---|
| **Web App (Enterprise ERP UI)** | https://supplysphere-web-mauve.vercel.app/ | Includes 1-click Quick Demo Sign-In for all 6 roles |
| **Core Business API (Health)** | https://supplysphere-api-mu.vercel.app/health | REST base: `https://supplysphere-api-mu.vercel.app/api/v1` |
| **Core API (Readiness & Metrics)** | https://supplysphere-api-mu.vercel.app/ready · https://supplysphere-api-mu.vercel.app/metrics | DB readiness check & Prometheus scrape endpoint |
| **MRP & Planning (FastAPI Swagger)** | https://supplysphere-planning.vercel.app/docs | Health: https://supplysphere-planning.vercel.app/health |
| **Operations Analytics (FastAPI Swagger)** | https://supplysphere-analytics.vercel.app/docs | Health: https://supplysphere-analytics.vercel.app/health |
| **GitHub Repository** | https://github.com/suhana2312/supplysphere | Release tags: `v1.0.0`, `v1.1.0` |
| **GitHub Actions CI/CD** | https://github.com/suhana2312/supplysphere/actions | Automated tests, scans, Docker builds & releases |

> **Note:** On Vercel serverless, `supplysphere-api` runs in seeded in-memory `node:sqlite` demo mode (resets on cold starts). Attach PostgreSQL and set `DB_DRIVER=postgres` + `DATABASE_URL` for persistent storage. See [docs/known-limitations.md](docs/known-limitations.md).

## Quick Start

### 1. Prerequisites
- **Node.js 22+** (Node 24 recommended for native `node:sqlite` zero-infra local runs)
- **Python 3.12+** with `pip`
- **Docker & Docker Compose** (for full PostgreSQL 16 + Redis 7 + Nginx production stack)

### 2. Environment Setup
```bash
cp .env.example .env
# Edit .env with strong random values before running staging/production Docker stacks
```

### 3. Run Locally (Zero-Infra Sandbox Mode)
```bash
# Core Business API (uses node:sqlite ACID engine when DB_DRIVER != postgres)
npm run dev:api

# Python MRP & Planning Service (FastAPI :8001)
cd services/planning-service && uvicorn app.main:app --reload --port 8001

# Python Operations Analytics Service (FastAPI :8002)
cd services/analytics-service && uvicorn app.main:app --reload --port 8002

# Background Job Worker
npm run dev:worker

# Next.js Frontend (after npm install)
cd apps/web && npm install && npm run dev
```

### 4. Run Full Docker Stack
```bash
docker compose up --build                         # Local full stack
docker compose -f docker-compose.yml -f docker-compose.staging.yml up --build
docker compose -f docker-compose.yml -f docker-compose.prod.yml up -d
```

### 5. Run Automated Verification & Tests
```bash
node scripts/validate_migrations.mjs              # Sequential SQL migration & rollback check
node scripts/check_secrets.mjs                    # Secret scan
node --test tests/api/*.test.mjs                  # API, RBAC, Concurrency, Workflow, Integrations & Incident tests
node scripts/run_incident_simulation.mjs          # Assessment 15 executable incident simulations

cd services/planning-service && pytest -v && python benchmark.py
cd services/analytics-service && pytest -v && python benchmark.py
```

## Synthetic Demo Accounts
All accounts share password `Supply@2026!` (override via `SEED_DEMO_PASSWORD`). Synthetic data only — no real PII.

| Role | Email | Approval Limits (PO / Adj) |
|---|---|---|
| Finance Officer | `finance@supplysphere.local` | `$500,000` / `$100,000` |
| Procurement Officer | `procurement@supplysphere.local` | `$25,000` / `$0` |
| Production Planner | `planner@supplysphere.local` | `$5,000` / `$1,000` |
| Warehouse Operator | `warehouse@supplysphere.local` | `$0` / `$500` |
| Quality Inspector | `quality@supplysphere.local` | `$0` / `$0` |
| Supplier (Apex) | `supplier.apex@supplysphere.local` | Own POs only |
| Supplier (Nova) | `supplier.nova@supplysphere.local` | Own POs only |

## Documentation & Submission Artifacts
- **Architecture, ER & Data-Flow Diagrams:** [docs/architecture.md](docs/architecture.md)
- **All 15 Assessments Matrix:** [docs/assessments/INDEX.md](docs/assessments/INDEX.md)
- **Database Schema & Concurrency Design:** [database/README.md](database/README.md)
- **OpenAPI 3.1 Spec & Postman Collection:** [docs/api/openapi.json](docs/api/openapi.json), [docs/api/supplysphere.postman_collection.json](docs/api/supplysphere.postman_collection.json)
- **Git Governance:** [docs/git-governance.md](docs/git-governance.md)
- **Deployment, Backup & Monitoring:** [docs/deployment.md](docs/deployment.md)
- **Incident Runbooks (Assessment 15):** [docs/incidents/runbooks.md](docs/incidents/runbooks.md)
- **Known Limitations & Disclosed Mocks:** [docs/known-limitations.md](docs/known-limitations.md)
- **Captured Test & Benchmark Evidence:** [docs/evidence/](docs/evidence/)

## Maintainer
- **Suhana Krishna** ([@suhana2312](https://github.com/suhana2312))
