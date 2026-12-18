import { getPrisma } from '../../infra/db/prisma.js';

// Concrete Prisma client instance returned by the shared DB singleton.
export type KnowledgePrismaClient = ReturnType<typeof getPrisma>;

// Interactive Prisma transaction client derived without coupling to generated client paths.
export type KnowledgeTransactionClient = Parameters<
    Parameters<KnowledgePrismaClient['$transaction']>[0]
>[0];

// Unified database handle accepted by all repository functions (root client or active tx).
export type Db = KnowledgePrismaClient | KnowledgeTransactionClient;

/**
 * Executes a callback inside a single Prisma interactive transaction for the knowledge module.
 * - Keeps transaction boundaries in services while repositories stay pure and composable on `Db`.
 * - Side effects: Opens and commits (or rolls back) a PostgreSQL transaction.
 */
export function runKnowledgeTransaction<T>(
    fn: (tx: KnowledgeTransactionClient) => Promise<T>,
): Promise<T> {
    return getPrisma().$transaction((tx) => fn(tx));
}