import { plural } from "./format.ts";

export type FindingLike = { severity: string; checkType: string; state: string };
export type CheckLike = { outcome: string; title: string };
export type Standing = { tone: "stop" | "look" | "clear" | "waiting"; headline: string; detail: string; canClear: boolean };

/** The one question a reviewer has first: can this go out? Never says that a cut is compliant. */
export function standing(findings: FindingLike[], checks: CheckLike[], runStatus: string): Standing {
  const live = findings.filter((f) => f.severity !== "note");
  const open = live.filter((f) => f.state === "open");
  const measured = open.filter((f) => f.checkType === "deterministic").length;
  const judged = open.length - measured;
  const asked = live.filter((f) => f.state === "accepted").length;
  const missed = checks.filter((c) => c.outcome === "not_checked").length;
  const blocking = live.some((f) => f.state === "accepted" || (f.state === "open" && f.severity === "blocker"));
  const rest = missed ? ` ${plural(missed, "check")} could not run.` : "";
  const canClear = !blocking && runStatus === "done";
  if (measured) {
    const look = judged ? ` ${plural(judged, "thing")} more ${judged === 1 ? "needs" : "need"} your eye.` : "";
    return { tone: "stop", headline: `Not ready. ${plural(measured, "thing")} to change.`, detail: `${look}${rest}`.trim(), canClear };
  }
  if (judged) {
    return { tone: "look", headline: `${plural(judged, "thing")} ${judged === 1 ? "needs" : "need"} your eye.`, detail: `Nothing measured is wrong.${rest}`, canClear };
  }
  if (asked) return { tone: "stop", headline: `${plural(asked, "fix", "fixes")} to ask for.`, detail: `Everything is decided.${rest}`, canClear };
  if (runStatus !== "done") return { tone: "look", headline: "Only partly checked.", detail: rest.trim(), canClear };
  return { tone: "clear", headline: "Nothing left to decide.", detail: `Watch it once, then give your verdict.${rest}`, canClear };
}
