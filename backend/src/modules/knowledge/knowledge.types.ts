import type { KnowledgeSourceType } from '../../generated/prisma/client.js';

// Restricts ingestion to supported text-extractable formats before any download or parsing occurs.
export type SupportedDocExt = ".md" | ".docx" | ".txt" | ".pdf";

// Represents a single logical heading-scoped section extracted from a document or postmortem.
export interface ParsedSection {
    sectionTitle: string;
    body: string;
}

// Represents the normalized output of any parser (S3 file or Postgres postmortem) ready for chunking.
export interface ParsedDocument {
    title: string;
    sections: ParsedSection[];
    totalChars: number;
}

// Represents one 400–450 token chunk with its contentHash and token count prior to embedding/DB upsert.
export interface ChunkDraft {
    chunkIndex: number;
    sectionTitle: string;
    content: string;
    contentHash: string;
    tokenCount: number;
}

// Captures the deterministic tenant/service scope parsed from a storage key path.
export interface StorageKeyScope {
    serviceId: string | null; // null => shared org-wide SOP / architecture doc
    sourceType: KnowledgeSourceType;
    slug: string;
    ext: SupportedDocExt;
}

// Discriminated union for all BullMQ jobs processed by the knowledge-sync worker.
export type KnowledgeSyncJobPayload =
    | { kind: "STORAGE_UPSERT"; key: string }
    | { kind: "STORAGE_DELETE"; key: string }
    | { kind: "POSTMORTEM_UPSERT"; postmortemId: string };