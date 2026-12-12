import type { ClientErrorKind } from "@mibbo/core";

/**
 * Direct reuse from research/rakazo/apps/api/src/client-error-status.ts.
 */
const STATUS = {
  BAD_REQUEST: 400,
  UNAUTHORIZED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  CONFLICT: 409,
  TOO_MANY_REQUESTS: 429,
  SERVICE_UNAVAILABLE: 503,
} as const satisfies Record<ClientErrorKind, number>;

export function clientErrorStatus(kind: ClientErrorKind) {
  return STATUS[kind];
}

