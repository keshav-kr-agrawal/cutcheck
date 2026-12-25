export type Segment = { startS: number | null; endS: number | null; text: string };

const STAMP = /(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{1,3})/;
const LINE = new RegExp(`${STAMP.source}\\s*-->\\s*${STAMP.source}`);

const seconds = (h: string | undefined, m: string, s: string, ms: string) =>
  Number(h ?? 0) * 3600 + Number(m) * 60 + Number(s) + Number(ms.padEnd(3, "0")) / 1000;

/** SRT or VTT with times, or plain text without. A transcript without times still lets claims be checked. */
export function parseTranscript(raw: string): Segment[] {
  const text = raw.replace(/\r\n?/g, "\n").replace(/^\uFEFF/, "").trim();
  if (!text) return [];
  if (!LINE.test(text)) {
    return text
      .split(/\n+/)
      .map((t) => t.trim())
      .filter(Boolean)
      .map((t) => ({ startS: null, endS: null, text: t }));
  }
  const out: Segment[] = [];
  for (const block of text.split(/\n{2,}/)) {
    const lines = block.split("\n");
    const at = lines.findIndex((l) => LINE.test(l));
    if (at < 0) continue;
    const m = lines[at]!.match(LINE)!;
    const words = lines
      .slice(at + 1)
      .join(" ")
      .replace(/<[^>]+>/g, "")
      .trim();
    if (words) out.push({ startS: seconds(m[1], m[2]!, m[3]!, m[4]!), endS: seconds(m[5], m[6]!, m[7]!, m[8]!), text: words });
  }
  return out;
}
