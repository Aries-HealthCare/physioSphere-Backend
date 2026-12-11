# PhysioSphere MongoDB Atlas Schema, Index & Backup Runbook

## 1. Environment Isolation & Atlas Cluster Governance

| Environment | `MONGODB_DB_NAME` | Usage |
| :--- | :--- | :--- |
| Development | `physiosphere_development` | Local/dev verification against synthetic accounts |
| Staging | `physiosphere_staging` | Pre-release integration & UAT |
| Production | `physiosphere_production` | Live operational platform (protected by owner approval) |
| Automated Tests | `physiosphere_test` | Ephemeral wiredTiger `MongoMemoryReplSet` (zero Atlas mutations) |

**Mandatory Atlas Controls:**
- Create a dedicated least-privilege database user (`readWrite` scoped only to the three `physiosphere_*` databases — never `atlasAdmin` in application runtime).
- Add developer IPs and Render region outbound IPs to **MongoDB Atlas Network Access -> IP Access List**.
- Multi-document transactions run on WiredTiger replica sets (supported by MongoDB Atlas M0/Flex/Dedicated clusters and verified locally on `MongoMemoryReplSet`).
- Connection pooling & resilience are configured in [`src/config/database.ts`](../src/config/database.ts) and cleanly closed on `SIGTERM`/`SIGINT` in [`src/server.ts`](../src/server.ts).

---

## 2. Versioned Schema Migrations (Non-Destructive)

Migrations are tracked in `schema_migrations` (`src/database/models/migration.model.ts`) via [`src/database/migrations/index.ts`](../src/database/migrations/index.ts):
1. `001_initial_indexes`: `users`, `student_profiles`, `admin_profiles`, `roles`, `sessions`, `verification_tokens`, `password_reset_tokens`, `counters`, `leads`, `audit_logs`.
2. `002_m2_indexes`: `countries`, `licensing_authorities`, `pathway_templates`, `student_pathways`, `consultation_requests`, `student_documents`, `sop_standards`, `hcpc_sop_mappings`, `coru_cases`, `system_settings`.
3. `003_m3_indexes`: `service_items`, `package_items`, `coupons`, `orders`, `payments`, `payment_events`, `refunds`, `invoices`, `entitlements`, `clinical_cases`, `questions`, `examination_profiles`, `examinations`, `examination_attempts`, `student_answers`, `examination_results`.
4. `004_m4_indexes`: `readiness_assessments`, `study_plans`, `mentor_assignments`, `student_guidance`, `internal_notes`, `coaching_programmes`, `appointments`, `notifications`, `support_tickets`, `background_jobs`.

Run manually without touching existing data:
```bash
npm run migrate
```

---

## 3. Core Collections & Index Strategy

| Domain | Collections | Critical Unique / Partial / TTL Indexes |
| :--- | :--- | :--- |
| **Auth & Identity** | `users`, `student_profiles`, `admin_profiles`, `roles`, `sessions`, `verification_tokens`, `password_reset_tokens`, `counters` | Unique `users.email`; unique `student_profiles.studentId` (`PS-YYYY-XXXXXX`); unique `qrVerificationCode`; TTL indexes on expiring tokens; atomic `counters.key` |
| **Pathways & Country** | `countries`, `licensing_authorities`, `pathway_templates`, `student_pathways`, `consultation_requests`, `leads` | Unique `countries.code`, `licensing_authorities.code`, `consultation_requests.requestId` |
| **Documents & SOP** | `student_documents`, `sop_standards`, `hcpc_sop_mappings`, `coru_cases` | `{ studentUserId: 1, category: 1 }` on documents; unique `sop_standards.standardCode` |
| **Commerce & Payments** | `service_items`, `package_items`, `coupons`, `orders`, `payments`, `payment_events`, `refunds`, `invoices`, `entitlements` | Unique sparse `orders.idempotencyKey`, `orders.gatewayOrderId`; unique `payments.gatewayPaymentId`; unique `payment_events.gatewayEventId`; unique `invoices.invoiceNumber`, `refunds.refundNumber` |
| **CBT Exam Engine** | `clinical_cases`, `questions`, `examination_profiles`, `examinations`, `examination_attempts`, `student_answers`, `examination_results` | Partial unique active attempt `{ studentUserId: 1, examinationId: 1 }` (`status: "in_progress"`); unique `{ attemptId: 1, questionId: 1 }` on `student_answers`; unique `examination_results.attemptId`; unique `questions.contentHash` |
| **CRM, Operations & Jobs** | `readiness_assessments`, `study_plans`, `mentor_assignments`, `student_guidance`, `internal_notes`, `coaching_programmes`, `appointments`, `notifications`, `support_tickets`, `background_jobs`, `audit_logs`, `system_settings` | Unique `{ studentUserId: 1, examCategory: 1 }` on readiness; partial unique active mentor assignment; unique sparse `dedupeKey` on notifications & jobs; compound `{ status: 1, runAt: 1 }` & `{ status: 1, leaseExpiresAt: 1 }` on `background_jobs` |

---

## 4. Backup & Restoration Runbook

1. **Automated Atlas Backups:** Enable MongoDB Atlas Cloud Backups / snapshots in the Atlas Cluster Backup tab with retention matching compliance policy (minimum daily snapshots + 7-day PITR on dedicated tiers).
2. **Pre-Migration / Pre-Release Manual Export:**
   ```bash
   mongodump --uri="$MONGODB_URI" --db="physiosphere_production" --archive="./backup-$(date +%Y%m%d-%H%M%S).gz" --gzip
   ```
3. **Encrypted Restore Test (Always Restore to Staging First — Never Overwrite Production Unverified):**
   ```bash
   mongorestore --uri="$MONGODB_URI" --nsFrom="physiosphere_production.*" --nsTo="physiosphere_staging.*" --archive="./backup.gz" --gzip
   ```
4. Re-run `npm run migrate` after restoration to ensure all indexes exist, then test `/health/ready`.
