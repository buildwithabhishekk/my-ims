import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {
  LocalFsStorageAdapter,
  MAX_DOC_BYTES,
  parseStorageKeyScope,
  S3StorageAdapter,
  type S3ClientLike,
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
    await expect(adapter.headObject('../../etc/passwd')).rejects.toThrow(/Path traversal rejected/);
    await expect(adapter.downloadObject('../secret.txt')).rejects.toThrow(
      /Path traversal rejected/,
    );
  });
});

describe('S3StorageAdapter', () => {
  it('throws when bucket name is empty', () => {
    expect(() => new S3StorageAdapter({ bucket: '   ' })).toThrow(/KNOWLEDGE_S3_BUCKET/);
  });

  it('maps 404/NotFound HEAD errors to { deleted: true } and strips quotes from ETag', async () => {
    const key = `services/${SERVICE_ID}/RUNBOOK/latency.md`;
    const send = jest.fn<ReturnType<S3ClientLike['send']>, Parameters<S3ClientLike['send']>>()
      .mockRejectedValueOnce(Object.assign(new Error('missing'), { name: 'NotFound' }))
      .mockResolvedValueOnce({ ETag: '"abc123"', VersionId: 'v1', ContentLength: 512 });

    const adapter = new S3StorageAdapter({ bucket: 'ims-kb-test', client: { send } });
    expect(await adapter.headObject(key)).toEqual({ deleted: true });
    expect(await adapter.headObject(key)).toEqual({
      deleted: false,
      etag: 'abc123',
      versionId: 'v1',
      contentLength: 512,
    });
  });

  it('rejects oversized objects above 10 MB and downloads valid bodies', async () => {
    const key = `services/${SERVICE_ID}/RUNBOOK/big.pdf`;
    const send = jest.fn<ReturnType<S3ClientLike['send']>, Parameters<S3ClientLike['send']>>()
      .mockResolvedValueOnce({ ETag: '"e1"', ContentLength: MAX_DOC_BYTES + 1 })
      .mockResolvedValueOnce({
        ContentLength: 12,
        Body: { transformToByteArray: async () => new TextEncoder().encode('# Runbook OK') },
      });

    const adapter = new S3StorageAdapter({ bucket: 'ims-kb-test', client: { send } });
    await expect(adapter.headObject(key)).rejects.toThrow(/Document exceeds 10MB cap/);
    const buf = await adapter.downloadObject(key, 'v1');
    expect(buf.toString('utf8')).toBe('# Runbook OK');
  });

  it('paginates listKeys across ContinuationToken responses and blocks traversal', async () => {
    const send = jest.fn<ReturnType<S3ClientLike['send']>, Parameters<S3ClientLike['send']>>()
      .mockResolvedValueOnce({
        Contents: [{ Key: 'shared/SOP/a.md' }],
        IsTruncated: true,
        NextContinuationToken: 'tok-2',
      })
      .mockResolvedValueOnce({
        Contents: [{ Key: 'shared/SOP/b.md' }],
        IsTruncated: false,
      });

    const adapter = new S3StorageAdapter({ bucket: 'ims-kb-test', client: { send } });
    expect(await adapter.listKeys('shared/')).toEqual(['shared/SOP/a.md', 'shared/SOP/b.md']);
    await expect(adapter.headObject('../escape.md')).rejects.toThrow(/Path traversal rejected/);
  });

  it('supports putObject and deleteObject with size and traversal guardrails', async () => {
    const key = `services/${SERVICE_ID}/RUNBOOK/restart.md`;
    const send = jest.fn<ReturnType<S3ClientLike['send']>, Parameters<S3ClientLike['send']>>()
      .mockResolvedValueOnce({ ETag: '"put-etag"', VersionId: 'v2' })
      .mockResolvedValueOnce({});

    const adapter = new S3StorageAdapter({ bucket: 'ims-kb-test', client: { send } });
    const put = await adapter.putObject(key, Buffer.from('# Restart Guide', 'utf8'), 'text/markdown');
    expect(put).toEqual({ etag: 'put-etag', versionId: 'v2' });

    await adapter.deleteObject(key);
    expect(send).toHaveBeenCalledTimes(2);
    await expect(adapter.putObject(key, Buffer.alloc(0), 'text/markdown')).rejects.toThrow(
      /must not be empty/,
    );
    await expect(adapter.deleteObject('../escape.md')).rejects.toThrow(/Path traversal rejected/);
  });
});
