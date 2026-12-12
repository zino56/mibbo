// Minimal standalone shims replacing @mibbo/core imports.

export type LogoAvatarActivity =
  | "idle"
  | "thinking"
  | "working"
  | "waiting"
  | "error"
  | "reading"
  | "writing"
  | "computer";

export interface AvatarEyes {
  width: number;
  height: number;
  leftCx: number;
  rightCx: number;
  cy: number;
}

export interface GroupAvatarSlot {
  x: "start" | "center" | "end";
  y: "start" | "end";
}

export interface ListSearchOptions<T> {
  fields?: (item: T) => Array<string | null | undefined>;
}

export function listSearch<T>(
  items: readonly T[],
  query: string,
  options: ListSearchOptions<T> = {},
): { items: T[] } {
  const q = query.trim().toLowerCase();
  if (!q) return { items: [...items] };
  const fields = options.fields;
  if (!fields) return { items: [...items] };
  return {
    items: items.filter((item) => fields(item).some((field) => field?.toLowerCase().includes(q))),
  };
}

export function errorCode(error: unknown): string | undefined {
  if (typeof error === "object" && error !== null && "code" in error) {
    const code = (error as { code?: unknown }).code;
    return typeof code === "string" ? code : undefined;
  }
  return undefined;
}

export function urlSite(value: string): string | undefined {
  try {
    return new URL(value).hostname.replace(/^www\./, "");
  } catch {
    return undefined;
  }
}

export function isRunWorking(status?: string | null): boolean {
  return status === "running" || status === "queued" || status === "working";
}

export function logoAvatarStatusActivity(status?: string | null): LogoAvatarActivity {
  if (status === "waiting" || status === "waiting_user") return "waiting";
  if (isRunWorking(status)) return "working";
  return "idle";
}

export function avatarSharedTimeMs(): number {
  return typeof performance !== "undefined" ? performance.now() : Date.now();
}

export function avatarIdentitySeed(id: string): number {
  let hash = 0;
  for (let i = 0; i < id.length; i++) {
    hash = (hash * 31 + id.charCodeAt(i)) | 0;
  }
  return Math.abs(hash);
}

export function avatarPhaseMs(seed: number, periodMs = 3000): number {
  return seed % periodMs;
}

export const DEFAULT_BOT_AVATAR_COLOR = "#2A92FE";

export function resolvePersonaColorDef(
  _identity?: string | null,
  color?: string | null,
): { id: string; hex: string } {
  const c = color ?? _identity;
  if (!c) return { id: "blue", hex: DEFAULT_BOT_AVATAR_COLOR };
  if (c.startsWith("#")) return { id: "custom", hex: c };
  return { id: c, hex: DEFAULT_BOT_AVATAR_COLOR };
}

export function botEyeTone(hex: string): string {
  return hex.toLowerCase() === "#ffffff" ? "#111111" : "#111111";
}

export function avatarEyeRects(eyes: AvatarEyes) {
  return [
    { x: eyes.leftCx - eyes.width / 2, y: eyes.cy - eyes.height / 2, width: eyes.width, height: eyes.height },
    { x: eyes.rightCx - eyes.width / 2, y: eyes.cy - eyes.height / 2, width: eyes.width, height: eyes.height },
  ] as const;
}

export const ORGANIC_AVATAR_VIEWBOX = "0 0 100 100";
export const ORGANIC_AVATAR_EYES: AvatarEyes = { width: 7, height: 22, leftCx: 39, rightCx: 61, cy: 46 };
export function organicAvatarEyeTilt(_seed: number): number { return 0; }
export function organicAvatarPath(_seed: number, _morph = 0): string {
  return "M50 4C77 4 96 23 96 50C96 77 77 96 50 96C23 96 4 77 4 50C4 23 23 4 50 4Z";
}

export const SHIPPED_BOT_AVATAR_VIEWBOX = "-15 -15 259 259";
export const SHIPPED_BOT_AVATAR_EYES: AvatarEyes = {
  width: 15,
  height: 52,
  leftCx: 91.7705,
  rightCx: 136.7705,
  cy: 106.2705,
};
export const SHIPPED_BOT_AVATAR_SHAPES: Record<string, string> = {
  hex: "M217.73 153.04Q217.73 174 199.58 184.48L132.42 223.25Q114.27 233.73 96.12 223.25L28.96 184.48Q10.81 174 10.81 153.04L10.81 75.5Q10.81 54.54 28.96 44.06L96.12 5.29Q114.27 -5.19 132.42 5.29L199.58 44.06Q217.73 54.54 217.73 75.5Z",
  squircle: "M228.49 114.27C228.49 180 180 228.49 114.27 228.49C48.5 228.49 0.05 180 0.05 114.27C0.05 48.5 48.5 0.05 114.27 0.05C180 0.05 228.49 48.5 228.49 114.27Z",
};
export const SHIPPED_BOT_AVATAR_SHAPE_KEYS = ["hex", "squircle"] as const;
export function shippedBotAvatarShapePath(index: number): string {
  const key = SHIPPED_BOT_AVATAR_SHAPE_KEYS[Math.abs(index) % SHIPPED_BOT_AVATAR_SHAPE_KEYS.length] ?? "hex";
  return SHIPPED_BOT_AVATAR_SHAPES[key]!;
}

