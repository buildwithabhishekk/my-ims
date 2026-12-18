import {
    chunkDocument,
    computeContentHash,
    estimateTokens,
} from './chunker.js';
import type { ParsedDocument } from './knowledge.types.js';

/**
 * Repeats a realistic operational sentence N times to build controlled multi-chunk test documents.
 * - Produces deterministic token lengths without external fixture files.
 * - Side effects: None.
 */
function buildLongParagraph(repeats: number, seed = 'connection pool saturation'): string {
    return Array.from(
        { length: repeats },
        (_, i) =>
            `Step ${i + 1}: Verify ${seed} metrics in Grafana and inspect active pg_stat_activity transactions before failover.`,
    ).join(' ');
}

describe('chunker', () => {
    it('prepends contextual service/source headers and keeps chunks within target bounds', () => {
        const doc: ParsedDocument = {
            title: 'Pool Exhaustion Runbook',
            totalChars: 4000,
            sections: [
                { sectionTitle: 'Symptoms', body: buildLongParagraph(28, 'high DB latency') },
                { sectionTitle: 'Mitigation', body: buildLongParagraph(28, 'rollback steps') },
            ],
        };

        const chunks = chunkDocument(doc, {
            serviceName: 'checkout-api',
            sourceType: 'RUNBOOK',
            title: doc.title,
        });

        expect(chunks.length).toBeGreaterThanOrEqual(3);
        for (const chunk of chunks) {
            expect(chunk.content).toMatch(
                /^\[Service: checkout-api \| Source: RUNBOOK \| Doc: Pool Exhaustion Runbook \| Section: /,
            );
            expect(chunk.tokenCount).toBe(estimateTokens(chunk.content));
            expect(chunk.tokenCount).toBeLessThanOrEqual(650);
            expect(chunk.contentHash).toBe(computeContentHash(chunk.content));
        }
    });

    it('keeps fenced SQL/CLI code blocks atomic instead of slicing commands in half', () => {
        const sqlFence = [
            '```sql',
            'SELECT pid, state, wait_event_type, now() - xact_start AS age',
            'FROM pg_stat_activity',
            "WHERE state = 'idle in transaction'",
            'ORDER BY xact_start ASC;',
            '```',
        ].join('\n');

        const doc: ParsedDocument = {
            title: 'SQL Diagnostics',
            totalChars: 2000,
            sections: [
                {
                    sectionTitle: 'Queries',
                    body: `${buildLongParagraph(16)}\n\n${sqlFence}\n\n${buildLongParagraph(10)}`,
                },
            ],
        };

        const chunks = chunkDocument(doc, {
            serviceName: 'orders-api',
            sourceType: 'RUNBOOK',
            title: doc.title,
        });

        const chunkWithSql = chunks.find((c) => c.content.includes('SELECT pid, state'));
        expect(chunkWithSql).toBeDefined();
        expect(chunkWithSql!.content).toContain(sqlFence);
    });

    it('changes only the edited section hash while keeping untouched chunk hashes identical', () => {
        const meta = { serviceName: 'checkout-api', sourceType: 'RUNBOOK', title: 'Runbook' };
        const docV1: ParsedDocument = {
            title: 'Runbook',
            totalChars: 500,
            sections: [
                { sectionTitle: 'Part A', body: buildLongParagraph(6, 'alpha checks') },
                { sectionTitle: 'Part B', body: buildLongParagraph(6, 'beta checks') },
            ],
        };
        const docV2: ParsedDocument = {
            ...docV1,
            sections: [
                docV1.sections[0]!,
                { sectionTitle: 'Part B', body: buildLongParagraph(6, 'UPDATED beta checks') },
            ],
        };

        const chunksV1 = chunkDocument(docV1, meta);
        const chunksV2 = chunkDocument(docV2, meta);

        expect(chunksV1[0]!.contentHash).toBe(chunksV2[0]!.contentHash);
        expect(chunksV1[1]!.contentHash).not.toBe(chunksV2[1]!.contentHash);
    });

    it('enforces the 150-chunk hard ceiling to prevent runaway embedding costs', () => {
        const hugeDoc: ParsedDocument = {
            title: 'Runaway Export',
            totalChars: 500_000,
            sections: Array.from({ length: 160 }, (_, i) => ({
                sectionTitle: `Section ${i}`,
                body: buildLongParagraph(4),
            })),
        };

        expect(() =>
            chunkDocument(hugeDoc, {
                serviceName: 'checkout-api',
                sourceType: 'ARCHITECTURE_DOC',
                title: hugeDoc.title,
            }),
        ).toThrow(/MAX_CHUNKS_EXCEEDED/);
    });
});