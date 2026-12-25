/** What goes to the creator, the channel and the tracker. Plain text built from decided findings. */
import { clock, plural, VERDICTS } from "./format.ts";

export type Fix = {
  title: string;
  fix: string;
  observation: string;
  startS: number | null;
  endS: number | null;
  textSource: string | null;
  severity: string;
  state: string;
};
export type About = {
  creator: string;
  campaign: string;
  brand: string;
  version: number;
  reviewer: string;
  verdict: keyof typeof VERDICTS;
  note?: string | null;
  url: string;
};

/** Fixes the reviewer has accepted, in the order they appear in the cut, caption first. */
export const toFix = <T extends Fix>(findings: T[]): T[] =>
  findings.filter((f) => f.state === "accepted").sort((a, b) => (a.startS ?? -1) - (b.startS ?? -1));

export function place(f: Pick<Fix, "startS" | "endS" | "textSource">): string {
  if (f.startS === null || f.endS === null) return f.textSource === "caption" ? "Caption" : "Whole video";
  return f.endS - f.startS < 0.15 ? clock(f.startS) : `${clock(f.startS)} to ${clock(f.endS)}`;
}

export function creatorMessage(about: About, findings: Fix[]): { subject: string; body: string } {
  const fixes = toFix(findings);
  const first = about.creator.split(/\s+/)[0];
  if (about.verdict === "cleared_by_review") {
    return {
      subject: `${about.campaign}: version ${about.version} is cleared`,
      body: `Hi ${first},\n\nVersion ${about.version} for ${about.campaign} is cleared by our review. Please post it with the caption exactly as you sent it.${about.note ? `\n\n${about.note}` : ""}\n\nThanks,\n${about.reviewer}`,
    };
  }
  const items = fixes.map((f, i) => `${i + 1}. ${place(f)}: ${f.fix}`).join("\n");
  return {
    subject: `${about.campaign}: ${plural(fixes.length, "change")} to version ${about.version}`,
    body: `Hi ${first},\n\nThanks for version ${about.version} for ${about.campaign}. Please make ${fixes.length === 1 ? "this change" : `these ${fixes.length} changes`} and send it again:\n\n${items}${about.note ? `\n\n${about.note}` : ""}\n\nThe times are minutes and seconds in the video you sent.\n\nThanks,\n${about.reviewer}`,
  };
}

export function slackMessage(about: About, findings: Fix[]): string {
  const fixes = toFix(findings);
  const head = `**${VERDICTS[about.verdict]}**: ${about.creator}, version ${about.version} (${about.campaign})`;
  const items = fixes.map((f) => `- \`${place(f)}\` ${f.title}`);
  return [head, ...items, about.note ?? "", `[Open the review](${about.url}). Reviewed by ${about.reviewer}.`].filter(Boolean).join("\n");
}

export const SHEET_HEADER = ["Campaign", "Creator", "Version", "Verdict", "Blockers", "Fixes", "Notes", "Reviewer", "Reviewed at", "Link"];

export function sheetRow(about: About, findings: Fix[], at: Date): (string | number)[] {
  const count = (severity: string) => findings.filter((f) => f.severity === severity).length;
  return [
    about.campaign, about.creator, about.version, VERDICTS[about.verdict],
    count("blocker"), count("fix"), count("note"), about.reviewer, at.toISOString(), about.url,
  ];
}
