import type { Request, Response } from 'express';
import { getAuth } from '../identity/index.js';
import {
  getNotificationCircuitStatus,
  listDeadIncidentJobs,
  listDeadNotificationJobs,
  redriveDeadLetterJob,
} from './system.service.js';

export async function getDeadIncidentJobs(req: Request, res: Response): Promise<void> {
  const data = await listDeadIncidentJobs(req.query);
  res.status(200).json({ data });
}

export async function getDeadNotificationJobs(req: Request, res: Response): Promise<void> {
  const data = await listDeadNotificationJobs(req.query);
  res.status(200).json({ data });
}

export async function getNotificationCircuit(_req: Request, res: Response): Promise<void> {
  const data = await getNotificationCircuitStatus();
  res.status(200).json({ data });
}

export async function postRedriveDeadLetter(req: Request, res: Response): Promise<void> {
  const auth = getAuth(req);
  const outboxEventId = String(req.params.outboxEventId ?? '');
  const data = await redriveDeadLetterJob(outboxEventId, `admin:${auth.userId}`);
  res.status(200).json({ data });
}
