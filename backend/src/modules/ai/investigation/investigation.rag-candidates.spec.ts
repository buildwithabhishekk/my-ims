import type {
    ExactAlertHistoryHit,
    HybridChunkHit,
    PastIncidentHit,
} from '../../knowledge/index.js';
import { buildIncidentDigest } from './investigation.digest.js';
import { RagCandidateRegistry } from './investigation.rag-candidates.js';

const INCIDENT_ID = '0195c0a0-1234-7000-8000-000000000050';
const SERVICE_ID = '0195c0a0-1234-7000-8000-000000000001';

/**
 * Builds a deterministic sequential candidate UUID generator for readable test assertions.
 * - Side effects: None.
 */
function sequentialIdFactory() {
    let n = 0;
    return () => `00000000-0000-4000-8000-${String(++n).padStart(12, '0')}`;
}

describe('RagCandidateRegistry', () => {
    it('registers active incident, KB chunks, past incidents, and alert history with server-owned provenance and deduplication', () => {
        const registry = new RagCandidateRegistry({ idFactory: sequentialIdFactory() });
        const digest = buildIncidentDigest({
            incident: {
                id: INCIDENT_ID,
                title: 'Checkout 502 spike',
                description: 'Prisma P2024 pool exhaustion',
                severity: 'P0',
                status: 'OPEN',
                affectedServiceId: SERVICE_ID,
                serviceName: 'checkout-api',
                createdAt: new Date('2026-12-18T10:00:00.000Z'),
            },
            totalAlertCount: 2,
            distinctFingerprints: ['fp-pool-95'],
            distinctAlertNames: ['DBPoolExhausted'],
            firstAlerts: [],
            latestAlerts: [],
            recentComments: [],
        });

        const active = registry.registerActiveIncident(digest);
        expect(active?.sourceType).toBe('INCIDENT');
        expect(active?.incidentId).toBe(INCIDENT_ID);

        const runbookHit: HybridChunkHit = {
            chunkId: 'chunk-1',
            documentId: 'doc-1',
            serviceId: SERVICE_ID,
            sourceType: 'RUNBOOK',
            documentTitle: 'DB Pool Runbook',
            sourceKey: `services/${SERVICE_ID}/RUNBOOK/pool.md`,
            postmortemId: null,
            chunkIndex: 0,
            sectionTitle: 'Mitigation',
            content: 'Terminate idle-in-transaction PIDs and roll back release.',
            tokenCount: 120,
            metadata: {},
            cosineSimilarity: 0.88,
            ftsRank: 0.51,
            denseRank: 1,
            lexicalRank: 1,
            rrfScore: 0.04,
        };

        const firstReg = registry.registerKnowledgeHits([runbookHit]);
        const dupReg = registry.registerKnowledgeHits([runbookHit]);

        expect(firstReg).toHaveLength(1);
        expect(dupReg[0]!.candidateId).toBe(firstReg[0]!.candidateId);
        expect(firstReg[0]!.incidentId).toBeNull();
        expect(firstReg[0]!.sourceReference).toContain('chunk:chunk-1');

        const pastHit: PastIncidentHit = {
            incidentId: '0195c0a0-1234-7000-8000-000000000088',
            title: 'Earlier pool outage',
            severity: 'P1',
            status: 'RESOLVED',
            affectedServiceId: SERVICE_ID,
            resolutionSummary: 'Rolled back v2.3.0',
            createdAt: new Date('2026-12-10T10:00:00.000Z'),
            closedTimestamp: null,
            postmortemId: null,
            postmortemStatus: null,
            ftsRank: 0.4,
        };
        const alertHit: ExactAlertHistoryHit = {
            alertId: 'alert-hist-1',
            alertName: 'DBPoolExhausted',
            fingerprint: 'fp-pool-95',
            severity: 'P0',
            alertCreatedAt: new Date('2026-12-10T09:58:00.000Z'),
            incidentId: pastHit.incidentId,
            incidentTitle: pastHit.title,
            incidentStatus: 'RESOLVED',
            incidentSeverity: 'P1',
            resolutionSummary: 'Rolled back v2.3.0',
        };

        registry.registerPastIncidents([pastHit]);
        registry.registerAlertHistory([alertHit]);

        expect(registry.size()).toBe(4);
        const projected = registry.projectAll();
        // Allow-listed projection must never expose raw sourceReference or internal incidentId fields
        expect(projected[1]).not.toHaveProperty('sourceReference');
        expect(projected[1]).not.toHaveProperty('incidentId');
    });

    it('enforces maxCandidates ceiling so tool bursts cannot grow prompts unboundedly', () => {
        const registry = new RagCandidateRegistry({ maxCandidates: 2, idFactory: sequentialIdFactory() });
        const makeChunk = (i: number): HybridChunkHit => ({
            chunkId: `chunk-${i}`,
            documentId: 'doc-1',
            serviceId: SERVICE_ID,
            sourceType: 'SOP',
            documentTitle: 'SOP',
            sourceKey: 'shared/SOP/s.md',
            postmortemId: null,
            chunkIndex: i,
            sectionTitle: `Sec ${i}`,
            content: `Content ${i}`,
            tokenCount: 80,
            metadata: {},
            cosineSimilarity: 0.7,
            ftsRank: 0.2,
            denseRank: i + 1,
            lexicalRank: null,
            rrfScore: 0.01,
        });

        const added = registry.registerKnowledgeHits([makeChunk(1), makeChunk(2), makeChunk(3)]);
        expect(added).toHaveLength(2);
        expect(registry.size()).toBe(2);
    });
});