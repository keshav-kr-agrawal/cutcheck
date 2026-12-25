import "server-only";
import { and, desc, eq, gt, inArray, isNotNull, sql } from "drizzle-orm";
import type { User } from "./auth";
import { audit, db, schema, type Db, type Tx } from "./db";
import { env } from "./env";

const { briefVersion, cut, job, reviewRun } = schema;

export async function confirmedBrief(campaignId: string) {
  const [brief] = await db
    .select()
    .from(briefVersion)
    .where(and(eq(briefVersion.campaignId, campaignId), isNotNull(briefVersion.confirmedAt)))
    .orderBy(desc(briefVersion.version))
    .limit(1);
  return brief ?? null;
}

/** Everything that calls the model. Each one leaves its line in the audit log, which cannot be removed to start over. */
const COSTS = ["review.queued", "brief.started", "message.translated"];

/** On a public demo anyone can call the model, so there is a daily limit on what they can cost. */
export async function checkDemoLimit(tx: Tx | Db) {
  if (!env.demoMode()) return;
  const [count] = await tx
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.auditLog)
    .where(and(inArray(schema.auditLog.action, COSTS), gt(schema.auditLog.createdAt, sql`now() - interval '1 day'`)));
  if (count!.n >= env.demoDailyReviews()) throw new UserError("The demo has reached its limit for today. Please come back tomorrow.");
}

/** An error whose message is meant for the person using the page. */
export class UserError extends Error {}

export async function queueReview(tx: Tx, user: User, cutId: string, start: { kind: "review" } | { kind: "ingest"; uploadKey?: string }) {
  await checkDemoLimit(tx);
  const [target] = await tx.select().from(cut).where(eq(cut.id, cutId)).for("update");
  if (!target) throw new UserError("That cut no longer exists.");
  const [busy] = await tx
    .select({ id: reviewRun.id })
    .from(reviewRun)
    .where(and(eq(reviewRun.cutId, cutId), inArray(reviewRun.status, ["queued", "running"])));
  if (busy) throw new UserError("A review of this cut is already running.");
  const brief = await confirmedBrief(target.campaignId);
  if (!brief) throw new UserError("Confirm the brief first.");
  const [run] = await tx
    .insert(reviewRun)
    .values({
      cutId,
      briefVersionId: brief.id,
      captionSnapshot: target.caption,
      captionRevision: target.captionRevision,
      requestedBy: user.id,
    })
    .returning({ id: reviewRun.id });
  await tx.insert(job).values({
    kind: start.kind === "review" ? "review" : "ingest_cut",
    payload: { run_id: run!.id, cut_id: cutId, ...(start.kind === "ingest" && start.uploadKey ? { upload_key: start.uploadKey } : {}) },
  });
  await audit(tx, user, "review.queued", "cut", cutId, { run: run!.id, brief: brief.version });
  return run!.id;
}
