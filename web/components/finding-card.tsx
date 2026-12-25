"use client";
import { useState, useTransition } from "react";
import { decide, rule } from "@/lib/actions/cut";
import type { FormState } from "@/lib/form";
import { clock, day, secs, when } from "@/lib/format";
import { place } from "@/lib/message";
import type { FindingView } from "@/lib/review";
import { Notice } from "./form";
import { Mark, Tag } from "./ui";

const SEVERITY = { blocker: "Blocker", fix: "Fix", note: "Note" };
const CHANGE: Record<string, string | undefined> = { new: "New", still_there: "Still there", came_back: "Came back" };
const DECIDED = { accepted: "Asked for this fix", overridden: "Overridden", not_applicable: "Switched off for this campaign", open: "" };
const BASIS: Record<string, string> = {
  source_text: "The rule says this in these words.",
  interpretation: "This is Cutcheck's reading of the source, not a number the source gives.",
  product: "This is a Cutcheck check, not a regulator's rule.",
  team: "Your team changed this rule.",
};

type Rights = { decide: boolean; exclude: boolean; rule: boolean };

/** How a measured finding was worked out, so nobody has to take it on trust. */
function Working({ c }: { c: Record<string, unknown> }) {
  const n = (k: string) => (typeof c[k] === "number" ? (c[k] as number) : null);
  const s = (k: string) => (typeof c[k] === "string" ? (c[k] as string) : null);
  const list = (k: string) => (Array.isArray(c[k]) ? (c[k] as unknown[]).filter((x): x is string => typeof x === "string") : []);
  const pairs: [string, React.ReactNode][] = [];
  if (n("required_s") !== null) {
    pairs.push(["Needed", s("formula") === "fixed minimum" ? secs(n("required_s")!) : `${s("formula")} = ${secs(n("required_s")!)}`]);
    if (n("visible_s") !== null) {
      const exact = secs(n("at_least_s") ?? 0) === secs(n("at_most_s") ?? 0);
      pairs.push(["Seen", `${secs(n("visible_s")!)}${exact ? "" : `, somewhere between ${secs(n("at_least_s")!)} and ${secs(n("at_most_s")!)}`}`]);
    }
    if (n("frames_sampled") !== null) pairs.push(["Measured from", `${n("frames_sampled")} frames`]);
  }
  if (s("on_screen")) pairs.push(["On screen", s("on_screen")]);
  if (s("in_caption")) pairs.push(["In the caption", s("in_caption")]);
  if (s("brief")) pairs.push(["In the brief", s("brief")]);
  if (s("live")) {
    pairs.push(["On the product page", s("live")]);
    if (s("fetched_at")) pairs.push(["Page read", when(s("fetched_at")!)]);
    if (s("url")) pairs.push(["Page", <a key="u" className="link break-all" href={s("url")!} target="_blank" rel="noreferrer">{s("url")}</a>]);
  }
  if (n("line") !== null) pairs.push(["Label is", `on line ${n("line")}, ending at character ${n("ends_at_character")}`], ["Allowed", `the first ${n("max_line")} lines and ${n("max_chars")} characters`]);
  if (list("permitted").length) pairs.push(["Permitted labels", list("permitted").join(", ")]);
  if (!pairs.length) return null;
  return (
    <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 rounded-md bg-ground px-3 py-2.5 text-sm">
      {pairs.map(([k, v]) => <div key={k} className="contents"><dt className="text-soft">{k}</dt><dd>{v}</dd></div>)}
    </dl>
  );
}

