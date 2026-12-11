# PhysioSphere-Backend

Independently deployable Node.js + Express + TypeScript backend powering **PhysioSphere International Physiotherapy Licensing, Student Management, Payments, and CBT Examination Engine**, backed by **MongoDB Atlas** and **Backblaze B2** private object storage.

## Quick Commands

```bash
npm ci --include=dev
cp .env.example .env   # Fill secrets locally; never commit .env
npm run typecheck      # tsc --noEmit
npm run build          # tsc -p tsconfig.json -> dist/
npm start              # node dist/server.js (binds 0.0.0.0:$PORT)
npm test               # Vitest unit, integration & security suites (MongoMemoryReplSet)
npm run migrate        # Run non-destructive schema index migrations 001–004
npm run import:catalogue -- /path/to/Physiosphere\ assistance\ at\ various\ levels.xlsx
```

## Documentation Suite

- [Deployment, Hosting Evaluation, Render, Vercel & Cloudflare Guide](./docs/DEPLOYMENT_AND_HOSTING.md)
- [MongoDB Atlas Schema, Index & Backup Runbook](./docs/DATABASE_SCHEMA_AND_BACKUP.md)
- [Official Examination Reference Verification Matrix](./docs/EXAMINATION_VERIFICATION_MATRIX.md)
- [Security Audit, Production Checklist & Certification Matrix](./docs/SECURITY_AUDIT_AND_CERTIFICATION.md)

## Health & API Docs Endpoints

- `GET /health/live` — Liveness probe
- `GET /health/ready` — Readiness probe verifying MongoDB connectivity
- `GET /api/docs` & `GET /api/docs.json` — Swagger UI & OpenAPI 3.1 specification (disabled in production unless `ENABLE_SWAGGER_IN_PROD=true`)
