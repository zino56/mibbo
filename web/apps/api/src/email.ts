import type { AppEnv } from "./env.js";

export interface AuthEmailMessage {
  kind: "verification" | "password-reset";
  to: string;
  url: string;
}

export type EmailSender = (msg: AuthEmailMessage) => Promise<void>;

export function createEmailSender(
  env: Pick<AppEnv, "emailProvider" | "emailFrom" | "resendApiKey" | "nodeEnv">,
): EmailSender {
  return async (msg) => {
    if (env.emailProvider === "resend") {
      if (!env.resendApiKey) {
        throw new Error("RESEND_API_KEY is required when EMAIL_PROVIDER=resend");
      }
      const subject =
        msg.kind === "verification" ? "Verify your Mibbo email" : "Reset your Mibbo password";
      const text =
        msg.kind === "verification"
          ? `Verify your email address: ${msg.url}`
          : `Reset your password: ${msg.url}`;
      const res = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: {
          Authorization: `Bearer ${env.resendApiKey}`,
          "Content-Type": "application/json",
        },
        body: JSON.stringify({
          from: env.emailFrom,
          to: [msg.to],
          subject,
          text,
        }),
      });
      if (!res.ok) {
        throw new Error(`Email delivery failed with status ${res.status}`);
      }
      return;
    }

    // Never log raw verification tokens or reset links in production (or anywhere).
    console.info(`[mibbo-email] kind=${msg.kind} provider=console delivered=true`);
  };
}

