import type { Pool } from "pg";
import {
  listUserTenants,
  type TenantRole,
  verifyTenantMembership,
} from "../db/tenants.js";
import type { MibboAuth } from "./index.js";

export const TENANT_HEADER = "x-mibbo-tenant-id";

export interface AuthenticatedActor {
  userId: string;
  email: string;
  name: string;
  emailVerified: boolean;
  tenantId: string | null;
  tenantRole: TenantRole | null;
}

export interface RequestSessionResult {
  actor: AuthenticatedActor;
  sessionId: string;
  setCookies: string[];
}

/**
 * Adapted from research/rakazo/apps/api/src/auth/request-session.ts.
 * Resolves the Better Auth session and verifies tenant membership in PostgreSQL.
 * Never trusts `x-mibbo-tenant-id` without a `tenant_members` check.
 */
export function createRequestSessionResolver(auth: MibboAuth, pool: Pool) {
  return async function resolveRequestSession(
    request: Request,
  ): Promise<RequestSessionResult | null> {
    const { headers, response } = await auth.api.getSession({
      headers: request.headers,
      returnHeaders: true,
    });
    const setCookies =
      typeof headers.getSetCookie === "function" ? headers.getSetCookie() : [];

    if (!response?.user?.id || !response?.session?.id) {
      return null;
    }

    const requestedTenantId = request.headers.get(TENANT_HEADER)?.trim() || null;
    let tenantId: string | null = null;
    let tenantRole: TenantRole | null = null;

    if (requestedTenantId) {
      const membership = await verifyTenantMembership(
        pool,
        response.user.id,
        requestedTenantId,
      );
      if (!membership) {
        // Spoofed or revoked tenant ID: fail closed as unauthorized.
        return null;
      }
      tenantId = membership.tenantId;
      tenantRole = membership.role;
    } else {
      const tenants = await listUserTenants(pool, response.user.id);
      const first = tenants[0];
      if (first) {
        tenantId = first.id;
        tenantRole = first.role;
      }
    }

    return {
      actor: {
        userId: response.user.id,
        email: response.user.email,
        name: response.user.name,
        emailVerified: response.user.emailVerified,
        tenantId,
        tenantRole,
      },
      sessionId: response.session.id,
      setCookies,
    };
  };
}

