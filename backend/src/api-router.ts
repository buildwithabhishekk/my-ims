import { Router } from 'express';
import { createAlertsRouter } from './modules/alerts/index.js';
import { createAiRouter } from './modules/ai/index.js';
import { createAppServiceRouter } from './modules/appService/index.js';
import { createIdentityRouter } from './modules/identity/index.js';
import { createIncidentsRouter } from './modules/incidents/index.js';
import { createKnowledgeRouter } from './modules/knowledge/index.js';
import { createSystemRouter } from './modules/system/index.js';

/** Composes the module routers mounted at `/api/v1`. */
export function createApiRouter(): Router {
  const router = Router();
  router.use(createIdentityRouter());
  router.use(createAppServiceRouter());
  router.use(createIncidentsRouter());
  router.use(createAlertsRouter());
  router.use(createAiRouter());
  router.use(createKnowledgeRouter());
  router.use(createSystemRouter());
  return router;
}
