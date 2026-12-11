# PhysioSphere Deployment, Hosting Evaluation, Vercel & Cloudflare Guide

## 1. Backend Hosting Provider Evaluation

| Criteria | Render (Recommended Initial Host) | Railway | Fly.io | Oracle Cloud (OCI) |
| :--- | :--- | :--- | :--- | :--- |
| **Node.js 22 LTS & Express** | Native Node runtime + Docker support | Native Nixpacks + Docker | Docker-focused microVMs | VM / Container Instances |
| **Cold-Start / Sleep Risk** | Free tier sleeps after 15m idle (**unsuitable for commercial timed exams**); **Starter (\$7/mo) or Standard (\$25/mo) is always-on** | Usage-based without forced sleep when configured | Machines can auto-stop unless `min_machines_running = 1` | Always-on VM |
| **Background Worker Support** | In-process MongoDB worker on always-on Web Service + dedicated Background Worker service if scaling out | Separate worker service | Separate process group | Systemd / PM2 / Docker worker |
| **MongoDB Atlas Outbound IP** | Static outbound IPs listed per region in Render Dashboard -> add to Atlas IP Access List | Shared egress IPs unless dedicated egress | Shared or dedicated egress IPv4 | Full VCN / static Elastic IP |
| **Zero-Downtime Health Checks** | Native `/health/ready` health gate during deploy | Healthcheck path supported | HTTP checks supported | Custom load balancer config |
| **Logs, Custom Domain & TLS** | Managed TLS for `api.physiosphere.in`, log streams | Managed TLS, log explorer | Managed certs via Fly proxy | Manual Nginx/Caddy + Certbot |
| **Operational Complexity** | **Low** — git push / manual deploy button (`autoDeploy: false`) | Low–Medium | Medium | High (OS patching, firewall, TLS) |

**Recommendation:** Use **Render Starter (\$7/month) or Standard (\$25/month)** in the **Singapore** region (`render.yaml` already configures `region: singapore`, `healthCheckPath: /health/ready`, and `autoDeploy: false`) to minimize latency across India and UAE while eliminating sleeping timers during timed CBT examinations. Do not use a sleeping free tier for commercial mock exams.

---

## 2. Independent Render Backend Configuration

Configuration lives in [`render.yaml`](../render.yaml) and [`Dockerfile`](../Dockerfile):

- **Service Type:** Web Service (`physiosphere-backend`)
- **Runtime:** Node (`engines.node >= 20.0.0`, CI verified on Node 22)
- **Build Command:** `npm ci --include=dev && npm run build`
- **Start Command:** `npm start` (`node dist/server.js`, binds to `0.0.0.0:$PORT`)
- **Health Check Path:** `/health/ready` (returns `200` only after MongoDB Atlas ping succeeds)
- **Auto-Deploy:** `false` (require explicit release approval)

### Environment Variables to Set in Render Dashboard (Never Commit Secrets)

| Category | Variable Key | Production Guidance |
| :--- | :--- | :--- |
| **Runtime** | `NODE_ENV` | `production` |
| **Database** | `MONGODB_URI` | MongoDB Atlas SRV string using a dedicated least-privilege database user |
| **Database** | `MONGODB_DB_NAME` | `physiosphere_production` (or `physiosphere_staging` for staging) |
| **CORS & URLs** | `FRONTEND_URL` | `https://physiosphere.in` |
| **CORS & URLs** | `STUDENT_PORTAL_URL` | `https://physiosphere.in/student` (or `https://student.physiosphere.in`) |
| **CORS & URLs** | `ADMIN_PORTAL_URL` | `https://physiosphere.in/admin` (or `https://admin.physiosphere.in`) |
| **CORS & URLs** | `PUBLIC_API_URL` | `https://api.physiosphere.in` |
| **CORS & Cookies** | `CORS_ALLOWED_ORIGINS` | Exact comma-separated HTTPS origins (no `*`) |
| **CORS & Cookies** | `COOKIE_DOMAIN` | `.physiosphere.in` (enables HttpOnly refresh cookies across apex/subdomains) |
| **Security Secrets** | `JWT_ACCESS_SECRET` | `>= 32` random chars (`openssl rand -hex 32`) |
| **Security Secrets** | `JWT_REFRESH_SECRET` | Distinct `>= 32` random chars |
| **Security Secrets** | `MFA_ENCRYPTION_KEY` | Distinct `>= 32` chars for encrypting admin TOTP secrets at rest |
| **Swagger** | `ENABLE_SWAGGER_IN_PROD` | `false` in production |
| **Email** | `EMAIL_PROVIDER`, `EMAIL_API_KEY`, `EMAIL_FROM` | `resend` + verified `physiosphere.in` domain sender |
| **Payments** | `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `RAZORPAY_WEBHOOK_SECRET` | Live Razorpay keys + webhook secret pointing to `https://api.physiosphere.in/api/v1/payments/webhook/razorpay` |
| **Object Storage** | `STORAGE_PROVIDER`, `STORAGE_ENDPOINT`, `STORAGE_REGION`, `STORAGE_BUCKET`, `STORAGE_ACCESS_KEY_ID`, `STORAGE_SECRET_ACCESS_KEY` | Backblaze B2 (`b2`), `https://s3.<region>.backblazeb2.com`, **bucket-scoped Application Key** (avoid Master Application Key in production) |
| **Observability** | `SENTRY_DSN` | Optional error telemetry DSN |

### Docker Alternative
```bash
docker build -t physiosphere-backend:latest .
docker run -d --name physiosphere-backend -p 5000:5000 --env-file .env physiosphere-backend:latest
```

---

## 3. Vercel Frontend Integration (`PhysioSphere`)

The Next.js 15 frontend remains independently hosted on Vercel:
1. Exclude `PhysioSphere-Backend` (already maintained in an independent repository/directory).
2. Configure **only non-secret public variables** in Vercel Project Settings:
   - `NEXT_PUBLIC_API_BASE_URL=https://api.physiosphere.in/api/v1` (Staging: staging API URL)
3. Never place database, JWT, Razorpay webhook, or Backblaze secrets in `NEXT_PUBLIC_*`.
4. All authenticated calls use `credentials: "include"` (`src/lib/apiClient.ts`) for HttpOnly refresh token rotation across `physiosphere.in` and `api.physiosphere.in` via `COOKIE_DOMAIN=.physiosphere.in`.

---

## 4. Cloudflare DNS Configuration Instructions

1. **Preserve Existing Mail & Verification Records:** Before any edit in Cloudflare, verify and keep all existing **MX, SPF, DKIM, and DMARC** TXT records intact.
2. **Use Exact Provider Targets (Never Guess DNS Records):**
   - `physiosphere.in` (apex) & `www.physiosphere.in` -> Copy the exact `A` / `CNAME` record values displayed in **Vercel -> Project Settings -> Domains**.
   - `api.physiosphere.in` -> Create the `CNAME` record pointing strictly to the custom-domain hostname provided by **Render -> Custom Domains** after certificate issuance.
   - Optional portals (`student.physiosphere.in`, `admin.physiosphere.in`) -> Currently routed under `physiosphere.in/student` and `physiosphere.in/admin`; if split later, add exact Vercel subdomain `CNAME` targets and update `CORS_ALLOWED_ORIGINS`.
3. **Cloudflare SSL/TLS Mode:** Set **Full (Strict)** once Render and Vercel TLS certificates are verified active.
