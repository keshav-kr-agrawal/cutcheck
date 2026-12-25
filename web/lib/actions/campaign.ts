"use server";
import { and, eq, isNull } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { teamCampaign } from "@/lib/access";
import { can, hashToken, newToken, requireUser } from "@/lib/auth";
import { audit, db, schema } from "@/lib/db";
import { env } from "@/lib/env";
import { optional, parse, text, type FormState } from "@/lib/form";
import { NETWORK, normalHandle } from "@/lib/format";

const { brand, brandClaim, brandLink, campaign, campaignCreator, campaignRuleExclusion, creator, creatorHandle, ruleSuggestion } = schema;
const isoDate = z
  .string()
  .optional()
  .transform((v) => v || null)
  .refine((v) => v === null || /^\d{4}-\d{2}-\d{2}$/.test(v), "Use a full date.");

export async function createCampaign(_: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser(can.manage);
  const { data, error } = parse(
    z.object({
      name: text("Campaign name"),
      brand: text("Brand"),
      category: z.enum(["general", "health_nutrition", "bfsi"]),
      platform: z.enum(schema.platform.enumValues),
      deliverable: z.enum(schema.deliverable.enumValues),
      "jurisdictions[]": z.array(z.enum(["IN", "US"])).min(1, "Pick at least one market."),
      disclosure: z.enum(schema.disclosureObligation.enumValues),
      startsOn: isoDate,
      endsOn: isoDate,
    }),
    form,
  );
  if (error) return { error };
  const d = data!;
  if (d.startsOn && d.endsOn && d.startsOn > d.endsOn) return { error: "The campaign ends before it starts." };
  const id = await db.transaction(async (tx) => {
    await tx.insert(brand).values({ teamId: user.teamId, name: d.brand, category: d.category }).onConflictDoNothing();
    const [owner] = await tx.select().from(brand).where(and(eq(brand.teamId, user.teamId), eq(brand.name, d.brand)));
    const [made] = await tx
      .insert(campaign)
      .values({
        teamId: user.teamId, brandId: owner!.id, name: d.name, platform: d.platform, deliverable: d.deliverable,
        jurisdictions: d["jurisdictions[]"], disclosure: d.disclosure, startsOn: d.startsOn, endsOn: d.endsOn, createdBy: user.id,
      })
      .returning({ id: campaign.id });
    await audit(tx, user, "campaign.created", "campaign", made!.id, { name: d.name });
    return made!.id;
  });
  redirect(`/campaigns/${id}/brief`);
}

export async function addCreator(campaignId: string, _: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  const row = await teamCampaign(user, campaignId);
  const { data, error } = parse(
    z.object({
      name: text("Creator name"),
      handle: optional(),
      email: z.union([z.literal(""), z.email("That email does not look right.")]).optional(),
      language: z.string().max(10).default("en"),
      isVirtual: z.string().optional(),
      dueOn: isoDate,
    }),
    form,
  );
  if (error) return { error };
  const d = data!;
  const network = NETWORK[row.campaign.platform];
  const handle = d.handle ? normalHandle(d.handle) : null;
  await db.transaction(async (tx) => {
    // The same handle on the same network is the same person, whatever name was typed this time.
    const [known] = handle
      ? await tx
          .select({ id: creator.id })
          .from(creator)
          .innerJoin(creatorHandle, eq(creatorHandle.creatorId, creator.id))
          .where(and(eq(creator.teamId, user.teamId), eq(creatorHandle.network, network), eq(creatorHandle.handle, handle)))
      : [];
    let id = known?.id;
    if (!id) {
      const [made] = await tx
        .insert(creator)
        .values({ teamId: user.teamId, name: d.name, email: d.email || null, language: d.language, isVirtual: d.isVirtual === "on" })
        .returning({ id: creator.id });
      id = made!.id;
      if (handle) await tx.insert(creatorHandle).values({ creatorId: id, network, handle });
    }
    await tx
      .insert(campaignCreator)
      .values({ campaignId, creatorId: id, dueOn: d.dueOn })
      .onConflictDoUpdate({ target: [campaignCreator.campaignId, campaignCreator.creatorId], set: { dueOn: d.dueOn } });
    await audit(tx, user, "creator.added", "campaign", campaignId, { creator: id });
  });
  revalidatePath(`/campaigns/${campaignId}`);
  return { ok: `${d.name} is on the campaign.` };
}

