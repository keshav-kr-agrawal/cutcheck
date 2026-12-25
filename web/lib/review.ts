import "server-only";
import { and, asc, desc, eq, inArray, isNotNull } from "drizzle-orm";
import type { CheckOutcome } from "@/db/schema";
import type { teamCut } from "./access";
import { latestByCut, stateOf } from "./campaign-state";
import { db, schema } from "./db";
import { env } from "./env";
import { readUrl } from "./storage";

const { appUser, briefRule, briefVersion, cut, cutVerdict, delivery, finding, findingDecision, frameSample, reviewRun, ruleRegistryEntry, transcriptSegment } = schema;

export type LabelRun = { start_s: number; end_s: number; length_s: number; at_least_s: number; at_most_s: number; text: string };
export type Observations = {
  frames?: number;
  refinedFrames?: number;
  labelRuns?: LabelRun[];
  text?: { kind: string; text: string; runs: [number, number][] }[];
  live?: { url: string; status: string; selling: string | null; list: string | null; fetchedAt: string; note: string } | null;
  contract?: { missing_ids: string[]; unknown_ids: string[] };
  unavailable?: Record<string, string>;
};
export type FindingView = {
  id: string;
  key: string;
  severity: "blocker" | "fix" | "note";
  checkType: "deterministic" | "judgment";
  title: string;
  observation: string;
  why: string;
  fix: string;
  startS: number | null;
  endS: number | null;
  textSource: string | null;
  textStart: number | null;
  textEnd: number | null;
  confidence: number | null;
  computation: Record<string, unknown> | null;
  evidence: { url: string | null; ts: number; label: string; box?: number[]; text?: string }[];
  change: string;
  state: "open" | "accepted" | "overridden" | "not_applicable";
  decision: { by: string; at: Date; reason: string | null; carried: boolean } | null;
  rule: { title: string; body: string; version: number | null; basis: string; sourceUrl: string | null; quote: string | null; checkedOn: string | null } | null;
};

const ORDER = { blocker: 0, fix: 1, note: 2 };

