import { appContract } from "@mibbo/contracts";
import { implement, ORPCError } from "@orpc/server";
import type { Pool } from "pg";
import type { AuthenticatedActor } from "../auth/request-session.js";

export interface RpcContext {
  actor: AuthenticatedActor | null;
  sessionId?: string;
  pool: Pool;
  signal?: AbortSignal;
}

const phase2Contract = {
  health: appContract.health,
  me: appContract.me,
  bootstrap: appContract.bootstrap,
  spaces: {
    list: appContract.spaces.list,
    create: appContract.spaces.create,
    rename: appContract.spaces.rename,
    members: {
      list: appContract.spaces.members.list,
    },
  },
  organizations: {
    list: appContract.organizations.list,
    create: appContract.organizations.create,
    rename: appContract.organizations.rename,
  },
  billing: {
    status: appContract.billing.status,
  },
  aiConsent: {
    status: appContract.aiConsent.status,
  },
  bots: {
    list: appContract.bots.list,
    listArchived: appContract.bots.listArchived,
    create: appContract.bots.create,
  },
  groups: {
    list: appContract.groups.list,
    listArchived: appContract.groups.listArchived,
  },
  routines: {
    list: appContract.routines.list,
  },
  skills: {
    list: appContract.skills.list,
  },
  connections: {
    list: appContract.connections.list,
    catalog: appContract.connections.catalog,
  },
  models: {
    list: appContract.models.list,
  },
  onboarding: {
    signupSurvey: appContract.onboarding.signupSurvey,
    firstBot: appContract.onboarding.firstBot,
    start: appContract.onboarding.start,
    promptFocus: appContract.onboarding.promptFocus,
    choose: appContract.onboarding.choose,
    dismissFocus: appContract.onboarding.dismissFocus,
    appConnected: appContract.onboarding.appConnected,
  },
  threads: {
    head: appContract.threads.head,
    get: appContract.threads.get,
    messages: appContract.threads.messages,
    send: appContract.threads.send,
    subscribe: appContract.threads.subscribe,
  },
};

export const os = implement(phase2Contract).$context<RpcContext>();

export const requireUser = os.middleware(async ({ context, next }) => {
  if (!context.actor) {
    throw new ORPCError("UNAUTHORIZED", { message: "Authentication required." });
  }
  return next({
    context: {
      ...context,
      actor: context.actor,
    },
  });
});

export const requireTenant = os.middleware(async ({ context, next }) => {
  if (!context.actor) {
    throw new ORPCError("UNAUTHORIZED", { message: "Authentication required." });
  }
  if (!context.actor.tenantId || !context.actor.tenantRole) {
    throw new ORPCError("FORBIDDEN", {
      message: "No active workspace selected. Create or select a workspace first.",
    });
  }
  return next({
    context: {
      ...context,
      actor: context.actor,
      tenantId: context.actor.tenantId,
      tenantRole: context.actor.tenantRole,
    },
  });
});
