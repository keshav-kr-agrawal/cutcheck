"use client";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import type { BriefField, BriefRuleKind } from "@/db/schema";
import { saveBrief } from "@/lib/actions/brief";
import { EMPTY, freshKey, KINDS, problem, WHERE } from "@/lib/brief";
import type { FormState } from "@/lib/form";
import { plural } from "@/lib/format";
import { Notice } from "./form";

type Param = Record<string, unknown>;
type Set = (change: Param) => void;
const str = (v: unknown) => (typeof v === "string" ? v : "");
const MENTIONS = { handle: "Handle", hashtag: "Hashtag", link: "Link", offer_code: "Offer code", phrase: "Words" };

function Text({ label, value, onChange, wide, placeholder }: { label: string; value: unknown; onChange: (v: string) => void; wide?: boolean; placeholder?: string }) {
  return (
    <label className={wide ? "min-w-64 flex-1" : "w-40"}>
      <span className="hint block">{label}</span>
      <input className="input" value={str(value)} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
    </label>
  );
}
function Num({ label, value, onChange }: { label: string; value: unknown; onChange: (v: number | null) => void }) {
  return (
    <label className="w-32">
      <span className="hint block">{label}</span>
      <input className="input" type="number" min={0} step="any" value={typeof value === "number" ? value : ""} onChange={(e) => onChange(e.target.value === "" ? null : Number(e.target.value))} />
    </label>
  );
}
function Pick({ label, value, options, onChange }: { label: string; value: unknown; options: Record<string, string>; onChange: (v: string) => void }) {
  return (
    <label className="w-40">
      <span className="hint block">{label}</span>
      <select className="input" value={str(value)} onChange={(e) => onChange(e.target.value)}>
        {Object.entries(options).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
      </select>
    </label>
  );
}
/** Several phrases, one per line. Kept as typed, so a new line does not vanish while it is empty. */
function Lines({ label, value, onChange }: { label: string; value: unknown; onChange: (v: string[]) => void }) {
  const [text, setText] = useState(Array.isArray(value) ? value.join("\n") : "");
  return (
    <label className="min-w-56 flex-1">
      <span className="hint block">{label}</span>
      <textarea
        className="input" rows={Math.max(2, text.split("\n").length)} value={text}
        onChange={(e) => {
          setText(e.target.value);
          onChange(e.target.value.split("\n").map((l) => l.trim()).filter(Boolean));
        }}
      />
    </label>
  );
}

function Inputs({ kind, p, set }: { kind: BriefRuleKind; p: Param; set: Set }) {
  switch (kind) {
    case "required_mention":
      return (
        <>
          <Pick label="What" value={p.type} options={MENTIONS} onChange={(type) => set({ type })} />
          <Text label="Exactly" value={p.value} onChange={(value) => set({ value })} />
          <Pick label="Where" value={p.where} options={WHERE} onChange={(where) => set({ where })} />
        </>
      );
    case "offer":
      return (
        <>
          <Text label="The offer in words" value={p.value} onChange={(value) => set({ value })} />
          <Pick label="Where" value={p.where} options={WHERE} onChange={(where) => set({ where })} />
          <Lines label="Other ways to say it, one per line" value={p.alternatives} onChange={(alternatives) => set({ alternatives })} />
        </>
      );
    case "price":
      return (
        <>
          <Text label="Selling price" value={p.selling} onChange={(selling) => set({ selling })} placeholder="₹1,199" />
          <Text label="MRP (optional)" value={p.list} onChange={(v) => set({ list: v || null })} />
          <Text label="Product name (optional)" value={p.product} onChange={(v) => set({ product: v || null })} />
          <Text wide label="Product page, checked live (optional)" value={p.product_url} onChange={(v) => set({ product_url: v.trim() || null })} placeholder="https://" />
        </>
      );
    case "required_visual":
      return (
        <>
          <Text wide label="What must be visible" value={p.what} onChange={(what) => set({ what })} />
          <Num label="At least, seconds" value={p.min_seconds} onChange={(min_seconds) => set({ min_seconds })} />
        </>
      );
    case "forbidden_term":
      return (
        <>
          <Lines label="Words or names, one per line" value={p.terms} onChange={(terms) => set({ terms })} />
          <Text label="Why (optional)" value={p.reason} onChange={(reason) => set({ reason })} />
        </>
      );
    case "claim":
      return (
        <>
          <Text wide label="Approved wording" value={p.text} onChange={(text) => set({ text })} />
          <Lines label="Other approved wordings, one per line" value={p.variants} onChange={(variants) => set({ variants })} />
        </>
      );
    case "duration":
      return (
        <>
          <Num label="At least, seconds" value={p.min_s} onChange={(min_s) => set({ min_s })} />
          <Num label="At most, seconds" value={p.max_s} onChange={(max_s) => set({ max_s })} />
        </>
      );
    case "onscreen_label":
      return <p>The disclosure label must be on the video itself, even when the caption has one.</p>;
    case "platform_tag":
      return <p>The post must use the platform's paid partnership tag. Cutcheck cannot see the tag in a video file, so it reminds the reviewer.</p>;
    case "custom":
      return <Text wide label="The requirement" value={p.text} onChange={(text) => set({ text })} />;
  }
}

export function BriefEditor({ campaignId, versionId, initial, hasSource }: { campaignId: string; versionId: string; initial: BriefField[]; hasSource: boolean }) {
  const router = useRouter();
  const [fields, setFields] = useState(initial);
  const [state, setState] = useState<FormState>(null);
  const [busy, start] = useTransition();
  const [adding, setAdding] = useState<BriefRuleKind>("required_mention");
  const undecided = fields.filter((f) => f.status === "proposed").length;
  const kept = fields.filter((f) => f.status === "confirmed").length;
  const patch = (key: string, change: Partial<BriefField>) => setFields((all) => all.map((f) => (f.key === key ? { ...f, ...change } : f)));

  const save = (confirm: boolean) =>
    start(async () => {
      const answer = await saveBrief(campaignId, versionId, fields, confirm);
      setState(answer);
      if (answer?.ok) router.refresh();
    });

  return (
    <div>
      <div className="panel divide-y divide-line">
        {(Object.keys(KINDS) as BriefRuleKind[]).flatMap((kind) => fields.filter((f) => f.kind === kind)).map((f) => {
          const dropped = f.status === "rejected";
          const wrong = f.status === "confirmed" ? problem(f.kind, f.param) : null;
          return (
            <div key={f.key} className={`px-4 py-4 ${f.status === "proposed" ? "bg-look-wash/50" : ""}`}>
              <div className="mb-2 flex items-center justify-between gap-3">
                <h2 className={`text-base ${dropped ? "text-soft line-through" : ""}`}>{KINDS[f.kind]}</h2>
                <div className="flex gap-1.5">
                  {f.status !== "confirmed" && <button type="button" className="btn" onClick={() => patch(f.key, { status: "confirmed" })}>Keep</button>}
                  {!dropped && <button type="button" className="btn btn-quiet" onClick={() => patch(f.key, { status: "rejected" })}>Drop</button>}
                </div>
              </div>
              {!dropped && (
                <>
                  <div className="flex flex-wrap items-start gap-3">
                    <Inputs kind={f.kind} p={f.param} set={(change) => patch(f.key, { param: { ...f.param, ...change } })} />
                  </div>
                  {f.quote ? (
                    <p className="hint mt-2">From the brief: “{f.quote}”</p>
                  ) : (
                    hasSource && f.status === "proposed" && <p className="mt-2 text-sm text-look">These words are not in the brief. Check that it really asks for this.</p>
                  )}
                  {wrong && <p className="mt-2 text-sm text-stop">{wrong}</p>}
                </>
              )}
            </div>
          );
        })}
        {!fields.length && <p className="px-4 py-6 text-soft">Nothing here yet. Add what the brand asks for below. The disclosure rules run on every campaign, so you do not need to add those.</p>}
        <div className="flex flex-wrap items-end gap-3 px-4 py-4">
          <Pick label="Add another" value={adding} options={KINDS} onChange={(k) => setAdding(k as BriefRuleKind)} />
          <button
            type="button" className="btn"
            onClick={() => setFields((all) => [
              ...all,
              { key: freshKey(adding, crypto.randomUUID().slice(0, 8), all.map((f) => f.key)), kind: adding, param: { ...EMPTY[adding] }, quote: null, status: "confirmed" },
            ])}
          >
            Add
          </button>
        </div>
      </div>
      <div className="sticky bottom-0 -mx-1 mt-4 flex flex-wrap items-center gap-3 border-t border-line bg-ground px-1 py-3">
        <button type="button" className="btn btn-main" disabled={busy || undecided > 0} onClick={() => save(true)}>Confirm the brief</button>
        {undecided > 0 && <button type="button" className="btn" onClick={() => setFields((all) => all.map((f) => (f.status === "proposed" ? { ...f, status: "confirmed" } : f)))}>Keep the other {undecided}</button>}
        <button type="button" className="btn btn-quiet" disabled={busy} onClick={() => save(false)}>Save for later</button>
        <Notice state={state} />
        <p className="hint ml-auto">{undecided ? `${plural(undecided, "field")} to look at` : `${plural(kept, "requirement")} will be checked on every cut`}</p>
      </div>
    </div>
  );
}
