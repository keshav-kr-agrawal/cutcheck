"use client";
import { useState, useTransition } from "react";
import { send, translateMessage } from "@/lib/actions/cut";
import type { FormState } from "@/lib/form";
import { LANGUAGES } from "@/lib/format";
import { CopyButton } from "./copy";
import { Field, Notice, Refresh } from "./form";

type Channel = "slack" | "sheet" | "gmail" | "linear";
type Sent = { channel: string; status: string; error: string | null; target: string };
const DONE: Record<Channel, string> = {
  slack: "Posted to Slack.",
  sheet: "Row added to the sheet.",
  gmail: "Draft is in Gmail. Read it and send it from there.",
  linear: "Issue created in Linear.",
};

export function Handoff({ cutId, verdictId, message, email, language, slack, sheet, linear, sent }: {
  cutId: string;
  verdictId: string;
  message: { subject: string; body: string };
  email: string | null;
  language: string;
  slack: { text: string; channel: string | null };
  sheet: { row: (string | number)[]; id: string | null; tab: string | null };
  linear: { title: string; body: string; team: string } | null;
  sent: Sent[];
}) {
  const [subject, setSubject] = useState(message.subject);
  const [body, setBody] = useState(message.body);
  const [to, setTo] = useState(email ?? "");
  const [channel, setChannel] = useState(slack.channel ?? "");
  const [lang, setLang] = useState(language);
  const [state, setState] = useState<FormState>(null);
  const [busy, start] = useTransition();
  const status = (c: Channel) => sent.find((s) => s.channel === c);
  const active = sent.some((s) => s.status === "queued" || s.status === "sending");
  const go = (c: Channel, target: string, payload: Record<string, unknown>) => start(async () => setState(await send(cutId, { verdictId, channel: c, target, payload })));

  const button = (c: Channel, label: string, ready: boolean, run: () => void) => {
    const s = status(c);
    if (s && s.status !== "failed") return <p className="text-sm text-clear" role="status">{s.status === "queued" || s.status === "sending" ? "On its way." : DONE[c]}</p>;
    return (
      <div>
        <button type="button" className="btn" disabled={busy || !ready} onClick={run}>{s ? "Try again" : label}</button>
        {s?.error && <p role="alert" className="mt-1.5 text-sm text-stop">{s.error}</p>}
      </div>
    );
  };

  return (
    <section className="panel mt-6 p-5" aria-label="Send it on">
      {active && <Refresh />}
      <h2>Send it on</h2>
      <h3 className="mt-4">To the creator</h3>
      <div className="mt-2 space-y-3">
        <Field label="Subject">{(id) => <input id={id} className="input" value={subject} onChange={(e) => setSubject(e.target.value)} />}</Field>
        <Field label="Message">{(id) => <textarea id={id} className="input" rows={Math.min(18, body.split("\n").length + 3)} value={body} onChange={(e) => setBody(e.target.value)} />}</Field>
        <div className="flex flex-wrap items-end gap-2">
          <label>
            <span className="label">Language</span>
            <select className="input w-auto" value={lang} onChange={(e) => setLang(e.target.value)}>
              {Object.entries(LANGUAGES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
          </label>
          <button
            type="button" className="btn" disabled={busy || lang === "en"}
            onClick={() => start(async () => {
              const answer = await translateMessage(cutId, body, LANGUAGES[lang as keyof typeof LANGUAGES] ?? "English");
              if (answer.text) setBody(answer.text);
              setState(answer.error ? { error: answer.error } : { ok: "Translated by the model. Read it before you send it." });
            })}
          >
            {busy ? "One moment" : "Translate"}
          </button>
          {body !== message.body && <button type="button" className="btn btn-quiet" onClick={() => setBody(message.body)}>Back to the original</button>}
        </div>
        <Field label="Creator's email">{(id) => <input id={id} type="email" className="input" value={to} onChange={(e) => setTo(e.target.value)} />}</Field>
        <div className="flex flex-wrap items-start gap-2">
          {button("gmail", "Draft in Gmail", Boolean(to), () => go("gmail", to, { subject, body }))}
          <CopyButton text={body}>Copy the message</CopyButton>
          <a className="btn" href={`https://wa.me/?text=${encodeURIComponent(body)}`} target="_blank" rel="noreferrer">Open in WhatsApp</a>
        </div>
      </div>

      <h3 className="mt-6">To the team</h3>
      <div className="mt-2 grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Field label="Slack channel">{(id) => <input id={id} className="input" placeholder="campaign-acme" value={channel} onChange={(e) => setChannel(e.target.value.replace(/^#/, ""))} />}</Field>
          {button("slack", "Post the verdict", Boolean(channel), () => go("slack", channel, { text: slack.text }))}
        </div>
        <div className="space-y-2">
          <p className="label">Campaign sheet</p>
          {sheet.id ? button("sheet", "Add a row", true, () => go("sheet", sheet.id!, { range: `${sheet.tab || "Sheet1"}!A1`, row: sheet.row })) : <p className="hint">An admin can choose the sheet in Settings.</p>}
        </div>
        {linear && (
          <div className="space-y-2">
            <p className="label">Linear</p>
            {button("linear", "Create an issue", true, () => go("linear", linear.team, { title: linear.title, body: linear.body }))}
          </div>
        )}
      </div>
      <div className="mt-3"><Notice state={state} /></div>
    </section>
  );
}
