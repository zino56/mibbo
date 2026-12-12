// Minimal standalone shims replacing @mibbo/contracts imports.

export type BotAvatarSet = "organic" | "mascot";

export interface BotColorDef {
  id: string;
  name: string;
  hex: string;
  previousHex?: string;
}

export const BOT_COLOR_LIST: readonly BotColorDef[] = [
  { id: "white", name: "Staff White", hex: "#FFFFFF" },
  { id: "violet", name: "Executive Violet", hex: "#A97EFE", previousHex: "#8B5CF6" },
  { id: "green", name: "Emerald", hex: "#00C972", previousHex: "#10B981" },
  { id: "orange", name: "Forge Orange", hex: "#FF781C", previousHex: "#F97316" },
  { id: "cyan", name: "Cyber Cyan", hex: "#1CC3B0", previousHex: "#06B6D4" },
  { id: "blue", name: "Cobalt Blue", hex: "#2A92FE", previousHex: "#3B82F6" },
  { id: "yellow", name: "Amber Gold", hex: "#FFAF38", previousHex: "#EAB308" },
  { id: "brown", name: "Caramel Bronze", hex: "#A27952", previousHex: "#8D6E63" },
  { id: "red", name: "Crimson Red", hex: "#FF3E51", previousHex: "#EF4444" },
  { id: "magenta", name: "Neon Pink", hex: "#FF5EB1", previousHex: "#EC4899" },
  { id: "gray", name: "Slate Silver", hex: "#9CA3AF" },
];

export const BOT_COLORS: Record<string, BotColorDef> = Object.fromEntries(
  BOT_COLOR_LIST.map((c) => [c.id, c]),
);

export function parseBotAvatarValue(value?: string | null): {
  kind: "shape" | "color" | "url";
  value: string;
} {
  if (!value) return { kind: "shape", value: "hex" };
  if (value.startsWith("http://") || value.startsWith("https://") || value.startsWith("data:")) {
    return { kind: "url", value };
  }
  if (value.startsWith("#")) return { kind: "color", value };
  return { kind: "shape", value };
}

export interface DesktopBridge {
  clipboard?: { writeText: (text: string) => Promise<boolean> | boolean };
}
export type appDesktop = DesktopBridge;

export const MAX_MODEL_CONTEXT_WINDOW = 2_000_000;
export const MAX_MODEL_MAX_TOKENS = 128_000;

export type MessageBlock = {
  kind?: string;
  activity?: string;
  text?: string;
  [key: string]: unknown;
};

export type PageState = Record<string, unknown>;

export function httpUrl(value: string): URL | undefined {
  try {
    const parsed = new URL(value);
    return parsed.protocol === "http:" || parsed.protocol === "https:" ? parsed : undefined;
  } catch {
    return undefined;
  }
}

export function linkLabel(text: string, href: string): string {
  const trimmed = text.trim();
  if (trimmed && trimmed !== href) return trimmed;
  try {
    return new URL(href).hostname.replace(/^www\./, "");
  } catch {
    return trimmed || href;
  }
}

export function droppedTableHtmlText(rawHtml: string): string | null {
  const text = rawHtml.replace(/<[^>]+>/g, "").trim();
  return text.length > 0 ? text : null;
}

