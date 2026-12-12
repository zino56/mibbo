import type { passkeyClient } from "@better-auth/passkey/client";
import type { emailOTPClient, OrganizationClientOptions, organizationClient } from "better-auth/client/plugins";
import { createAuthClient, type ReactAuthClient } from "better-auth/react";

const baseURL =
  typeof window === "undefined"
    ? "http://127.0.0.1:5174/api/auth"
    : `${window.location.origin}/api/auth`;

const baseClient = createAuthClient({
  baseURL,
  fetchOptions: {
    credentials: "include",
  },
});

const disabledPluginResult = async () => ({
  data: null,
  error: { message: "Feature is disabled in Mibbo MVP", status: 404 },
});

/**
 * Real Better Auth client connected to `/api/auth/*`.
 * Unused Phase 1 plugins (passkey, emailOtp, organization) remain typed-only stubs
 * so existing UI components compile without activating those backend endpoints.
 */
export const authClient = Object.assign(baseClient, {
  emailOtp: {
    sendVerificationOtp: disabledPluginResult,
  },
  passkey: {
    addPasskey: disabledPluginResult,
    deletePasskey: disabledPluginResult,
    listUserPasskeys: async () => ({ data: [], error: null }),
    updatePasskey: disabledPluginResult,
  },
  organization: {
    list: async () => ({ data: [], error: null }),
    setActive: disabledPluginResult,
  },
}) as unknown as ReactAuthClient<{
  plugins: [
    ReturnType<typeof organizationClient<OrganizationClientOptions>>,
    ReturnType<typeof emailOTPClient>,
    ReturnType<typeof passkeyClient>,
  ];
}>;
