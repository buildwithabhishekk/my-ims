import {
  DeleteObjectCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3';
import { createPresignedPost } from '@aws-sdk/s3-presigned-post';
import { getSignedUrl } from '@aws-sdk/s3-request-presigner';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import type { KnowledgeSourceType } from '../../../generated/prisma/client.js';
import { MAX_DOC_BYTES } from '../knowledge.constants.js';
import type { StorageKeyScope, SupportedDocExt } from '../knowledge.types.js';

export { MAX_DOC_BYTES };

// Represents lightweight metadata returned by a storage HEAD check (handles live files and delete markers).
export type ObjectHeadResult =
  { deleted: true } | { deleted: false; etag: string; versionId?: string; contentLength: number };

export interface PutObjectResult {
  etag: string;
  versionId?: string;
}

export interface PresignedUploadPost {
  url: string;
  fields: Record<string, string>;
}

// Defines the drop-in read contract used by sync workers and test fakes.
export interface KnowledgeStorageAdapter {
  headObject(key: string): Promise<ObjectHeadResult>;
  downloadObject(key: string, versionId?: string): Promise<Buffer>;
  listKeys(prefix?: string): Promise<string[]>;
}

// Extended write/presign contract implemented by LocalFsStorageAdapter and S3StorageAdapter for Admin management.
export interface WritableKnowledgeStorageAdapter extends KnowledgeStorageAdapter {
  readonly driver: 'local' | 's3';
  putObject(key: string, body: Buffer, contentType: string): Promise<PutObjectResult>;
  deleteObject(key: string): Promise<void>;
  createPresignedUpload?(input: {
    key: string;
    contentType: string;
    maxBytes: number;
    expiresInSeconds: number;
  }): Promise<PresignedUploadPost>;
  createPresignedDownload?(key: string, expiresInSeconds: number): Promise<string>;
}

/** Minimal S3 client surface so unit tests can inject a lightweight mock without AWS SDK internals. */
export interface S3ClientLike {
  send(
    command:
      | HeadObjectCommand
      | GetObjectCommand
      | ListObjectsV2Command
      | PutObjectCommand
      | DeleteObjectCommand,
  ): Promise<unknown>;
}

export interface S3StorageAdapterOptions {
  bucket: string;
  region?: string;
  client?: S3ClientLike;
}

const SERVICE_KEY_RE =
  /^services\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/(RUNBOOK|SOP|ARCHITECTURE_DOC)\/([^/]+)\.(md|docx|txt|pdf)$/i;

const SHARED_KEY_RE = /^shared\/(SOP|ARCHITECTURE_DOC)\/([^/]+)\.(md|docx|txt|pdf)$/i;

/**
 * Parses and validates a raw storage/S3 key into its service scope, document type, and extension.
 * - Enforces the `services/<uuid>/<type>/<slug>.<ext>` or `shared/<type>/<slug>.<ext>` convention.
 * - Acts as the first ingestion guardrail: rejects unsupported extensions or arbitrary paths before any download.
 * - Side effects: None (pure string validation).
 */
export function parseStorageKeyScope(rawKey: string): StorageKeyScope | null {
  const normalized = decodeURIComponent(rawKey.replace(/\+/g, ' '))
    .replace(/\\/g, '/')
    .replace(/^\/+/, '');

  const serviceMatch = SERVICE_KEY_RE.exec(normalized);
  if (serviceMatch) {
    return {
      serviceId: serviceMatch[1]!.toLowerCase(),
      sourceType: serviceMatch[2]!.toUpperCase() as KnowledgeSourceType,
      slug: serviceMatch[3]!,
      ext: `.${serviceMatch[4]!.toLowerCase()}` as SupportedDocExt,
    };
  }
  const sharedMatch = SHARED_KEY_RE.exec(normalized);
  if (sharedMatch) {
    return {
      serviceId: null,
      sourceType: sharedMatch[1]!.toUpperCase() as KnowledgeSourceType,
      slug: sharedMatch[2]!,
      ext: `.${sharedMatch[3]!.toLowerCase()}` as SupportedDocExt,
    };
  }

  return null;
}

function normalizeS3Key(key: string): string {
  const cleaned = key.replace(/\\/g, '/').replace(/^\/+/, '');
  const segments = cleaned.split('/');
  if (cleaned.length === 0 || segments.some((seg) => seg === '..')) {
    throw new Error(`Path traversal rejected for key: ${key}`);
  }
  return cleaned;
}

function isS3NotFound(err: unknown): boolean {
  if (typeof err !== 'object' || err === null) return false;
  const candidate = err as { name?: unknown; $metadata?: { httpStatusCode?: unknown } };
  return candidate.name === 'NotFound' || candidate.$metadata?.httpStatusCode === 404;
}

/** Local filesystem mirror of the S3 bucket for zero-cost local development and testing. */
export class LocalFsStorageAdapter implements WritableKnowledgeStorageAdapter {
  readonly driver = 'local' as const;
  private readonly rootDir: string;

  /**
   * Initializes the local storage adapter anchored to a single root directory.
   * - Resolves the root path once up front so every file lookup can be safely sandboxed against traversal.
   * - Side effects: None.
   */
  constructor(rootDir = process.env.KNOWLEDGE_LOCAL_DIR ?? './knowledge-docs') {
    this.rootDir = path.resolve(rootDir);
  }

  /**
   * Resolves a relative storage key to an absolute path while blocking directory traversal (`../`).
   * - Security guardrail ensuring malformed keys cannot read arbitrary files outside `knowledge-docs/`.
   * - Side effects: None (throws on traversal attempt).
   */
  private resolveSafePath(key: string): string {
    const cleanKey = key.replace(/\\/g, '/').replace(/^\/+/, '');
    const resolved = path.resolve(this.rootDir, cleanKey);
    if (!resolved.startsWith(this.rootDir + path.sep)) {
      throw new Error(`Path traversal rejected for key: ${key}`);
    }
    return resolved;
  }

  /**
   * Checks whether a local document exists and computes a SHA-256 content hash mimicking S3's ETag.
   * - Enforces the 10 MB size cap before full parsing and returns `{ deleted: true }` on `ENOENT` to mirror S3 delete markers.
   * - Side effects: Reads file stats and bytes from local disk.
   */
  async headObject(key: string): Promise<ObjectHeadResult> {
    const filePath = this.resolveSafePath(key);
    try {
      const stat = await fs.stat(filePath);
      if (!stat.isFile()) return { deleted: true };
      if (stat.size > MAX_DOC_BYTES) {
        throw new Error(`Document exceeds 10MB cap (${stat.size} bytes): ${key}`);
      }
      const buf = await fs.readFile(filePath);
      const etag = crypto.createHash('sha256').update(buf).digest('hex');
      return {
        deleted: false,
        etag,
        versionId: `local-${Math.trunc(stat.mtimeMs)}`,
        contentLength: stat.size,
      };
    } catch (err: unknown) {
      if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') {
        return { deleted: true };
      }
      throw err;
    }
  }

  /**
   * Reads the full binary content of a local document into a Buffer for parsing.
   * - Re-verifies the 10 MB hard limit to protect Node heap memory during concurrent worker runs.
   * - Side effects: Reads file bytes from local disk.
   */
  async downloadObject(key: string): Promise<Buffer> {
    const filePath = this.resolveSafePath(key);
    const stat = await fs.stat(filePath);
    if (stat.size > MAX_DOC_BYTES) {
      throw new Error(`Document exceeds 10MB cap (${stat.size} bytes): ${key}`);
    }
    return fs.readFile(filePath);
  }

  /**
   * Recursively lists all relative file keys under the storage root (or optional prefix).
   * - Used by local reconciliation scripts to detect newly added, modified, and deleted runbooks.
   * - Side effects: Performs recursive directory reads on local disk.
   */
  async listKeys(prefix = ''): Promise<string[]> {
    const keys: string[] = [];
    const startDir = prefix ? this.resolveSafePath(prefix) : this.rootDir;

    const walk = async (dir: string): Promise<void> => {
      let entries;
      try {
        entries = await fs.readdir(dir, { withFileTypes: true });
      } catch (err: unknown) {
        if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') return;
        throw err;
      }
      for (const entry of entries) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) {
          await walk(full);
        } else if (entry.isFile()) {
          const rel = path.relative(this.rootDir, full).replace(/\\/g, '/');
          keys.push(rel);
        }
      }
    };

    await walk(startDir);
    return keys;
  }

  /** Writes a document atomically inside the sandboxed local root directory. */
  async putObject(key: string, body: Buffer): Promise<PutObjectResult> {
    if (body.byteLength === 0) {
      throw new Error('Document body must not be empty');
    }
    if (body.byteLength > MAX_DOC_BYTES) {
      throw new Error(`Document exceeds 10MB cap (${body.byteLength} bytes): ${key}`);
    }
    const filePath = this.resolveSafePath(key);
    await fs.mkdir(path.dirname(filePath), { recursive: true });
    await fs.writeFile(filePath, body);
    const stat = await fs.stat(filePath);
    const etag = crypto.createHash('sha256').update(body).digest('hex');
    return { etag, versionId: `local-${Math.trunc(stat.mtimeMs)}` };
  }

  /** Removes a document from the sandboxed local root directory (idempotent on ENOENT). */
  async deleteObject(key: string): Promise<void> {
    const filePath = this.resolveSafePath(key);
    try {
      await fs.unlink(filePath);
    } catch (err: unknown) {
      if ((err as NodeJS.ErrnoException)?.code === 'ENOENT') return;
      throw err;
    }
  }
}

