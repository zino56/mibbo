import type { ListedBot, SpaceBot } from "@mibbo/contracts";
import type { Pool } from "pg";
import { type TenantContext, withTenantTransaction } from "./rls.js";

export interface EmployeeRow {
  id: string;
  tenant_id: string;
  name: string;
  title: string;
  color: string;
  conversation_id: string;
  created_at: Date;
  updated_at: Date;
}

export interface EmployeeChatTarget {
  employeeId: string;
  conversationId: string;
  hermesProfile: string;
  seq: number;
}

/**
 * Seeds the hard-wired "Maya" employee on first dashboard load, strictly when
 * NODE_ENV === "development" (exact match).
 */
export async function ensureSeededMaya(
  pool: Pool,
  ctx: TenantContext,
  isExactDevelopment: boolean,
  hermesProfile: string,
): Promise<void> {
  if (!isExactDevelopment) return;

  await withTenantTransaction(pool, ctx, async (client) => {
    const existing = await client.query<{ id: string }>(
      `select "id" from "employees" limit 1`,
    );
    if (existing.rows.length > 0) return;

    const empRes = await client.query<{ id: string }>(
      `insert into "employees" ("tenant_id", "name", "title", "color", "hermes_profile")
       values ($1, 'Maya', 'AI Employee', '#4F46E5', $2)
       returning "id"`,
      [ctx.tenantId, hermesProfile],
    );
    const employeeId = empRes.rows[0]?.id;
    if (!employeeId) return;

    await client.query(
      `insert into "conversations" ("tenant_id", "employee_id")
       values ($1, $2)
       on conflict ("tenant_id", "employee_id") do nothing`,
      [ctx.tenantId, employeeId],
    );
  });
}

export async function listEmployees(pool: Pool, ctx: TenantContext): Promise<EmployeeRow[]> {
  return withTenantTransaction(pool, ctx, async (client) => {
    const { rows } = await client.query<EmployeeRow>(
      `select e."id", e."tenant_id", e."name", e."title", e."color",
              c."id" as "conversation_id", e."created_at", e."updated_at"
       from "employees" e
       join "conversations" c
         on c."tenant_id" = e."tenant_id" and c."employee_id" = e."id"
       order by e."created_at" asc`,
    );
    return rows;
  });
}

export async function getEmployeeChatTarget(
  pool: Pool,
  ctx: TenantContext,
  employeeId: string,
): Promise<EmployeeChatTarget | null> {
  return withTenantTransaction(pool, ctx, async (client) => {
    const { rows } = await client.query<{
      employee_id: string;
      conversation_id: string;
      hermes_profile: string;
      seq: number;
    }>(
      `select e."id" as "employee_id", c."id" as "conversation_id",
              e."hermes_profile", c."seq"
       from "employees" e
       join "conversations" c
         on c."tenant_id" = e."tenant_id" and c."employee_id" = e."id"
       where e."id" = $1`,
      [employeeId],
    );
    const row = rows[0];
    if (!row) return null;
    return {
      employeeId: row.employee_id,
      conversationId: row.conversation_id,
      hermesProfile: row.hermes_profile,
      seq: row.seq,
    };
  });
}

export function toListedBot(row: EmployeeRow): ListedBot {
  const updatedAt = row.updated_at.toISOString();
  const createdAt = row.created_at.toISOString();
  return {
    id: row.id,
    spaceId: row.tenant_id,
    name: row.name,
    title: row.title,
    description: "",
    instructions: "",
    color: row.color,
    notifyOnFinish: true,
    pinned: false,
    sectionId: null,
    archivedAt: null,
    unread: false,
    parentBotId: null,
    memoryScope: null,
    threadId: row.conversation_id,
    preview: "",
    status: "idle",
    runErrorId: null,
    computerMode: "team",
    updatedAt,
    createdAt,
    voiceId: null,
    autoSpeak: false,
    modelProvider: null,
    modelId: null,
    thinkingLevel: null,
    teamChatAmbientEnabled: false,
    teamChatRules: "",
    fleetManagement: false,
    replyMode: "chat",
    disabledBuiltinTools: [],
    webhookConfigured: false,
    spawnKey: null,
  };
}

export function toSpaceBot(row: EmployeeRow): SpaceBot {
  const bot = toListedBot(row);
  return {
    id: bot.id,
    spaceId: bot.spaceId,
    name: bot.name,
    title: bot.title,
    color: bot.color,
    notifyOnFinish: bot.notifyOnFinish,
    pinned: bot.pinned,
    sectionId: bot.sectionId,
    unread: bot.unread,
    parentBotId: bot.parentBotId,
    preview: bot.preview,
    status: bot.status,
    runErrorId: bot.runErrorId,
    updatedAt: bot.updatedAt,
  };
}

