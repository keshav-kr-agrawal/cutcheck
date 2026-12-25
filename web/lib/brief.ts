/** Brief fields: how each kind reads as a rule. Pure, so the seed script and the browser share it. */
import type { BriefField, BriefRuleKind } from "../db/schema.ts";

type Shape = { title: string; checkType: "deterministic" | "judgment"; severity: "blocker" | "fix" | "note" };
const s = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const list = (v: unknown) => (Array.isArray(v) ? v.map(s).filter(Boolean) : []);
const num = (v: unknown) => (typeof v === "number" && Number.isFinite(v) ? v : null);

export const WHERE = {
  caption: "in the caption",
  screen: "on screen",
  speech: "in speech",
  end_card: "on the end card",
  anywhere: "anywhere",
} as const;

export const KINDS: Record<BriefRuleKind, string> = {
  required_mention: "Must include",
  offer: "Offer to mention",
  price: "Price",
  required_visual: "Must show",
  forbidden_term: "Must not say",
  claim: "Approved claim",
  duration: "Length",
  onscreen_label: "Label on the video",
  platform_tag: "Platform partnership tag",
  custom: "Other requirement",
};

export const EMPTY: Record<BriefRuleKind, Record<string, unknown>> = {
  required_mention: { type: "handle", value: "", where: "caption" },
  offer: { value: "", alternatives: [], where: "anywhere" },
  price: { selling: "", list: null, product: null, product_url: null },
  required_visual: { what: "", min_seconds: null },
  forbidden_term: { terms: [], reason: "" },
  claim: { text: "", variants: [] },
  duration: { min_s: null, max_s: null },
  onscreen_label: {},
  platform_tag: {},
  custom: { text: "" },
};

export function describe(kind: BriefRuleKind, p: Record<string, unknown>): Shape {
  const where = WHERE[s(p.where) as keyof typeof WHERE] ?? "anywhere";
  switch (kind) {
    case "required_mention":
      return { title: `${s(p.value)} ${where}`, checkType: "deterministic", severity: "fix" };
    case "offer":
      return { title: `Mention "${s(p.value)}"`, checkType: "deterministic", severity: "fix" };
    case "price":
      return { title: `Price is ${s(p.selling)}${s(p.list) ? ` (MRP ${s(p.list)})` : ""}`, checkType: "deterministic", severity: "blocker" };
    case "required_visual": {
      const need = num(p.min_seconds);
      return { title: `Show ${s(p.what)}${need ? ` for ${need} s` : ""}`, checkType: "judgment", severity: "fix" };
    }
    case "forbidden_term":
      return { title: `Do not say ${list(p.terms).join(", ")}`, checkType: "deterministic", severity: "blocker" };
    case "claim":
      return { title: s(p.text), checkType: "judgment", severity: "note" };
    case "duration": {
      const [low, high] = [num(p.min_s), num(p.max_s)];
      const title = low !== null && high !== null ? `${low} to ${high} s long` : low !== null ? `At least ${low} s long` : `At most ${high} s long`;
      return { title, checkType: "deterministic", severity: "fix" };
    }
    case "onscreen_label":
      return { title: "Disclosure label on the video itself", checkType: "deterministic", severity: "blocker" };
    case "platform_tag":
      return { title: "Use the platform's paid partnership tag", checkType: "deterministic", severity: "note" };
    case "custom":
      return { title: s(p.text), checkType: "judgment", severity: "fix" };
  }
}

/** What is wrong with a field, in words for the person confirming it, or null. */
export function problem(kind: BriefRuleKind, p: Record<string, unknown>): string | null {
  if ((kind === "required_mention" || kind === "offer") && !s(p.value)) return "Say what must be included.";
  if (kind === "price" && !/\d/.test(s(p.selling))) return "Give the selling price.";
  if (kind === "price" && s(p.product_url) && !/^https:\/\/[^\s/]+\.[^\s]+$/.test(s(p.product_url))) return "The product page must be an https link.";
  if (kind === "required_visual" && !s(p.what)) return "Say what must be shown.";
  if (kind === "forbidden_term" && !list(p.terms).length) return "List at least one word.";
  if ((kind === "claim" || kind === "custom") && !s(p.text)) return "Write it out.";
  if (kind === "duration") {
    const [low, high] = [num(p.min_s), num(p.max_s)];
    if (low === null && high === null) return "Give a shortest or longest length.";
    if (low !== null && high !== null && low > high) return "The shortest length is longer than the longest.";
  }
  return null;
}

export const slug = (text: string) =>
  text.toUpperCase().replace(/[^A-Z0-9]+/g, "_").replace(/^_+|_+$/g, "").slice(0, 48) || "RULE";

/** A key no other field has. Keys stay the same across versions, so findings on v1 and v2 can be matched. */
export function freshKey(kind: BriefRuleKind, name: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  const base = `BRIEF_${kind.toUpperCase()}_${slug(name)}`;
  let key = base;
  for (let n = 2; used.has(key); n++) key = `${base}_${n}`;
  return key;
}

export const confirmedFields = (fields: BriefField[]) => fields.filter((f) => f.status === "confirmed");
