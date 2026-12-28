import { randomUUID } from 'node:crypto';
import type { KnowledgeSourceType } from '../../generated/prisma/client.js';
import { getPrisma, runInTransaction } from '../../infra/db/prisma.js';
import { enqueueOutbox, OUTBOX_EVENT_TYPES } from '../../infra/jobs/index.js';
import { BadRequestError, NotFoundError } from '../../shared/errors/AppError.js';
import { logger } from '../../shared/observability/logger.js';
import {
  EDITABLE_KNOWLEDGE_EXTENSIONS,
  KNOWLEDGE_CONTENT_TYPE_BY_EXT,
  KNOWLEDGE_PRESIGN_DOWNLOAD_EXPIRES_SECONDS,
  KNOWLEDGE_PRESIGN_UPLOAD_EXPIRES_SECONDS,
  MAX_DOC_BYTES,
  MIN_EXTRACTED_CHARS,
} from './knowledge.constants.js';
import {
  findAppServiceBasic,
  findKnowledgeDocumentById,
  findNonPostmortemDocuments,
  listKnowledgeDocuments,
  markDocumentPendingDelete,
  upsertPendingStorageDocument,
} from './knowledge.repository.js';
import type {
  ListDocumentsQuery,
  PresignUploadBody,
  SaveTextDocumentBody,
} from './knowledge.admin.schema.js';
import {
  getKnowledgeStorageAdapter,
  parseStorageKeyScope,
  type WritableKnowledgeStorageAdapter,
} from './storage/storage.adapter.js';
import type { SupportedDocExt } from './knowledge.types.js';

export interface KnowledgeDocumentDto {
  id: string;
  sourceType: KnowledgeSourceType;
  sourceKey: string;
  title: string;
  serviceId: string | null;
  serviceName: string | null;
  syncStatus: string;
  version: number;
  chunkCount: number;
  lastError: string | null;
  lastSyncedAt: string | null;
  updatedAt: string;
  ext: SupportedDocExt | null;
  editable: boolean;
}

export interface KnowledgeDocumentContentDto {
  id: string;
  sourceKey: string;
  title: string;
  ext: SupportedDocExt;
  editable: boolean;
  content: string | null;
  downloadUrl: string;
}

export type PresignUploadResponseDto =
  | {
      mode: 's3_presigned_post';
      key: string;
      url: string;
      fields: Record<string, string>;
      contentType: string;
      maxBytes: number;
      expiresInSeconds: number;
    }
  | {
      mode: 'inline';
      key: string;
      contentType: string;
      maxBytes: number;
      expiresInSeconds: number;
    };

export interface KnowledgeAdminDeps {
  storage?: WritableKnowledgeStorageAdapter;
}

/** Builds a canonical storage key that strictly passes `parseStorageKeyScope`. */
export function buildStorageKey(input: {
  scope: 'SERVICE' | 'SHARED';
  serviceId?: string;
  sourceType: 'RUNBOOK' | 'SOP' | 'ARCHITECTURE_DOC';
  slug: string;
  ext: SupportedDocExt;
}): string {
  const key =
    input.scope === 'SERVICE'
      ? `services/${input.serviceId!.toLowerCase()}/${input.sourceType}/${input.slug}${input.ext}`
      : `shared/${input.sourceType}/${input.slug}${input.ext}`;
  const verified = parseStorageKeyScope(key);
  if (!verified) {
    throw new BadRequestError('Invalid knowledge storage key format');
  }
  return key;
}

function contentTypeFor(ext: SupportedDocExt): string {
  return KNOWLEDGE_CONTENT_TYPE_BY_EXT[ext];
}

function resolveStorage(deps?: KnowledgeAdminDeps): WritableKnowledgeStorageAdapter {
  return deps?.storage ?? getKnowledgeStorageAdapter();
}

export async function listAdminKnowledgeDocuments(
  query: ListDocumentsQuery,
): Promise<KnowledgeDocumentDto[]> {
  const rows = await listKnowledgeDocuments(getPrisma(), {
    ...(query.serviceId ? { serviceId: query.serviceId } : {}),
    ...(query.sourceType ? { sourceType: query.sourceType } : {}),
    ...(query.syncStatus ? { syncStatus: query.syncStatus } : {}),
    includePostmortems: query.includePostmortems,
    limit: query.limit,
  });

  return rows.map((row) => {
    const parsed = parseStorageKeyScope(row.sourceKey);
    const ext = parsed?.ext ?? null;
    return {
      id: row.id,
      sourceType: row.sourceType,
      sourceKey: row.sourceKey,
      title: row.title,
      serviceId: row.serviceId,
      serviceName: row.service?.name ?? null,
      syncStatus: row.syncStatus,
      version: row.version,
      chunkCount: row.chunkCount,
      lastError: row.lastError,
      lastSyncedAt: row.lastSyncedAt ? row.lastSyncedAt.toISOString() : null,
      updatedAt: row.updatedAt.toISOString(),
      ext,
      editable: ext !== null && EDITABLE_KNOWLEDGE_EXTENSIONS.has(ext),
    };
  });
}

