import type { Review } from "@/lib/review";
import { clock, plural, secs, when } from "@/lib/format";
import type { PlayerProps } from "./player";

const OUTCOME = {
  passed: { sign: "✓", text: "Passed", style: "text-clear" },
  failed: { sign: "✕", text: "Not met", style: "text-stop" },
  needs_human: { sign: "?", text: "Needs your eye", style: "text-look" },
  not_checked: { sign: "–", text: "Not checked", style: "text-look" },
  not_applicable: { sign: "·", text: "Does not apply", style: "text-soft" },
} as const;

export function playerProps(r: Review): Omit<PlayerProps, "handle" | "selected" | "onSelect"> {
  const timing = r.checks.find((c) => typeof c.computation?.required_s === "number" && c.outcome !== "not_applicable");
  return {
    video: r.video,
    gone: r.cut.fileDeletedAt ? `The video was deleted on ${when(r.cut.fileDeletedAt)}. The findings and decisions are kept.` : null,
    poster: r.poster,
    duration: r.cut.durationS || 1,
    aspect: r.cut.width && r.cut.height ? r.cut.width / r.cut.height : 9 / 16,
    findings: r.findings,
    labelRuns: r.observations.labelRuns ?? [],
    neededS: (timing?.computation?.required_s as number | undefined) ?? null,
    texts: r.observations.text ?? [],
  };
}

function Sign({ outcome }: { outcome: keyof typeof OUTCOME }) {
  const o = OUTCOME[outcome];
  return <span className={`w-4 shrink-0 text-center font-bold ${o.style}`} title={o.text}><span aria-hidden="true">{o.sign}</span><span className="sr-only">{o.text}: </span></span>;
}

/** The brief as a checklist, next to the video the whole time. */
export function BriefChecklist({ r }: { r: Review }) {
  const claims = r.briefRules.filter((b) => b.kind === "claim");
  const rest = r.briefRules.filter((b) => b.kind !== "claim");
  return (
    <section className="panel p-4">
      <h2>Brief{r.briefVersion && <span className="font-normal text-soft">, version {r.briefVersion}</span>}</h2>
      <ul className="mt-3 space-y-2">
        {rest.map((b) => {
          const check = r.checks.find((c) => c.key === b.ruleKey);
          return <li key={b.id} className="flex gap-2"><Sign outcome={check?.outcome ?? "not_checked"} /><span title={check?.note}>{b.title}</span></li>;
        })}
        {!rest.length && <li className="text-soft">The brief has no requirements of its own.</li>}
      </ul>
      {claims.length > 0 && (
        <>
          <h3 className="mt-4 text-sm text-soft">Approved claims</h3>
          <ul className="mt-1.5 space-y-1.5">{claims.map((c) => <li key={c.id}>{c.title}</li>)}</ul>
        </>
      )}
    </section>
  );
}

/** The caption exactly as it will be posted, with the words the findings are about marked. */
export function CaptionText({ r }: { r: Review }) {
  const text = r.run?.captionSnapshot ?? r.cut.caption;
  if (!text) return <p className="text-soft">No caption was given.</p>;
  // Offsets come from Python, which counts characters. JavaScript counts an emoji as two.
  const chars = Array.from(text);
  const spans = r.findings
    .filter((f) => f.textSource === "caption" && f.textStart !== null && f.textEnd !== null)
    .map((f) => ({ start: f.textStart!, end: f.textEnd!, title: f.title }))
    .sort((a, b) => a.start - b.start);
  const out: React.ReactNode[] = [];
  let at = 0;
  for (const s of spans) {
    if (s.start < at) continue;
    out.push(chars.slice(at, s.start).join(""), <mark key={s.start} title={s.title} className="rounded-sm bg-stop-wash text-stop underline decoration-2 underline-offset-2">{chars.slice(s.start, s.end).join("")}</mark>);
    at = s.end;
  }
  out.push(chars.slice(at).join(""));
  return <p className="whitespace-pre-wrap">{out}</p>;
}

