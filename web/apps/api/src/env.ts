export interface AppEnv {
  nodeEnv: string;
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
}

export function loadEnv(source: Record<string, string | undefined> = process.env): AppEnv {
  const nodeEnv = source.NODE_ENV ?? "development";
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
  return {
    nodeEnv,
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
  };
}