export function FindingCard({ finding: f, selected, onSelect, onSeek, rights }: {
  finding: FindingView;
  selected?: boolean;
  onSelect?: () => void;
  onSeek?: (t: number) => void;
  rights: Rights;
}) {
  const [asking, setAsking] = useState<"overridden" | "not_applicable" | null>(null);
  const [reason, setReason] = useState("");
  const [state, setState] = useState<FormState>(null);
  const [busy, start] = useTransition();
  const measured = f.checkType === "deterministic";
  const settled = f.state === "overridden" || f.state === "not_applicable";
  const links = Array.isArray(f.computation?.links) ? (f.computation.links as { url: string; title?: string }[]) : [];

  const act = (action: Parameters<typeof decide>[1], why = "") =>
    start(async () => {
      const answer = await decide(f.id, action, why);
      setState(answer);
      if (!answer?.error) {
        setAsking(null);
        setReason("");
      }
    });

  return (
    <article id={`f-${f.id}`} className={`panel scroll-mt-4 p-4 ${selected ? "border-ink outline-1 outline-ink" : ""}`} onClick={onSelect}>
      <div className={settled ? "opacity-60" : ""}>
        <header className="flex items-start gap-2.5">
          <Mark severity={f.severity} measured={measured} className="mt-[0.4rem]" />
          <div className="min-w-0 flex-1">
            <h3 className="text-[1.0625rem] leading-snug">{f.title}</h3>
            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-soft">
              {f.startS !== null && onSeek ? (
                <button type="button" className="font-mono text-link hover:underline" onClick={(e) => { e.stopPropagation(); onSelect?.(); onSeek(f.evidence[0]?.ts ?? f.startS!); }}>{place(f)}</button>
              ) : (
                <span className={f.startS !== null ? "font-mono" : ""}>{place(f)}</span>
              )}
              <span>{SEVERITY[f.severity]}</span>
              <span>{measured ? "Measured" : `Judgment${f.confidence !== null ? `, ${Math.round(f.confidence * 100)}% sure` : ""}`}</span>
              {CHANGE[f.change] && <Tag tone={f.change === "still_there" ? "plain" : "look"}>{CHANGE[f.change]}</Tag>}
            </div>
          </div>
        </header>
        <p className="mt-3">{f.observation}</p>
        {f.evidence.some((e) => e.url) && (
          <ul className="mt-3 flex gap-2 overflow-x-auto pb-1">
            {f.evidence.filter((e) => e.url).slice(0, 6).map((e) => (
              <li key={e.label} className="shrink-0">
                <button type="button" disabled={!onSeek} onClick={(x) => { x.stopPropagation(); onSelect?.(); onSeek?.(e.ts); }} className="group block text-left">
                  {/* eslint-disable-next-line @next/next/no-img-element -- private, short-lived URLs */}
                  <img src={e.url!} alt={`Frame at ${clock(e.ts)}${e.text ? `, showing ${e.text}` : ""}`} loading="lazy" className="h-28 rounded border border-line group-enabled:group-hover:border-ink" />
                  <span className="mt-0.5 block font-mono text-xs text-soft">{clock(e.ts)}</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        {measured && f.computation && <Working c={f.computation} />}
        {links.length > 0 && (
          <p className="mt-3 text-sm">
            Pages that may back this up:{" "}
            {links.map((l, i) => <span key={l.url}>{i > 0 && ", "}<a className="link break-all" href={l.url} target="_blank" rel="noreferrer">{l.title || l.url}</a></span>)}
          </p>
        )}
        <p className="mt-3"><span className="font-semibold">Fix:</span> {f.fix}</p>
        <details className="mt-3 text-sm" onClick={(e) => e.stopPropagation()}>
          <summary className="text-soft hover:text-ink">Why this is here</summary>
          <div className="mt-2 space-y-1.5 text-soft">
            <p>{f.why}</p>
            {f.rule && f.rule.basis !== "brief" && (
              <>
                <p><span className="text-ink">{f.rule.title}</span>, version {f.rule.version}. {f.rule.body}</p>
                {f.rule.quote && <blockquote className="border-l-2 border-line pl-3">“{f.rule.quote}”</blockquote>}
                <p>
                  {BASIS[f.rule.basis]}{" "}
                  {f.rule.sourceUrl && <><a className="link" href={f.rule.sourceUrl} target="_blank" rel="noreferrer">Open the source</a>{f.rule.checkedOn && `, read ${day(f.rule.checkedOn)}`}.</>}
                </p>
              </>
            )}
          </div>
        </details>
      </div>

      {f.decision && f.state !== "open" && (
        <p className="mt-3 text-sm">
          <strong>{DECIDED[f.state]}</strong> by {f.decision.by}, {when(f.decision.at)}.{f.decision.reason && ` “${f.decision.reason}”`}
          {f.decision.carried && " Carried over from the last version, because the same thing was found again."}
        </p>
      )}

      {rights.decide && (
        <div className="mt-4" onClick={(e) => e.stopPropagation()}>
          {asking ? (
            <form onSubmit={(e) => { e.preventDefault(); act(asking, reason); }} className="space-y-2">
              <label className="label" htmlFor={`r-${f.id}`}>{asking === "overridden" ? "Why is this fine?" : "Why does this rule not apply to the campaign?"}</label>
              <input id={`r-${f.id}`} className="input" autoFocus required maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
              <p className="hint">{asking === "overridden" ? "It goes on the record, and stays for later versions while the same thing is found." : "The rule stops running for every cut in this campaign. You can switch it on again."}</p>
              <div className="flex gap-2">
                <button className="btn btn-main" disabled={busy}>{asking === "overridden" ? "Override" : "Switch it off"}</button>
                <button type="button" className="btn btn-quiet" onClick={() => setAsking(null)}>Cancel</button>
              </div>
            </form>
          ) : (
            <div className="flex flex-wrap gap-2">
              {f.state === "open" ? (
                <>
                  <button type="button" className="btn" disabled={busy} onClick={() => act("accepted")}>Ask for this fix</button>
                  <button type="button" className="btn" onClick={() => setAsking("overridden")}>Override</button>
                  {rights.exclude && <button type="button" className="btn btn-quiet" onClick={() => setAsking("not_applicable")}>Not for this campaign</button>}
                </>
              ) : (
                <button type="button" className="btn btn-quiet -ml-2" disabled={busy} onClick={() => act("open")}>Undo</button>
              )}
            </div>
          )}
          <div className="mt-2"><Notice state={state?.error ? state : null} /></div>
        </div>
      )}
      {rights.rule && f.key.startsWith("CLAIM_") && <Ruling finding={f} />}
    </article>
  );
}

/** Legal's own controls: a ruling on wording that becomes a rule for the whole campaign. */
function Ruling({ finding }: { finding: FindingView }) {
  const quoted = finding.observation.match(/[“"](.+?)[”"]/)?.[1] ?? "";
  const [words, setWords] = useState(quoted);
  const [state, setState] = useState<FormState>(null);
  const [busy, start] = useTransition();
  const give = (ruling: "approve" | "ban") => start(async () => setState(await rule(finding.id, ruling, words)));
  if (state?.ok) return <div className="mt-3"><Notice state={state} /></div>;
  if (finding.state !== "open") return null;
  return (
    <div className="mt-4 rounded-md bg-ground p-3" onClick={(e) => e.stopPropagation()}>
      <label className="label" htmlFor={`w-${finding.id}`}>Rule on this wording for the whole campaign</label>
      <input id={`w-${finding.id}`} className="input" value={words} maxLength={500} onChange={(e) => setWords(e.target.value)} />
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <button type="button" className="btn" disabled={busy} onClick={() => give("approve")}>Approve the wording</button>
        <button type="button" className="btn btn-stop" disabled={busy} onClick={() => give("ban")}>Rule it out</button>
        <Notice state={state} />
      </div>
    </div>
  );
}
