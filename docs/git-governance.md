# Git Domain Governance (Assessment 10)

## Branch Protection Policy
- `main`: protected; direct pushes disabled. Requires **≥ 1 CODEOWNERS approval**, passing CI (`schema-and-secrets`, `api-tests`, `python-services`, `docker-build`), linear history or squash merge, and resolved review conversations.
- `develop`: integration branch for feature PRs.
- Feature branches: `feat/<domain>-<slug>`, `fix/<domain>-<slug>`, `chore/<scope>-<slug>`.

## Domain Ownership
Enforced via [.github/CODEOWNERS](../.github/CODEOWNERS). Critical changes to `/database/migrations/`, `/services/api/src/services/inventory*`, and `/infra/` require explicit DBA / SRE review.

## Migration Sequencing Rule
Every PR adding SQL changes must:
1. Use the next sequential 3-digit prefix (`007_...sql`).
2. Provide a paired rollback script in `database/rollbacks/007_down.sql`.
3. Never contain `DROP TABLE` in a forward migration.
4. Pass `node scripts/validate_migrations.mjs` in CI.

## Release Tagging
Semantic version tags (`v1.0.0`, `v1.1.0`, ...) trigger `.github/workflows/release.yml`, deploying first to Staging and requiring manual GitHub Environment approval before Production deployment.
