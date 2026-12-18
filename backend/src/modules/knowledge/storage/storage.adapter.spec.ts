import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
    LocalFsStorageAdapter,
    parseStorageKeyScope,
} from './storage.adapter.js';

const SERVICE_ID = '0195c0a0-1234-7000-8000-000000000001';

/**
 * Creates a temporary directory on disk for isolated LocalFsStorageAdapter file operations.
 * - Avoids touching the repository's real `./knowledge-docs` folder during unit tests.
 * - Side effects: Creates a temporary folder in OS tmpdir.
 */
async function createTempKnowledgeDir(): Promise<string> {
    return fs.mkdtemp(path.join(os.tmpdir(), 'ims-knowledge-test-'));
}

describe('parseStorageKeyScope', () => {
    it('parses a valid service-scoped runbook key and normalizes URL encoding', () => {
        const scope = parseStorageKeyScope(
            `/services/${SERVICE_ID.toUpperCase()}/RUNBOOK/db+pool%20exhaustion.MD`,
        );

        expect(scope).toEqual({
            serviceId: SERVICE_ID,
            sourceType: 'RUNBOOK',
            slug: 'db pool exhaustion',
            ext: '.md',
        });
    });

    it('parses a valid shared SOP key with serviceId = null', () => {
        const scope = parseStorageKeyScope('shared/SOP/incident-escalation.pdf');

        expect(scope).toEqual({
            serviceId: null,
            sourceType: 'SOP',
            slug: 'incident-escalation',
            ext: '.pdf',
        });
    });

    it.each([
        'random-notes.txt',
        `services/not-a-uuid/RUNBOOK/doc.md`,
        `services/${SERVICE_ID}/POSTMORTEM/manual.md`,
        `services/${SERVICE_ID}/RUNBOOK/nested/sub/doc.md`,
        `services/${SERVICE_ID}/RUNBOOK/diagram.png`,
        'shared/RUNBOOK/not-allowed-shared-type.md',
    ])('rejects invalid or unsupported storage key: %s', (badKey) => {
        expect(parseStorageKeyScope(badKey)).toBeNull();
    });
});

describe('LocalFsStorageAdapter', () => {
    let tmpDir: string;
    let adapter: LocalFsStorageAdapter;

    beforeEach(async () => {
        tmpDir = await createTempKnowledgeDir();
        adapter = new LocalFsStorageAdapter(tmpDir);
    });

    afterEach(async () => {
        await fs.rm(tmpDir, { recursive: true, force: true });
    });

    it('returns { deleted: true } when object does not exist (ENOENT)', async () => {
        const head = await adapter.headObject(`services/${SERVICE_ID}/RUNBOOK/missing.md`);
        expect(head).toEqual({ deleted: true });
    });

    it('computes deterministic SHA-256 ETag, downloads content, and lists relative keys', async () => {
        const key = `services/${SERVICE_ID}/RUNBOOK/db-pool.md`;
        const fullPath = path.join(tmpDir, key);
        await fs.mkdir(path.dirname(fullPath), { recursive: true });
        await fs.writeFile(fullPath, '# Pool Runbook\n\nCheck pg_stat_activity.\n', 'utf8');

        const head1 = await adapter.headObject(key);
        const head2 = await adapter.headObject(key);

        expect(head1.deleted).toBe(false);
        expect(head2.deleted).toBe(false);
        if (!head1.deleted && !head2.deleted) {
            expect(head1.etag).toBe(head2.etag);
            expect(head1.contentLength).toBeGreaterThan(0);
        }

        const buf = await adapter.downloadObject(key);
        expect(buf.toString('utf8')).toContain('pg_stat_activity');

        const keys = await adapter.listKeys();
        expect(keys).toEqual([key]);
    });

    it('rejects directory traversal attempts outside rootDir', async () => {
        await expect(adapter.headObject('../../etc/passwd')).rejects.toThrow(
            /Path traversal rejected/,
        );
        await expect(adapter.downloadObject('../secret.txt')).rejects.toThrow(
            /Path traversal rejected/,
        );
    });
});