import {
  emailAllowed,
  MAX_PASSWORD_LENGTH,
  MIN_PASSWORD_LENGTH,
  signupPolicyFromEnv,
} from "@mibbo/core";
import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware } from "better-auth/api";
import type { Pool } from "pg";
import type { EmailSender } from "../email.js";
import type { AppEnv } from "../env.js";
import { breachedPasswordCheck } from "./breached-password.js";

export const CLIENT_IP_HEADER = "x-mibbo-client-ip";

export interface CreateMibboAuthOptions {
  pool: Pool;
  env: AppEnv;
  sendEmail: EmailSender;
  checkBreachedPasswords?: boolean;
}

/**
 * Trimmed Better Auth configuration for Mibbo Phase 1.
 * Adapted from research/rakazo/packages/auth/src/index.ts.
 * Includes: email/password, verification, password reset, DB rate limiting,
 * signup policy, and secure HTTP-only cookies.
 */
export function createMibboAuth({
  pool,
  env,
  sendEmail,
  checkBreachedPasswords = env.nodeEnv === "production",
}: CreateMibboAuthOptions) {
  const isProd = env.nodeEnv === "production";
  const trustedOrigins = Array.from(new Set([env.webOrigin, env.betterAuthUrl]));

  return betterAuth({
    appName: "Mibbo",
    database: pool,
    baseURL: env.betterAuthUrl,
    secret: env.betterAuthSecret,
    trustedOrigins,
    emailAndPassword: {
      enabled: true,
      minPasswordLength: MIN_PASSWORD_LENGTH,
      maxPasswordLength: MAX_PASSWORD_LENGTH,
      requireEmailVerification: env.requireEmailVerification,
      resetPasswordTokenExpiresIn: 3600,
      revokeSessionsOnPasswordReset: true,
      async sendResetPassword({ user, url }) {
        await sendEmail({ kind: "password-reset", to: user.email, url });
      },
    },
    emailVerification: {
      sendOnSignUp: true,
      sendOnSignIn: true,
      autoSignInAfterVerification: false,
      async sendVerificationEmail({ user, url }) {
        await sendEmail({ kind: "verification", to: user.email, url });
      },
    },
    session: {
      expiresIn: 60 * 60 * 24 * 7,
      updateAge: 60 * 60 * 24,
    },
    rateLimit: {
      enabled: env.authRateLimitEnabled,
      storage: "database",
      window: 15 * 60,
      max: 100,
      customRules: {
        "/sign-in/email": { window: 15 * 60, max: 10 },
        "/sign-up/email": { window: 15 * 60, max: 10 },
        "/request-password-reset": { window: 15 * 60, max: 10 },
        "/reset-password": { window: 15 * 60, max: 10 },
        "/send-verification-email": { window: 10 * 60, max: 5 },
      },
    },
    advanced: {
      useSecureCookies: isProd,
      defaultCookieAttributes: {
        httpOnly: true,
        sameSite: "lax",
        path: "/",
      },
      ipAddress: {
        ipAddressHeaders: [CLIENT_IP_HEADER],
      },
    },
    plugins: [breachedPasswordCheck(checkBreachedPasswords)],
    hooks: {
      before: createAuthMiddleware(async (ctx) => {
        if (ctx.path !== "/sign-up/email") return;
        const policy = signupPolicyFromEnv({
          signupsEnabled: env.signupsEnabled,
          signupAllowlist: env.signupAllowlist,
        });
        if (!policy.enabled) {
          throw new APIError("FORBIDDEN", {
            code: "SIGNUPS_DISABLED",
            message: "New sign-ups are currently disabled.",
          });
        }
        const email = typeof ctx.body?.email === "string" ? ctx.body.email : "";
        if (!emailAllowed(email, policy.allowlist)) {
          throw new APIError("FORBIDDEN", {
            code: "SIGNUP_NOT_ALLOWED",
            message: "This email address is not permitted to sign up.",
          });
        }
      }),
    },
  });
}

export type MibboAuth = ReturnType<typeof createMibboAuth>;

