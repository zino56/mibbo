export interface AppEnv {
  nodeEnv: string;
  isExactDevelopment: boolean;
  apiPort: number;
  webOrigin: string;
  betterAuthUrl: string;
  betterAuthSecret: string;
  databaseUrl: string;
  signupsEnabled: string | undefined;
  signupAllowlist: string | undefined;
  requireEmailVerification: boolean;
  authRateLimitEnabled: boolean;
  emailProvider: "console" | "resend";
  emailFrom: string;
  resendApiKey: string;
  trustedProxies: string[];
  hermesBaseUrl: string;
  hermesApiKey: string;
  runtimeDir?: string;
  hermesProfile: string;
  deploymentOperatorEmails: string[];
}

export function isDeploymentOperator(
  email: string,
  operatorEmails: readonly string[],
  options: { emailVerified?: boolean; requireVerified?: boolean } = {},
): boolean {
  if (options.requireVerified && !options.emailVerified) {
    return false;
  }
  const normalized = email.trim().toLowerCase();
  return normalized.length > 0 && operatorEmails.includes(normalized);
}

const LOOPBACK_HOSTS = new Set(["127.0.0.1", "localhost", "[::1]"]);

export function validateHermesBaseUrl(raw: string): string {
  let parsed: URL;
  try {
    parsed = new URL(raw);
  } catch {
    throw new Error("HERMES_BASE_URL must be a valid URL");
  }
  if (parsed.protocol !== "http:") {
    throw new Error("HERMES_BASE_URL must use http protocol");
  }
  if (parsed.username !== "" || parsed.password !== "") {
    throw new Error("HERMES_BASE_URL must not contain credentials");
  }
  if (!LOOPBACK_HOSTS.has(parsed.hostname)) {
    throw new Error("HERMES_BASE_URL hostname must be 127.0.0.1, localhost, or ::1");
  }
  return parsed.origin;
}

export function loadEnv(source: Record<string, string | undefined> = process.env): AppEnv {
  const nodeEnv = source.NODE_ENV ?? "development";
  const isExactDevelopment = source.NODE_ENV === "development";
  const webOrigin = source.WEB_ORIGIN ?? "http://localhost:5174";
  const betterAuthUrl = source.BETTER_AUTH_URL ?? webOrigin;
  const betterAuthSecret = source.BETTER_AUTH_SECRET ?? "";
  if (nodeEnv === "production" && betterAuthSecret.length < 32) {
    throw new Error("BETTER_AUTH_SECRET must be at least 32 characters in production");
  }
  const databaseUrl = source.DATABASE_URL ?? "";
  if (!databaseUrl) {
    throw new Error("DATABASE_URL is required");
  }
  const trustedProxiesRaw = source.TRUSTED_PROXIES ?? "127.0.0.1,::1";
  const hermesBaseUrl = validateHermesBaseUrl(source.HERMES_BASE_URL ?? "http://127.0.0.1:8642");
  return {
    nodeEnv,
    isExactDevelopment,
    apiPort: Number(source.API_PORT ?? 3001),
    webOrigin,
    betterAuthUrl,
    betterAuthSecret: betterAuthSecret || "dev-only-insecure-secret-change-in-production-32ch",
    databaseUrl,
    signupsEnabled: source.SIGNUPS_ENABLED,
    signupAllowlist: source.SIGNUP_ALLOWLIST,
    requireEmailVerification: source.REQUIRE_EMAIL_VERIFICATION === "true",
    authRateLimitEnabled:
      source.AUTH_RATE_LIMIT_ENABLED === "true" ||
      (source.AUTH_RATE_LIMIT_ENABLED !== "false" && nodeEnv === "production"),
    emailProvider: source.EMAIL_PROVIDER === "resend" ? "resend" : "console",
    emailFrom: source.EMAIL_FROM ?? "noreply@mibbo.local",
    resendApiKey: source.RESEND_API_KEY ?? "",
    trustedProxies: trustedProxiesRaw
      .split(",")
      .map((s) => s.trim())
      .filter(Boolean),
    hermesBaseUrl,
    hermesApiKey: source.HERMES_API_KEY ?? "",
    runtimeDir: source.MIBBO_RUNTIME_DIR,
    hermesProfile: (source.HERMES_PROFILE ?? "").trim(),
    deploymentOperatorEmails: (source.DEPLOYMENT_OPERATOR_EMAILS ?? "")
      .split(",")
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean),
  };
}

