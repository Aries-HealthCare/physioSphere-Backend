import { Router } from "express";
import { adminRouter } from "../modules/admin/admin.routes";
import { authRouter } from "../modules/auth/auth.routes";
import { leadsRouter } from "../modules/leads/leads.routes";
import { studentsRouter } from "../modules/students/students.routes";

export const apiV1Router = Router();

apiV1Router.use("/auth", authRouter);
apiV1Router.use("/students", studentsRouter);
apiV1Router.use("/admin", adminRouter);
apiV1Router.use("/leads", leadsRouter);
