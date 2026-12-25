import type { Metadata } from "next";
import { eq } from "drizzle-orm";
import Link from "next/link";
import { AllChecks, BriefChecklist, CaptionText, playerProps, RunFacts, SinceLast, Transcript } from "@/components/cut-parts";
import { ActionForm, Refresh } from "@/components/form";
import { Handoff } from "@/components/handoff";
import { ReviewScreen } from "@/components/review-screen";
import { Tag } from "@/components/ui";
import { VerdictPanel } from "@/components/verdict-panel";
import { teamCut } from "@/lib/access";
import { env } from "@/lib/env";
import { deleteVideo, removeFailedCut, reviewAgain } from "@/lib/actions/cut";
import { can, requireUser } from "@/lib/auth";
import { db, schema } from "@/lib/db";
import { VERDICTS, when } from "@/lib/format";
import { creatorMessage, place, sheetRow, slackMessage, toFix } from "@/lib/message";
import { loadReview } from "@/lib/review";
import { standing } from "@/lib/verdict";

type Props = { params: Promise<{ id: string }>; searchParams: Promise<{ reopen?: string }> };

export async function generateMetadata({ params }: Pick<Props, "params">): Promise<Metadata> {
  const { cut, creator } = await teamCut(await requireUser(), (await params).id);
  return { title: `${creator.name}, version ${cut.version}` };
}

const TONE = { stop: "bg-stop-wash", look: "bg-look-wash", clear: "bg-clear-wash", waiting: "bg-surface" };

