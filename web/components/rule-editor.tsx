"use client";
import { useState, useTransition } from "react";
import { saveRule } from "@/lib/actions/admin";
import type { FormState } from "@/lib/form";
import { Field, Notice } from "./form";

type Rule = { id: string; title: string; body: string; severity: string; enabled: boolean; params: Record<string, unknown> };

const NAMES: Record<string, string> = {
  labels: "Permitted labels, one per line",
  not_permitted: "Words that do not count, one per line",
  not_permitted_as_tag: "Hashtags that do not count, one per line",
  aliases: "Also accepted, one per line, as: words = label",
  translations: "Labels in other languages, one per line, as: words = label",
  max_line: "Label must be within this many caption lines",
  max_chars: "Label must be within this many characters",
  max_tags_before: "Hashtags allowed before the label",
  over_s: "For videos longer than, seconds",
  up_to_s: "Up to, seconds",
  value: "Label must stay for",
  min_height_fraction: "Smallest letter height, as a share of the frame",
  min_contrast: "Lowest contrast ratio",
  min_visible_s: "Shortest time on screen, seconds",
  upfront_s: "Must appear within the first seconds",
  terms: "Words to look for, one per line",
  min_confidence: "How sure the model must be, from 0 to 1",
  tolerance: "Price difference to ignore",
};
const FIXED = new Set(["require", "up_to_inclusive", "over_inclusive", "relations"]);

const pairs = (lines: string[]) =>
  lines.map((l) => l.split("=").map((x) => x.trim())).filter((x): x is [string, string] => x.length === 2 && Boolean(x[0] && x[1]));

/** Edits a rule's settings as plain numbers and lists. Saving always makes a new version. */
export function RuleEditor({ rule }: { rule: Rule }) {
  const [draft, setDraft] = useState(rule);
  const [state, setState] = useState<FormState>(null);
  const [busy, start] = useTransition();
  const param = (key: string, value: unknown) => setDraft((d) => ({ ...d, params: { ...d.params, [key]: value } }));
  return (
    <form className="mt-4 space-y-4 border-t border-line pt-4" onSubmit={(e) => { e.preventDefault(); start(async () => setState(await saveRule(rule.id, draft))); }}>
      <Field label="Name">{(id) => <input id={id} className="input" value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />}</Field>
      <Field label="What it says">{(id) => <textarea id={id} rows={3} className="input" value={draft.body} onChange={(e) => setDraft({ ...draft, body: e.target.value })} />}</Field>
      <div className="flex flex-wrap gap-5">
        <Field label="Severity">
          {(id) => (
            <select id={id} className="input" value={draft.severity} onChange={(e) => setDraft({ ...draft, severity: e.target.value })}>
              <option value="blocker">Blocker</option><option value="fix">Fix</option><option value="note">Note</option>
            </select>
          )}
        </Field>
        <label className="flex items-center gap-2 self-end pb-1.5"><input type="checkbox" className="size-4 accent-ink" checked={draft.enabled} onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })} /> Runs on new reviews</label>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        {Object.entries(rule.params).filter(([k]) => !FIXED.has(k)).map(([key, value]) => {
          const fraction = key === "value" && rule.params.require === "fraction";
          const name = (NAMES[key] ?? key.replaceAll("_", " ")) + (key === "value" ? (fraction ? ", as a share of the video" : ", seconds") : "");
          if (typeof value === "number") return <NumberParam key={key} name={name} value={value} onChange={(v) => param(key, v)} />;
          if (Array.isArray(value)) return <ListParam key={key} name={name} value={value as string[]} onChange={(v) => param(key, v)} />;
          if (key === "translations") {
            return (
              <ListParam
                key={key} name={name} value={Object.entries(value as Record<string, string[]>).flatMap(([label, words]) => words.map((w) => `${w} = ${label}`))}
                onChange={(lines) => {
                  const out: Record<string, string[]> = {};
                  for (const [word, label] of pairs(lines)) (out[label] ??= []).push(word);
                  param(key, out);
                }}
              />
            );
          }
          if (value && typeof value === "object") {
            return (
              <ListParam
                key={key} name={name} value={Object.entries(value).map(([a, b]) => `${a} = ${b}`)}
                onChange={(lines) => param(key, Object.fromEntries(pairs(lines)))}
              />
            );
          }
          return null;
        })}
      </div>
      <div className="flex items-center gap-3"><button className="btn btn-main" disabled={busy}>Save as a new version</button><Notice state={state} /></div>
    </form>
  );
}

function NumberParam({ name, value, onChange }: { name: string; value: number; onChange: (v: number) => void }) {
  const [text, setText] = useState(String(Math.round(value * 10_000) / 10_000));
  return (
    <Field label={name}>
      {(id) => <input id={id} className="input" type="number" step="any" min={0} required value={text} onChange={(e) => { setText(e.target.value); onChange(e.target.value === "" ? Number.NaN : Number(e.target.value)); }} />}
    </Field>
  );
}

function ListParam({ name, value, onChange }: { name: string; value: string[]; onChange: (v: string[]) => void }) {
  const [text, setText] = useState(value.join("\n"));
  return (
    <Field label={name}>
      {(id) => (
        <textarea
          id={id} className="input" rows={Math.min(10, Math.max(3, text.split("\n").length))} value={text}
          onChange={(e) => { setText(e.target.value); onChange(e.target.value.split("\n").map((l) => l.trim()).filter(Boolean)); }}
        />
      )}
    </Field>
  );
}
