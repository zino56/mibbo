import { vi } from "vitest";

if (typeof Element !== "undefined" && typeof Element.prototype.animate !== "function") {
  Element.prototype.animate = () => ({ cancel: () => undefined }) as unknown as Animation;
}

const tag = (parts: TemplateStringsArray, ...values: unknown[]) =>
  parts.reduce((text, part, index) => `${text}${index > 0 ? values[index - 1] : ""}${part}`, "");

vi.mock("@lingui/core/macro", () => ({
  t: tag,
  msg: (descriptor: unknown) => descriptor,
  plural: () => "",
  select: () => "",
  selectOrdinal: () => "",
}));

