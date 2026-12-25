import "server-only";
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import { db, schema } from "./db";
import { VERDICTS } from "./format";

const { campaignCreator, creator, creatorHandle, cut, cutVerdict, finding, reviewRun } = schema;

export type CutState = {
  kind: "none" | "reviewing" | "failed" | "deciding" | keyof typeof VERDICTS;
  label: string;
  tone: "plain" | "stop" | "look" | "clear";
  /** Who has to act next, which is what a campaign manager wants to know. */
  waitingFor: "creator" | "reviewer" | "legal" | null;
};

export type CampaignRow = {
  creator: typeof creator.$inferSelect;
  handle: string | null;
  dueOn: string | null;
  late: boolean;
  cut: typeof cut.$inferSelect | null;
  state: CutState;
  since: Date | null;
  open: { blocker: number; fix: number };
};

const VERDICT_STATE: Record<keyof typeof VERDICTS, Pick<CutState, "tone" | "waitingFor">> = {
  cleared_by_review: { tone: "clear", waitingFor: null },
  changes_requested: { tone: "stop", waitingFor: "creator" },
  needs_legal: { tone: "look", waitingFor: "legal" },
};

/** The newest run and the verdict on it, for each of these cuts. A verdict on an older run no longer counts. */
export async function latestByCut(cutIds: string[]) {
  if (!cutIds.length) return new Map<string, { run: typeof reviewRun.$inferSelect; verdict: typeof cutVerdict.$inferSelect | null }>();
  const runs = await db
    .selectDistinctOn([reviewRun.cutId])
    .from(reviewRun)
    .where(inArray(reviewRun.cutId, cutIds))
    .orderBy(reviewRun.cutId, desc(reviewRun.createdAt));
  const verdicts = runs.length
    ? await db
        .selectDistinctOn([cutVerdict.reviewRunId])
        .from(cutVerdict)
        .where(inArray(cutVerdict.reviewRunId, runs.map((r) => r.id)))
        .orderBy(cutVerdict.reviewRunId, desc(cutVerdict.createdAt))
    : [];
  return new Map(runs.map((run) => [run.cutId, { run, verdict: verdicts.find((v) => v.reviewRunId === run.id) ?? null }]));
}

export async function campaignRows(campaignId: string): Promise<CampaignRow[]> {
  const people = await db
    .select({ creator, dueOn: campaignCreator.dueOn, handle: sql<string | null>`min(${creatorHandle.handle})` })
    .from(campaignCreator)
    .innerJoin(creator, eq(creator.id, campaignCreator.creatorId))
    .leftJoin(creatorHandle, eq(creatorHandle.creatorId, creator.id))
    .where(eq(campaignCreator.campaignId, campaignId))
    .groupBy(creator.id, campaignCreator.dueOn)
    .orderBy(creator.name);
  const cuts = await db
    .selectDistinctOn([cut.creatorId])
    .from(cut)
    .where(eq(cut.campaignId, campaignId))
    .orderBy(cut.creatorId, desc(cut.version));
  const latest = await latestByCut(cuts.map((c) => c.id));
  const runIds = [...latest.values()].map((l) => l.run.id);
  const counts = runIds.length
    ? await db
        .select({ runId: finding.reviewRunId, severity: finding.severity, n: sql<number>`count(*)::int` })
        .from(finding)
        .where(and(inArray(finding.reviewRunId, runIds), eq(finding.state, "open")))
        .groupBy(finding.reviewRunId, finding.severity)
    : [];
  const today = new Date().toISOString().slice(0, 10);
  return people.map(({ creator: who, dueOn, handle }) => {
    const theirs = cuts.find((c) => c.creatorId === who.id) ?? null;
    const last = theirs ? latest.get(theirs.id) : undefined;
    const n = (severity: string) => counts.find((c) => c.runId === last?.run.id && c.severity === severity)?.n ?? 0;
    const open = { blocker: n("blocker"), fix: n("fix") };
    const state = stateOf(last);
    return {
      creator: who, handle, dueOn, cut: theirs, state, open,
      late: Boolean(dueOn && dueOn < today && state.kind !== "cleared_by_review"),
      since: last ? (last.verdict?.createdAt ?? last.run.finishedAt ?? last.run.createdAt) : null,
    };
  });
}

export function stateOf(last?: { run: typeof reviewRun.$inferSelect; verdict: typeof cutVerdict.$inferSelect | null }): CutState {
  if (!last) return { kind: "none", label: "No cut yet", tone: "plain", waitingFor: "creator" };
  const { run, verdict } = last;
  if (run.status === "queued" || run.status === "running") return { kind: "reviewing", label: run.step ?? "In the queue", tone: "plain", waitingFor: null };
  if (run.status === "failed") return { kind: "failed", label: "Could not be reviewed", tone: "stop", waitingFor: "reviewer" };
  if (!verdict) return { kind: "deciding", label: "Ready to decide", tone: "look", waitingFor: "reviewer" };
  return { kind: verdict.kind, label: VERDICTS[verdict.kind], ...VERDICT_STATE[verdict.kind] };
}
