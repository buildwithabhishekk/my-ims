import type { Request, Response } from 'express';
import { parseOrThrow } from '../../shared/errors/zod.js';
import { getAuth } from '../identity/index.js';
import {
  documentIdParamsSchema,
  listDocumentsQuerySchema,
  presignUploadBodySchema,
  saveTextDocumentBodySchema,
  syncDocumentBodySchema,
} from './knowledge.admin.schema.js';
import {
  deleteAdminKnowledgeDocument,
  downloadAdminKnowledgeDocument,
  getAdminKnowledgeDocumentContent,
  listAdminKnowledgeDocuments,
  presignKnowledgeUpload,
  queueKnowledgeStorageReconcile,
  queueUploadedDocumentSync,
  saveTextKnowledgeDocument,
} from './knowledge.admin.service.js';

const requestIdOf = (res: Response): string | undefined =>
  typeof res.locals.requestId === 'string' ? res.locals.requestId : undefined;

export async function getKnowledgeDocuments(req: Request, res: Response): Promise<void> {
  const query = parseOrThrow(listDocumentsQuerySchema, req.query);
  const data = await listAdminKnowledgeDocuments(query);
  res.status(200).json({ data });
}

export async function getKnowledgeDocumentContent(req: Request, res: Response): Promise<void> {
  const { documentId } = parseOrThrow(documentIdParamsSchema, req.params);
  const data = await getAdminKnowledgeDocumentContent(documentId);
  res.status(200).json({ data });
}

export async function getKnowledgeDocumentDownload(req: Request, res: Response): Promise<void> {
  const { documentId } = parseOrThrow(documentIdParamsSchema, req.params);
  const file = await downloadAdminKnowledgeDocument(documentId);
  res.setHeader('Content-Type', file.contentType);
  res.setHeader('Content-Disposition', `attachment; filename="${file.filename}"`);
  res.status(200).send(file.buffer);
}

export async function postPresignKnowledgeUpload(req: Request, res: Response): Promise<void> {
  const body = parseOrThrow(presignUploadBodySchema, req.body);
  const data = await presignKnowledgeUpload(body);
  res.status(200).json({ data });
}

export async function putTextKnowledgeDocument(req: Request, res: Response): Promise<void> {
  const body = parseOrThrow(saveTextDocumentBodySchema, req.body);
  const auth = getAuth(req);
  const data = await saveTextKnowledgeDocument(body, auth.userId, requestIdOf(res));
  res.status(202).json({ data });
}

export async function postSyncKnowledgeDocument(req: Request, res: Response): Promise<void> {
  const body = parseOrThrow(syncDocumentBodySchema, req.body);
  const auth = getAuth(req);
  const data = await queueUploadedDocumentSync(body.key, auth.userId, requestIdOf(res));
  res.status(202).json({ data });
}

export async function deleteKnowledgeDocumentHandler(req: Request, res: Response): Promise<void> {
  const { documentId } = parseOrThrow(documentIdParamsSchema, req.params);
  const auth = getAuth(req);
  const data = await deleteAdminKnowledgeDocument(documentId, auth.userId, requestIdOf(res));
  res.status(202).json({ data });
}

export async function postReconcileKnowledgeDocuments(req: Request, res: Response): Promise<void> {
  const auth = getAuth(req);
  const data = await queueKnowledgeStorageReconcile(auth.userId, requestIdOf(res));
  res.status(202).json({ data });
}
