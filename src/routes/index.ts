import { Router } from "express";
import { adminRouter } from "../modules/admin/admin.routes";
import { analyticsRouter, readinessRouter } from "../modules/analytics/analytics.routes";
import { authRouter } from "../modules/auth/auth.routes";
import { appointmentsRouter, coachingRouter } from "../modules/coaching/coaching.routes";
import {
  couponsRouter,
  packagesRouter,
  servicesRouter,
} from "../modules/commerce/commerce.routes";
import { customPackagesRouter } from "../modules/commerce/customPackage.routes";
import { consultationsRouter } from "../modules/consultations/consultations.routes";
import { contentRouter } from "../modules/content/content.routes";
import { coruRouter } from "../modules/coru/coru.routes";
import { countriesRouter } from "../modules/countries/countries.routes";
import { dashboardRouter } from "../modules/dashboard/dashboard.routes";
import { documentsRouter } from "../modules/documents/documents.routes";
import {
  examAttemptsRouter,
  examResultsRouter,
} from "../modules/exam-engine/examEngine.routes";
import { examinationsRouter } from "../modules/examinations/examinations.routes";
import { hcpcRouter } from "../modules/hcpc/hcpc.routes";
import { importsRouter } from "../modules/imports/imports.routes";
import { leadsRouter } from "../modules/leads/leads.routes";
import { mentorsRouter } from "../modules/mentors/mentors.routes";
import { notificationsRouter } from "../modules/notifications/notifications.routes";
import { pathwaysRouter } from "../modules/pathways/pathways.routes";
import {
  entitlementsRouter,
  invoicesRouter,
  ordersRouter,
  paymentsRouter,
  refundsRouter,
} from "../modules/payments/payments.routes";
import { publicRouter } from "../modules/public/public.routes";
import {
  clinicalCasesRouter,
  questionBankRouter,
} from "../modules/question-bank/questionBank.routes";
import { reportsRouter } from "../modules/reports/reports.routes";
import { settingsRouter } from "../modules/settings/settings.routes";
import { studentsRouter } from "../modules/students/students.routes";
import { studyPlannerRouter } from "../modules/study-planner/studyPlanner.routes";
import { supportRouter } from "../modules/support/support.routes";

export const apiV1Router = Router();

apiV1Router.use("/public", publicRouter);
apiV1Router.use("/auth", authRouter);
apiV1Router.use("/students", studentsRouter);
apiV1Router.use("/admin", adminRouter);
apiV1Router.use("/leads", leadsRouter);
apiV1Router.use("/countries", countriesRouter);
apiV1Router.use("/consultations", consultationsRouter);
apiV1Router.use("/pathways", pathwaysRouter);
apiV1Router.use("/documents", documentsRouter);
apiV1Router.use("/hcpc", hcpcRouter);
apiV1Router.use("/imports", importsRouter);
apiV1Router.use("/coru", coruRouter);
apiV1Router.use("/services", servicesRouter);
apiV1Router.use("/packages", packagesRouter);
apiV1Router.use("/custom-packages", customPackagesRouter);
apiV1Router.use("/coupons", couponsRouter);
apiV1Router.use("/orders", ordersRouter);
apiV1Router.use("/payments", paymentsRouter);
apiV1Router.use("/refunds", refundsRouter);
apiV1Router.use("/invoices", invoicesRouter);
apiV1Router.use("/entitlements", entitlementsRouter);
apiV1Router.use("/question-bank", questionBankRouter);
apiV1Router.use("/clinical-cases", clinicalCasesRouter);
apiV1Router.use("/examinations", examinationsRouter);
apiV1Router.use("/exam-attempts", examAttemptsRouter);
apiV1Router.use("/exam-results", examResultsRouter);
apiV1Router.use("/analytics", analyticsRouter);
apiV1Router.use("/readiness", readinessRouter);
apiV1Router.use("/study-planner", studyPlannerRouter);
apiV1Router.use("/mentors", mentorsRouter);
apiV1Router.use("/coaching", coachingRouter);
apiV1Router.use("/appointments", appointmentsRouter);
apiV1Router.use("/dashboard", dashboardRouter);
apiV1Router.use("/notifications", notificationsRouter);
apiV1Router.use("/support", supportRouter);
apiV1Router.use("/reports", reportsRouter);
apiV1Router.use("/content", contentRouter);
apiV1Router.use("/settings", settingsRouter);
