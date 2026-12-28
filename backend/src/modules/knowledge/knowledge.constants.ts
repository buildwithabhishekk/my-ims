/**
 * Central constants for the Knowledge module (chunking, embedding, hybrid RRF retrieval, cache TTLs).
 */

export const CHUNK_TARGET_MIN_TOKENS = 400;
export const CHUNK_TARGET_MAX_TOKENS = 450;
export const CHUNK_OVERLAP_TOKENS = 50;
export const CHUNK_MAX_ATOMIC_BLOCK_TOKENS = 650;
export const MAX_CHUNKS_PER_DOC = 150;

export const DEFAULT_EMBEDDING_MODEL = 'gemini-embedding-001';
export const DEFAULT_EMBEDDING_DIM = 768;
export const EMBEDDING_BATCH_SIZE = 20;
export const EMBEDDING_MAX_RETRIES = 4;

export const MIN_EXTRACTED_CHARS = 80;
export const MAX_DOC_BYTES = 10 * 1024 * 1024; // 10 MB hard cap

export const QUERY_EMBEDDING_TTL_SECONDS = 24 * 60 * 60; // 24 hours
export const SEARCH_RESULTS_TTL_SECONDS = 5 * 60; // 5 minutes

export const DEFAULT_TOP_K = 8;
export const MAX_TOP_K = 20;
export const DEFAULT_RRF_K = 60;
export const DEFAULT_SAME_SERVICE_BOOST = 1.25;
export const DEFAULT_MIN_COSINE_SIMILARITY = 0.4;
export const DEFAULT_MIN_FTS_RANK = 0.05;

export const KNOWLEDGE_ADMIN_LIST_DEFAULT_LIMIT = 50;
export const KNOWLEDGE_ADMIN_LIST_MAX_LIMIT = 100;
export const KNOWLEDGE_PRESIGN_UPLOAD_EXPIRES_SECONDS = 300;
export const KNOWLEDGE_PRESIGN_DOWNLOAD_EXPIRES_SECONDS = 300;

export const KNOWLEDGE_CONTENT_TYPE_BY_EXT = {
  '.md': 'text/markdown',
  '.txt': 'text/plain',
  '.pdf': 'application/pdf',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
} as const;

export const EDITABLE_KNOWLEDGE_EXTENSIONS = new Set<string>(['.md', '.txt']);
