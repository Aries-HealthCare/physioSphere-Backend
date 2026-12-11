# PhysioSphere-Backend

Independently deployable Node.js + TypeScript + Express + MongoDB Atlas backend powering the PhysioSphere international physiotherapy licensing, student management, examination, and commercial platform.

## Architecture Highlights
- **Runtime:** Node.js LTS (>=20), Express 4, TypeScript (`strict: true`)
- **Database:** MongoDB Atlas via Mongoose (`physiosphere_development`, `physiosphere_staging`, `physiosphere_production`)
- **Security:** Helmet, strict origin CORS with credentials, MongoDB operator sanitization, Zod request validation, bcrypt password hashing, JWT access tokens + HttpOnly refresh token rotation with reuse detection, AES-256-GCM encrypted TOTP MFA for privileged admins, 13-role granular RBAC, and audit logging.
- **Health Checks:** `GET /health/live` and `GET /health/ready`
- **API Docs:** `/api/docs` (OpenAPI 3.1 / Swagger UI; disabled in production unless `ENABLE_SWAGGER_IN_PROD=true`)

## Local Setup

```bash
cp .env.example .env
# Populate MONGODB_URI and secrets in .env
npm ci
npm run migrate
npm run seed
npm run dev
```

## Scripts
- `npm run dev` — Run with `tsx watch src/server.ts`
- `npm run build` — Compile TypeScript to `dist/`
- `npm start` — Run compiled production server `node dist/server.js`
- `npm run typecheck` — Run `tsc --noEmit`
- `npm test` — Run Vitest unit, integration, and security suites (`mongodb-memory-server`)
- `npm run migrate` — Apply non-destructive versioned database index/schema migrations
- `npm run seed` — Idempotently upsert all 13 RBAC roles (and optional bootstrap Super Admin)
- `npm run import:catalogue -- --file ../Physiosphere\ assistance\ at\ various\ levels.xlsx` — Parse & validate the official service catalogue workbook

## Render Deployment
- **Build Command:** `npm ci --include=dev && npm run build`
- **Start Command:** `npm start`
- **Health Check Path:** `/health/ready`
- If deploying directly from this standalone repository, use `render.yaml` at the repo root.
- If deploying from a monorepo containing `PhysioSphere-Backend/` as a subfolder, set **Root Directory** to `PhysioSphere-Backend`.
- Configure all secret environment variables (`MONGODB_URI`, `JWT_ACCESS_SECRET`, `JWT_REFRESH_SECRET`, `MFA_ENCRYPTION_KEY`, `CORS_ALLOWED_ORIGINS`, `EMAIL_API_KEY`, `RAZORPAY_*`, `STORAGE_*`) in the Render Dashboard.
