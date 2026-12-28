export type KnowledgeSourceType =
  | "RUNBOOK"
  | "SOP"
  | "ARCHITECTURE_DOC"
  | "POSTMORTEM";

export type KnowledgeStorageSourceType = "RUNBOOK" | "SOP" | "ARCHITECTURE_DOC";
export type KnowledgeSyncStatus = "PENDING" | "INDEXED" | "FAILED" | "DELETED";
export type KnowledgeScope = "SERVICE" | "SHARED";
export type SupportedDocExt = ".md" | ".txt" | ".pdf" | ".docx";
export type EditableDocExt = ".md" | ".txt";

export const MIN_KNOWLEDGE_CONTENT_CHARS = 80;
export const MAX_KNOWLEDGE_DOC_BYTES = 10 * 1024 * 1024;

export const KNOWLEDGE_SLUG_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export const SUPPORTED_UPLOAD_EXTS: readonly SupportedDocExt[] = [
  ".md",
  ".txt",
  ".pdf",
  ".docx",
];

export const EDITABLE_DOC_EXTS: readonly EditableDocExt[] = [".md", ".txt"];

export interface KnowledgeDocumentDto {
  id: string;
  sourceType: KnowledgeSourceType;
  sourceKey: string;
  title: string;
  serviceId: string | null;
  serviceName: string | null;
  syncStatus: KnowledgeSyncStatus | string;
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
      mode: "s3_presigned_post";
      key: string;
      url: string;
      fields: Record<string, string>;
      contentType: string;
      maxBytes: number;
      expiresInSeconds: number;
    }
  | {
      mode: "inline";
      key: string;
      contentType: string;
      maxBytes: number;
      expiresInSeconds: number;
    };

export interface ListKnowledgeDocumentsQuery {
  serviceId?: string;
  sourceType?: KnowledgeSourceType;
  syncStatus?: KnowledgeSyncStatus;
  includePostmortems?: boolean;
  limit?: number;
}

export interface PresignUploadPayload {
  scope: KnowledgeScope;
  serviceId?: string;
  sourceType: KnowledgeStorageSourceType;
  slug: string;
  ext: SupportedDocExt;
}

export interface SaveTextDocumentPayload {
  scope: KnowledgeScope;
  serviceId?: string;
  sourceType: KnowledgeStorageSourceType;
  slug: string;
  ext: EditableDocExt;
  content: string;
}

export interface QueuedDocumentResponseDto {
  id: string;
  key: string;
  status: string;
  etag?: string;
  versionId?: string;
  contentLength?: number;
}

export interface ReconcileKnowledgeResponseDto {
  queuedUpserts: number;
  queuedDeletes: number;
}

export interface ParsedDocumentKeyRef {
  scope: KnowledgeScope;
  serviceId?: string;
  sourceType: KnowledgeStorageSourceType;
  slug: string;
  ext: SupportedDocExt;
}

const SERVICE_KEY_RE =
  /^services\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/(RUNBOOK|SOP|ARCHITECTURE_DOC)\/([^/]+)\.(md|docx|txt|pdf)$/i;

const SHARED_KEY_RE =
  /^shared\/(SOP|ARCHITECTURE_DOC)\/([^/]+)\.(md|docx|txt|pdf)$/i;

/** Parses a canonical storage key back into scope/service/type/slug/ext for editing. */
export function parseDocumentKeyRef(
  sourceKey: string,
): ParsedDocumentKeyRef | null {
  const normalized = sourceKey.replace(/\\/g, "/").replace(/^\/+/, "");
  const serviceMatch = SERVICE_KEY_RE.exec(normalized);
  if (serviceMatch) {
    return {
      scope: "SERVICE",
      serviceId: serviceMatch[1].toLowerCase(),
      sourceType: serviceMatch[2].toUpperCase() as KnowledgeStorageSourceType,
      slug: serviceMatch[3],
      ext: `.${serviceMatch[4].toLowerCase()}` as SupportedDocExt,
    };
  }
  const sharedMatch = SHARED_KEY_RE.exec(normalized);
  if (sharedMatch) {
    return {
      scope: "SHARED",
      sourceType: sharedMatch[1].toUpperCase() as KnowledgeStorageSourceType,
      slug: sharedMatch[2],
      ext: `.${sharedMatch[3].toLowerCase()}` as SupportedDocExt,
    };
  }
  return null;
}

/** Converts an uploaded filename into a backend-safe slug + supported extension. */
export function parseUploadFilename(
  filename: string,
): { slug: string; ext: SupportedDocExt | null } {
  const lastDot = filename.lastIndexOf(".");
  if (lastDot <= 0) {
    return { slug: sanitizeSlug(filename), ext: null };
  }
  const rawExt = filename.slice(lastDot).toLowerCase();
  const baseName = filename.slice(0, lastDot);
  const ext = (SUPPORTED_UPLOAD_EXTS as readonly string[]).includes(rawExt)
    ? (rawExt as SupportedDocExt)
    : null;
  return { slug: sanitizeSlug(baseName), ext };
}

function sanitizeSlug(raw: string): string {
  const cleaned = raw
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^[^A-Za-z0-9]+/, "")
    .replace(/-+$/, "")
    .slice(0, 120);
  return cleaned || "document";
}
