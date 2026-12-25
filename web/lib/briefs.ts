import "server-only";
import { eq, inArray, max } from "drizzle-orm";
import type { BriefField, BriefRuleKind } from "@/db/schema";
import type { User } from "./auth";
import { confirmedFields, describe, freshKey, slug } from "./brief";
import { audit, schema, type Tx } from "./db";
import { UserError } from "./reviews";

const { brandClaim, briefRule, briefVersion, campaign } = schema;

export async function nextVersion(tx: Tx, campaignId: string) {
  // Lock the campaign so two people cannot take the same number.
  await tx.select({ id: campaign.id }).from(campaign).where(eq(campaign.id, campaignId)).for("update");
  const [row] = await tx.select({ n: max(briefVersion.version) }).from(briefVersion).where(eq(briefVersion.campaignId, campaignId));
  return (row?.n ?? 0) + 1;
}

/** Turns the confirmed fields into rules and freezes the version. The brand's own approved claims come along. */
export async function confirmBrief(tx: Tx, user: User, versionId: string, fields: BriefField[]) {
  const [version] = await tx
    .select({ version: briefVersion, brandId: campaign.brandId })
    .from(briefVersion)
    .innerJoin(campaign, eq(campaign.id, briefVersion.campaignId))
    .where(eq(briefVersion.id, versionId))
    .for("update", { of: briefVersion });
  if (!version || version.version.confirmedAt) throw new UserError("This version is already confirmed.");
  const kept = confirmedFields(fields);
  const inherited = await tx.select().from(brandClaim).where(eq(brandClaim.brandId, version.brandId));
  const known = new Set(kept.filter((f) => f.kind === "claim").map((f) => String(f.param.text).toLowerCase()));
  const rules = [
    ...kept,
    ...inherited
      .filter((c) => !known.has(c.text.toLowerCase()))
      .map((c) => ({ key: `BRAND_CLAIM_${slug(c.text)}_${c.id.slice(0, 4)}`, kind: "claim" as const, param: { text: c.text, variants: c.variants, brand: true } })),
  ];
  if (rules.length) {
    await tx.insert(briefRule).values(
      rules.map((f) => ({ briefVersionId: versionId, ruleKey: f.key, kind: f.kind, param: f.param, confirmedBy: user.id, ...describe(f.kind, f.param) })),
    );
  }
  await tx.update(briefVersion).set({ extracted: fields, confirmedAt: new Date(), confirmedBy: user.id }).where(eq(briefVersion.id, versionId));
  await audit(tx, user, "brief.confirmed", "campaign", version.version.campaignId, { version: version.version.version, rules: rules.length });
}

/** A legal ruling becomes a rule: the latest confirmed brief plus one field, as a new version. */
export async function addRuling(tx: Tx, user: User, campaignId: string, kind: BriefRuleKind, param: Record<string, unknown>, name: string) {
  const version = await nextVersion(tx, campaignId);
  const all = await tx.select().from(briefVersion).where(inArray(briefVersion.campaignId, [campaignId])).orderBy(briefVersion.version);
  const base = all.filter((v) => v.confirmedAt).at(-1);
  if (!base) throw new UserError("The campaign has no confirmed brief yet.");
  const fields: BriefField[] = [
    ...base.extracted,
    { key: freshKey(kind, name, base.extracted.map((f) => f.key)), kind, param, quote: null, status: "confirmed" },
  ];
  const [made] = await tx
    .insert(briefVersion)
    .values({
      campaignId, version, sourceKind: "ruling", sourceText: base.sourceText, sourceName: base.sourceName, extracted: fields,
      extraction: "done", createdBy: user.id,
    })
    .returning({ id: briefVersion.id });
  await confirmBrief(tx, user, made!.id, fields);
  return version;
}
