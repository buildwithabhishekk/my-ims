import 'dotenv/config';
import { randomBytes } from 'node:crypto';
import argon2 from 'argon2';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, type IncidentSeverity, type Role } from '../generated/prisma/client.js';

const ALERT_SOURCE_NAME = 'Kridha Synthetic Monitor';
const ALERT_SOURCE_TYPE = 'GENERIC';
const CLOUDFRONT_BASE_URL =
  process.env.IMS_PUBLIC_BASE_URL ?? 'https://d1z292no0erayl.cloudfront.net';
const LEGACY_TEAM_NAME = 'Kridha Platform Engineering';

const DEFAULT_USER_PASSWORD =
  process.env.KRIDHA_DEFAULT_PASSWORD?.trim() || '12345678';

type UserSeedSpec = {
  envKey: string;
  name: string;
  defaultEmail: string;
  role: Role;
};

type ServiceRosterSpec = {
  key: 'db' | 'payments' | 'redis' | 'api';
  envKey: string;
  serviceName: string;
  teamName: string;
  defaultSeverity: IncidentSeverity;
  P0ResponseSlaMinutes: number;
  P0ResolutionSlaMinutes: number;
  P1ResponseSlaMinutes: number;
  P1ResolutionSlaMinutes: number;
  P2ResponseSlaMinutes: number;
  P2ResolutionSlaMinutes: number;
  P3ResponseSlaMinutes: number;
  P3ResolutionSlaMinutes: number;
  engineer1: UserSeedSpec;
  engineer2: UserSeedSpec;
  teamLead: UserSeedSpec;
  admin: UserSeedSpec;
};

