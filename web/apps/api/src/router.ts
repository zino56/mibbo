import { ORPCError } from "@orpc/server";
import {
  ensureSeededMaya,
  listEmployees,
  toListedBot,
  toSpaceBot,
  type EmployeeRow,
} from "./db/employees.js";
import {
  createTenant,
  listTenantMembers,
  listUserTenants,
  renameTenant,
  type TenantMembershipSummary,
} from "./db/tenants.js";
import { type AppEnv, isDeploymentOperator } from "./env.js";
import { HttpHermesRuntime, type HermesRuntime } from "./hermes/runtime.js";
import { os, requireTenant, requireUser } from "./routes/context.js";
import { createThreadsHandlers } from "./routes/threads.js";

const inFlightProvision = new Map<string, Promise<TenantMembershipSummary[]>>();

async function getOrProvisionTenants(
  pool: Parameters<typeof listUserTenants>[0],
  userId: string,
): Promise<TenantMembershipSummary[]> {
  const existing = await listUserTenants(pool, userId);
  if (existing.length > 0) return existing;

  let pending = inFlightProvision.get(userId);
  if (!pending) {
    pending = (async () => {
      const recheck = await listUserTenants(pool, userId);
      if (recheck.length > 0) return recheck;
      const created = await createTenant(pool, userId, "My Workspace");
      return [created];
    })().finally(() => {
      inFlightProvision.delete(userId);
    });
    inFlightProvision.set(userId, pending);
  }
  return pending;
}

function toSpaceDto(
  t: TenantMembershipSummary,
  index: number,
  employees: EmployeeRow[] = [],
) {
  const spaceBots = employees.map(toSpaceBot);
  return {
    id: t.id,
    name: t.name,
    isDefault: index === 0,
    hasContent: spaceBots.length > 0,
    canRename: t.role === "owner" || t.role === "admin",
    canDelete: false,
    shared: false,
    hasGuests: false,
    botCount: spaceBots.length,
    bots: spaceBots,
    groups: [],
    externalConversations: [],
    botSections: [],
  };
}

function buildMeDto(
  actor: { userId: string; email: string; name: string; emailVerified?: boolean },
  activeTenant: TenantMembershipSummary,
  env: Pick<AppEnv, "deploymentOperatorEmails" | "nodeEnv">,
) {
  const isOperator = isDeploymentOperator(actor.email, env.deploymentOperatorEmails, {
    emailVerified: actor.emailVerified ?? false,
    requireVerified: env.nodeEnv === "production",
  });
  return {
    userId: actor.userId,
    email: actor.email,
    name: actor.name,
    spaceId: activeTenant.id,
    isDeploymentOwner: isOperator,
    isAdmin: isOperator,
    needsModel: false,
    defaultProvider: null,
    defaultModel: null,
    hostCredentialProvider: null,
    hostCredentialSource: null,
    computerHost: null,
    canChooseHostComputer: false,
    sandboxProvider: "none",
    avatarStyle: "organic" as const,
    billingEnabled: false,
    ticketBoardEnabled: false,
    labs: [],
    labsAvailable: [],
    phoneCallsEnabled: false,
    navLinks: [],
  };
}

export interface CreateMibboRouterOptions {
  env: AppEnv;
  hermes?: HermesRuntime;
}

/**
 * Phase 1-3 oRPC router.
 * Real PostgreSQL + RLS handlers for auth/me/bootstrap/tenants/employees/threads;
 * minimal empty/idle defaults for unimplemented views so @mibbo/web renders cleanly.
 */