export async function getAdminKnowledgeDocumentContent(
  documentId: string,
  deps?: KnowledgeAdminDeps,
): Promise<KnowledgeDocumentContentDto> {
  const doc = await findKnowledgeDocumentById(getPrisma(), documentId);
  if (!doc) {
    throw new NotFoundError('Knowledge document not found', 'KNOWLEDGE_DOCUMENT_NOT_FOUND', [
      { resource: 'knowledgeDocument' },
    ]);
  }
  if (doc.sourceType === 'POSTMORTEM') {
    throw new BadRequestError('Reviewed postmortems are managed through their incident');
  }
  const scope = parseStorageKeyScope(doc.sourceKey);
  if (!scope) {
    throw new BadRequestError('Document key is not a supported storage document');
  }

  const storage = resolveStorage(deps);
  const editable = EDITABLE_KNOWLEDGE_EXTENSIONS.has(scope.ext);
  let content: string | null = null;
  if (editable) {
    const head = await storage.headObject(doc.sourceKey);
    if (head.deleted) {
      throw new NotFoundError(
        'Document object no longer exists in storage',
        'KNOWLEDGE_OBJECT_NOT_FOUND',
        [{ resource: 'knowledgeDocument' }],
      );
    }
    const buf = await storage.downloadObject(doc.sourceKey, head.versionId);
    content = buf.toString('utf8');
  }

  const downloadUrl = storage.createPresignedDownload
    ? await storage.createPresignedDownload(
        doc.sourceKey,
        KNOWLEDGE_PRESIGN_DOWNLOAD_EXPIRES_SECONDS,
      )
    : `/api/v1/knowledge/documents/${doc.id}/download`;

  return {
    id: doc.id,
    sourceKey: doc.sourceKey,
    title: doc.title,
    ext: scope.ext,
    editable,
    content,
    downloadUrl,
  };
}

export async function downloadAdminKnowledgeDocument(
  documentId: string,
  deps?: KnowledgeAdminDeps,
): Promise<{ buffer: Buffer; contentType: string; filename: string }> {
  const doc = await findKnowledgeDocumentById(getPrisma(), documentId);
  if (!doc) {
    throw new NotFoundError('Knowledge document not found', 'KNOWLEDGE_DOCUMENT_NOT_FOUND', [
      { resource: 'knowledgeDocument' },
    ]);
  }
  if (doc.sourceType === 'POSTMORTEM') {
    throw new BadRequestError('Reviewed postmortems cannot be downloaded from object storage');
  }
  const scope = parseStorageKeyScope(doc.sourceKey);
  if (!scope) {
    throw new BadRequestError('Document key is not a supported storage document');
  }

  const storage = resolveStorage(deps);
  const head = await storage.headObject(doc.sourceKey);
  if (head.deleted) {
    throw new NotFoundError(
      'Document object no longer exists in storage',
      'KNOWLEDGE_OBJECT_NOT_FOUND',
      [{ resource: 'knowledgeDocument' }],
    );
  }
  const buffer = await storage.downloadObject(doc.sourceKey, head.versionId);
  return {
    buffer,
    contentType: contentTypeFor(scope.ext),
    filename: `${scope.slug}${scope.ext}`,
  };
}

