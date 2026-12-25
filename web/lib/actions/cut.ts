"use server";
import { randomUUID } from "node:crypto";
import { and, desc, eq, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { isId, teamCampaign, teamCut } from "@/lib/access";
import { can, requireUser } from "@/lib/auth";
import { audit, db, schema } from "@/lib/db";
import { env } from "@/lib/env";
import type { FormState } from "@/lib/form";
import { VERDICTS } from "@/lib/format";
import { addRuling } from "@/lib/briefs";
import { checkDemoLimit, queueReview, UserError } from "@/lib/reviews";
import { writeUrl } from "@/lib/storage";
import { parseTranscript } from "@/lib/transcript";
import { workerJson } from "@/lib/worker";

const {
  campaignCreator, campaignRuleExclusion, cut, cutVerdict, delivery, finding, findingDecision, job, reviewRun, ruleSuggestion,
  transcriptSegment,
} = schema;

async function friendly(work: () => Promise<FormState | void>): Promise<FormState> {
  try {
    return (await work()) ?? null;
  } catch (e) {
    if (e instanceof UserError) return { error: e.message };
    throw e;
  }
}

/** Step one of an upload: where the browser should put the file. */
export async function prepareUpload(campaignId: string, bytes: number, type: string): Promise<{ url?: string; key?: string; error?: string }> {
  const user = await requireUser();
  await teamCampaign(user, campaignId);
  if (!Number.isInteger(bytes) || bytes <= 0) return { error: "The file is empty." };
  if (bytes > env.maxVideoBytes()) return { error: `The file is over ${env.maxVideoBytes() / 1024 / 1024} MB.` };
  const key = `uploads/${user.teamId}/${randomUUID()}`;
  return { key, url: await writeUrl(key, bytes, type) };
}

const cutShape = z.object({
  creatorId: z.string().refine(isId, "Choose the creator."),
  caption: z.string().max(5000, "The caption is too long.").default(""),
  transcript: z.string().max(200_000).default(""),
  transcriptFromFile: z.boolean().default(false),
  fileName: z.string().trim().min(1).max(200),
  uploadKey: z.string().optional(),
  link: z.url({ protocol: /^https$/, error: "Use an https link." }).optional(),
});

/** Step two: record the cut and queue its review. */
export async function addCut(campaignId: string, input: z.input<typeof cutShape>): Promise<{ error?: string; id?: string }> {
  const user = await requireUser();
  await teamCampaign(user, campaignId);
  const parsed = cutShape.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the form." };
  const d = parsed.data;
  if (!d.link && !new RegExp(`^uploads/${user.teamId}/[0-9a-f-]{36}$`).test(d.uploadKey ?? "")) return { error: "Choose a video file or paste a link." };
  try {
    const id = await db.transaction(async (tx) => {
      const [member] = await tx
        .select()
        .from(campaignCreator)
        .where(and(eq(campaignCreator.campaignId, campaignId), eq(campaignCreator.creatorId, d.creatorId)))
        .for("update");
      if (!member) throw new UserError("That creator is not on this campaign.");
      const [last] = await tx
        .select({ id: cut.id, version: cut.version })
        .from(cut)
        .where(and(eq(cut.campaignId, campaignId), eq(cut.creatorId, d.creatorId)))
        .orderBy(desc(cut.version))
        .limit(1);
      const [made] = await tx
        .insert(cut)
        .values({
          campaignId, creatorId: d.creatorId, version: (last?.version ?? 0) + 1, previousCutId: last?.id, fileName: d.fileName,
          sourceUrl: d.link, caption: d.caption, submittedBy: user.id,
        })
        .returning({ id: cut.id });
      const segments = parseTranscript(d.transcript);
      if (segments.length) {
        const source = d.transcriptFromFile ? "caption_file" : "creator_supplied";
        await tx.insert(transcriptSegment).values(segments.map((s, idx) => ({ ...s, idx, cutId: made!.id, source })));
      }
      await queueReview(tx, user, made!.id, { kind: "ingest", uploadKey: d.link ? undefined : d.uploadKey });
      return made!.id;
    });
    revalidatePath(`/campaigns/${campaignId}`);
    return { id };
  } catch (e) {
    if (e instanceof UserError) return { error: e.message };
    throw e;
  }
}

/** Removes a cut that never arrived: a broken link or a file already in the campaign. Reviewed cuts stay. */
export async function removeFailedCut(cutId: string) {
  const user = await requireUser();
  const { cut: row } = await teamCut(user, cutId);
  if (row.storageKey || row.fileDeletedAt) throw new Error("This cut has a video and stays on the record.");
  await db.transaction(async (tx) => {
    await tx.delete(reviewRun).where(and(eq(reviewRun.cutId, cutId), eq(reviewRun.status, "failed")));
    await tx.delete(cut).where(eq(cut.id, cutId));
    await audit(tx, user, "cut.removed", "campaign", row.campaignId, { file: row.fileName });
  });
  redirect(`/campaigns/${row.campaignId}`);
}

export async function reviewAgain(cutId: string, _: FormState, form: FormData): Promise<FormState> {
  const user = await requireUser();
  const { cut: row } = await teamCut(user, cutId);
  const caption = form.get("caption");
  return friendly(async () => {
    if (row.fileDeletedAt || !row.storageKey) throw new UserError("The video file is gone, so it cannot be reviewed again.");
    await db.transaction(async (tx) => {
      if (typeof caption === "string") {
        const text = caption.replace(/\r\n/g, "\n").slice(0, 5000);
        if (text !== row.caption) {
          await tx.update(cut).set({ caption: text, captionRevision: row.captionRevision + 1 }).where(eq(cut.id, cutId));
          await audit(tx, user, "caption.changed", "cut", cutId, { revision: row.captionRevision + 1, before: row.caption });
        }
      }
      await queueReview(tx, user, cutId, { kind: "review" });
    });
    revalidatePath(`/cuts/${cutId}`);
  });
}

async function teamFinding(userTeam: string, findingId: string) {
  if (!isId(findingId)) throw new UserError("That finding no longer exists.");
  const [row] = await db
    .select({ finding, cutId: reviewRun.cutId, campaign: schema.campaign })
    .from(finding)
    .innerJoin(reviewRun, eq(reviewRun.id, finding.reviewRunId))
    .innerJoin(cut, eq(cut.id, reviewRun.cutId))
    .innerJoin(schema.campaign, eq(schema.campaign.id, cut.campaignId))
    .where(and(eq(finding.id, findingId), eq(schema.campaign.teamId, userTeam)));
  if (!row) throw new UserError("That finding no longer exists.");
  return row;
}

const REPEATS_BEFORE_SUGGESTING = 3;

export async function decide(findingId: string, action: "open" | "accepted" | "overridden" | "not_applicable", reason: string): Promise<FormState> {
  const user = await requireUser();
  return friendly(async () => {
    const row = await teamFinding(user.teamId, findingId);
    const why = reason.trim().slice(0, 500);
    if ((action === "overridden" || action === "not_applicable") && !why) throw new UserError("Give a reason. It goes on the record.");
    if (action === "not_applicable" && !can.manage(user) && !can.rule(user)) {
      throw new UserError("Only a campaign manager can switch a rule off for the campaign. You can override this one finding.");
    }
    const { ruleKey, title } = row.finding;
    await db.transaction(async (tx) => {
      await tx.insert(findingDecision).values({ findingId, userId: user.id, action, reason: why || null });
      await audit(tx, user, `finding.${action}`, "cut", row.cutId, { rule: ruleKey, reason: why || undefined });
      if (action === "not_applicable") {
        await tx
          .insert(campaignRuleExclusion)
          .values({ campaignId: row.campaign.id, ruleKey, reason: why, createdBy: user.id })
          .onConflictDoNothing();
      }
      if (action === "overridden") {
        // The same rule set aside for the same reason again and again says something about the rule.
        const [same] = await tx.execute<{ n: number }>(sql`
          select count(distinct r.cut_id)::int as n from finding_decision d
          join finding f on f.id = d.finding_id join review_run r on r.id = f.review_run_id join cut c on c.id = r.cut_id
          where c.campaign_id = ${row.campaign.id} and f.rule_key = ${ruleKey} and d.action = 'overridden'
            and d.carried_from is null and lower(trim(d.reason)) = lower(${why})`);
        if ((same?.n ?? 0) >= REPEATS_BEFORE_SUGGESTING) {
          await tx
            .insert(ruleSuggestion)
            .values({ campaignId: row.campaign.id, ruleKey, ruleTitle: title, reason: why, overrideCount: same!.n })
            .onConflictDoNothing();
        }
      }
    });
    revalidatePath(`/cuts/${row.cutId}`);
  });
}

/** A legal ruling on wording becomes a rule for every later cut in the campaign. */
export async function rule(findingId: string, ruling: "approve" | "ban", wording: string): Promise<FormState> {
  const user = await requireUser(can.rule);
  return friendly(async () => {
    const row = await teamFinding(user.teamId, findingId);
    const words = wording.trim().slice(0, 500);
    if (!words) throw new UserError("Write the wording the ruling is about.");
    const version = await db.transaction(async (tx) => {
      const made =
        ruling === "approve"
          ? await addRuling(tx, user, row.campaign.id, "claim", { text: words, variants: [], ruling: true }, words)
          : await addRuling(tx, user, row.campaign.id, "forbidden_term", { terms: [words], reason: "Legal ruling" }, words);
      await tx.insert(findingDecision).values({
        findingId, userId: user.id, action: ruling === "approve" ? "overridden" : "accepted",
        reason: ruling === "approve" ? `Legal approved the wording "${words}"` : `Legal ruled out "${words}"`,
      });
      await audit(tx, user, "legal.ruling", "campaign", row.campaign.id, { ruling, wording: words, brief: made });
      return made;
    });
    revalidatePath("/", "layout");
    return { ok: `Recorded. It is in brief version ${version} and applies to every review from now on.` };
  });
}

export async function giveVerdict(cutId: string, runId: string, kind: keyof typeof VERDICTS, note: string): Promise<FormState> {
  const user = await requireUser();
  await teamCut(user, cutId);
  const problem = await friendly(async () => {
    if (!(kind in VERDICTS)) throw new UserError("Choose a verdict.");
    await db.transaction(async (tx) => {
      await tx.select({ id: cut.id }).from(cut).where(eq(cut.id, cutId)).for("update");
      const [run] = await tx.select().from(reviewRun).where(eq(reviewRun.cutId, cutId)).orderBy(desc(reviewRun.createdAt)).limit(1);
      if (!run || run.id !== runId || !["done", "partial"].includes(run.status)) {
        throw new UserError("There is a newer review of this cut. Reload the page.");
      }
      const found = await tx.select().from(finding).where(eq(finding.reviewRunId, runId));
      if (kind === "cleared_by_review") {
        if (run.status !== "done") throw new UserError("Some checks could not run, so this cut cannot be cleared yet. Review it again.");
        if (found.some((f) => f.state === "accepted")) throw new UserError("You have asked for changes on this cut. Undo those first, or request changes.");
        const undecided = found.find((f) => f.severity === "blocker" && f.state === "open");
        if (undecided) throw new UserError(`Decide on "${undecided.title}" first.`);
      }
      if (kind === "changes_requested" && !found.some((f) => f.state === "accepted") && !note.trim()) {
        throw new UserError("Ask for at least one fix, or say in the note what has to change.");
      }
      await tx.insert(cutVerdict).values({ cutId, reviewRunId: runId, userId: user.id, kind, note: note.trim().slice(0, 1000) || null });
      await audit(tx, user, `verdict.${kind}`, "cut", cutId, { run: runId });
    });
  });
  if (problem) return problem;
  revalidatePath(`/cuts/${cutId}`);
  redirect(`/cuts/${cutId}`);
}

const channel = z.enum(["slack", "sheet", "gmail", "linear"]);
const sendShape = z.object({
  verdictId: z.string().refine(isId),
  channel,
  target: z.string().trim().min(1, "Say where it should go.").max(300),
  payload: z.record(z.string(), z.unknown()),
});

export async function send(cutId: string, input: z.input<typeof sendShape>): Promise<FormState> {
  const user = await requireUser();
  await teamCut(user, cutId);
  const parsed = sendShape.safeParse(input);
  if (!parsed.success) return { error: parsed.error.issues[0]?.message ?? "Check the message." };
  const d = parsed.data;
  if (d.channel === "gmail" && !z.email().safeParse(d.target).success) return { error: "The creator needs an email address." };
  return friendly(async () => {
    await db.transaction(async (tx) => {
      const [verdict] = await tx.select().from(cutVerdict).where(and(eq(cutVerdict.id, d.verdictId), eq(cutVerdict.cutId, cutId)));
      if (!verdict) throw new UserError("Give a verdict first.");
      const [existing] = await tx
        .select()
        .from(delivery)
        .where(and(eq(delivery.verdictId, d.verdictId), eq(delivery.channel, d.channel)))
        .for("update");
      // One message per verdict and channel. Only one that failed can be tried again.
      if (existing && existing.status !== "failed") throw new UserError("This has already been sent for this verdict.");
      const values = { target: d.target, payload: d.payload, status: "queued", error: null, createdBy: user.id, finishedAt: null };
      const [row] = existing
        ? await tx.update(delivery).set(values).where(eq(delivery.id, existing.id)).returning({ id: delivery.id })
        : await tx.insert(delivery).values({ cutId, verdictId: d.verdictId, channel: d.channel, ...values }).returning({ id: delivery.id });
      await tx.insert(job).values({ kind: "deliver", payload: { delivery_id: row!.id } });
    });
    revalidatePath(`/cuts/${cutId}`);
  });
}

export async function translateMessage(cutId: string, text: string, language: string): Promise<{ text?: string; error?: string }> {
  const user = await requireUser();
  await teamCut(user, cutId);
  if (!text.trim() || text.length > 10_000) return { error: "There is nothing to translate." };
  try {
    await checkDemoLimit(db);
    await audit(db, user, "message.translated", "cut", cutId, { language: language.slice(0, 60) });
    return await workerJson<{ text: string }>("/translate", { method: "POST", body: { text, language: language.slice(0, 60) } });
  } catch (e) {
    return { error: e instanceof Error ? e.message : "The message could not be translated." };
  }
}

export async function deleteVideo(cutId: string) {
  const user = await requireUser(can.manage);
  const { cut: row } = await teamCut(user, cutId);
  if (env.demoMode()) throw new Error("Videos on the public demo are shared, so visitors cannot delete them.");
  await db.insert(job).values({ kind: "delete_video", payload: { cut_id: cutId, reason: `Deleted by ${user.name}`, user_id: user.id } });
  await audit(db, user, "video.delete_requested", "cut", cutId);
  redirect(`/campaigns/${row.campaignId}`);
}
