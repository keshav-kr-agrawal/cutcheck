import assert from "node:assert/strict";
import { test } from "node:test";
import { describe, freshKey, problem } from "./brief.ts";
import { clock, normalHandle } from "./format.ts";
import { creatorMessage, sheetRow, slackMessage, type About, type Fix } from "./message.ts";
import { parseTranscript } from "./transcript.ts";
import { standing } from "./verdict.ts";

const about: About = {
  creator: "Meera Iyer", campaign: "December drop", brand: "Acme", version: 3, reviewer: "Asha",
  verdict: "changes_requested", url: "https://x/cuts/1",
};
const fix = (over: Partial<Fix>): Fix => ({
  title: "T", fix: "Do it.", observation: "O", startS: null, endS: null, textSource: null, severity: "fix", state: "accepted", ...over,
});

test("clock rounds without producing 60 seconds", () => {
  assert.equal(clock(3.14), "0:03.1");
  assert.equal(clock(59.96), "1:00.0");
  assert.equal(clock(125), "2:05.0");
});

test("the creator gets accepted fixes only, caption first, then in time order", () => {
  const { subject, body } = creatorMessage(about, [
    fix({ fix: "Late.", startS: 41, endS: 47 }),
    fix({ fix: "Overridden.", state: "overridden" }),
    fix({ fix: "Early.", startS: 0.4, endS: 3.1 }),
    fix({ fix: "Caption.", textSource: "caption" }),
  ]);
  assert.equal(subject, "December drop: 3 changes to version 3");
  assert.match(body, /1\. Caption: Caption\.\n2\. 0:00\.4 to 0:03\.1: Early\.\n3\. 0:41\.0 to 0:47\.0: Late\./);
  assert.doesNotMatch(body, /Overridden/);
});

test("nothing sent out calls a cut compliant or approved", () => {
  const cleared = { ...about, verdict: "cleared_by_review" as const };
  const all = [creatorMessage(cleared, []).body, slackMessage(cleared, []), sheetRow(cleared, [], new Date()).join(" ")].join(" ");
  assert.doesNotMatch(all, /complian|approved|legal/i);
});

test("standing answers whether it can go out", () => {
  const f = (severity: string, checkType: string, state = "open") => ({ severity, checkType, state });
  assert.equal(standing([f("blocker", "deterministic"), f("fix", "judgment")], [], "done").headline, "Not ready. 1 thing to change.");
  assert.equal(standing([f("blocker", "judgment")], [], "done").tone, "look");
  assert.equal(standing([f("blocker", "deterministic", "overridden")], [], "done").canClear, true);
  assert.equal(standing([f("fix", "deterministic", "accepted")], [], "done").canClear, false);
  assert.equal(standing([], [], "partial").canClear, false);
  assert.match(standing([], [{ outcome: "not_checked", title: "x" }], "done").detail, /1 check could not run/);
});

test("transcripts: SRT, VTT with short stamps, and plain text", () => {
  assert.deepEqual(parseTranscript("1\n00:00:01,500 --> 00:00:03,000\nHello\nthere\n\n2\n00:01:00,000 --> 00:01:02,250\n<i>Bye</i>"), [
    { startS: 1.5, endS: 3, text: "Hello there" },
    { startS: 60, endS: 62.25, text: "Bye" },
  ]);
  assert.deepEqual(parseTranscript("WEBVTT\n\n00:01.000 --> 00:02.000 align:start\nHi"), [{ startS: 1, endS: 2, text: "Hi" }]);
  assert.deepEqual(parseTranscript("Yeh serum\n\nbahut accha"), [
    { startS: null, endS: null, text: "Yeh serum" },
    { startS: null, endS: null, text: "bahut accha" },
  ]);
  assert.deepEqual(parseTranscript("  "), []);
});

test("brief fields read as rules and refuse nonsense", () => {
  assert.equal(describe("required_mention", { type: "offer_code", value: "GLOW20", where: "end_card" }).title, "GLOW20 on the end card");
  assert.equal(describe("duration", { min_s: 30, max_s: 60 }).title, "30 to 60 s long");
  assert.ok(problem("duration", { min_s: 60, max_s: 30 }));
  assert.ok(problem("price", { selling: "₹1,199", product_url: "http://insecure.example" }));
  assert.equal(problem("price", { selling: "₹1,199", product_url: "https://acme.example/serum" }), null);
  assert.equal(freshKey("custom", "No kids", ["BRIEF_CUSTOM_NO_KIDS"]), "BRIEF_CUSTOM_NO_KIDS_2");
});

test("handles are normalised", () => {
  assert.equal(normalHandle("@Acme.Glow"), "acme.glow");
  assert.equal(normalHandle("https://www.instagram.com/Acme.Glow/?hl=en"), "acme.glow");
});
