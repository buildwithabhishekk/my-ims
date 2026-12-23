import { randomUUID } from 'node:crypto';
import { parseEvaluationOutput } from './evaluation/evaluation.output.js';
import { buildCandidates, projectInvestigationInput } from './investigation/investigation.candidates.js';
import { validateRagBriefAgainstRegistry } from './investigation/investigation.orchestrator.js';
import { parseInvestigationOutput } from './investigation/investigation.output.js';
import { RagCandidateRegistry } from './investigation/investigation.rag-candidates.js';
import { createNoopAiProvider } from './noop-ai-provider.js';
import { parsePostmortemOutput } from './postmortem.output.js';
import { parseTriageOutput } from './triage.output.js';

describe('createNoopAiProvider', () => {
  const provider = createNoopAiProvider({ delayMs: 0 });

  it('produces schema-valid triage output', async () => {
    const res = await provider.generate({
      instructions: 'triage',
      input: {
        summary: 'High error rate',
        description: '5xx > 5%',
        labels: ['env=prod'],
        additionalDetails: null,
      },
    });
    const parsed = parseTriageOutput(res.text);
    expect(parsed.ok).toBe(true);
    expect(res.usage?.estimatedCostUsd).toBe(0);
  });

  it('produces schema-valid postmortem output honoring incident severity', async () => {
    const res = await provider.generate({
      instructions: 'postmortem',
      input: {
        description: 'DB pool exhausted',
        severity: 'P0',
        comments: ['{"title":"Mitigation","description":"Rolled back release"}'],
      },
    });
    const parsed = parsePostmortemOutput(res.text);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.value.riskLevel).toBe('P0');
  });

  it('produces schema-valid classic investigation output', async () => {
    const incidentId = randomUUID();
    const candidates = buildCandidates(
      { incidentId, description: 'Checkout 502', severity: 'P1' },
      [],
    );
    const res = await provider.generate({
      instructions: 'investigate',
      input: projectInvestigationInput(candidates),
    });
    const parsed = parseInvestigationOutput(res.text, candidates);
    expect(parsed.ok).toBe(true);
  });

  it('produces schema-valid RAG FINAL_BRIEF output against RagCandidateRegistry', async () => {
    const incidentId = randomUUID();
    const registry = new RagCandidateRegistry();
    registry.registerActiveIncident({
      incidentId,
      serviceId: randomUUID(),
      serviceName: 'checkout-api',
      severity: 'P0',
      status: 'OPEN',
      totalAlertCount: 1,
      omittedAlertCount: 0,
      distinctFingerprints: [],
      distinctAlertNames: ['Checkout502'],
      firstAlerts: [],
      latestAlerts: [],
      recentComments: [],
      signalHash: 'hash-1',
      renderedText: 'Checkout 502: Pool exhausted',
    });
    const res = await provider.generate({
      instructions: 'rag-investigate',
      input: { candidates: registry.projectAll() },
    });
    const envelope = JSON.parse(res.text) as { action: string; brief: Parameters<typeof validateRagBriefAgainstRegistry>[0] };
    expect(envelope.action).toBe('FINAL_BRIEF');
    const validated = validateRagBriefAgainstRegistry(envelope.brief, registry);
    expect(validated.evidence).toHaveLength(1);
    expect(validated.brief.findings).toHaveLength(1);
  });

  it('produces schema-valid evaluation output', async () => {
    const evId = randomUUID();
    const res = await provider.generate({
      instructions: 'evaluate',
      input: {
        evidence: [JSON.stringify({ id: evId, relevanceInfo: 'DB pool', evidenceType: 'FACT' })],
      },
    });
    const parsed = parseEvaluationOutput(res.text, new Set([evId]));
    expect(parsed.ok).toBe(true);
  });
});