const SERVICE_ROSTERS: readonly ServiceRosterSpec[] = [
  {
    key: 'db',
    envKey: 'IMS_SVC_DB_ID',
    serviceName: 'kridha-database-service',
    teamName: 'Kridha Database Team',
    defaultSeverity: 'P0',
    P0ResponseSlaMinutes: 5,
    P0ResolutionSlaMinutes: 30,
    P1ResponseSlaMinutes: 15,
    P1ResolutionSlaMinutes: 120,
    P2ResponseSlaMinutes: 60,
    P2ResolutionSlaMinutes: 480,
    P3ResponseSlaMinutes: 240,
    P3ResolutionSlaMinutes: 1440,
    engineer1: {
      envKey: 'KRIDHA_DB_ENG1_EMAIL',
      name: 'Rohan Kulkarni',
      defaultEmail: 'rohan.kulkarni@kridha-ops.internal',
      role: 'ENGINEER',
    },
    engineer2: {
      envKey: 'KRIDHA_DB_ENG2_EMAIL',
      name: 'Meera Nair',
      defaultEmail: 'meera.nair@kridha-ops.internal',
      role: 'ENGINEER',
    },
    teamLead: {
      envKey: 'KRIDHA_DB_LEAD_EMAIL',
      name: 'Siddharth Menon',
      defaultEmail: 'siddharth.menon@kridha-ops.internal',
      role: 'TEAM_LEAD',
    },
    admin: {
      envKey: 'KRIDHA_DB_ADMIN_EMAIL',
      name: 'Kavita Deshmukh',
      defaultEmail: 'kavita.deshmukh@kridha-ops.internal',
      role: 'ADMIN',
    },
  },
  {
    key: 'payments',
    envKey: 'IMS_SVC_PAYMENTS_ID',
    serviceName: 'kridha-payment-service',
    teamName: 'Kridha Payments Team',
    defaultSeverity: 'P1',
    P0ResponseSlaMinutes: 5,
    P0ResolutionSlaMinutes: 45,
    P1ResponseSlaMinutes: 15,
    P1ResolutionSlaMinutes: 120,
    P2ResponseSlaMinutes: 60,
    P2ResolutionSlaMinutes: 480,
    P3ResponseSlaMinutes: 240,
    P3ResolutionSlaMinutes: 1440,
    engineer1: {
      envKey: 'KRIDHA_PAY_ENG1_EMAIL',
      name: 'Aditya Verma',
      defaultEmail: 'aditya.verma@kridha-ops.internal',
      role: 'ENGINEER',
    },
    engineer2: {
      envKey: 'KRIDHA_PAY_ENG2_EMAIL',
      name: 'Sneha Iyer',
      defaultEmail: 'sneha.iyer@kridha-ops.internal',
      role: 'ENGINEER',
    },
    teamLead: {
      envKey: 'KRIDHA_PAY_LEAD_EMAIL',
      name: 'Vikramaditya Rao',
      defaultEmail: 'vikram.rao@kridha-ops.internal',
      role: 'TEAM_LEAD',
    },
    admin: {
      envKey: 'KRIDHA_PAY_ADMIN_EMAIL',
      name: 'Nandini Joshi',
      defaultEmail: 'nandini.joshi@kridha-ops.internal',
      role: 'ADMIN',
    },
  },
  {
    key: 'redis',
    envKey: 'IMS_SVC_REDIS_ID',
    serviceName: 'kridha-redis-service',
    teamName: 'Kridha Cache & Redis Team',
    defaultSeverity: 'P2',
    P0ResponseSlaMinutes: 15,
    P0ResolutionSlaMinutes: 60,
    P1ResponseSlaMinutes: 30,
    P1ResolutionSlaMinutes: 180,
    P2ResponseSlaMinutes: 60,
    P2ResolutionSlaMinutes: 480,
    P3ResponseSlaMinutes: 240,
    P3ResolutionSlaMinutes: 1440,
    engineer1: {
      envKey: 'KRIDHA_REDIS_ENG1_EMAIL',
      name: 'Karthik Subramanian',
      defaultEmail: 'karthik.subramanian@kridha-ops.internal',
      role: 'ENGINEER',
    },
    engineer2: {
      envKey: 'KRIDHA_REDIS_ENG2_EMAIL',
      name: 'Pooja Chatterjee',
      defaultEmail: 'pooja.chatterjee@kridha-ops.internal',
      role: 'ENGINEER',
    },
    teamLead: {
      envKey: 'KRIDHA_REDIS_LEAD_EMAIL',
      name: 'Arjun Sengupta',
      defaultEmail: 'arjun.sengupta@kridha-ops.internal',
      role: 'TEAM_LEAD',
    },
    admin: {
      envKey: 'KRIDHA_REDIS_ADMIN_EMAIL',
      name: 'Deepika Bansal',
      defaultEmail: 'deepika.bansal@kridha-ops.internal',
      role: 'ADMIN',
    },
  },
  {
    key: 'api',
    envKey: 'IMS_SVC_API_ID',
    serviceName: 'kridha-api-gateway',
    teamName: 'Kridha API Gateway Team',
    defaultSeverity: 'P1',
    P0ResponseSlaMinutes: 5,
    P0ResolutionSlaMinutes: 45,
    P1ResponseSlaMinutes: 15,
    P1ResolutionSlaMinutes: 120,
    P2ResponseSlaMinutes: 60,
    P2ResolutionSlaMinutes: 480,
    P3ResponseSlaMinutes: 240,
    P3ResolutionSlaMinutes: 1440,
    engineer1: {
      envKey: 'KRIDHA_API_ENG1_EMAIL',
      name: 'Nikhil Pillai',
      defaultEmail: 'nikhil.pillai@kridha-ops.internal',
      role: 'ENGINEER',
    },
    engineer2: {
      envKey: 'KRIDHA_API_ENG2_EMAIL',
      name: 'Ayesha Khan',
      defaultEmail: 'ayesha.khan@kridha-ops.internal',
      role: 'ENGINEER',
    },
    teamLead: {
      envKey: 'KRIDHA_API_LEAD_EMAIL',
      name: 'Harshvardhan Tiwari',
      defaultEmail: 'harsh.tiwari@kridha-ops.internal',
      role: 'TEAM_LEAD',
    },
    admin: {
      envKey: 'KRIDHA_API_ADMIN_EMAIL',
      name: 'Priyanka Chatterjee',
      defaultEmail: 'priyanka.chatterjee@kridha-ops.internal',
      role: 'ADMIN',
    },
  },
];

