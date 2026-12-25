/** 0:03.1, the way every time is written for people. */
export function clock(seconds: number): string {
  const tenths = Math.round(seconds * 10);
  const s = Math.floor((tenths % 600) / 10);
  return `${Math.floor(tenths / 600)}:${String(s).padStart(2, "0")}.${tenths % 10}`;
}

export const secs = (value: number) => `${(Math.round(value * 10) / 10).toString()} s`;

export const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

const date = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" });
const moment = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
export const day = (d: Date | string) => date.format(typeof d === "string" ? new Date(d) : d);
export const when = (d: Date | string) => moment.format(typeof d === "string" ? new Date(d) : d);

export const PLATFORMS = {
  instagram_reel: "Instagram Reel",
  instagram_story: "Instagram Story",
  youtube_video: "YouTube video",
  youtube_short: "YouTube Short",
  tiktok: "TikTok",
  x: "X",
} as const;

export const DELIVERABLES = {
  video_with_caption: "Video with caption",
  video_without_caption: "Video without caption",
  story_frames: "Story frames",
} as const;

export const NETWORK = {
  instagram_reel: "instagram",
  instagram_story: "instagram",
  youtube_video: "youtube",
  youtube_short: "youtube",
  tiktok: "tiktok",
  x: "x",
} as const;

export const CATEGORIES = { general: "General", health_nutrition: "Health and nutrition", bfsi: "Banking, finance or insurance" } as const;

export const LANGUAGES = {
  en: "English",
  hi: "Hindi",
  "hi-Latn": "Hinglish (Hindi in Latin letters)",
  bn: "Bengali",
  mr: "Marathi",
  ta: "Tamil",
  te: "Telugu",
  kn: "Kannada",
  gu: "Gujarati",
  pa: "Punjabi",
  ml: "Malayalam",
} as const;

export const VERDICTS = {
  cleared_by_review: "Cleared by review",
  changes_requested: "Changes requested",
  needs_legal: "Needs legal",
} as const;

export const normalHandle = (h: string) =>
  h.trim().replace(/^https?:\/\/(www\.)?[^/]+\//, "").split("?")[0]!.replace(/^@|\/+$/g, "").toLowerCase();