export default async function Cut({ params, searchParams }: Props) {
  const user = await requireUser();
  const r = await loadReview(await teamCut(user, (await params).id));
  const { cut, campaign, creator, brand, run, pending } = r;
  // A new verdict is added to the record. The one before it stays there.
  const verdict = (await searchParams).reopen === "1" ? null : r.verdict;
  const working = pending && (pending.status === "queued" || pending.status === "running");
  const failed = pending?.status === "failed" ? pending : null;
  const [team] = await db.select().from(schema.team).where(eq(schema.team.id, user.teamId));
  const stand = run ? standing(r.findings, r.checks, run.status) : null;
  const live = Boolean(run) && !working;
  const captionChanged = run && run.captionRevision !== cut.captionRevision && !working;
  const blockedBy = !stand || stand.canClear
    ? null
    : run!.status !== "done"
      ? "Some checks could not run, so this cannot be cleared yet. Review it again."
      : r.findings.some((f) => f.state === "accepted")
        ? "You have asked for fixes, so this version cannot be cleared."
        : "Decide on every blocker before you clear it.";
  const undecided = r.findings.filter((f) => f.state === "open" && f.severity !== "note").length;
  const about = verdict && {
    creator: creator.name, campaign: campaign.name, brand: brand.name, version: cut.version, reviewer: verdict.by, verdict: verdict.kind, note: verdict.note, url: r.pageUrl,
  };

  return (
    <main className="mx-auto w-full max-w-[96rem] px-5 pt-5 pb-20">
      {working && <Refresh />}
      <header className="mb-5 flex flex-wrap items-start justify-between gap-x-8 gap-y-3">
        <div>
          <p className="text-soft"><Link href={`/campaigns/${campaign.id}`} className="link">{campaign.name}</Link>, {brand.name}</p>
          <h1 className="mt-0.5">{creator.name}, version {cut.version}</h1>
          <p className="hint mt-1 break-all">{cut.fileName}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {r.versions.length > 1 && (
            <nav aria-label="Versions" className="flex gap-1">
              {[...r.versions].reverse().map((v) => (
                <Link key={v.id} href={`/cuts/${v.id}`} aria-current={v.id === cut.id ? "page" : undefined} className={`btn ${v.id === cut.id ? "btn-main" : ""}`}>v{v.version}</Link>
              ))}
            </nav>
          )}
          {run && <a className="btn" href={r.recordUrl} target="_blank" rel="noreferrer">Record (PDF)</a>}
        </div>
      </header>

      {working && (
        <div role="status" className="panel mb-5 flex items-center gap-3 px-5 py-4">
          <span aria-hidden="true" className="size-2.5 animate-pulse rounded-full bg-link" />
          <p><strong>{pending.status === "queued" ? "In the queue" : "Reviewing"}.</strong> {pending.step ?? (cut.storageKey ? "" : "Taking the file in.")}</p>
        </div>
      )}
      {failed && (
        <div role="alert" className="mb-5 rounded-lg bg-stop-wash px-5 py-4">
          <p><strong>This cut could not be reviewed.</strong> {failed.error}</p>
          <div className="mt-3 flex gap-2">
            {cut.storageKey ? (
              <ActionForm action={reviewAgain.bind(null, cut.id)} submit="Try again" quiet className="" />
            ) : (
              <form action={removeFailedCut.bind(null, cut.id)}><button className="btn">Remove it and start over</button></form>
            )}
          </div>
        </div>
      )}
      {stand && live && !failed && (
        <div className={`mb-5 rounded-lg px-5 py-4 ${verdict ? "bg-surface outline-1 outline-line" : TONE[stand.tone]}`}>
          {verdict ? (
            <p className="text-lg">
              <strong>{VERDICTS[verdict.kind]}</strong> by {verdict.by}, {when(verdict.createdAt)}.{verdict.note && <span className="text-soft"> “{verdict.note}”</span>}{" "}
              <Link href="?reopen=1" className="link text-base">Change the verdict</Link>
            </p>
          ) : (
            <p className="text-lg"><strong>{stand.headline}</strong> {stand.detail}</p>
          )}
        </div>
      )}
      {r.newerBrief && live && (
        <div className="mb-5 flex flex-wrap items-center gap-3 rounded-lg bg-look-wash px-5 py-3">
          <p className="min-w-60 flex-1">These findings were made against brief version {r.briefVersion}. The brief is now version {r.newerBrief}.</p>
          {r.video && <ActionForm action={reviewAgain.bind(null, cut.id)} submit="Review against the new brief" quiet className="" />}
        </div>
      )}

      {run ? (
        <ReviewScreen
          {...playerProps(r)}
          rights={{ decide: live && (!verdict || (verdict.kind === "needs_legal" && can.rule(user))), exclude: can.manage(user) || can.rule(user), rule: live && can.rule(user) }}
          empty="Nothing was found that breaks a rule or the brief. Watch the cut once before you clear it."
          top={<SinceLast r={r} />}
          side={<BriefChecklist r={r} />}
          under={
            <div>
              {live && !verdict && <VerdictPanel cutId={cut.id} runId={run.id} blockedBy={blockedBy} asked={toFix(r.findings).length} undecided={undecided} />}
              {about && verdict.kind === "needs_legal" && can.rule(user) && (
                <div className="mb-6"><VerdictPanel cutId={cut.id} runId={run.id} blockedBy={blockedBy} asked={toFix(r.findings).length} undecided={undecided} /></div>
              )}
              {about && (
                <Handoff
                  key={verdict.id}
                  cutId={cut.id} verdictId={verdict.id} email={creator.email} language={creator.language}
                  message={creatorMessage(about, r.findings)}
                  slack={{ text: slackMessage(about, r.findings), channel: team!.slackChannel }}
                  sheet={{ row: sheetRow(about, r.findings, verdict.createdAt), id: team!.sheetId, tab: team!.sheetTab }}
                  linear={
                    team!.linearTeamId && verdict.kind === "changes_requested"
                      ? { team: team!.linearTeamId, title: `${creator.name}: changes to version ${cut.version} (${campaign.name})`, body: `${toFix(r.findings).map((f) => `- ${place(f)}: ${f.fix}`).join("\n")}\n\n${r.pageUrl}` }
                      : null
                  }
                  sent={r.sent.map((s) => ({ channel: s.channel, status: s.status, error: s.error, target: s.target }))}
                />
              )}

              <div className="mt-6 space-y-4">
                <section className="panel p-4">
                  <h2>Caption{captionChanged && <span className="ml-2"><Tag tone="look">Changed since this review</Tag></span>}</h2>
                  <div className="mt-2"><CaptionText r={r} /></div>
                  {r.video && !working && (
                    <details className="mt-3">
                      <summary className="text-sm font-medium">The creator sent a new caption</summary>
                      <ActionForm action={reviewAgain.bind(null, cut.id)} submit="Save and review again" className="mt-3 space-y-3">
                        <textarea name="caption" aria-label="New caption" rows={6} className="input" defaultValue={cut.caption} />
                      </ActionForm>
                    </details>
                  )}
                </section>
                <section className="panel p-4"><h2 className="mb-2">What is said</h2><Transcript r={r} /></section>
                <AllChecks r={r} />
                {r.verdicts.length > 1 && (
                  <section className="panel p-4">
                    <h2>Earlier verdicts</h2>
                    <ul className="mt-2 space-y-1">{r.verdicts.filter((v) => v.id !== verdict?.id).map((v) => <li key={v.id}>{VERDICTS[v.kind]} by {v.by}, {when(v.createdAt)}{v.note && ` “${v.note}”`}</li>)}</ul>
                  </section>
                )}
                <RunFacts r={r} />
                {can.manage(user) && r.video && !working && !env.demoMode() && (
                  <details>
                    <summary className="text-sm text-soft">Delete the video now</summary>
                    <p className="mt-2">This removes the file, its frames and the transcript for good. The findings, decisions and record stay. It would be deleted by itself {brand.retentionDays} days after it came in.</p>
                    <form action={deleteVideo.bind(null, cut.id)} className="mt-3"><button className="btn btn-stop">Delete the video for good</button></form>
                  </details>
                )}
              </div>
            </div>
          }
        />
      ) : (
        !failed && <p className="text-soft">The findings appear here as soon as the review is done.</p>
      )}
    </main>
  );
}