/** Everything the review screen, the brand view and the legal queue show about one cut. */
export async function loadReview(row: Awaited<ReturnType<typeof teamCut>>, viewerToken?: string) {
  const { cut: theCut, campaign } = row;
  const [versions, latest, runs] = await Promise.all([
    db
      .select({ id: cut.id, version: cut.version, submittedAt: cut.submittedAt })
      .from(cut)
      .where(and(eq(cut.campaignId, campaign.id), eq(cut.creatorId, theCut.creatorId)))
      .orderBy(desc(cut.version)),
    latestByCut([theCut.id]),
    db.select().from(reviewRun).where(eq(reviewRun.cutId, theCut.id)).orderBy(desc(reviewRun.createdAt)),
  ]);
  const last = latest.get(theCut.id);
  // While a new review runs, the last finished one stays on screen.
  const run = runs.find((r) => r.status === "done" || r.status === "partial") ?? null;
  const pending = runs[0] && runs[0].id !== run?.id ? runs[0] : null;

  const [brief] = run ? await db.select().from(briefVersion).where(eq(briefVersion.id, run.briefVersionId)) : [];
  const [currentBrief] = await db
    .select({ id: briefVersion.id, version: briefVersion.version })
    .from(briefVersion)
    .where(and(eq(briefVersion.campaignId, campaign.id), isNotNull(briefVersion.confirmedAt)))
    .orderBy(desc(briefVersion.version))
    .limit(1);

  const [found, frames, segments, briefRules, verdicts, before] = await Promise.all([
    run
      ? db
          .select({ f: finding, r: ruleRegistryEntry, b: briefRule })
          .from(finding)
          .leftJoin(ruleRegistryEntry, eq(ruleRegistryEntry.id, finding.ruleEntryId))
          .leftJoin(briefRule, eq(briefRule.id, finding.briefRuleId))
          .where(eq(finding.reviewRunId, run.id))
      : [],
    db.select().from(frameSample).where(eq(frameSample.cutId, theCut.id)).orderBy(asc(frameSample.ts)),
    db.select().from(transcriptSegment).where(eq(transcriptSegment.cutId, theCut.id)).orderBy(asc(transcriptSegment.idx)),
    run ? db.select().from(briefRule).where(eq(briefRule.briefVersionId, run.briefVersionId)).orderBy(briefRule.createdAt, briefRule.ruleKey) : [],
    db
      .select({ v: cutVerdict, by: appUser.name })
      .from(cutVerdict)
      .innerJoin(appUser, eq(appUser.id, cutVerdict.userId))
      .where(eq(cutVerdict.cutId, theCut.id))
      .orderBy(desc(cutVerdict.createdAt)),
    run?.previousRunId
      ? db.select({ version: cut.version, id: cut.id }).from(reviewRun).innerJoin(cut, eq(cut.id, reviewRun.cutId)).where(eq(reviewRun.id, run.previousRunId))
      : [],
  ]);
  const ids = found.map((x) => x.f.id);
  const decisions = ids.length
    ? await db
        .selectDistinctOn([findingDecision.findingId], { d: findingDecision, by: appUser.name })
        .from(findingDecision)
        .innerJoin(appUser, eq(appUser.id, findingDecision.userId))
        .where(inArray(findingDecision.findingId, ids))
        .orderBy(findingDecision.findingId, desc(findingDecision.createdAt))
    : [];
  const sent = verdicts[0] ? await db.select().from(delivery).where(eq(delivery.verdictId, verdicts[0].v.id)) : [];

  const urls = new Map(await Promise.all(frames.map(async (f) => [f.id, await readUrl(f.storageKey, viewerToken)] as const)));
  const findings: FindingView[] = found
    .map(({ f, r, b }) => {
      const d = decisions.find((x) => x.d.findingId === f.id);
      return {
        id: f.id, key: f.ruleKey, severity: f.severity, checkType: f.checkType, title: f.title, observation: f.observation, why: f.why,
        fix: f.fix, startS: f.startS, endS: f.endS, textSource: f.textSource, textStart: f.textStart, textEnd: f.textEnd,
        confidence: f.confidence, computation: f.computation, change: f.change, state: f.state,
        evidence: f.evidence.map((e) => ({ url: urls.get(e.frameId) ?? null, ts: e.ts, label: e.label, box: e.box, text: e.text })),
        decision: d ? { by: d.by, at: d.d.createdAt, reason: d.d.reason, carried: Boolean(d.d.carriedFrom) } : null,
        rule: r
          ? { title: r.title, body: r.body, version: r.version, basis: r.basis, sourceUrl: r.sourceUrl, quote: r.sourceQuote, checkedOn: r.sourceCheckedOn }
          : b
            ? { title: b.title, body: "", version: null, basis: "brief", sourceUrl: null, quote: null, checkedOn: null }
            : null,
      };
    })
    .sort(
      (a, b) =>
        ORDER[a.severity] - ORDER[b.severity] ||
        Number(a.checkType === "judgment") - Number(b.checkType === "judgment") ||
        (a.startS ?? -1) - (b.startS ?? -1),
    );

  const diff = (run?.diff ?? {}) as { fixed?: string[]; notRechecked?: string[] };
  const gone = [...(diff.fixed ?? []), ...(diff.notRechecked ?? [])];
  const old = gone.length ? await db.select({ id: finding.id, title: finding.title, state: finding.state }).from(finding).where(inArray(finding.id, gone)) : [];

  return {
    ...row,
    versions,
    run,
    pending,
    state: stateOf(last),
    briefVersion: brief?.version ?? null,
    newerBrief: currentBrief && brief && currentBrief.version > brief.version ? currentBrief.version : null,
    findings,
    checks: (run?.checks ?? []) as CheckOutcome[],
    observations: (run?.observations ?? {}) as Observations,
    segments,
    briefRules,
    verdicts: verdicts.map(({ v, by }) => ({ ...v, by })),
    /** The verdict only counts while it is about the review on screen. */
    verdict: verdicts[0] && verdicts[0].v.reviewRunId === run?.id && !pending ? { ...verdicts[0].v, by: verdicts[0].by } : null,
    sent,
    since: before[0] ?? null,
    fixed: old.filter((f) => diff.fixed?.includes(f.id)).map((f) => f.title),
    notRechecked: old.filter((f) => diff.notRechecked?.includes(f.id)).map((f) => f.title),
    video: theCut.storageKey && !theCut.fileDeletedAt ? await readUrl(theCut.storageKey, viewerToken) : null,
    poster: frames[0] ? urls.get(frames[0].id)! : null,
    recordUrl: `/api/record/${theCut.id}${viewerToken ? `?v=${encodeURIComponent(viewerToken)}` : ""}`,
    pageUrl: `${env.appUrl}/cuts/${theCut.id}`,
  };
}
export type Review = Awaited<ReturnType<typeof loadReview>>;
