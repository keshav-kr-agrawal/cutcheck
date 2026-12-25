"use client";
import { useState, useTransition } from "react";
import { giveVerdict } from "@/lib/actions/cut";
import type { FormState } from "@/lib/form";
import { Notice } from "./form";

type Kind = "cleared_by_review" | "changes_requested" | "needs_legal";

export function VerdictPanel({ cutId, runId, blockedBy, asked, undecided }: { cutId: string; runId: string; blockedBy: string | null; asked: number; undecided: number }) {
  const [note, setNote] = useState("");
  const [state, setState] = useState<FormState>(null);
  const [busy, start] = useTransition();
  const give = (kind: Kind) => start(async () => setState(await giveVerdict(cutId, runId, kind, note)));
  return (
    <section className="panel p-5" aria-label="Your verdict">
      <h2>Your verdict</h2>
      <p className="hint mt-0.5">{asked ? `You have asked for ${asked} ${asked === 1 ? "fix" : "fixes"}.` : "Cutcheck is a first pass. You decide."}{asked > 0 && undecided > 0 && ` ${undecided} more ${undecided === 1 ? "finding is" : "findings are"} undecided and will not be in the message.`}</p>
      <label className="label mt-4" htmlFor="verdict-note">Note (optional)</label>
      <textarea id="verdict-note" rows={2} maxLength={1000} className="input" value={note} onChange={(e) => setNote(e.target.value)} />
      <div className="mt-3 flex flex-wrap gap-2">
        <button type="button" className={`btn ${blockedBy ? "" : "btn-main"}`} disabled={busy || Boolean(blockedBy)} aria-describedby={blockedBy ? "why-not" : undefined} onClick={() => give("cleared_by_review")}>Cleared by review</button>
        <button type="button" className={`btn ${blockedBy && asked ? "btn-main" : ""}`} disabled={busy} onClick={() => give("changes_requested")}>Changes requested</button>
        <button type="button" className="btn" disabled={busy} onClick={() => give("needs_legal")}>Needs legal</button>
      </div>
      {blockedBy && <p id="why-not" className="hint mt-2">{blockedBy}</p>}
      <div className="mt-2"><Notice state={state?.error ? state : null} /></div>
    </section>
  );
}
