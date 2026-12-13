import cookieParser from "cookie-parser";
import cors from "cors";
import express from "express";
import helmet from "helmet";
import pinoHttp from "pino-http";
import swaggerUi from "swagger-ui-express";
import { buildCorsOptions } from "./config/cors";
import { checkDatabasePing } from "./config/database";
import { env } from "./config/env";
import { openApiSpec } from "./config/openapi";
import { helmetConfig } from "./config/security";
import { correlationIdMiddleware } from "./middleware/correlationId";
import { errorHandler, notFoundHandler } from "./middleware/errorHandler";
import { apiRateLimiter } from "./middleware/rateLimiter";
import { sanitizeRequestMiddleware } from "./middleware/sanitize";
import { apiV1Router } from "./routes";
import { logger } from "./utils/logger";

export function createApp() {
  const app = express();

  app.set("trust proxy", 1);
  app.disable("x-powered-by");

  app.use(correlationIdMiddleware);
  app.use(helmet(helmetConfig));
  app.use(cors(buildCorsOptions()));
  app.use(cookieParser());
  app.use(
    express.json({
      limit: "15mb",
      verify: (req, _res, buf) => {
        (req as express.Request & { rawBody?: Buffer }).rawBody = buf;
      },
    })
  );
  app.use(express.urlencoded({ extended: false, limit: "2mb" }));
  app.use(sanitizeRequestMiddleware);

  if (env.NODE_ENV !== "test") {
    app.use(
      pinoHttp({
        logger,
        genReqId: (req) => req.requestId || "",
      })
    );
  }

  app.get("/health/live", (_req, res) => {
    res.status(200).json({
      status: "alive",
      service: "physiosphere-backend",
      version: env.API_VERSION,
      timestamp: new Date().toISOString(),
    });
  });

  app.get("/health/ready", async (_req, res) => {
    const dbReady = await checkDatabasePing();
    if (!dbReady) {
      res.status(503).json({
        status: "degraded",
        service: "physiosphere-backend",
        database: "disconnected",
        timestamp: new Date().toISOString(),
      });
      return;
    }

    res.status(200).json({
      status: "ready",
      service: "physiosphere-backend",
      database: "connected",
      timestamp: new Date().toISOString(),
    });
  });

  if (env.NODE_ENV !== "production" || env.ENABLE_SWAGGER_IN_PROD) {
    app.get("/api/docs.json", (_req, res) => {
      res.status(200).json(openApiSpec);
    });
    app.use("/api/docs", swaggerUi.serve, swaggerUi.setup(openApiSpec));
  }

  app.use(`/api/${env.API_VERSION}`, apiRateLimiter, apiV1Router);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
