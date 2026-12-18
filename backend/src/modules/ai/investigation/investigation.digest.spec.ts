import {
    buildIncidentDigest,
    computeIncidentSignalHash,
    selectFirstAndLatestAlerts,
    type DigestAlertSample,
    type IncidentDigestSource,
} from './investigation.digest.js';

const INCIDENT_ID = '0195c0a0-1234-7000-8000-000000000050';
const SERVICE_ID = '0195c0a0-1234-7000-8000-000000000001';

/**
 * Generates N synthetic chronological alert fixtures spaced 1 minute apart.
 * - Enables deterministic First-4 / Latest-4 boundary and alert-storm testing.
 * - Side effects: None.
 */
function makeAlerts(count: number, startMs = Date.parse('2026-12-18T10:00:00.000Z')): DigestAlertSample[] {
    return Array.from({ length: count }, (_, idx) => ({
        id: `alert-${String(idx + 1).padStart(3, '0')}`,
        name: idx % 2 === 0 ? 'DBPoolExhausted' : 'Checkout502Spike',
        fingerprint: idx % 2 === 0 ? 'fp-pool-95' : 'fp-502',
        severity: 'P0',
        createdAt: new Date(startMs + idx * 60_000),
    }));
}

/**
 * Builds a complete `IncidentDigestSource` fixture with optional overrides.
 * - Side effects: None.
 */
function makeDigestSource(overrides: Partial<IncidentDigestSource> = {}): IncidentDigestSource {
    const alerts = makeAlerts(3);
    return {
        incident: {
            id: INCIDENT_ID,
            title: 'Checkout API 502 spike',
            description: 'Prisma P2024 connection pool timeout under peak traffic.',
            severity: 'P0',
            status: 'OPEN',
            affectedServiceId: SERVICE_ID,
            serviceName: 'checkout-api',
            createdAt: new Date('2026-12-18T10:00:00.000Z'),
        },
        totalAlertCount: alerts.length,
        distinctFingerprints: ['fp-pool-95', 'fp-502'],
        distinctAlertNames: ['DBPoolExhausted', 'Checkout502Spike'],
        firstAlerts: alerts,
        latestAlerts: [...alerts].reverse(),
        recentComments: [],
        ...overrides,
    };
}

describe('investigation.digest', () => {
    it('deduplicates overlapping alerts when totalAlertCount <= 8 with zero omitted alerts', () => {
        const fiveAlerts = makeAlerts(5);
        const selected = selectFirstAndLatestAlerts(
            fiveAlerts.slice(0, 4),
            [...fiveAlerts].reverse().slice(0, 4),
            5,
        );

        expect(selected.first.map((a) => a.id)).toEqual([
            'alert-001',
            'alert-002',
            'alert-003',
            'alert-004',
        ]);
        expect(selected.latest.map((a) => a.id)).toEqual(['alert-005']);
        expect(selected.omittedAlertCount).toBe(0);
    });

    it('bounds a 50-alert storm strictly to First-4 + Latest-4 and reports 42 omitted alerts', () => {
        const storm = makeAlerts(50);
        const digest = buildIncidentDigest(
            makeDigestSource({
                totalAlertCount: 50,
                firstAlerts: storm.slice(0, 4),
                latestAlerts: storm.slice(-4).reverse(),
            }),
        );

        expect(digest.firstAlerts.map((a) => a.id)).toEqual([
            'alert-001',
            'alert-002',
            'alert-003',
            'alert-004',
        ]);
        expect(digest.latestAlerts.map((a) => a.id)).toEqual([
            'alert-047',
            'alert-048',
            'alert-049',
            'alert-050',
        ]);
        expect(digest.omittedAlertCount).toBe(42);
        expect(digest.renderedText).toContain('42 intermediate alerts omitted');
    });

    it('keeps signalHash stable across repeat alert chatter and whitespace noise, but changes on new fingerprint, severity, or comment', () => {
        const base = makeDigestSource();
        const sameSignalsMoreRepeats = makeDigestSource({
            totalAlertCount: 7,
            distinctFingerprints: ['fp-502', 'fp-pool-95'], // reversed order must hash identically
            incident: {
                ...base.incident,
                description: '  Prisma   P2024 connection pool timeout under peak traffic.  ',
            },
        });
        const newFingerprint = makeDigestSource({
            distinctFingerprints: ['fp-pool-95', 'fp-502', 'fp-redis-oom'],
        });
        const severityChanged = makeDigestSource({
            incident: { ...base.incident, severity: 'P1' },
        });
        const withEngineerComment = makeDigestSource({
            recentComments: [
                {
                    id: 'c-1',
                    title: 'Finding',
                    body: 'Confirmed blocking query on payments table.',
                    createdAt: new Date('2026-12-18T10:05:00.000Z'),
                },
            ],
        });

        const baseHash = computeIncidentSignalHash(base);
        expect(computeIncidentSignalHash(sameSignalsMoreRepeats)).toBe(baseHash);
        expect(computeIncidentSignalHash(newFingerprint)).not.toBe(baseHash);
        expect(computeIncidentSignalHash(severityChanged)).not.toBe(baseHash);
        expect(computeIncidentSignalHash(withEngineerComment)).not.toBe(baseHash);
    });
});