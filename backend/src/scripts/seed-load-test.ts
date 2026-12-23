import { createHash, randomUUID } from 'node:crypto';
import argon2 from 'argon2';
import fs from 'node:fs/promises';
import path from 'node:path';
import { getConfig } from '../config/env.js';
import { disconnectPrisma, getPrisma } from '../infra/db/prisma.js';
import { DEFAULT_SEVERITY_MAPPING } from '../modules/alerts/index.js';
import { logger } from '../shared/observability/logger.js';

const LOAD_TEST_PASSWORD = process.env.LOAD_TEST_PASSWORD ?? 'LoadTest1!';
const TEAM_COUNT = 5;
const SERVICES_PER_TEAM = 30;
const ALERT_SOURCE_COUNT = 120;
const HISTORICAL_INCIDENT_COUNT = Math.max(
  0,
  Number.parseInt(process.env.LOAD_TEST_HISTORICAL_INCIDENTS ?? '25000', 10) || 25_000,
);
const HISTORICAL_BATCH_SIZE = 2_500;
const MANIFEST_PATH = path.resolve(process.cwd(), '../load-tests/.seed-manifest.json');

const SEVERITIES = ['P0', 'P1', 'P2', 'P3'] as const;
const ACTIVE_STATUSES = ['OPEN', 'ACKNOWLEDGED', 'MITIGATING'] as const;

