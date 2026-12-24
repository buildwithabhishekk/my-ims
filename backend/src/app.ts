import express, { Router, type Express } from 'express';
import { createHealthRouter, type ReadinessCheck } from './shared/http/health.js';
import { errorMappingMiddleware } from './shared/middleware/error-mapping.js';
import { requestMiddleware } from './shared/middleware/request-ids.js';
import { httpLogger } from './shared/observability/http-logger.js';
import cors, { type CorsOptions } from 'cors';
import helmet from 'helmet';
import { getConfig } from './config/env.js';

export const JSON_BODY_LIMIT = '100kb';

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

  const allowedOrigins = new Set(
    (getConfig().corsOrigins ?? '')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  );

  const corsOptions: CorsOptions = {
    origin(origin, cb) {
      const allowed = !origin || allowedOrigins.has(origin);
      // No Origin Header = curl / server-to-server / same-origin: not a browser CORS request
      cb(null, allowed); // false = no CORS headers; don't throw (would be a 500)
    },
    credentials: true, // only needed for cookies; harmless with an allowlist
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'Idempotency-Key', 'X-Request-Id'],
    exposedHeaders: ['Authorization', 'Retry-After', 'X-Request-Id'],
    maxAge: 600, // cache preflight (10 min)
  };

  app.disable('x-powered-by');
  app.set('trust proxy', getConfig().trustProxyHops);

  app.use(requestMiddleware);
  app.use(httpLogger);

  // 1. Run CORS BEFORE helmet() and BEFORE routes so OPTIONS preflights get proper headers
  app.use(cors(corsOptions));

  // 2. Allow cross-origin API consumption by your frontend origin
  app.use(
    helmet({
      crossOriginResourcePolicy: false,
    }),
  );

  if (webhookRouter) app.use(webhookRouter);
  app.use(express.json({ limit: JSON_BODY_LIMIT }));
  app.use(
    express.urlencoded({
      extended: true,
    }),
  );

  app.use(createHealthRouter(readinessChecks));

  app.set('etag', false);

  app.use('/api/v1', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Pragma', 'no-cache');
    next();
  });

  app.use('/api/v1', apiRouter);

  app.use((_req, res) => {
    res.status(404).json({
      error: {
        code: 'NOT_FOUND',
        message: 'Route not found',
      },
    });
  });
  app.use(errorMappingMiddleware);

  return app;
}
