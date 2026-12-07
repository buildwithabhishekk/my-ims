import express, { Router, type Express, type Request, type Response } from 'express';
import { createHealthRouter, type ReadinessCheck } from './shared/http/health.js';
import { errorMappingMiddleware } from './shared/middleware/error-mapping.js';
import { requestMiddleware } from './shared/middleware/request-ids.js';
import { httpLogger } from './shared/observability/http-logger.js';
import cors, { type CorsOptions } from "cors";
import helmet from "helmet";

export const JSON_BODY_LIMIT = '100kb';

const allowedOrigins = new Set(
  (process.env.CORS_ORIGINS ?? '').split(',').map((s) => s.trim()).filter(Boolean),
)

const corsOptions: CorsOptions = {
  origin(origin, cb) {
    // No Origin Header = curl / server-to-server / same-origin: not a browser CORS request
    cb(null, !origin || allowedOrigins.has(origin)); // false = no CORS headers; don't throw (would be a 500)
  },
  credentials: true, // only needed for cookies; harmless with an allowlist
  methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
  allowedHeaders: ['Content-Type', 'Authorization'],
  maxAge: 600, // cache preflight (10 min)
}

export type AppOptions = {
  readinessChecks: ReadinessCheck[];
  /** Router mounted at `/api/v1`; feature slices register their routes on it. */
  apiRouter?: Router;
  /**
   * Routes mounted at the root, before the JSON body parser: the alert webhook needs the raw
   * request bytes and its own size limit.
   */
  webhookRouter?: Router;
};

export function createApp({
  readinessChecks,
  apiRouter = Router(),
  webhookRouter,
}: AppOptions): Express {
  const app = express();

  app.disable("x-powered-by");
  app.set('trust proxy', 1); // future: to be set to the real hop count

  app.use(requestMiddleware);
  app.use(httpLogger);
  app.use(helmet());

  if (webhookRouter) app.use(webhookRouter);
  app.use(express.json({ limit: JSON_BODY_LIMIT }));
  app.use(express.urlencoded({
    extended: true
  }))

  app.use(createHealthRouter(readinessChecks));
  app.use('/api/v1', cors(corsOptions), apiRouter);

  app.use((_req, res) => {
    res.status(404).json({
      error: {
        code: 'NOT_FOUND',
        message: "Route not found"
      }
    })
  })
  app.use(errorMappingMiddleware);

  return app;
}
