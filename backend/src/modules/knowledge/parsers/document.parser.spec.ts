import {
    parseStorageBuffer,
    serializeReviewedPostmortem,
    splitMarkdownToSections,
    stripNoiseLines,
    type PostmortemSerializeInput,
} from './document.parser.js';

/**
 * Builds a minimal valid reviewed Postmortem fixture for deterministic serialization tests.
 * - Accepts partial overrides so each test highlights only the fields under test.
 * - Side effects: None.
 */
function makePostmortemFixture(
    overrides: Partial<PostmortemSerializeInput> = {},
): PostmortemSerializeInput {
    return {
        id: '0195c0a0-1234-7000-8000-000000000099',
        summary: 'Checkout API returned 502 errors for 18 minutes due to DB pool saturation.',
        impact: '14% of checkout requests failed during peak traffic.',
        rootCause: 'External payment webhook call executed inside an open Prisma transaction.',
        factors: 'Connection pool limit was set to 10 with no statement timeout.',
        resolution: 'Terminated idle-in-transaction PIDs and rolled back release v2.4.1.',
        correctiveActions: 'Moved external HTTP calls outside Prisma $transaction blocks.',
        preventiveActions: 'Added CI lint check and PgBouncer transaction pooling.',
        MTTR: 18,
        incident: {
            id: '0195c0a0-1234-7000-8000-000000000050',
            title: 'Checkout 502 spike on primary RDS',
            severity: 'P0',
            resolutionSummary: 'Rolled back v2.4.1 and cleared idle transactions.',
        },
        ...overrides,
    };
}

describe('document.parser', () => {
    it('strips recurring PDF page footers, counters, and confidentiality banners', () => {
        const raw = [
            'Confidential | Internal Use Only',
            'Line 1 of runbook',
            'Page 2 of 10',
            '3 / 10',
            '',
            '',
            '',
            'Line 2 of runbook',
        ].join('\r\n');

        expect(stripNoiseLines(raw)).toBe('Line 1 of runbook\n\nLine 2 of runbook');
    });

    it('splits Markdown by headings while ignoring # comments inside fenced code blocks', () => {
        const md = [
            '# DB Pool Runbook',
            'Intro paragraph with enough context.',
            '## Diagnostic SQL',
            '```bash',
            '# This bash comment must NOT split the section',
            'psql -c "SELECT 1;"',
            '```',
            '## Mitigation',
            'Roll back the deployment immediately.',
        ].join('\n');

        const parsed = splitMarkdownToSections(md, 'fallback-slug');

        expect(parsed.title).toBe('DB Pool Runbook');
        expect(parsed.sections.map((s) => s.sectionTitle)).toEqual([
            'DB Pool Runbook',
            'Diagnostic SQL',
            'Mitigation',
        ]);
        expect(parsed.sections[1]!.body).toContain('# This bash comment must NOT split the section');
    });

    it('discards low-signal documents below the minimum usable character threshold', async () => {
        const shortBuf = Buffer.from('# Tiny\n\nToo short.', 'utf8');

        await expect(parseStorageBuffer(shortBuf, '.md', 'tiny')).rejects.toThrow(
            /DISCARDED_LOW_SIGNAL/,
        );
    });

    it('parses valid .md and .txt buffers cleanly', async () => {
        const body =
            '# Latency SOP\n\n## Checks\nInspect p95 latency, active connections, and upstream gateway 502 error rates before restarting pods.';
        const parsed = await parseStorageBuffer(Buffer.from(body, 'utf8'), '.md', 'latency-sop');

        expect(parsed.title).toBe('Latency SOP');
        expect(parsed.sections).toHaveLength(1);
        expect(parsed.sections[0]!.sectionTitle).toBe('Checks');
    });

    it('deterministically serializes reviewed postmortems and omits empty sections', () => {
        const pm = makePostmortemFixture({
            correctiveActions: null,
            preventiveActions: '   ',
        });

        const first = serializeReviewedPostmortem(pm);
        const second = serializeReviewedPostmortem(pm);

        expect(first).toEqual(second);
        expect(first.title).toBe('Checkout 502 spike on primary RDS');
        expect(first.sections.map((s) => s.sectionTitle)).toEqual([
            'Summary & Impact',
            'Root Cause & Contributing Factors',
            'Resolution',
        ]);
    });
});