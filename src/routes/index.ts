import { Router } from "express";
import { adminRouter } from "../modules/admin/admin.routes";
import { authRouter } from "../modules/auth/auth.routes";
import { consultationsRouter } from "../modules/consultations/consultations.routes";
import { coruRouter } from "../modules/coru/coru.routes";
import { countriesRouter } from "../modules/countries/countries.routes";
import { documentsRouter } from "../modules/documents/documents.routes";
import { hcpcRouter } from "../modules/hcpc/hcpc.routes";
import { leadsRouter } from "../modules/leads/leads.routes";
import { pathwaysRouter } from "../modules/pathways/pathways.routes";
import { publicRouter } from "../modules/public/public.routes";
import { studentsRouter } from "../modules/students/students.routes";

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
apiV1Router.use("/coru", coruRouter);
