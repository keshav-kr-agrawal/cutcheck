// Records the demo walkthrough in the real product, and writes the words to read over it.
//   APP_URL=http://localhost:3000 node demo/record.cjs [--final] [--send]
// Nothing is staged: it uploads a cut, waits for the review and reads the findings that come back.
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");

const APP = process.env.APP_URL ?? "http://localhost:3000";
const OUT = path.join(__dirname, "out");
const NAME = process.argv.includes("--final") ? "demo" : "rehearsal";
const SEND = process.argv.includes("--send");
const SIZE = { width: 1920, height: 1080 };
const CREATOR = "Rohan Das";

const said = [];
let zero = 0;
const now = () => (Date.now() - zero) / 1000;
const stamp = (s) => new Date(s * 1000).toISOString().slice(11, 23).replace(".", ",");

(async () => {
  const cut = path.join(OUT, "acme-glow-v1.mp4");
  if (!fs.existsSync(cut)) throw new Error("The demo cut is missing. Run: python demo/make_demo_cut.py");
  // The same picture in a file of its own: the product refuses a file it has already seen.
  const own = path.join(OUT, "rohan-glow.mp4");
  const made = spawnSync("ffmpeg", ["-y", "-loglevel", "error", "-i", cut, "-map", "0", "-c", "copy", "-metadata", "title=Rohan", own]);
  if (made.status !== 0) throw new Error(`ffmpeg could not copy the cut: ${made.stderr}`);

  const browser = await chromium.launch();
  const work = fs.mkdtempSync(path.join(OUT, "rec-"));
  const context = await browser.newContext({ viewport: SIZE, recordVideo: { dir: work, size: SIZE } });
  // Text has to be readable in a small player, and the recording has no pointer of its own.
  await context.addInitScript(() => {
    addEventListener("DOMContentLoaded", () => {
      document.documentElement.style.fontSize = document.body.style.fontSize = "21px";
      const dot = document.createElement("div");
      dot.style.cssText = "position:fixed;z-index:9999;left:-40px;top:-40px;width:22px;height:22px;margin:-11px;border-radius:50%;background:#1f6f8b88;border:2px solid #fff;pointer-events:none";
      document.documentElement.append(dot);
      addEventListener("mousemove", (e) => { dot.style.left = `${e.clientX}px`; dot.style.top = `${e.clientY}px`; }, true);
    });
  });
  const page = await context.newPage();
  zero = Date.now();
  page.setDefaultTimeout(15_000);

  /** Holds the picture for as long as the words take to read, at about 150 words a minute. */
  const say = async (text, during) => {
    const start = now();
    const length = Math.max(2.5, text.split(/\s+/).length / 2.5);
    if (during) await during();
    await page.waitForTimeout(Math.max(0, (start + length - now()) * 1000));
    said.push({ start, end: start + length, text });
  };
  const show = async (target) => {
    await target.evaluate((el) => el.scrollIntoView({ behavior: "smooth", block: "center" }));
    await page.waitForTimeout(700);
  };
  const press = async (target) => {
    await target.scrollIntoViewIfNeeded();
    const box = await target.boundingBox();
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 18 });
    await target.click();
  };
  const finding = (text) => page.locator("article", { hasText: text }).first();

  try {
    await page.goto(`${APP}/login`);
    await say("Forty creator videos, one reviewer. In India, if the caption has no proper ad label, the one on screen has to stay up for a third of the video. This is Cutcheck.");
    await press(page.getByText("Open as campaign manager"));
    await page.waitForURL("**/campaigns");
    await press(page.getByRole("link", { name: "December drop" }).first());
    await page.waitForURL(/campaigns\/[0-9a-f-]{36}$/);
    const campaign = page.url();
    if (await page.getByRole("row", { name: new RegExp(CREATOR) }).getByText(/Version/).count()) {
      throw new Error(`${CREATOR} already has a cut. Start a fresh demo, then record again.`);
    }

    await page.goto(`${campaign}/brief`);
    await say("The brief is already a checklist. The model reads the brand's document and proposes each line, and a person confirms it.");
    await page.goto(campaign);
    await say("Now a new 47 second cut, with the caption exactly as it will be posted.", async () => {
      await page.locator("aside select").first().selectOption({ label: CREATOR });
      await page.setInputFiles('aside input[type=file][accept="video/*"]', own);
      await page.locator("aside textarea").first().fill(fs.readFileSync(path.join(OUT, "acme-glow-v1.caption.txt"), "utf8"));
      await page.getByText("Add what is said in the video").click();
      await page.setInputFiles('[aria-label="Subtitle file"]', path.join(OUT, "acme-glow-v1.vtt"));
      await page.waitForTimeout(600);
      await press(page.getByRole("button", { name: "Review this cut" }));
      await page.locator("aside [role=status]").waitFor();
    });
    await press(page.getByRole("row", { name: new RegExp(CREATOR) }).getByRole("link", { name: /Version 1/ }));
    await say("Cutcheck samples frames, more of them at the start, the end and every scene change. Nemotron 3.5 Super VL on Nebius Token Factory reads them. It never states a time. It says which numbered frames show the label, and code does the arithmetic.");
    await page.locator("article").first().waitFor({ timeout: 180_000 });

    const label = finding("On-screen label is up");
    await show(label);
    await say(`${await label.locator("h3").first().innerText()}. The rule, the frames and the arithmetic are all on the page.`);
    const word = finding("is not a permitted label");
    await show(word);
    await say(`${await word.locator("h3").first().innerText()}. The permitted words are listed with their source.`);
    const price = finding("Price is");
    await show(price);
    await say(`${await price.locator("h3").first().innerText()}.`);

    const code = finding("GLOW20 is missing");
    await show(code);
    await say("The reviewer decides, not the tool. This one is fine by the brand, so it is overridden, with a reason, and the record keeps both.", async () => {
      await press(code.getByRole("button", { name: "Override" }));
      await code.locator("input").fill("Brand agreed the code can stay in the caption");
      await press(code.getByRole("button", { name: "Override" }));
      await code.getByText("Overridden by").waitFor();
    });
    for (const f of [label, word, price]) {
      await press(f.getByRole("button", { name: "Ask for this fix" }));
      await f.getByText("Asked for this fix").waitFor();
    }
    await press(page.getByRole("button", { name: "Changes requested" }));
    const handoff = page.getByRole("region", { name: "Send it on" });
    await handoff.waitFor();
    await show(handoff);
    await say("The verdict becomes a message to the creator, with each fix and its time. Slack, the campaign sheet and Gmail go through Composio. The mail is only ever a draft.", async () => {
      if (SEND) await press(handoff.getByRole("button", { name: "Draft in Gmail" }));
    });
    await page.goto(campaign);
    await say("Nemotron 3.5 Super VL on Nebius Token Factory, Tavily for live facts, Composio for the handoff. It is a first pass, a person still decides, and the code is open.");
  } finally {
    await context.close();
    await browser.close();
  }

  const total = said.at(-1).end;
  const raw = path.join(work, fs.readdirSync(work)[0]);
  const video = path.join(OUT, `${NAME}.mp4`);
  const done = spawnSync("ffmpeg", ["-y", "-loglevel", "error", "-i", raw, "-t", String(total + 1), "-c:v", "libx264", "-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p", "-r", "30", video]);
  if (done.status !== 0) throw new Error(`ffmpeg could not make the MP4: ${done.stderr}`);
  fs.rmSync(work, { recursive: true });
  fs.writeFileSync(path.join(OUT, `${NAME}.srt`), said.map((s, i) => `${i + 1}\n${stamp(s.start)} --> ${stamp(s.end)}\n${s.text}\n`).join("\n"));
  console.log(`${video}, ${Math.floor(total / 60)}:${String(Math.round(total % 60)).padStart(2, "0")}${total > 175 ? ". Too long: the limit is three minutes." : ""}`);
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