export async function liftExclusion(campaignId: string, exclusionId: string) {
  const user = await requireUser(can.manage);
  await teamCampaign(user, campaignId);
  await db
    .update(campaignRuleExclusion)
    .set({ liftedAt: new Date(), liftedBy: user.id })
    .where(and(eq(campaignRuleExclusion.id, exclusionId), eq(campaignRuleExclusion.campaignId, campaignId), isNull(campaignRuleExclusion.liftedAt)));
  await audit(db, user, "rule.switched_on", "campaign", campaignId, { exclusion: exclusionId });
  revalidatePath(`/campaigns/${campaignId}`);
}

export async function decideSuggestion(campaignId: string, suggestionId: string, apply: boolean) {
  const user = await requireUser(can.manage);
  await teamCampaign(user, campaignId);
  await db.transaction(async (tx) => {
    const [s] = await tx
      .update(ruleSuggestion)
      .set({ status: apply ? "applied" : "dismissed", decidedBy: user.id, decidedAt: new Date() })
      .where(and(eq(ruleSuggestion.id, suggestionId), eq(ruleSuggestion.campaignId, campaignId), eq(ruleSuggestion.status, "open")))
      .returning();
    if (!s) return;
    if (apply) {
      await tx
        .insert(campaignRuleExclusion)
        .values({ campaignId, ruleKey: s.ruleKey, reason: s.reason, createdBy: user.id })
        .onConflictDoNothing();
    }
    await audit(tx, user, apply ? "suggestion.applied" : "suggestion.dismissed", "campaign", campaignId, { rule: s.ruleKey });
  });
  revalidatePath(`/campaigns/${campaignId}`);
}

export async function createBrandLink(campaignId: string, _: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser(can.manage);
  await teamCampaign(user, campaignId);
  const { data, error } = parse(z.object({ label: text("Who it is for", 80) }), form);
  if (error) return { error };
  const token = newToken();
  await db.insert(brandLink).values({
    campaignId, tokenHash: hashToken(token), label: data!.label, createdBy: user.id, expiresAt: new Date(Date.now() + 90 * 86_400_000),
  });
  await audit(db, user, "brand_link.created", "campaign", campaignId, { for: data!.label });
  revalidatePath(`/campaigns/${campaignId}`);
  return { ok: `${env.appUrl}/v/${token}` };
}

export async function revokeBrandLink(campaignId: string, linkId: string) {
  const user = await requireUser(can.manage);
  await teamCampaign(user, campaignId);
  await db.update(brandLink).set({ revokedAt: new Date() }).where(and(eq(brandLink.id, linkId), eq(brandLink.campaignId, campaignId)));
  await audit(db, user, "brand_link.revoked", "campaign", campaignId, { link: linkId });
  revalidatePath(`/campaigns/${campaignId}`);
}

async function ownBrand(teamId: string, brandId: string) {
  const [row] = await db.select().from(brand).where(and(eq(brand.id, brandId), eq(brand.teamId, teamId)));
  if (!row) throw new Error("No such brand.");
  return row;
}

export async function saveBrand(brandId: string, _: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser(can.manage);
  await ownBrand(user.teamId, brandId);
  const { data, error } = parse(
    z.object({
      category: z.enum(["general", "health_nutrition", "bfsi"]),
      retentionDays: z.coerce.number("Give a number of days.").int().min(1, "Keep videos for at least one day.").max(365, "Keep videos for at most a year."),
    }),
    form,
  );
  if (error) return { error };
  if (env.demoMode()) return { error: "Brand settings are shared on the public demo and cannot be changed." };
  await db.update(brand).set(data!).where(eq(brand.id, brandId));
  await audit(db, user, "brand.updated", "brand", brandId, data!);
  revalidatePath("/brands");
  return { ok: "Saved." };
}

export async function addBrandClaim(brandId: string, _: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser((u) => can.manage(u) || can.rule(u));
  await ownBrand(user.teamId, brandId);
  const { data, error } = parse(z.object({ text: text("The claim", 500), source: optional(300) }), form);
  if (error) return { error };
  await db.insert(brandClaim).values({ brandId, text: data!.text, source: data!.source, createdBy: user.id });
  await audit(db, user, "claim.approved", "brand", brandId, { text: data!.text });
  revalidatePath("/brands");
  return { ok: "Added. It applies to briefs confirmed from now on." };
}

export async function removeBrandClaim(brandId: string, claimId: string) {
  const user = await requireUser((u) => can.manage(u) || can.rule(u));
  await ownBrand(user.teamId, brandId);
  const [gone] = await db.delete(brandClaim).where(and(eq(brandClaim.id, claimId), eq(brandClaim.brandId, brandId))).returning();
  if (gone) await audit(db, user, "claim.withdrawn", "brand", brandId, { text: gone.text });
  revalidatePath("/brands");
}
