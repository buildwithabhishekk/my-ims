import { Router } from 'express';
import { authenticate, requireRoles } from '../identity/index.js';
import {
  deleteKnowledgeDocumentHandler,
  getKnowledgeDocumentContent,
  getKnowledgeDocumentDownload,
  getKnowledgeDocuments,
  postPresignKnowledgeUpload,
  postReconcileKnowledgeDocuments,
  postSyncKnowledgeDocument,
  putTextKnowledgeDocument,
} from './knowledge.controller.js';

/** Admin-only knowledge base management routes mounted under `/api/v1/knowledge`. */
export function createKnowledgeRouter(): Router {
  const router = Router();
  const adminOnly = [authenticate, requireRoles('ADMIN')];

  router.get('/knowledge/documents', ...adminOnly, getKnowledgeDocuments);
  router.get('/knowledge/documents/:documentId/content', ...adminOnly, getKnowledgeDocumentContent);
  router.get(
    '/knowledge/documents/:documentId/download',
    ...adminOnly,
    getKnowledgeDocumentDownload,
  );
  router.post('/knowledge/documents/presign', ...adminOnly, postPresignKnowledgeUpload);
  router.put('/knowledge/documents/text', ...adminOnly, putTextKnowledgeDocument);
  router.post('/knowledge/documents/sync', ...adminOnly, postSyncKnowledgeDocument);
  router.delete('/knowledge/documents/:documentId', ...adminOnly, deleteKnowledgeDocumentHandler);
  router.post('/knowledge/reconcile', ...adminOnly, postReconcileKnowledgeDocuments);

  return router;
}