function createPrisma(): PrismaClient {
  const connectionString = process.env.DATABASE_URL;
  if (!connectionString) {
    throw new Error('DATABASE_URL environment variable is required');
  }
  const adapter = new PrismaPg({ connectionString });
  return new PrismaClient({ adapter });
}

function resolveEmail(spec: UserSeedSpec): string {
  const raw = process.env[spec.envKey]?.trim();
  return (raw && raw.length > 0 ? raw : spec.defaultEmail).toLowerCase();
}

function readExistingSigningSecret(config: unknown): string | null {
  if (typeof config !== 'object' || config === null || Array.isArray(config)) {
    return null;
  }
  const value = (config as Record<string, unknown>).signingSecret;
  return typeof value === 'string' && value.trim().length > 0 ? value : null;
}

async function cleanupLegacySingleTeamIfSafe(prisma: PrismaClient): Promise<void> {
  const legacy = await prisma.team.findUnique({
    where: { name: LEGACY_TEAM_NAME },
    select: { id: true },
  });
  if (!legacy) return;

  const [svcCount, incCount] = await Promise.all([
    prisma.appService.count({ where: { teamId: legacy.id } }),
    prisma.incident.count({ where: { teamId: legacy.id } }),
  ]);

  if (svcCount === 0 && incCount === 0) {
    await prisma.user.updateMany({
      where: { teamId: legacy.id },
      data: { teamId: null, leadId: null },
    });
    await prisma.team.delete({ where: { id: legacy.id } });
    console.log(`Removed unused legacy team "${LEGACY_TEAM_NAME}".`);
  } else {
    await prisma.team.update({
      where: { id: legacy.id },
      data: { status: 'DEACTIVATED', updatedAt: new Date() },
    });
    console.log(
      `Deactivated legacy team "${LEGACY_TEAM_NAME}" (preserved ${svcCount} services, ${incCount} incidents).`,
    );
  }
}

