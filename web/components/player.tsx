"use client";
import { type RefObject, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { clock, secs } from "@/lib/format";
import type { FindingView, LabelRun } from "@/lib/review";

export type PlayerHandle = { seek: (t: number) => void; toggle: () => void };
export type PlayerProps = {
  handle: RefObject<PlayerHandle | null>;
  video: string | null;
  gone: string | null;
  poster: string | null;
  duration: number;
  aspect: number;
  findings: FindingView[];
  selected: string | null;
  onSelect: (id: string) => void;
  labelRuns: LabelRun[];
  neededS: number | null;
  texts: { kind: string; text: string; runs: [number, number][] }[];
};

/** A time on the edge between two frames can show the one before, so aim just inside the frame that was read. */
const INTO_FRAME = 0.012;
const COLOR = { blocker: "#e5533a", fix: "#efb13c", note: "#a3b1ac" };

/** Puts overlapping bars on separate rows. */
function rows<T extends { start: number; end: number }>(items: T[]): (T & { row: number })[] {
  const ends: number[] = [];
  return [...items].sort((a, b) => a.start - b.start).map((item) => {
    let row = ends.findIndex((end) => end <= item.start);
    if (row < 0) row = ends.length;
    ends[row] = item.end;
    return { ...item, row };
  });
}

export function Player({ handle, video, gone, poster, duration, aspect, findings, selected, onSelect, labelRuns, neededS, texts }: PlayerProps) {
  const el = useRef<HTMLVideoElement>(null);
  const [time, setTime] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [muted, setMuted] = useState(false);
  const [speed, setSpeed] = useState(1);
  const pct = (t: number) => `${Math.min(Math.max(t / duration, 0), 1) * 100}%`;

  const seek = useCallback((t: number) => {
    const at = Math.min(Math.max(t, 0), Math.max(duration - 0.05, 0));
    setTime(at);
    if (el.current) el.current.currentTime = at;
  }, [duration]);
  const toggle = useCallback(() => {
    const v = el.current;
    if (v) void (v.paused ? v.play() : v.pause());
  }, []);
  useImperativeHandle(handle, () => ({ seek: (t) => { el.current?.pause(); seek(t + INTO_FRAME); }, toggle }), [seek, toggle]);

  useEffect(() => {
    if (!playing) return;
    let frame = requestAnimationFrame(function tick() {
      if (el.current) setTime(el.current.currentTime);
      frame = requestAnimationFrame(tick);
    });
    return () => cancelAnimationFrame(frame);
  }, [playing]);

  const textBars = useMemo(
    () => rows(texts.filter((t) => t.kind !== "disclosure").flatMap((t) => t.runs.map(([start, end]) => ({ text: t.text, start, end })))),
    [texts],
  );
  const marks = useMemo(
    // Each button takes at least 24 pixels, which on a phone is about 7% of the bar, so neighbours need that much room.
    () => rows(findings.filter((f) => f.startS !== null).map((f) => ({ f, start: f.startS!, until: f.endS ?? f.startS!, end: Math.max(f.endS ?? f.startS!, f.startS! + duration * 0.07) }))),
    [findings, duration],
  );
  const lines = (n: number) => Math.max(n, 1);
  const textRows = lines(Math.max(0, ...textBars.map((b) => b.row + 1)));
  const markRows = lines(Math.max(0, ...marks.map((m) => m.row + 1)));
  const current = findings.find((f) => f.id === selected);
  const box = current?.evidence.find((e) => e.box?.length === 4 && Math.abs(e.ts - time) < 0.1)?.box;
  const now = texts.filter((t) => t.runs.some(([a, b]) => time >= a && time <= b)).map((t) => t.text);
  const seen = labelRuns.reduce((best, r) => Math.max(best, r.length_s), 0);
  const enough = neededS === null || seen >= neededS;

  const scrub = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.type === "pointermove" && !(e.buttons & 1)) return;
    const area = e.currentTarget.getBoundingClientRect();
    seek(((e.clientX - area.left) / area.width) * duration);
  };

  return (
    <div className="overflow-hidden rounded-lg bg-stage text-white">
      <div className="flex justify-center bg-stage pt-3">
        <div className="relative w-full" style={{ aspectRatio: aspect, maxHeight: "min(43vh, 32rem)", maxWidth: `calc(min(43vh, 32rem) * ${aspect})` }}>
          {video ? (
            // eslint-disable-next-line jsx-a11y/media-has-caption -- the words are listed beside the player
            <video
              ref={el} src={video} poster={poster ?? undefined} playsInline preload="auto" muted={muted} className="size-full"
              onClick={toggle} onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)}
              onSeeked={(e) => setTime(e.currentTarget.currentTime)}
            />
          ) : (
            <p className="flex size-full items-center justify-center px-6 text-center text-stage-soft">{gone ?? "The video is not here yet."}</p>
          )}
          {box && (
            <span
              aria-hidden="true" className="pointer-events-none absolute rounded-sm outline-2 outline-offset-4"
              style={{ left: `${box[0]! / 10}%`, top: `${box[1]! / 10}%`, width: `${(box[2]! - box[0]!) / 10}%`, height: `${(box[3]! - box[1]!) / 10}%`, outlineColor: COLOR[current!.severity] }}
            />
          )}
        </div>
      </div>

      <div className="px-4 pt-3 pb-4">
        <div className="flex items-center gap-3">
          <button type="button" onClick={toggle} disabled={!video} className="min-h-8 rounded-md bg-white px-3 font-semibold text-ink disabled:opacity-40">{playing ? "Pause" : "Play"}</button>
          <span className="font-mono text-sm">{clock(time)} <span className="text-stage-soft">/ {clock(duration)}</span></span>
          <span className="ml-auto flex gap-1 text-sm">
            <button type="button" className="min-h-8 rounded-md px-2 text-stage-soft hover:text-white" onClick={() => setMuted(!muted)}>{muted ? "Sound on" : "Mute"}</button>
            <button
              type="button" className="min-h-8 rounded-md px-2 font-mono text-stage-soft hover:text-white" aria-label={`${speed}x speed. Change it.`}
              onClick={() => {
                const next = speed === 1 ? 2 : speed === 2 ? 0.5 : 1;
                setSpeed(next);
                if (el.current) el.current.playbackRate = next;
              }}
            >
              {speed}x
            </button>
          </span>
        </div>

        <input
          type="range" min={0} max={duration} step={0.04} value={time} onChange={(e) => seek(Number(e.target.value))}
          aria-label="Position in the video" aria-valuetext={clock(time)} className="mt-2 block w-full accent-white"
        />

        <div className="relative mt-2 cursor-pointer touch-none space-y-3 select-none" onPointerDown={scrub} onPointerMove={scrub}>
          <Lane
            name="Disclosure label"
            note={labelRuns.length || neededS !== null ? `${labelRuns.length ? `seen ${secs(seen)}` : "never seen"}${neededS !== null ? `, needs ${secs(neededS)}` : ""}` : "none seen"}
          >
            <div className="relative h-4 rounded-sm bg-stage-2">
              {neededS !== null && !enough && (
                <span className="needed absolute inset-y-0 rounded-sm border border-stage-line" style={{ left: pct(Math.min(labelRuns[0]?.start_s ?? 0, duration - neededS)), width: pct(neededS) }} />
              )}
              {labelRuns.map((r) => (
                <span key={r.start_s} title={`${r.text}, ${clock(r.start_s)} to ${clock(r.end_s)}`} className="absolute inset-y-0 min-w-1 rounded-sm" style={{ left: pct(r.start_s), width: pct(r.length_s), background: enough ? "#57c78d" : "#e5533a" }} />
              ))}
            </div>
          </Lane>
          <Lane name="Text on screen">
            <div className="relative rounded-sm bg-stage-2" style={{ height: textRows * 8 + 8 }}>
              {textBars.map((b) => (
                <span key={`${b.text}${b.start}`} title={`${b.text}, ${clock(b.start)} to ${clock(b.end)}`} className="absolute h-1.5 min-w-0.5 rounded-full bg-[#6f827b]" style={{ left: pct(b.start), width: pct(b.end - b.start), top: b.row * 8 + 5 }} />
              ))}
            </div>
          </Lane>
          <Lane name="Findings">
            <div className="relative rounded-sm bg-stage-2" style={{ height: markRows * 26 + 2 }}>
              {marks.map(({ f, start, until, row }) => {
                const measured = f.checkType === "deterministic";
                const done = f.state === "overridden" || f.state === "not_applicable";
                return (
                  <button
                    key={f.id} type="button" aria-label={`${f.title}, ${clock(start)}`} title={f.title}
                    onPointerDown={(e) => e.stopPropagation()} onClick={() => onSelect(f.id)}
                    className={`absolute flex h-6 min-w-6 items-center ${done ? "opacity-35" : ""}`}
                    style={{ left: pct(start), width: pct(until - start), top: row * 26 + 2 }}
                  >
                    {/* The bar stays thin, and the button around it is big enough for a thumb. */}
                    <span className={`h-3 w-full rounded-full border-2 ${selected === f.id ? "ring-2 ring-white" : ""}`} style={{ borderColor: COLOR[f.severity], background: measured ? COLOR[f.severity] : "transparent" }} />
                  </button>
                );
              })}
            </div>
          </Lane>
          <span aria-hidden="true" className="pointer-events-none absolute -top-0 bottom-0 w-px bg-white" style={{ left: pct(time) }} />
        </div>
        <p className="mt-3 min-h-10 text-sm text-stage-soft">{now.length ? <>On screen now: <span className="text-white">{now.join(" · ")}</span></> : "No text on screen here."}</p>
      </div>
    </div>
  );
}

function Lane({ name, note, children }: { name: string; note?: string; children: React.ReactNode }) {
  return (
    <div>
      <div className="relative z-10 mb-1 flex justify-between bg-stage text-[0.8125rem] text-stage-soft"><span>{name}</span>{note && <span>{note}</span>}</div>
      {children}
    </div>
  );
}
