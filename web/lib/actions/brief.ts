"use server";
import { randomUUID } from "node:crypto";
import { and, desc, eq, isNull } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { BriefField } from "@/db/schema";
import { teamCampaign } from "@/lib/access";
import { can, requireUser } from "@/lib/auth";
import { confirmedFields, KINDS, problem } from "@/lib/brief";
import { confirmBrief, nextVersion } from "@/lib/briefs";
import { audit, db, schema } from "@/lib/db";
import type { FormState } from "@/lib/form";
import { checkDemoLimit, UserError } from "@/lib/reviews";
import { putBytes } from "@/lib/storage";

const { briefVersion, job } = schema;
const TYPES: Record<string, string> = {
  pdf: "application/pdf",
  docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  txt: "text/plain",
  md: "text/plain",
};

/** Starts a new version from pasted text, an uploaded file, or nothing at all. */
export async function startBrief(campaignId: string, _: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser(can.manage);
  await teamCampaign(user, campaignId);
  const pasted = String(form.get("text") ?? "").trim();
  const file = form.get("file");
  const upload = file instanceof File && file.size > 0 ? file : null;
  const blank = form.get("blank") === "1";
  if (!pasted && !upload && !blank) return { error: "Paste the brief or choose a file." };
  try {
    if (!blank) await checkDemoLimit(db);
  } catch (e) {
    if (e instanceof UserError) return { error: e.message };
    throw e;
  }
  let key: string | null = null;
  if (upload && !blank) {
    const suffix = upload.name.toLowerCase().split(".").at(-1) ?? "";
    if (!TYPES[suffix]) return { error: "Use a PDF, DOCX or text file." };
    if (upload.size > 10 * 1024 * 1024) return { error: "The file is over 10 MB. Paste the text instead." };
    key = `briefs/${campaignId}/${randomUUID()}.${suffix}`;
    await putBytes(key, new Uint8Array(await upload.arrayBuffer()), TYPES[suffix]!);
  }
  await db.transaction(async (tx) => {
    const version = await nextVersion(tx, campaignId);
    const [made] = await tx
      .insert(briefVersion)
      .values({
        campaignId, version, createdBy: user.id,
        sourceKind: blank ? "form" : key ? "uploaded" : "pasted",
        sourceText: blank || key ? "" : pasted.slice(0, 200_000),
        sourceName: key ? upload!.name.slice(0, 200) : null,
        sourceKey: key,
        extraction: blank ? "none" : "queued",
      })
      .returning({ id: briefVersion.id });
    if (!blank) await tx.insert(job).values({ kind: "extract_brief", payload: { brief_version_id: made!.id } });
    await audit(tx, user, "brief.started", "campaign", campaignId, { version });
  });
  revalidatePath(`/campaigns/${campaignId}/brief`);
  return { ok: "started" };
}

/** Copies the confirmed brief into a new draft. The old version stays as it was, for the reviews that used it. */
export async function editBrief(campaignId: string) {
  const user = await requireUser(can.manage);
  await teamCampaign(user, campaignId);
  await db.transaction(async (tx) => {
    const version = await nextVersion(tx, campaignId);
    const [last] = await tx.select().from(briefVersion).where(eq(briefVersion.campaignId, campaignId)).orderBy(desc(briefVersion.version)).limit(1);
    if (!last?.confirmedAt) return;
    await tx.insert(briefVersion).values({
      campaignId, version, createdBy: user.id, sourceKind: "edited", sourceText: last.sourceText, sourceName: last.sourceName,
      extracted: last.extracted, extraction: "done",
    });
  });
  revalidatePath(`/campaigns/${campaignId}/brief`);
}

export async function discardDraft(campaignId: string, versionId: string) {
  const user = await requireUser(can.manage);
  await teamCampaign(user, campaignId);
  await db
    .delete(briefVersion)
    .where(and(eq(briefVersion.id, versionId), eq(briefVersion.campaignId, campaignId), isNull(briefVersion.confirmedAt)));
  revalidatePath(`/campaigns/${campaignId}/brief`);
}

const fieldShape = z.object({
  key: z.string().regex(/^[A-Z0-9_]{3,80}$/),
  kind: z.enum(Object.keys(KINDS) as [keyof typeof KINDS]),
  param: z.record(z.string(), z.unknown()),
  quote: z.string().nullish(),
  status: z.enum(["proposed", "confirmed", "rejected"]),
});

export async function saveBrief(campaignId: string, versionId: string, input: BriefField[], confirm: boolean): Promise<FormState> {
  const user = await requireUser(can.manage);
  await teamCampaign(user, campaignId);
  const parsed = z.array(fieldShape).max(200).safeParse(input);
  if (!parsed.success) return { error: "Something in the brief could not be read. Reload the page and try again." };
  const fields = parsed.data as BriefField[];
  if (new Set(fields.map((f) => f.key)).size !== fields.length) return { error: "Two fields have the same key." };
  if (confirm) {
    if (fields.some((f) => f.status === "proposed")) return { error: "Keep or drop every field first." };
    const wrong = confirmedFields(fields).find((f) => problem(f.kind, f.param));
    if (wrong) return { error: `${KINDS[wrong.kind]}: ${problem(wrong.kind, wrong.param)}` };
  }
  try {
    await db.transaction(async (tx) => {
      const [own] = await tx
        .select({ id: briefVersion.id, confirmedAt: briefVersion.confirmedAt })
        .from(briefVersion)
        .where(and(eq(briefVersion.id, versionId), eq(briefVersion.campaignId, campaignId)));
      if (!own) throw new UserError("This version no longer exists.");
      if (own.confirmedAt) throw new UserError("This version is already confirmed.");
      if (confirm) await confirmBrief(tx, user, versionId, fields);
      else await tx.update(briefVersion).set({ extracted: fields }).where(eq(briefVersion.id, versionId));
    });
  } catch (e) {
    if (e instanceof UserError) return { error: e.message };
    throw e;
  }
  revalidatePath(`/campaigns/${campaignId}`, "layout");
  return { ok: confirm ? "Confirmed." : "Saved." };
}
