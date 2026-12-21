import { Router } from 'express';
import { authenticate, requireRoles } from '../identity/index.js';
import {
  getDeadIncidentJobs,
  getDeadNotificationJobs,
  postRedriveDeadLetter,
} from './system.controller.js';

/** Admin-only operational routes mounted under `/api/v1/system`. */
export function createSystemRouter(): Router {
  const router = Router();
  const adminOnly = [authenticate, requireRoles('ADMIN')];

  router.get('/system/dead-letters/incidents', ...adminOnly, getDeadIncidentJobs);
  router.get('/system/dead-letters/notifications', ...adminOnly, getDeadNotificationJobs);
  router.post(
    '/system/dead-letters/:outboxEventId/redrive',
    ...adminOnly,
    postRedriveDeadLetter,
  );

  return router;
}
