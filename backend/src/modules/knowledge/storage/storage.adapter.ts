import crypto from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import type { KnowledgeSourceType } from "../../../generated/prisma/client.js";
import type { StorageKeyScope, SupportedDocExt } from "../knowledge.types.js";

export const MAX_DOC_BYTES = 10 * 1024 * 1024; // 10 MB hard cap

// Represents lightweight metadata returned by a storage HEAD check (handles live files and delete markers).
export type ObjectHeadResult =
    | { deleted: true }
    | { deleted: false; etag: string; versionId?: string; contentLength: number };

// Defines the drop-in storage contract so Phase 7 swaps LocalFS for AWS S3 with zero sync-logic changes.
export interface KnowledgeStorageAdapter {
    headObject(key: string): Promise<ObjectHeadResult>;
    downloadObject(key: string, versionId?: string): Promise<Buffer>;
    listKeys(prefix?: string): Promise<string[]>;
}

const SERVICE_KEY_RE =
    /^services\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\/(RUNBOOK|SOP|ARCHITECTURE_DOC)\/([^/]+)\.(md|docx|txt|pdf)$/i;

const SHARED_KEY_RE =
    /^shared\/(SOP|ARCHITECTURE_DOC)\/([^/]+)\.(md|docx|txt|pdf)$/i;

/**
 * Parses and validates a raw storage/S3 key into its service scope, document type, and extension.
 * - Enforces the `services/<uuid>/<type>/<slug>.<ext>` or `shared/<type>/<slug>.<ext>` convention.
 * - Acts as the first ingestion guardrail: rejects unsupported extensions or arbitrary paths before any download.
 * - Side effects: None (pure string validation).
 */
export function parseStorageKeyScope(rawKey: string): StorageKeyScope | null {
    const normalized = decodeURIComponent(rawKey.replace(/\+/g, " "))
        .replace(/\\/g, "/")
        .replace(/^\/+/, "");

    const serviceMatch = SERVICE_KEY_RE.exec(normalized);
    if (serviceMatch) {
        return {
            serviceId: serviceMatch[1]!.toLowerCase(),
            sourceType: serviceMatch[2]!.toUpperCase() as KnowledgeSourceType,
            slug: serviceMatch[3]!,
            ext: `.${serviceMatch[4]!.toLowerCase()}` as SupportedDocExt,
        };
    } const sharedMatch = SHARED_KEY_RE.exec(normalized); if (sharedMatch) {
        return {
            serviceId: null, sourceType: sharedMatch[1]!.toUpperCase() as KnowledgeSourceType, slug: sharedMatch[2]!, ext: `.${sharedMatch[3]!.toLowerCase()}` as SupportedDocExt,
        };
    }

    return null;
}

/** Local filesystem mirror of the S3 bucket for zero-cost local development and testing. */
export class LocalFsStorageAdapter implements KnowledgeStorageAdapter {
    private readonly rootDir: string;

    /**
     * Initializes the local storage adapter anchored to a single root directory.
     * - Resolves the root path once up front so every file lookup can be safely sandboxed against traversal.
     * - Side effects: None.
     */
    constructor(rootDir = process.env.KNOWLEDGE_LOCAL_DIR ?? "./knowledge-docs") {
        this.rootDir = path.resolve(rootDir);
    }

    /**
     * Resolves a relative storage key to an absolute path while blocking directory traversal (`../`).
     * - Security guardrail ensuring malformed keys cannot read arbitrary files outside `knowledge-docs/`.
     * - Side effects: None (throws on traversal attempt).
     */
    private resolveSafePath(key: string): string {
        const cleanKey = key.replace(/\\/g, "/").replace(/^\/+/, "");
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
            } const buf = await fs.readFile(filePath); const etag = crypto.createHash("sha256").update(buf).digest("hex"); return {
                deleted: false, etag, versionId: `local-${Math.trunc(stat.mtimeMs)}`,
                contentLength: stat.size,
            };
        } catch (err: unknown) {
            if ((err as NodeJS.ErrnoException)?.code === "ENOENT") {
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
            throw new Error(`Document exceeds 10MB cap (${stat.size} bytes):${key}`);
        }
        return fs.readFile(filePath);
    }

    /**
     * Recursively lists all relative file keys under the storage root (or optional prefix).
     * - Used by local reconciliation scripts to detect newly added, modified, and deleted runbooks.
     * - Side effects: Performs recursive directory reads on local disk.
     */
    async listKeys(prefix = ""): Promise<string[]> {
        const keys: string[] = [];
        const startDir = prefix ? this.resolveSafePath(prefix) : this.rootDir;

        const walk = async (dir: string): Promise<void> => {
            let entries;
            try {
                entries = await fs.readdir(dir, { withFileTypes: true });
            } catch (err: unknown) {
                if ((err as NodeJS.ErrnoException)?.code === "ENOENT") return;
                throw err;
            }
            for (const entry of entries) {
                const full = path.join(dir, entry.name);
                if (entry.isDirectory()) {
                    await walk(full);
                } else if (entry.isFile()) {
                    const rel = path.relative(this.rootDir, full).replace(/\\/g, "/");
                    keys.push(rel);
                }
            }
        };

        await walk(startDir);
        return keys;
    }
}

let cachedAdapter: KnowledgeStorageAdapter | null = null;

/**
 * Returns the singleton KnowledgeStorageAdapter selected by `KNOWLEDGE_STORAGE_DRIVER`.
 * - Centralizes storage driver selection so switching from `local` to `s3` in Phase 7 requires one env change.
 * - Side effects: Lazily instantiates and caches the adapter in module memory.
 */
export function getKnowledgeStorageAdapter(): KnowledgeStorageAdapter {
    if (cachedAdapter) return cachedAdapter;
    const driver = (process.env.KNOWLEDGE_STORAGE_DRIVER ?? "local").toLowerCase();
    if (driver === "local") {
        cachedAdapter = new LocalFsStorageAdapter();
        return cachedAdapter;
    }
    throw new Error(`Storage driver "${driver}" not wired yet (added in Phase 7 AWS cutover).`);
}