export function Transcript({ r }: { r: Review }) {
  if (!r.segments.length) return <p className="text-soft">{r.cut.fileDeletedAt ? "Deleted with the video." : "There is none, so claims made only in speech were not checked."}</p>;
  return (
    <>
    {r.segments.some((s) => s.source === "self_hosted_asr") && <p className="hint mb-2">Cutcheck wrote this down from the sound. It can contain mistakes.</p>}
    <ul className="space-y-1.5">
      {r.segments.map((s) => (
        <li key={s.id} className="flex gap-3">{s.startS !== null && <span className="shrink-0 pt-px font-mono text-sm text-soft">{clock(s.startS)}</span>}<span>{s.text}</span></li>
      ))}
    </ul>
    </>
  );
}

export function AllChecks({ r }: { r: Review }) {
  const shown = r.checks.filter((c) => c.outcome !== "not_applicable");
  const off = r.checks.filter((c) => c.outcome === "not_applicable");
  const passed = shown.filter((c) => c.outcome === "passed").length;
  const missed = shown.filter((c) => c.outcome === "not_checked").length;
  return (
    <details className="panel p-4">
      <summary className="font-medium">{passed} of {plural(shown.length, "check")} passed{missed > 0 && <span className="text-look">, {missed} could not run</span>}</summary>
      <ul className="mt-3 space-y-2.5">
        {[...shown].sort((a, b) => Number(a.outcome === "passed") - Number(b.outcome === "passed")).map((c) => (
          <li key={c.key} className="flex gap-2"><Sign outcome={c.outcome} /><div className="min-w-0"><div>{c.title}</div><div className="hint">{c.note}</div></div></li>
        ))}
      </ul>
      {off.length > 0 && (
        <details className="mt-3 text-sm">
          <summary className="text-soft">{plural(off.length, "rule")} did not apply</summary>
          <ul className="mt-2 space-y-1.5 text-soft">{off.map((c) => <li key={c.key}>{c.title}. {c.note}</li>)}</ul>
        </details>
      )}
    </details>
  );
}

export function SinceLast({ r }: { r: Review }) {
  if (!r.since || (!r.fixed.length && !r.notRechecked.length && r.findings.every((f) => f.change === "first"))) return null;
  const n = (change: string) => r.findings.filter((f) => f.change === change).length;
  const from = r.since.id === r.cut.id ? "the last review" : `version ${r.since.version}`;
  const parts = [
    r.fixed.length && `${r.fixed.length} fixed`,
    n("still_there") && `${n("still_there")} still there`,
    n("came_back") && `${n("came_back")} came back`,
    n("new") && `${n("new")} new`,
  ].filter(Boolean);
  return (
    <section className="panel mb-6 p-4">
      <h2>Since {from}: <span className="font-normal">{parts.join(", ") || "nothing changed"}</span></h2>
      {r.fixed.length > 0 && <ul className="mt-2 space-y-1">{r.fixed.map((t, i) => <li key={i} className="flex gap-2"><span aria-hidden="true" className="font-bold text-clear">✓</span><span><span className="sr-only">Fixed: </span><s className="text-soft">{t}</s></span></li>)}</ul>}
      {r.notRechecked.length > 0 && <p className="mt-2 text-look">Could not be checked again: {r.notRechecked.join("; ")}.</p>}
      <p className="hint mt-2">Findings are matched by rule and place, so this is approximate.</p>
    </section>
  );
}

export function RunFacts({ r }: { r: Review }) {
  if (!r.run) return null;
  const u = r.run.usage as Record<string, number>;
  const tokens = (u.input_tokens ?? 0) + (u.output_tokens ?? 0);
  const took = r.run.startedAt && r.run.finishedAt ? (r.run.finishedAt.getTime() - r.run.startedAt.getTime()) / 1000 : null;
  return (
    <p className="hint">
      Reviewed {when(r.run.createdAt)}{took !== null && `, in ${secs(took)}`}, from {r.observations.frames ?? 0} frames{r.observations.refinedFrames ? ` (${r.observations.refinedFrames} of them to time the label's edges)` : ""}.
      {r.run.modelId && ` ${r.run.modelId}, ${tokens.toLocaleString("en-GB")} tokens`}{r.run.costUsd !== null && r.run.modelId && `, $${r.run.costUsd.toFixed(3)} at list prices`}.
    </p>
  );
}
