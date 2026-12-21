import { getPrisma } from '../../src/infra/db/prisma.js';
import { assertTestDatabase, testDatabaseUrl } from './test-env.js';

let cachedTruncateSql: string | null = null;

/** Empties every application table. Use between tests that write data. */
export async function resetDatabase(): Promise<void> {
  assertTestDatabase(testDatabaseUrl());
  const db = getPrisma();
  if (cachedTruncateSql === null) {
    const tables = await db.$queryRaw<{ tablename: string }[]>`
      SELECT tablename FROM pg_tables
      WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'`;
    if (tables.length === 0) return;

    const list = tables.map(({ tablename }) => `"${tablename}"`).join(', ');
    cachedTruncateSql = `TRUNCATE TABLE ${list} RESTART IDENTITY CASCADE`;
  }
  await db.$executeRawUnsafe(cachedTruncateSql);
}
