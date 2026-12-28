import { buildStorageKey } from './knowledge.admin.service.js';
import {
  presignUploadBodySchema,
  saveTextDocumentBodySchema,
} from './knowledge.admin.schema.js';

const SERVICE_ID = '0195c0a0-1234-7000-8000-000000000001';

describe('knowledge admin schema & key builder', () => {
  it('builds canonical service and shared storage keys', () => {
    expect(
      buildStorageKey({
        scope: 'SERVICE',
        serviceId: SERVICE_ID.toUpperCase(),
        sourceType: 'RUNBOOK',
        slug: 'db-connection-pool',
        ext: '.md',
      }),
    ).toBe(`services/${SERVICE_ID}/RUNBOOK/db-connection-pool.md`);

    expect(
      buildStorageKey({
        scope: 'SHARED',
        sourceType: 'SOP',
        slug: 'sev0-comms',
        ext: '.pdf',
      }),
    ).toBe('shared/SOP/sev0-comms.pdf');
  });

  it('rejects SHARED RUNBOOKs, path-traversal slugs, and missing serviceId on SERVICE scope', () => {
    expect(
      presignUploadBodySchema.safeParse({
        scope: 'SHARED',
        sourceType: 'RUNBOOK',
        slug: 'bad',
        ext: '.md',
      }).success,
    ).toBe(false);

    expect(
      presignUploadBodySchema.safeParse({
        scope: 'SERVICE',
        sourceType: 'RUNBOOK',
        slug: 'missing-service',
        ext: '.md',
      }).success,
    ).toBe(false);

    expect(
      presignUploadBodySchema.safeParse({
        scope: 'SERVICE',
        serviceId: SERVICE_ID,
        sourceType: 'RUNBOOK',
        slug: '../escape',
        ext: '.md',
      }).success,
    ).toBe(false);
  });

  it('restricts inline text editor endpoint to .md and .txt only', () => {
    expect(
      saveTextDocumentBodySchema.safeParse({
        scope: 'SERVICE',
        serviceId: SERVICE_ID,
        sourceType: 'RUNBOOK',
        slug: 'redis-recovery',
        ext: '.md',
        content: '# Recovery steps',
      }).success,
    ).toBe(true);

    expect(
      saveTextDocumentBodySchema.safeParse({
        scope: 'SERVICE',
        serviceId: SERVICE_ID,
        sourceType: 'RUNBOOK',
        slug: 'redis-recovery',
        ext: '.pdf',
        content: 'binary',
      }).success,
    ).toBe(false);
  });
});
