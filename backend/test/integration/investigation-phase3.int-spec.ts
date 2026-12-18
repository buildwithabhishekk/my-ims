import { getPrisma } from '../../src/infra/db/prisma.js';
import { runInvestigationCostGate } from '../../src/modules/ai/index.js';
import { resetDatabase } from '../helpers/db.js';

describe('Phase 3 Cost Gate, First-4/Latest-4 digest & telemetry integration', () => {
    beforeEach(async () => {
        await resetDatabase();
    });

    it('builds a First-4/Latest-4 digest over 10 alerts and transitions FIRST_RUN -> NO_NEW_SIGNAL -> DAILY_BUDGET_EXCEEDED', async () => {
        const db = getPrisma();

        // Seed minimal Team / AppService / Incident / AlertSource / 10 Alerts
        // (Replace with your existing fixture builders from test/helpers/* if your schema requires extra fields)
        const service = await db.appService.create({
            data: { name: 'checkout-api' } as never,
        });
        const incident = await db.incident.create({
            data: {
                title: 'Checkout DB pool saturation',
                description: 'Prisma P2024 timeout across checkout pods',
                severity: 'P0',
                status: 'OPEN',
                affectedServiceId: service.id,
            } as never,
        });

        const baseMs = Date.parse('2026-12-18T10:00:00.000Z');
        for (let i = 0; i < 10; i++) {
            await db.alert.create({
                data: {
                    incidentId: incident.id,
                    name: 'DBPoolExhausted',
                    fingerprint: 'fp-pool-95',
                    severity: 'P0',
                    createdAt: new Date(baseMs + i * 60_000),
                } as never,
            });
        }

        // 1. First evaluation -> RUN (FIRST_RUN) with 4 earliest + 4 latest + 2 omitted alerts
        const first = await runInvestigationCostGate({ incidentId: incident.id });
        expect(first).not.toBeNull();
        expect(first!.action).toBe('RUN');
        expect(first!.digest.totalAlertCount).toBe(10);
        expect(first!.digest.firstAlerts).toHaveLength(4);
        expect(first!.digest.latestAlerts).toHaveLength(4);
        expect(first!.digest.omittedAlertCount).toBe(2);

        // 2. Persist a COMPLETED investigation with signalHash, alertCountAtRun, and estimatedCostUsd
        const completedAt = new Date(Date.now() - 10 * 60_000);
        const saved = await db.investigation.create({
            data: {
                incidentId: incident.id,
                status: 'COMPLETED',
                idempotencyKey: `phase3-gate-${incident.id}`,
                signalHash: first!.digest.signalHash,
                alertCountAtRun: first!.digest.totalAlertCount,
                inputTokens: 2500,
                outputTokens: 600,
                cachedTokens: 1000,
                estimatedCostUsd: 0.0021,
                latencyMs: 640,
                completedAt,
            } as never,
        });

        // 3. Re-evaluating with unchanged incident state -> SKIP_REUSE (NO_NEW_SIGNAL)
        const second = await runInvestigationCostGate({ incidentId: incident.id });
        expect(second).toMatchObject({
            action: 'SKIP_REUSE',
            reason: 'NO_NEW_SIGNAL',
            existingInvestigationId: saved.id,
        });

        // 4. Lowering dailyBudgetUsd below recorded spend with forceRefresh -> DAILY_BUDGET_EXCEEDED
        const budgeted = await runInvestigationCostGate({
            incidentId: incident.id,
            forceRefresh: true,
            config: { dailyBudgetUsd: 0.001 },
        });
        expect(budgeted).toMatchObject({
            action: 'SKIP_REUSE',
            reason: 'DAILY_BUDGET_EXCEEDED',
            existingInvestigationId: saved.id,
        });
    });
});