export async function presignKnowledgeUpload(
  body: PresignUploadBody,
  deps?: KnowledgeAdminDeps,
): Promise<PresignUploadResponseDto> {
  if (body.scope === 'SERVICE') {
    const service = await findAppServiceBasic(getPrisma(), body.serviceId!);
    if (!service) {
      throw new NotFoundError('Service not found', 'SERVICE_NOT_FOUND', [
        { resource: 'service' },
      ]);
    }
  }

  const key = buildStorageKey({
    scope: body.scope,
    serviceId: body.serviceId,
    sourceType: body.sourceType,
    slug: body.slug,
    ext: body.ext,
  });
  const contentType = contentTypeFor(body.ext);
  const storage = resolveStorage(deps);

  if (storage.createPresignedUpload) {
    const signed = await storage.createPresignedUpload({
      key,
      contentType,
      maxBytes: MAX_DOC_BYTES,
      expiresInSeconds: KNOWLEDGE_PRESIGN_UPLOAD_EXPIRES_SECONDS,
    });
    return {
      mode: 's3_presigned_post',
      key,
      url: signed.url,
      fields: signed.fields,
      contentType,
      maxBytes: MAX_DOC_BYTES,
      expiresInSeconds: KNOWLEDGE_PRESIGN_UPLOAD_EXPIRES_SECONDS,
    };
  }

  return {
    mode: 'inline',
    key,
    contentType,
    maxBytes: MAX_DOC_BYTES,
    expiresInSeconds: KNOWLEDGE_PRESIGN_UPLOAD_EXPIRES_SECONDS,
  };
}

export async function saveTextKnowledgeDocument(
  body: SaveTextDocumentBody,
  actorId: string,
  requestId: string | undefined,
  deps?: KnowledgeAdminDeps,
): Promise<{ id: string; key: string; status: 'QUEUED'; etag: string; versionId?: string }> {
  if (body.scope === 'SERVICE') {
    const service = await findAppServiceBasic(getPrisma(), body.serviceId!);
    if (!service) {
      throw new NotFoundError('Service not found', 'SERVICE_NOT_FOUND', [
        { resource: 'service' },
      ]);
    }
  }
  if (body.content.trim().length < MIN_EXTRACTED_CHARS) {
    throw new BadRequestError(
      `Document content must contain at least ${MIN_EXTRACTED_CHARS} characters for reliable RAG indexing`,
    );
  }

  const buffer = Buffer.from(body.content, 'utf8');
  if (buffer.byteLength > MAX_DOC_BYTES) {
    throw new BadRequestError(`Document exceeds maximum size of ${MAX_DOC_BYTES} bytes`);
  }

  const key = buildStorageKey({
    scope: body.scope,
    serviceId: body.serviceId,
    sourceType: body.sourceType,
    slug: body.slug,
    ext: body.ext,
  });
  const storage = resolveStorage(deps);
  const stored = await storage.putObject(key, buffer, contentTypeFor(body.ext));

  const doc = await runInTransaction(async (tx) => {
    const row = await upsertPendingStorageDocument(tx, {
      sourceType: body.sourceType,
      sourceKey: key,
      serviceId: body.scope === 'SERVICE' ? body.serviceId!.toLowerCase() : null,
      title: body.slug,
      etag: stored.etag,
      s3VersionId: stored.versionId ?? null,
    });
    await enqueueOutbox(tx, {
      eventType: OUTBOX_EVENT_TYPES.KNOWLEDGE_STORAGE_UPSERT,
      aggregateType: 'KNOWLEDGE_DOCUMENT',
      aggregateId: row.id,
      payload: { key, ...(requestId ? { requestId } : {}) },
    });
    return row;
  });

  logger.info(
    { actorId, documentId: doc.id, key, requestId, outcome: 'knowledge_text_queued' },
    'Admin saved text knowledge document and queued indexing',
  );
  return {
    id: doc.id,
    key,
    status: 'QUEUED',
    etag: stored.etag,
    ...(stored.versionId ? { versionId: stored.versionId } : {}),
  };
}

export async function queueUploadedDocumentSync(
  rawKey: string,
  actorId: string,
  requestId: string | undefined,
  deps?: KnowledgeAdminDeps,
): Promise<{ id: string; key: string; status: 'QUEUED'; etag: string; contentLength: number }> {
  const scope = parseStorageKeyScope(rawKey);
  if (!scope) {
    throw new BadRequestError('Unsupported knowledge storage key or file extension');
  }
  const canonicalKey =
    scope.serviceId !== null
      ? `services/${scope.serviceId}/${scope.sourceType}/${scope.slug}${scope.ext}`
      : `shared/${scope.sourceType}/${scope.slug}${scope.ext}`;

  if (scope.serviceId !== null) {
    const service = await findAppServiceBasic(getPrisma(), scope.serviceId);
    if (!service) {
      throw new NotFoundError('Service not found', 'SERVICE_NOT_FOUND', [
        { resource: 'service' },
      ]);
    }
  }

  const storage = resolveStorage(deps);
  const head = await storage.headObject(canonicalKey);
  if (head.deleted) {
    throw new NotFoundError('Uploaded object not found in storage', 'KNOWLEDGE_OBJECT_NOT_FOUND', [
      { resource: 'knowledgeDocument' },
    ]);
  }

  const doc = await runInTransaction(async (tx) => {
    const row = await upsertPendingStorageDocument(tx, {
      sourceType: scope.sourceType,
      sourceKey: canonicalKey,
      serviceId: scope.serviceId,
      title: scope.slug,
      etag: head.etag,
      s3VersionId: head.versionId ?? null,
    });
    await enqueueOutbox(tx, {
      eventType: OUTBOX_EVENT_TYPES.KNOWLEDGE_STORAGE_UPSERT,
      aggregateType: 'KNOWLEDGE_DOCUMENT',
      aggregateId: row.id,
      payload: { key: canonicalKey, ...(requestId ? { requestId } : {}) },
    });
    return row;
  });

  logger.info(
    { actorId, documentId: doc.id, key: canonicalKey, requestId, outcome: 'knowledge_sync_queued' },
    'Admin queued uploaded knowledge document for indexing',
  );
  return {
    id: doc.id,
    key: canonicalKey,
    status: 'QUEUED',
    etag: head.etag,
    contentLength: head.contentLength,
  };
}