export function createMibboRouter(options: CreateMibboRouterOptions) {
  const { env } = options;
  const hermes =
    options.hermes ??
    new HttpHermesRuntime({
      baseUrl: env.hermesBaseUrl,
      apiKey: env.hermesApiKey,
      isExactDevelopment: env.isExactDevelopment,
      defaultProfile: env.hermesProfile,
    });

  const loadActiveEmployees = async (
    pool: Parameters<typeof listEmployees>[0],
    userId: string,
    tenantId: string,
  ) => {
    const ctx = { userId, tenantId };
    await ensureSeededMaya(pool, ctx, env.isExactDevelopment, env.hermesProfile);
    return listEmployees(pool, ctx);
  };

  const health = os.health.handler(async () => ({
    ok: true as const,
    version: "0.1.0",
  }));

  const me = os.me.use(requireUser).handler(async ({ context }) => {
    const tenants = await getOrProvisionTenants(context.pool, context.actor.userId);
    const active =
      tenants.find((t) => t.id === context.actor.tenantId) ?? tenants[0]!;
    return buildMeDto(context.actor, active, env);
  });

  const bootstrap = os.bootstrap.use(requireUser).handler(async ({ context }) => {
    const tenants = await getOrProvisionTenants(context.pool, context.actor.userId);
    const active =
      tenants.find((t) => t.id === context.actor.tenantId) ?? tenants[0]!;
    const employees = await loadActiveEmployees(context.pool, context.actor.userId, active.id);
    return {
      me: buildMeDto(context.actor, active, env),
      bots: employees.map(toListedBot),
      groups: [],
      botSections: [],
      archivedBots: [],
      archivedGroups: [],
      thread: null,
      routines: [],
      spaces: tenants.map((t, idx) => toSpaceDto(t, idx, t.id === active.id ? employees : [])),
      firstBotDue: false,
    };
  });

  const spacesList = os.spaces.list.use(requireUser).handler(async ({ context }) => {
    const tenants = await getOrProvisionTenants(context.pool, context.actor.userId);
    const active =
      tenants.find((t) => t.id === context.actor.tenantId) ?? tenants[0]!;
    const employees = await loadActiveEmployees(context.pool, context.actor.userId, active.id);
    return {
      current: {
        id: active.id,
        name: active.name,
        bots: employees.map(toListedBot),
        groups: [],
        externalConversations: [],
        botSections: [],
      },
      spaces: tenants.map((t, idx) => toSpaceDto(t, idx, t.id === active.id ? employees : [])),
      firstBotDue: false,
    };
  });

  const spacesCreate = os.spaces.create
    .use(requireUser)
    .handler(async ({ context, input }) => {
      const created = await createTenant(context.pool, context.actor.userId, input.name);
      const all = await listUserTenants(context.pool, context.actor.userId);
      return toSpaceDto(created, Math.max(0, all.length - 1));
    });

  const spacesRename = os.spaces.rename
    .use(requireTenant)
    .handler(async ({ context, input }) => {
      return renameTenant(
        context.pool,
        { userId: context.actor.userId, tenantId: input.spaceId },
        context.tenantRole,
        input.name,
      );
    });

  const spacesMembersList = os.spaces.members.list
    .use(requireTenant)
    .handler(async ({ context, input }) => {
      const members = await listTenantMembers(poolOr(context.pool), {
        userId: context.actor.userId,
        tenantId: input.spaceId,
      });
      const tenants = await listUserTenants(context.pool, context.actor.userId);
      const current = tenants.find((t) => t.id === input.spaceId);
      return {
        spaceName: current?.name ?? "Workspace",
        members: members.map((m) => ({
          userId: m.userId,
          name: m.name,
          email: m.email,
          image: null,
          role: m.role === "owner" ? ("owner" as const) : ("member" as const),
        })),
        canManage: context.tenantRole === "owner" || context.tenantRole === "admin",
      };
    });

  const organizationsList = os.organizations.list
    .use(requireUser)
    .handler(async ({ context }) => {
      const tenants = await getOrProvisionTenants(context.pool, context.actor.userId);
      const activeId = context.actor.tenantId ?? tenants[0]!.id;
      return {
        activeOrganizationId: activeId,
        organizations: tenants.map((t) => ({
          id: t.id,
          name: t.name,
          defaultSpaceId: t.id,
          spaceIds: [t.id],
          canManage: t.role === "owner" || t.role === "admin",
          role: t.role,
          memberCount: 1,
        })),
      };
    });

  const organizationsCreate = os.organizations.create
    .use(requireUser)
    .handler(async ({ context, input }) => {
      const created = await createTenant(context.pool, context.actor.userId, input.name);
      return {
        id: created.id,
        name: created.name,
        defaultSpaceId: created.id,
      };
    });

  const organizationsRename = os.organizations.rename
    .use(requireTenant)
    .handler(async ({ context, input }) => {
      return renameTenant(
        context.pool,
        { userId: context.actor.userId, tenantId: input.organizationId },
        context.tenantRole,
        input.name,
      );
    });

  // Safe Phase 1/2 defaults for shell queries until Phase 3+
  const billingStatus = os.billing.status.use(requireUser).handler(async () => ({
    access: true,
    canManage: false,
    trialAvailable: false,
    trialDays: 0,
    state: "none" as const,
    price: null,
    seats: 1,
    trialEndsAt: null,
    currentPeriodEndsAt: null,
    cancelAtPeriodEnd: false,
    hasCustomer: false,
  }));

  const aiConsentStatus = os.aiConsent.status.use(requireUser).handler(async () => ({
    scope: "space",
    version: "2026-11-12",
    recipients: [],
  }));

  const botsList = os.bots.list.use(requireTenant).handler(async ({ context }) => {
    const employees = await loadActiveEmployees(
      context.pool,
      context.actor.userId,
      context.tenantId,
    );
    return employees.map(toListedBot);
  });
  const botsCreate = os.bots.create.use(requireTenant).handler(async () => {
    throw new ORPCError("NOT_IMPLEMENTED", { message: "not available yet" });
  });
  const botsListArchived = os.bots.listArchived.use(requireUser).handler(async () => []);
  const groupsList = os.groups.list.use(requireUser).handler(async () => []);
  const groupsListArchived = os.groups.listArchived.use(requireUser).handler(async () => []);
  const routinesList = os.routines.list.use(requireUser).handler(async () => []);
  const skillsList = os.skills.list.use(requireUser).handler(async () => []);
  const connectionsList = os.connections.list.use(requireUser).handler(async () => []);
  const connectionsCatalog = os.connections.catalog.use(requireUser).handler(async () => []);
  const modelsList = os.models.list.use(requireUser).handler(async () => []);
  const onboardingFirstBot = os.onboarding.firstBot
    .use(requireUser)
    .handler(async ({ context }) => {
      const tenants = await getOrProvisionTenants(context.pool, context.actor.userId);
      const active =
        tenants.find((t) => t.id === context.actor.tenantId) ?? tenants[0]!;
      const employees = await loadActiveEmployees(context.pool, context.actor.userId, active.id);
      return { botId: employees[0]?.id ?? null };
    });
  const onboardingOk = async () => ({ ok: true as const });
  const onboardingSignupSurvey = os.onboarding.signupSurvey.use(requireUser).handler(onboardingOk);
  const onboardingStart = os.onboarding.start.use(requireUser).handler(onboardingOk);
  const onboardingPromptFocus = os.onboarding.promptFocus.use(requireUser).handler(onboardingOk);
  const onboardingChoose = os.onboarding.choose.use(requireUser).handler(onboardingOk);
  const onboardingDismissFocus = os.onboarding.dismissFocus.use(requireUser).handler(onboardingOk);
  const onboardingAppConnected = os.onboarding.appConnected.use(requireUser).handler(onboardingOk);
  const threads = createThreadsHandlers({
    hermes,
    isExactDevelopment: env.isExactDevelopment,
    hermesProfile: env.hermesProfile,
  });


  return {
    health,
    me,
    bootstrap,
    spaces: {
      list: spacesList,
      create: spacesCreate,
      rename: spacesRename,
      members: {
        list: spacesMembersList,
      },
    },
    organizations: {
      list: organizationsList,
      create: organizationsCreate,
      rename: organizationsRename,
    },
    billing: {
      status: billingStatus,
    },
    aiConsent: {
      status: aiConsentStatus,
    },
    bots: {
      list: botsList,
      listArchived: botsListArchived,
      create: botsCreate,
    },
    groups: {
      list: groupsList,
      listArchived: groupsListArchived,
    },
    routines: {
      list: routinesList,
    },
    skills: {
      list: skillsList,
    },
    connections: {
      list: connectionsList,
      catalog: connectionsCatalog,
    },
    models: {
      list: modelsList,
    },
    onboarding: {
      signupSurvey: onboardingSignupSurvey,
      firstBot: onboardingFirstBot,
      start: onboardingStart,
      promptFocus: onboardingPromptFocus,
      choose: onboardingChoose,
      dismissFocus: onboardingDismissFocus,
      appConnected: onboardingAppConnected,
    },
    threads,
  };
}

function poolOr<T>(p: T): T {
  return p;
}
