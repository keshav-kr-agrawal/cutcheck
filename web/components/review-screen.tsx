"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { FindingView } from "@/lib/review";
import { FindingCard } from "./finding-card";
import { Player, type PlayerHandle, type PlayerProps } from "./player";

type Props = Omit<PlayerProps, "handle" | "selected" | "onSelect"> & {
  rights: { decide: boolean; exclude: boolean; rule: boolean };
  /** Sits beside the video, under the findings, and to the right of them. */
  under?: React.ReactNode;
  side: React.ReactNode;
  top?: React.ReactNode;
  empty: string;
};

const isTyping = (t: EventTarget | null) => t instanceof HTMLElement && Boolean(t.closest("input:not([type=range]), textarea, select, [contenteditable]"));

export function ReviewScreen({ findings, rights, under, side, top, empty, ...player }: Props) {
  const handle = useRef<PlayerHandle>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [measured, judged, notes] = useMemo(() => {
    const real = findings.filter((f) => f.severity !== "note");
    return [real.filter((f) => f.checkType === "deterministic"), real.filter((f) => f.checkType === "judgment"), findings.filter((f) => f.severity === "note")];
  }, [findings]);
  const order = useMemo(() => [...measured, ...judged, ...notes], [measured, judged, notes]);

  const open = useCallback((f: FindingView, scroll: boolean) => {
    setSelected(f.id);
    const at = f.evidence.find((e) => e.box)?.ts ?? f.evidence[0]?.ts ?? f.startS;
    if (at !== null && at !== undefined) handle.current?.seek(at);
    if (scroll) document.getElementById(`f-${f.id}`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, []);

  useEffect(() => {
    const press = (e: KeyboardEvent) => {
      if (isTyping(e.target) || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === " " && !(e.target instanceof HTMLElement && e.target.closest("button, a, summary"))) {
        e.preventDefault();
        handle.current?.toggle();
      }
      if (e.key === "j" || e.key === "k") {
        const at = order.findIndex((f) => f.id === selected);
        const next = order[e.key === "j" ? Math.min(at + 1, order.length - 1) : Math.max(at - 1, 0)];
        if (next) open(next, true);
      }
    };
    window.addEventListener("keydown", press);
    return () => window.removeEventListener("keydown", press);
  }, [order, selected, open]);

  const group = (title: string, lead: string, list: FindingView[]) =>
    list.length > 0 && (
      <section className="mb-7">
        <h2>{title}</h2>
        <p className="hint mb-3">{lead}</p>
        <div className="space-y-3">
          {list.map((f) => (
            <FindingCard key={f.id} finding={f} rights={rights} selected={selected === f.id} onSelect={() => setSelected(f.id)} onSeek={(t) => handle.current?.seek(t)} />
          ))}
        </div>
      </section>
    );

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(19rem,25rem)_minmax(0,1fr)] xl:grid-cols-[minmax(20rem,26rem)_minmax(0,1fr)_18rem]">
      <div className="lg:sticky lg:top-4">
        <Player {...player} findings={findings} handle={handle} selected={selected} onSelect={(id) => open(findings.find((f) => f.id === id)!, true)} />
        {order.length > 0 && <p className="hint mt-2 hidden lg:block"><Key>J</Key> and <Key>K</Key> move between findings, <Key>Space</Key> plays.</p>}
      </div>
      <div className="min-w-0">
        {top}
        {group("Measured", "Worked out from the frames or the text, not from an opinion.", measured)}
        {group("Needs your eye", "The model noticed these. You decide whether they matter.", judged)}
        {group("Notes", "Nothing has to change for these.", notes)}
        {!order.length && <p className="panel mb-7 px-5 py-8 text-soft">{empty}</p>}
        {under}
      </div>
      <aside className="min-w-0 lg:col-start-2 xl:sticky xl:top-4 xl:col-start-3 xl:max-h-[calc(100dvh-2rem)] xl:overflow-y-auto">{side}</aside>
    </div>
  );
}

const Key = ({ children }: { children: string }) => <kbd className="rounded border border-line bg-surface px-1.5 py-0.5 font-mono text-xs">{children}</kbd>;