async function main(): Promise<void> {
  const prisma = createPrisma();

  try {
    // Verify all 16 emails are strictly unique before mutating DB
    const allSpecs = SERVICE_ROSTERS.flatMap((r) => [
      r.engineer1,
      r.engineer2,
      r.teamLead,
      r.admin,
    ]);
    const resolvedEmails = allSpecs.map((s) => ({ spec: s, email: resolveEmail(s) }));
    const uniqueSet = new Set(resolvedEmails.map((x) => x.email));
    if (uniqueSet.size !== 16) {
      throw new Error(
        `Expected 16 unique emails across all 4 service rosters, got ${uniqueSet.size}. Check your .env overrides.`,
      );
    }

    const passwordHash = await argon2.hash(DEFAULT_USER_PASSWORD, {
      type: argon2.argon2id,
    });

    const summary: Array<{
      serviceName: string;
      serviceId: string;
      teamName: string;
      teamId: string;
      policyId: string;
      users: Array<{ role: Role; email: string; id: string }>;
    }> = [];

    for (const roster of SERVICE_ROSTERS) {
      const e1Email = resolveEmail(roster.engineer1);
      const e2Email = resolveEmail(roster.engineer2);
      const leadEmail = resolveEmail(roster.teamLead);
      const adminEmail = resolveEmail(roster.admin);

      const result = await prisma.$transaction(async (tx) => {
        // Step 1: Create/upsert the 4 dedicated users for this service
        const teamLeadUser = await tx.user.upsert({
          where: { email: leadEmail },
          update: {
            name: roster.teamLead.name,
            role: 'TEAM_LEAD',
            status: 'ACTIVE',
            passwordHash,
            updatedAt: new Date(),
          },
          create: {
            name: roster.teamLead.name,
            email: leadEmail,
            role: 'TEAM_LEAD',
            status: 'ACTIVE',
            passwordHash,
          },
        });

        const adminUser = await tx.user.upsert({
          where: { email: adminEmail },
          update: {
            name: roster.admin.name,
            role: 'ADMIN',
            status: 'ACTIVE',
            passwordHash,
            updatedAt: new Date(),
          },
          create: {
            name: roster.admin.name,
            email: adminEmail,
            role: 'ADMIN',
            status: 'ACTIVE',
            passwordHash,
          },
        });

        const eng1User = await tx.user.upsert({
          where: { email: e1Email },
          update: {
            name: roster.engineer1.name,
            role: 'ENGINEER',
            status: 'ACTIVE',
            passwordHash,
            updatedAt: new Date(),
          },
          create: {
            name: roster.engineer1.name,
            email: e1Email,
            role: 'ENGINEER',
            status: 'ACTIVE',
            passwordHash,
          },
        });

        const eng2User = await tx.user.upsert({
          where: { email: e2Email },
          update: {
            name: roster.engineer2.name,
            role: 'ENGINEER',
            status: 'ACTIVE',
            passwordHash,
            updatedAt: new Date(),
          },
          create: {
            name: roster.engineer2.name,
            email: e2Email,
            role: 'ENGINEER',
            status: 'ACTIVE',
            passwordHash,
          },
        });

        // Step 2: Upsert the dedicated Team for this service and assign all 4 users
        const team = await tx.team.upsert({
          where: { name: roster.teamName },
          update: { status: 'ACTIVE', updatedAt: new Date() },
          create: { name: roster.teamName, status: 'ACTIVE' },
        });

        await tx.user.update({
          where: { id: teamLeadUser.id },
          data: { teamId: team.id, leadId: null, updatedAt: new Date() },
        });
        await tx.user.update({
          where: { id: adminUser.id },
          data: { teamId: team.id, leadId: teamLeadUser.id, updatedAt: new Date() },
        });
        await tx.user.updateMany({
          where: { id: { in: [eng1User.id, eng2User.id] } },
          data: { teamId: team.id, leadId: teamLeadUser.id, updatedAt: new Date() },
        });

        // Step 3 & 4: Upsert dedicated EscalationPolicy + AppService
        const slaFields = {
          defaultSeverity: roster.defaultSeverity,
          status: 'ACTIVE' as const,
          P0ResponseSlaMinutes: roster.P0ResponseSlaMinutes,
          P0ResolutionSlaMinutes: roster.P0ResolutionSlaMinutes,
          P1ResponseSlaMinutes: roster.P1ResponseSlaMinutes,
          P1ResolutionSlaMinutes: roster.P1ResolutionSlaMinutes,
          P2ResponseSlaMinutes: roster.P2ResponseSlaMinutes,
          P2ResolutionSlaMinutes: roster.P2ResolutionSlaMinutes,
          P3ResponseSlaMinutes: roster.P3ResponseSlaMinutes,
          P3ResolutionSlaMinutes: roster.P3ResolutionSlaMinutes,
          teamId: team.id,
        };

        const existingService = await tx.appService.findUnique({
          where: { name: roster.serviceName },
          select: { id: true, escalationPolicyId: true },
        });

        let policyId: string;
        let serviceId: string;

        if (existingService) {
          await tx.escalationPolicy.update({
            where: { id: existingService.escalationPolicyId },
            data: {
              level1Id: eng1User.id,
              level2Id: eng2User.id,
              level3Id: teamLeadUser.id,
              fallbackAdminId: adminUser.id,
              updatedAt: new Date(),
            },
          });

          const updatedService = await tx.appService.update({
            where: { id: existingService.id },
            data: { ...slaFields, updatedAt: new Date() },
            select: { id: true, escalationPolicyId: true },
          });

          policyId = updatedService.escalationPolicyId;
          serviceId = updatedService.id;
        } else {
          const policy = await tx.escalationPolicy.create({
            data: {
              level1Id: eng1User.id,
              level2Id: eng2User.id,
              level3Id: teamLeadUser.id,
              fallbackAdminId: adminUser.id,
            },
            select: { id: true },
          });

          const createdService = await tx.appService.create({
            data: {
              name: roster.serviceName,
              ...slaFields,
              escalationPolicyId: policy.id,
            },
            select: { id: true, escalationPolicyId: true },
          });

          policyId = policy.id;
          serviceId = createdService.id;
        }

        return {
          serviceName: roster.serviceName,
          serviceId,
          teamName: team.name,
          teamId: team.id,
          policyId,
          users: [
            { role: 'ENGINEER' as Role, email: eng1User.email, id: eng1User.id },
            { role: 'ENGINEER' as Role, email: eng2User.email, id: eng2User.id },
            { role: 'TEAM_LEAD' as Role, email: teamLeadUser.email, id: teamLeadUser.id },
            { role: 'ADMIN' as Role, email: adminUser.email, id: adminUser.id },
          ],
        };
      });

      summary.push(result);
    }

    await cleanupLegacySingleTeamIfSafe(prisma);

    // Step 5: Upsert AlertSource
    const existingSource = await prisma.alertSource.findFirst({
      where: { name: ALERT_SOURCE_NAME, sourceType: ALERT_SOURCE_TYPE },
      orderBy: { createdAt: 'asc' },
    });

    const explicitSecret = process.env.KRIDHA_ALERT_SIGNING_SECRET?.trim();
    if (explicitSecret !== undefined && explicitSecret.length < 32) {
      throw new Error('KRIDHA_ALERT_SIGNING_SECRET must be at least 32 characters');
    }

    const signingSecret =
      explicitSecret ??
      readExistingSigningSecret(existingSource?.configuration) ??
      randomBytes(32).toString('hex');

    const alertSource = existingSource
      ? await prisma.alertSource.update({
          where: { id: existingSource.id },
          data: {
            status: 'ACTIVE',
            configuration: { signingSecret },
            updatedAt: new Date(),
          },
        })
      : await prisma.alertSource.create({
          data: {
            name: ALERT_SOURCE_NAME,
            sourceType: ALERT_SOURCE_TYPE,
            status: 'ACTIVE',
            configuration: { signingSecret },
          },
        });

    const webhookUrl = `${CLOUDFRONT_BASE_URL.replace(/\/$/, '')}/webhooks/alerts/${alertSource.id}`;

    console.log('\n=== Kridha 16-User / 4-Team / 4-Policy Seed Complete ===');
    console.log(`AlertSource: ${alertSource.name} (${alertSource.id})`);
    console.log(`Default Password: ${DEFAULT_USER_PASSWORD}`);
    for (const item of summary) {
      console.log(`\nService: ${item.serviceName} (${item.serviceId})`);
      console.log(`  Team:   ${item.teamName} (${item.teamId})`);
      console.log(`  Policy: ${item.policyId}`);
      for (const u of item.users) {
        console.log(`    - [${u.role}] ${u.email} (${u.id})`);
      }
    }

    console.log('\n=== Lambda / Ops Env Vars ===');
    console.log(`IMS_WEBHOOK_URL=${webhookUrl}`);
    console.log(`IMS_ALERT_SOURCE_ID=${alertSource.id}`);
    console.log(`IMS_SIGNING_SECRET=${signingSecret}`);
    for (let i = 0; i < SERVICE_ROSTERS.length; i++) {
      console.log(`${SERVICE_ROSTERS[i].envKey}=${summary[i].serviceId}`);
    }
    console.log('');
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error('[seed:kridha] Failed:', err);
  process.exit(1);
});