export function groupAvatarLayout<T>(members: readonly T[]): {
  shown: Array<{ member: T; slot: GroupAvatarSlot }>;
  more: number;
  scale: number;
} {
  const slots: GroupAvatarSlot[] =
    members.length <= 1
      ? [{ x: "start", y: "start" }]
      : members.length === 2
        ? [{ x: "start", y: "start" }, { x: "end", y: "end" }]
        : [{ x: "center", y: "start" }, { x: "start", y: "end" }, { x: "end", y: "end" }];
  const shown = members.slice(0, slots.length).map((member, i) => ({ member, slot: slots[i]! }));
  return {
    shown,
    more: Math.max(0, members.length - slots.length),
    scale: members.length <= 1 ? 1 : 0.54,
  };
}

export const LOGO_AVATAR_VIEWBOX = "0 0 100 100";
export const LOGO_AVATAR_BODY_Y = 9;
export const LOGO_AVATAR_EYES: AvatarEyes = { width: 10.4, height: 16, leftCx: 40.5, rightCx: 59.5, cy: 40 };
export function logoAvatarEyeInk(_bodyColor: string, page: { background: string; foreground: string }): string {
  return page.background;
}
export const LOGO_BODY_PATH = "M16 76C16 40 28 8 50 8C72 8 84 40 84 76L96 104H4Z";
export const LOGO_LEFT_HAND_PATH = "M0 74C10 68 22 75 26 84C30 93 25 102 18 106H0Z";
export const LOGO_RIGHT_HAND_PATH = "M100 74C90 68 78 75 74 84C70 93 75 102 82 106H100Z";
export const LOGO_AVATAR_LIGHTING = {
  body: { cx: "57%", cy: "30%", r: "76%" },
  flank: { gradientUnits: "userSpaceOnUse", cx: 0, cy: 0, r: 1, gradientTransform: "matrix(45 0 0 44 0 32)" },
  crown: { gradientUnits: "userSpaceOnUse", cx: 0, cy: 0, r: 1, gradientTransform: "matrix(34 0 0 33 57 23.5)", peak: 0.28, shoulder: 0.12 },
  leftHand: { cx: "60%", cy: "35%", r: "76%" },
  rightHand: { cx: "40%", cy: "35%", r: "76%" },
  leftContact: { gradientUnits: "userSpaceOnUse", cx: 0, cy: 0, r: 1, gradientTransform: "matrix(7.5 0 0 17 24.5 91)" },
  rightContact: { gradientUnits: "userSpaceOnUse", cx: 0, cy: 0, r: 1, gradientTransform: "matrix(7.5 0 0 17 75.5 91)" },
  rimUpper: { gradientUnits: "userSpaceOnUse", cx: 0, cy: 0, r: 1.1, gradientTransform: "matrix(35.3494 0 0 45.3948 50.0193 49.4219)" },
  rimLeftTrim: { gradientUnits: "userSpaceOnUse", cx: 0, cy: 0, r: 1, gradientTransform: "matrix(8.4 0 0 10.5 36 19)" },
  rimLeft: { gradientUnits: "userSpaceOnUse", cx: 0, cy: 0, r: 1.1, gradientTransform: "matrix(66.2501 0 0 63.0879 -50 30.676)" },
  rimRight: { gradientUnits: "userSpaceOnUse", cx: 0, cy: 0, r: 1.1, gradientTransform: "matrix(66.2472 0 0 63.3467 150 30.5562)" },
  handLight: { leftPeak: 0.15, rightPeak: 0.24, radius: "62%" },
} as const;
export function logoAvatarTraits(
  seedOrColor?: unknown,
  options?: unknown,
) {
  const opts = (typeof options === "object" && options !== null ? options : {}) as {
    color?: string;
    activity?: LogoAvatarActivity;
  };
  const color = opts.color ?? (typeof seedOrColor === "string" ? seedOrColor : DEFAULT_BOT_AVATAR_COLOR);
  const periods: Record<LogoAvatarActivity, number> = {
    idle: 3200,
    thinking: 2400,
    working: 1600,
    waiting: 2800,
    error: 2000,
    reading: 2200,
    writing: 1800,
    computer: 2000,
  };
  return {
    color,
    originalOrange: color.toLowerCase() === "#ff7b08",
    blinkVariant: "0",
    blinkMs: 4200,
    blinkDelayMs: 0,
    side: "left" as const,
    periods,
    phase: 0,
  };
}
export function logoAvatarPaint(hex: string, _originalOrange = false) {
  return {
    base: hex,
    light: hex,
    mid: hex,
    shadow: hex,
    edge: hex,
    deep: hex,
    flank: hex,
    contact: hex,
    rim: "#ffffff",
  };
}

export const MODEL_DISCOVERY_DELAY_MS = 400;
export interface ModelProbeState {
  probing: boolean;
  models: string[];
}
export function initialModelProbeState(): ModelProbeState {
  return { probing: false, models: [] };
}
export function createModelProbe(_setProbe: (next: ModelProbeState) => void) {
  return {
    probe: async (_opts: {
      baseUrl: string;
      apiKey: string;
      request: () => Promise<{ models: string[] }>;
      onSuccess: (models: string[]) => void;
      onError: (err: unknown) => void;
    }) => {},
    reset: () => {},
    invalidate: () => {},
  };
}
export function compatibleModelDiscovery(draft: {
  baseUrl?: string;
  apiKey?: string;
  preset?: { publicModels?: boolean };
  headerRows?: unknown;
}): { baseUrl: string; apiKey?: string } | null {
  return draft.baseUrl ? { baseUrl: draft.baseUrl, apiKey: draft.apiKey } : null;
}