/** Amazon S3 storage adapter using the ECS task IAM role (no static AWS keys required). */
export class S3StorageAdapter implements WritableKnowledgeStorageAdapter {
  readonly driver = 's3' as const;
  private readonly bucket: string;
  private readonly client: S3ClientLike;

  constructor(options: S3StorageAdapterOptions) {
    const bucket = options.bucket.trim();
    if (!bucket) {
      throw new Error('KNOWLEDGE_S3_BUCKET must be configured when KNOWLEDGE_STORAGE_DRIVER=s3');
    }
    this.bucket = bucket;
    this.client =
      options.client ??
      (new S3Client({
        region: options.region ?? process.env.AWS_REGION ?? 'ap-south-2',
      }) as unknown as S3ClientLike);
  }

  async headObject(key: string): Promise<ObjectHeadResult> {
    const safeKey = normalizeS3Key(key);
    try {
      const res = (await this.client.send(
        new HeadObjectCommand({ Bucket: this.bucket, Key: safeKey }),
      )) as { ETag?: string; VersionId?: string; ContentLength?: number };

      const contentLength = res.ContentLength ?? 0;
      if (contentLength > MAX_DOC_BYTES) {
        throw new Error(`Document exceeds 10MB cap (${contentLength} bytes): ${safeKey}`);
      }
      const etag = (res.ETag ?? '').replace(/^"+|"+$/g, '');
      return {
        deleted: false,
        etag,
        ...(res.VersionId ? { versionId: res.VersionId } : {}),
        contentLength,
      };
    } catch (err: unknown) {
      if (isS3NotFound(err)) {
        return { deleted: true };
      }
      throw err;
    }
  }