export async function deleteAdminKnowledgeDocument(
  documentId: string,
  actorId: string,
  requestId: string | undefined,
  deps?: KnowledgeAdminDeps,
): Promise<{ id: string; key: string; status: 'DELETE_QUEUED' }> {
  const doc = await findKnowledgeDocumentById(getPrisma(), documentId);
  if (!doc) {
    throw new NotFoundError('Knowledge document not found', 'KNOWLEDGE_DOCUMENT_NOT_FOUND', [
      { resource: 'knowledgeDocument' },
    ]);
  }
  if (doc.sourceType === 'POSTMORTEM') {
    throw new BadRequestError('Reviewed postmortems cannot be deleted via knowledge storage API');
  }

  const storage = resolveStorage(deps);
  await storage.deleteObject(doc.sourceKey);

  await runInTransaction(async (tx) => {
    await markDocumentPendingDelete(tx, doc.id);
    await enqueueOutbox(tx, {
      eventType: OUTBOX_EVENT_TYPES.KNOWLEDGE_STORAGE_DELETE,
      aggregateType: 'KNOWLEDGE_DOCUMENT',
      aggregateId: doc.id,
      payload: { key: doc.sourceKey, ...(requestId ? { requestId } : {}) },
    });
  });

  logger.info(
    { actorId, documentId: doc.id, key: doc.sourceKey, requestId, outcome: 'knowledge_delete_queued' },
    'Admin deleted knowledge document from storage and queued index cleanup',
  );
  return { id: doc.id, key: doc.sourceKey, status: 'DELETE_QUEUED' };
}

export async function queueKnowledgeStorageReconcile(
  actorId: string,
  requestId: string | undefined,
  deps?: KnowledgeAdminDeps,
): Promise<{ queuedUpserts: number; queuedDeletes: number }> {
  const storage = resolveStorage(deps);
  const [liveKeys, indexedDocs] = await Promise.all([
    storage.listKeys(),
    findNonPostmortemDocuments(getPrisma()),
  ]);

  const validLiveKeys = liveKeys.filter((key) => parseStorageKeyScope(key) !== null);
  const liveSet = new Set(validLiveKeys);
  const staleDocs = indexedDocs.filter((doc) => !liveSet.has(doc.sourceKey));

  await runInTransaction(async (tx) => {
    for (const key of validLiveKeys) {
      await enqueueOutbox(tx, {
        eventType: OUTBOX_EVENT_TYPES.KNOWLEDGE_STORAGE_UPSERT,
        aggregateType: 'KNOWLEDGE_DOCUMENT',
        aggregateId: randomUUID(),
        payload: { key, ...(requestId ? { requestId } : {}) },
      });
    }
    for (const doc of staleDocs) {
      await enqueueOutbox(tx, {
        eventType: OUTBOX_EVENT_TYPES.KNOWLEDGE_STORAGE_DELETE,
        aggregateType: 'KNOWLEDGE_DOCUMENT',
        aggregateId: randomUUID(),
        payload: { key: doc.sourceKey, ...(requestId ? { requestId } : {}) },
      });
    }
  });

  logger.info(
    {
      actorId,
      queuedUpserts: validLiveKeys.length,
      queuedDeletes: staleDocs.length,
      requestId,
      outcome: 'knowledge_reconcile_queued',
    },
    'Admin queued storage knowledge reconciliation',
  );
  return { queuedUpserts: validLiveKeys.length, queuedDeletes: staleDocs.length };
}