/** Deterministic UUIDv4-shaped ID from a seed label so re-running the seeder is idempotent. */
function deterministicUuid(label: string): string {
  const hex = createHash('sha256').update(`ims-load-test:${label}`).digest('hex').slice(0, 32);
  const b = hex.split('');
  b[12] = '4';
  b[16] = 'a';
  const h = b.join('');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

function deterministicSecret(label: string): string {
  return `lt-sec-${createHash('sha256').update(`secret:${label}`).digest('hex').slice(0, 40)}`;
}

interface ManifestUser {
  id: string;
  email: string;
  password: string;
  role: 'ADMIN' | 'TEAM_LEAD' | 'ENGINEER';
  teamId: string;
}

interface ManifestService {
  id: string;
  name: string;
  teamId: string;
}

interface ManifestAlertSource {
  id: string;
  name: string;
  signingSecret: string;
}

interface ManifestIncident {
  id: string;
  teamId: string;
  serviceId: string;
  status: 'OPEN' | 'ACKNOWLEDGED' | 'MITIGATING';
  severity: 'P0' | 'P1' | 'P2' | 'P3';
}

async function main(): Promise<void> {
  getConfig();
  const db = getPrisma();
  const startedAt = Date.now();
  const passwordHash = await argon2.hash(LOAD_TEST_PASSWORD);

  logger.info(
    {
      teams: TEAM_COUNT,
      services: TEAM_COUNT * SERVICES_PER_TEAM,
      alertSources: ALERT_SOURCE_COUNT + 1,
      historicalIncidents: HISTORICAL_INCIDENT_COUNT,
    },
    'Seeding IMS load-test dataset',
  );

  // 1. Teams (5)
  const teams: Array<{ id: string; name: string }> = [];
  for (let t = 1; t <= TEAM_COUNT; t++) {
    const id = deterministicUuid(`team-${t}`);
    const name = `lt-team-${t}`;
    await db.team.upsert({
      where: { id },
      update: { name, status: 'ACTIVE' },
      create: { id, name, status: 'ACTIVE' },
    });
    teams.push({ id, name });
  }

  // 2. Responders (50 = 10 per team: 1 ADMIN, 2 TEAM_LEAD, 7 ENGINEER)
  const users: ManifestUser[] = [];
  const teamChain = new Map<
    string,
    { adminId: string; leadId: string; eng1Id: string; eng2Id: string }
  >();

  for (let tIdx = 0; tIdx < teams.length; tIdx++) {
    const team = teams[tIdx]!;
    const tNum = tIdx + 1;

    const adminId = deterministicUuid(`team-${tNum}-admin-1`);
    const lead1Id = deterministicUuid(`team-${tNum}-lead-1`);
    const lead2Id = deterministicUuid(`team-${tNum}-lead-2`);

    const teamRoleSpecs: Array<{
      id: string;
      name: string;
      email: string;
      role: 'ADMIN' | 'TEAM_LEAD' | 'ENGINEER';
      leadId: string | null;
    }> = [
      { id: adminId, name: `LT Admin ${tNum}`, email: `lt-t${tNum}-admin@example.com`, role: 'ADMIN', leadId: null },
      { id: lead1Id, name: `LT Lead ${tNum}A`, email: `lt-t${tNum}-lead1@example.com`, role: 'TEAM_LEAD', leadId: null },
      { id: lead2Id, name: `LT Lead ${tNum}B`, email: `lt-t${tNum}-lead2@example.com`, role: 'TEAM_LEAD', leadId: null },
    ];

    for (let e = 1; e <= 7; e++) {
      teamRoleSpecs.push({
        id: deterministicUuid(`team-${tNum}-eng-${e}`),
        name: `LT Eng ${tNum}-${e}`,
        email: `lt-t${tNum}-eng${e}@example.com`,
        role: 'ENGINEER',
        leadId: e <= 4 ? lead1Id : lead2Id,
      });
    }

    for (const u of teamRoleSpecs) {
      await db.user.upsert({
        where: { id: u.id },
        update: {
          name: u.name,
          email: u.email,
          passwordHash,
          role: u.role,
          status: 'ACTIVE',
          teamId: team.id,
          leadId: u.leadId,
        },
        create: {
          id: u.id,
          name: u.name,
          email: u.email,
          passwordHash,
          role: u.role,
          status: 'ACTIVE',
          teamId: team.id,
          leadId: u.leadId,
        },
      });
      users.push({
        id: u.id,
        email: u.email,
        password: LOAD_TEST_PASSWORD,
        role: u.role,
        teamId: team.id,
      });
    }

    teamChain.set(team.id, {
      adminId,
      leadId: lead1Id,
      eng1Id: deterministicUuid(`team-${tNum}-eng-1`),
      eng2Id: deterministicUuid(`team-${tNum}-eng-2`),
    });
  }

  // 3. Services & 1:1 Escalation Policies (150 = 30 per team)
  const services: ManifestService[] = [];
  for (let tIdx = 0; tIdx < teams.length; tIdx++) {
    const team = teams[tIdx]!;
    const chain = teamChain.get(team.id)!;
    for (let s = 1; s <= SERVICES_PER_TEAM; s++) {
      const policyId = deterministicUuid(`policy-t${tIdx + 1}-s${s}`);
      const serviceId = deterministicUuid(`svc-t${tIdx + 1}-s${s}`);
      const serviceName = `lt-t${tIdx + 1}-svc-${String(s).padStart(2, '0')}`;

      await db.escalationPolicy.upsert({
        where: { id: policyId },
        update: {
          level1Id: chain.eng1Id,
          level2Id: chain.eng2Id,
          level3Id: chain.leadId,
          fallbackAdminId: chain.adminId,
        },
        create: {
          id: policyId,
          level1Id: chain.eng1Id,
          level2Id: chain.eng2Id,
          level3Id: chain.leadId,
          fallbackAdminId: chain.adminId,
        },
      });

      await db.appService.upsert({
        where: { id: serviceId },
        update: {
          name: serviceName,
          status: 'ACTIVE',
          defaultSeverity: 'P1',
          teamId: team.id,
          escalationPolicyId: policyId,
        },
        create: {
          id: serviceId,
          name: serviceName,
          status: 'ACTIVE',
          defaultSeverity: 'P1',
          teamId: team.id,
          escalationPolicyId: policyId,
          P0ResponseSlaMinutes: 15,
          P0ResolutionSlaMinutes: 60,
          P1ResponseSlaMinutes: 30,
          P1ResolutionSlaMinutes: 120,
          P2ResponseSlaMinutes: 60,
          P2ResolutionSlaMinutes: 240,
          P3ResponseSlaMinutes: 120,
          P3ResolutionSlaMinutes: 480,
        },
      });

      services.push({ id: serviceId, name: serviceName, teamId: team.id });
    }
  }

  // 4. Alert Sources (120 rotating load-test sources + 1 dedicated storm/rate-limit source)
  const alertSources: ManifestAlertSource[] = [];
  for (let i = 1; i <= ALERT_SOURCE_COUNT; i++) {
    const id = deterministicUuid(`alert-source-${i}`);
    const name = `lt-source-${String(i).padStart(3, '0')}`;
    const signingSecret = deterministicSecret(name);
    await db.alertSource.upsert({
      where: { id },
      update: {
        name,
        status: 'ACTIVE',
        configuration: { signingSecret, severityMapping: DEFAULT_SEVERITY_MAPPING },
      },
      create: {
        id,
        name,
        sourceType: 'GENERIC',
        status: 'ACTIVE',
        configuration: { signingSecret, severityMapping: DEFAULT_SEVERITY_MAPPING },
      },
    });
    alertSources.push({ id, name, signingSecret });
  }

  const stormSourceId = deterministicUuid('alert-source-storm');
  const stormSecret = deterministicSecret('lt-source-storm');
  await db.alertSource.upsert({
    where: { id: stormSourceId },
    update: {
      name: 'lt-source-storm',
      status: 'ACTIVE',
      configuration: { signingSecret: stormSecret, severityMapping: DEFAULT_SEVERITY_MAPPING },
    },
    create: {
      id: stormSourceId,
      name: 'lt-source-storm',
      sourceType: 'GENERIC',
      status: 'ACTIVE',
      configuration: { signingSecret: stormSecret, severityMapping: DEFAULT_SEVERITY_MAPPING },
    },
  });

  // 5. Historical CLOSED Incidents (25,000 default) for realistic feed index/sort plans
  const existingClosedCount = await db.incident.count({
    where: { status: 'CLOSED', title: { startsWith: '[LT-HIST]' } },
  });
  const toInsert = Math.max(0, HISTORICAL_INCIDENT_COUNT - existingClosedCount);
  if (toInsert > 0) {
    const nowMs = Date.now();
    const baseAgoMs = 90 * 24 * 60 * 60 * 1000;
    for (let offset = 0; offset < toInsert; offset += HISTORICAL_BATCH_SIZE) {
      const count = Math.min(HISTORICAL_BATCH_SIZE, toInsert - offset);
      const batch = Array.from({ length: count }, (_, idx) => {
        const seq = existingClosedCount + offset + idx;
        const svc = services[seq % services.length]!;
        const chain = teamChain.get(svc.teamId)!;
        const createdAt = new Date(nowMs - baseAgoMs + seq * 180_000);
        const resolvedAt = new Date(createdAt.getTime() + 25 * 60_000);
        const closedAt = new Date(createdAt.getTime() + 45 * 60_000);
        return {
          id: randomUUID(),
          title: `[LT-HIST] Synthetic historical incident #${seq}`,
          description: `Historical load-test incident on ${svc.name} (batch seed).`,
          status: 'CLOSED' as const,
          severity: SEVERITIES[seq % SEVERITIES.length]!,
          teamId: svc.teamId,
          affectedServiceId: svc.id,
          currentAssigneeId: chain.eng1Id,
          acknowledgedById: chain.eng1Id,
          acknowledgedTimestamp: new Date(createdAt.getTime() + 3 * 60_000),
          resolvedById: chain.eng1Id,
          resolvedTimestamp: resolvedAt,
          resolutionSummary: 'Mitigated and verified during synthetic seed.',
          closedById: chain.leadId,
          closedTimestamp: closedAt,
          createdAt,
          updatedAt: closedAt,
        };
      });
      await db.incident.createMany({ data: batch, skipDuplicates: true });
    }
  }

  // 6. Active Incidents (1 per service, respecting idx_one_active_incident_per_service)
  const activeIncidents: ManifestIncident[] = [];
  for (let idx = 0; idx < services.length; idx++) {
    const svc = services[idx]!;
    const chain = teamChain.get(svc.teamId)!;
    const existingActive = await db.incident.findFirst({
      where: {
        teamId: svc.teamId,
        affectedServiceId: svc.id,
        status: { in: ['OPEN', 'ACKNOWLEDGED', 'MITIGATING'] },
      },
      select: { id: true, status: true, severity: true },
    });

    if (existingActive) {
      activeIncidents.push({
        id: existingActive.id,
        teamId: svc.teamId,
        serviceId: svc.id,
        status: existingActive.status as ManifestIncident['status'],
        severity: existingActive.severity,
      });
      continue;
    }

    const status = ACTIVE_STATUSES[idx % ACTIVE_STATUSES.length]!;
    const severity = SEVERITIES[(idx + 1) % SEVERITIES.length]!;
    const now = new Date();
    const created = await db.incident.create({
      data: {
        title: `[LT-ACTIVE] Active benchmark incident on ${svc.name}`,
        description: `Active incident seeded for k6 read/write/grouping benchmarks on ${svc.name}.`,
        status,
        severity,
        teamId: svc.teamId,
        affectedServiceId: svc.id,
        ...(status !== 'OPEN'
          ? {
              currentAssigneeId: chain.eng1Id,
              acknowledgedById: chain.eng1Id,
              acknowledgedTimestamp: now,
            }
          : {}),
        ...(status === 'MITIGATING'
          ? {
              severityConfirmedById: chain.leadId,
              severityConfirmTimestamp: now,
            }
          : {}),
      },
      select: { id: true },
    });

    await db.auditEvent.create({
      data: {
        incidentId: created.id,
        eventType: 'INCIDENT_CREATED',
        actor: null,
        metadata: { incidentId: created.id },
      },
    });

    activeIncidents.push({
      id: created.id,
      teamId: svc.teamId,
      serviceId: svc.id,
      status,
      severity,
    });
  }

  const manifest = {
    generatedAt: new Date().toISOString(),
    password: LOAD_TEST_PASSWORD,
    teams,
    users,
    services,
    alertSources,
    stormAlertSource: {
      id: stormSourceId,
      name: 'lt-source-storm',
      signingSecret: stormSecret,
    },
    activeIncidents,
  };

  await fs.mkdir(path.dirname(MANIFEST_PATH), { recursive: true });
  await fs.writeFile(MANIFEST_PATH, JSON.stringify(manifest, null, 2), 'utf8');

  logger.info(
    {
      durationMs: Date.now() - startedAt,
      manifestPath: MANIFEST_PATH,
      teams: teams.length,
      users: users.length,
      services: services.length,
      alertSources: alertSources.length,
      activeIncidents: activeIncidents.length,
      historicalIncidentsTotal: existingClosedCount + toInsert,
    },
    'Load-test dataset ready',
  );
}

main()
  .catch((err: unknown) => {
    logger.fatal({ err }, 'Load-test seed failed');
    process.exitCode = 1;
  })
  .finally(disconnectPrisma);