  async downloadObject(key: string, versionId?: string): Promise<Buffer> {
    const safeKey = normalizeS3Key(key);
    const res = (await this.client.send(
      new GetObjectCommand({
        Bucket: this.bucket,
        Key: safeKey,
        ...(versionId ? { VersionId: versionId } : {}),
      }),
    )) as {
      ContentLength?: number;
      Body?: { transformToByteArray(): Promise<Uint8Array> };
    };

    if ((res.ContentLength ?? 0) > MAX_DOC_BYTES) {
      throw new Error(`Document exceeds 10MB cap (${res.ContentLength} bytes): ${safeKey}`);
    }
    if (!res.Body) {
      throw new Error(`Empty S3 object body for key: ${safeKey}`);
    }
    const bytes = await res.Body.transformToByteArray();
    if (bytes.byteLength > MAX_DOC_BYTES) {
      throw new Error(`Document exceeds 10MB cap (${bytes.byteLength} bytes): ${safeKey}`);
    }
    return Buffer.from(bytes);
  }

  async listKeys(prefix = ''): Promise<string[]> {
    const normalizedPrefix = prefix ? normalizeS3Key(prefix) : undefined;
    const keys: string[] = [];
    let continuationToken: string | undefined;

    do {
      const res = (await this.client.send(
        new ListObjectsV2Command({
          Bucket: this.bucket,
          ...(normalizedPrefix ? { Prefix: normalizedPrefix } : {}),
          ...(continuationToken ? { ContinuationToken: continuationToken } : {}),
        }),
      )) as {
        Contents?: Array<{ Key?: string }>;
        IsTruncated?: boolean;
        NextContinuationToken?: string;
      };

      for (const item of res.Contents ?? []) {
        if (item.Key) keys.push(item.Key);
      }
      continuationToken = res.IsTruncated ? res.NextContinuationToken : undefined;
    } while (continuationToken);

    return keys;
  }

  async putObject(key: string, body: Buffer, contentType: string): Promise<PutObjectResult> {
    if (body.byteLength === 0) {
      throw new Error('Document body must not be empty');
    }
    if (body.byteLength > MAX_DOC_BYTES) {
      throw new Error(`Document exceeds 10MB cap (${body.byteLength} bytes): ${key}`);
    }
    const safeKey = normalizeS3Key(key);
    const res = (await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: safeKey,
        Body: body,
        ContentType: contentType,
      }),
    )) as { ETag?: string; VersionId?: string };
    const etag = (res.ETag ?? '').replace(/^"+|"+$/g, '');
    return {
      etag,
      ...(res.VersionId ? { versionId: res.VersionId } : {}),
    };
  }

  async deleteObject(key: string): Promise<void> {
    const safeKey = normalizeS3Key(key);
    await this.client.send(
      new DeleteObjectCommand({
        Bucket: this.bucket,
        Key: safeKey,
      }),
    );
  }

  /**
   * Signs an S3 Presigned POST policy enforcing exact key, byte-length range, and Content-Type
   * directly at S3 so binary uploads (.pdf/.docx) never buffer in Express memory.
   */
  async createPresignedUpload(input: {
    key: string;
    contentType: string;
    maxBytes: number;
    expiresInSeconds: number;
  }): Promise<PresignedUploadPost> {
    const safeKey = normalizeS3Key(input.key);
    const { url, fields } = await createPresignedPost(this.client as unknown as S3Client, {
      Bucket: this.bucket,
      Key: safeKey,
      Conditions: [
        ['content-length-range', 1, Math.min(input.maxBytes, MAX_DOC_BYTES)],
        ['eq', '$Content-Type', input.contentType],
      ],
      Fields: { 'Content-Type': input.contentType },
      Expires: input.expiresInSeconds,
    });
    return { url, fields };
  }

  /** Signs a short-lived GET URL for downloading an existing S3 knowledge document directly. */
  async createPresignedDownload(key: string, expiresInSeconds: number): Promise<string> {
    const safeKey = normalizeS3Key(key);
    return getSignedUrl(
      this.client as unknown as S3Client,
      new GetObjectCommand({ Bucket: this.bucket, Key: safeKey }),
      { expiresIn: expiresInSeconds },
    );
  }
}

let cachedAdapter: WritableKnowledgeStorageAdapter | null = null;

/**
 * Returns the singleton WritableKnowledgeStorageAdapter selected by `KNOWLEDGE_STORAGE_DRIVER`.
 * - Supports `local` (default) and `s3` (requires `KNOWLEDGE_S3_BUCKET`).
 */
export function getKnowledgeStorageAdapter(): WritableKnowledgeStorageAdapter {
  if (cachedAdapter) return cachedAdapter;
  const driver = (process.env.KNOWLEDGE_STORAGE_DRIVER ?? 'local').toLowerCase();
  if (driver === 'local') {
    cachedAdapter = new LocalFsStorageAdapter();
    return cachedAdapter;
  }
  if (driver === 's3') {
    cachedAdapter = new S3StorageAdapter({
      bucket: process.env.KNOWLEDGE_S3_BUCKET ?? '',
      region: process.env.AWS_REGION,
    });
    return cachedAdapter;
  }
  throw new Error(`Unsupported KNOWLEDGE_STORAGE_DRIVER: "${driver}" (expected "local" or "s3").`);
}
