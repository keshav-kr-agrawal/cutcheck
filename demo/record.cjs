// Makes the demo video from the real product.
//   APP_URL=http://localhost:3000 node demo/record.cjs [--final]
// It signs in, uploads a cut, waits for the review, decides, and takes a picture of the screen at every step.
// The voice in demo/out/voice sets the pace. compose.py then adds the camera, the pointer and the sound.
// Nothing is staged: if the review does not say what the narration says, it stops.
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");
const { chromium } = require("playwright");
const { parts, timed, captions } = require("./script.cjs");

const APP = process.env.APP_URL ?? "http://localhost:3000";
const OUT = path.join(__dirname, "out");
const VOICE = process.env.VOICE_DIR ?? path.join(OUT, "voice");
const TAKE = path.join(OUT, "take");
const FINAL = process.argv.includes("--final");
const NAME = FINAL ? "demo" : "rehearsal";
const CREATOR = "Rohan Das";
const PAGE = { width: 1440, height: 2700 }; // tall, so that the camera moves over the page and the page never scrolls
const LEAD = 0.5;
const GAP = 0.55;

const run = (command, args) => {
  const done = spawnSync(command, args, { encoding: "utf8" });
  if (done.status !== 0) throw new Error(`${command} failed: ${done.stderr || done.error}`);
  return done.stdout;
};
const plain = (w) => w.toLowerCase().replace(/[^a-z0-9₹.,-]/g, "").replace(/[.,]+$/, "");

(async () => {
  const cut = path.join(OUT, "acme-glow-v1.mp4");
  if (!fs.existsSync(cut)) throw new Error("The demo cut is missing. Run: python demo/make_demo_cut.py");
  if (!parts.every((p) => fs.existsSync(path.join(VOICE, `${p.id}.json`)))) throw new Error("The voice is missing. Run: node demo/voice.cjs");
  // The same picture in a file of its own: the product refuses a file it has already seen.
  const own = path.join(OUT, "rohan-glow.mp4");
  run("ffmpeg", ["-y", "-loglevel", "error", "-i", cut, "-map", "0", "-c", "copy", "-metadata", "title=Rohan", own]);
  fs.rmSync(TAKE, { recursive: true, force: true });
  fs.mkdirSync(TAKE, { recursive: true });

  // -- when everything is said
  let clock = LEAD;
  const beats = Object.fromEntries(parts.map((p) => {
    const words = JSON.parse(fs.readFileSync(path.join(VOICE, `${p.id}.json`), "utf8")).words;
    const units = timed(p, words).map((u) => ({ ...u, start: u.start + clock, end: u.end + clock }));
    const beat = { id: p.id, start: clock, end: units.at(-1).end, units, audio: path.join(VOICE, `${p.id}.mp3`) };
    clock = beat.end + GAP;
    return [p.id, beat];
  }));
  const total = clock + 1.4;
  /** The moment a word is spoken. */
  const at = (beat, word) => {
    const unit = beats[beat].units.find((u) => plain(u.shown) === plain(word));
    if (!unit) throw new Error(`"${word}" is not in the words for "${beat}"`);
    return unit.start;
  };

  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: PAGE, deviceScaleFactor: 2, reducedMotion: "reduce" });
  const page = await context.newPage();
  page.setDefaultTimeout(15_000);
  const shots = [];
  const views = [];
  const clicks = [];

  /** What is on the screen from this moment on. */
  const shoot = async (t, options = {}) => {
    const file = `${String(shots.length).padStart(3, "0")}.png`;
    await page.waitForTimeout(options.still ? 0 : 250);
    await page.screenshot({ path: path.join(TAKE, file), clip: options.clip });
    shots.push({ t, file, card: Boolean(options.card) });
  };
  /** Where the camera looks: around the given elements, or the top of the page. */
  const look = async (t, ...targets) => {
    let box = null;
    for (const target of targets) {
      const b = await target.boundingBox();
      box = box
        ? { x: Math.min(box.x, b.x), y: Math.min(box.y, b.y), r: Math.max(box.r, b.x + b.width), b: Math.max(box.b, b.y + b.height) }
        : { x: b.x, y: b.y, r: b.x + b.width, b: b.y + b.height };
    }
    if (!box) return views.push({ t, x: 0, y: 0, w: PAGE.width });
    const w = Math.min(PAGE.width, Math.max(720, (box.r - box.x) + 72, ((box.b - box.y) + 56) * 16 / 9));
    const h = w * 9 / 16;
    const clamp = (v, most) => Math.min(Math.max(v, 0), most);
    views.push({ t, x: clamp((box.x + box.r) / 2 - w / 2, PAGE.width - w), y: clamp(box.b - box.y + 40 > h ? box.y - 20 : (box.y + box.b) / 2 - h / 2, PAGE.height - h), w });
  };
  const click = async (t, target) => {
    const b = await target.boundingBox();
    clicks.push({ t, x: b.x + b.width / 2, y: b.y + b.height / 2 });
    await target.click();
  };
  /**
   * Waits until a screenshot shows the frame the player has jumped to. Chromium sometimes hands a screenshot the frame
   * from before the jump, so the two are compared, and the jump is made again until they agree.
   */
  const settled = async () => {
    for (let tries = 0; tries < 8; tries++) {
      await page.evaluate(async () => {
        const v = document.querySelector("video");
        const at = v.currentTime;
        for (const t of [at + 0.2, at]) {
          await new Promise((done) => { v.requestVideoFrameCallback(done); setTimeout(done, 1500); v.currentTime = t; });
        }
      });
      await page.waitForTimeout(150);
      const seen = (await page.locator("video").screenshot()).toString("base64");
      const wrong = await page.evaluate(async (png) => {
        const image = new Image();
        image.src = `data:image/png;base64,${png}`;
        await image.decode();
        const small = (source) => {
          const c = Object.assign(document.createElement("canvas"), { width: 36, height: 64 });
          const x = c.getContext("2d");
          x.imageSmoothingQuality = "high";
          x.drawImage(source, 0, 0, 36, 64);
          return x.getImageData(0, 0, 36, 64).data;
        };
        const [a, b] = [small(image), small(document.querySelector("video"))];
        let cells = 0;
        for (let i = 0; i < a.length; i += 4) if (Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]) > 240) cells++;
        return cells;
      }, seen);
      if (process.env.DEBUG) console.log("cells that differ from the player:", wrong);
      if (wrong <= 3) return;
    }
    throw new Error("The screenshots do not show the frame the player is on.");
  };
  const finding = (text) => page.locator("article", { hasText: text }).first();
  const title = async (f, expected) => {
    const text = await f.locator("h3").first().innerText();
    if (!expected.every((e) => text.includes(e))) throw new Error(`The narration expects ${expected.join(" and ")}, but the review says: ${text}`);
  };

  try {
    await page.goto(`${APP}/login`);
    await page.getByText("Open as campaign manager").click();
    await page.waitForURL("**/campaigns");
    await page.getByRole("link", { name: "December drop" }).first().click();
    await page.waitForURL(/campaigns\/[0-9a-f-]{36}$/);
    const campaign = page.url();
    const row = (name) => page.getByRole("row", { name: new RegExp(name) });
    if (await row(CREATOR).getByText(/Version/).count()) throw new Error(`${CREATOR} already has a cut. Start a fresh demo, then record again.`);
    // The end of the story is a cut that was reviewed when the demo was set up.
    const later = await row("Meera Nair").getByRole("link", { name: /Version 2/ }).getAttribute("href");

    // -- brief
    let b = beats.brief;
    await page.goto(`${campaign}/brief`);
    await look(b.start - 0.3);
    await shoot(b.start - 0.3);
    await look(at("brief", "reads"), page.getByRole("heading", { name: "The brief as sent" }).locator(".."));
    await look(at("brief", "person"), page.getByText("Must include").locator("../.."));

    // -- upload
    b = beats.upload;
    await page.goto(campaign);
    await look(b.start - 0.2);
    await shoot(b.start - 0.2);
    const form = page.locator("aside form").first().locator("..");
    await page.locator("aside select").first().selectOption({ label: CREATOR });
    await look(at("upload", "47-second"), form);
    await shoot(at("upload", "47-second"));
    await page.setInputFiles('aside input[type=file][accept="video/*"]', own);
    await shoot(at("upload", "video,"));
    await page.locator("aside textarea").first().fill(fs.readFileSync(path.join(OUT, "acme-glow-v1.caption.txt"), "utf8"));
    await shoot(at("upload", "caption"));
    await page.getByText("Add what is said in the video").click();
    await page.setInputFiles('[aria-label="Subtitle file"]', path.join(OUT, "acme-glow-v1.vtt"));
    await look(at("upload", "subtitles."), form);
    await shoot(at("upload", "subtitles."));
    await click(b.end + 0.35, page.getByRole("button", { name: "Review this cut" }));

    // -- review: whatever the page says while it works, then the result
    b = beats.review;
    await page.locator("aside [role=status]").waitFor();
    await shoot(b.start - 0.1);
    await row(CREATOR).getByRole("link", { name: /Version 1/ }).click();
    await page.waitForURL(/cuts\//);
    await look(b.start + 1.6);
    await shoot(b.start + 1.6);
    await page.locator("article").first().waitFor({ timeout: 300_000 });
    await page.waitForLoadState("networkidle");
    await page.evaluate(() => Promise.all([...document.images].map((i) => { i.loading = "eager"; return i.decode().catch(() => 0); })));
    const player = page.locator("video").locator("xpath=ancestor::div[contains(@class,'bg-stage')][1]");
    await look(at("review", "Nemotron"));
    await shoot(at("review", "Nemotron"));

    const label = finding("On-screen label is up");
    await title(label, ["2.8 s", "15.7 s"]);
    await look(at("review", "numbered"), label.locator("ul").first(), label.locator("header"));

    // -- the three findings
    b = beats.label;
    await click(b.start + 0.9, label.locator("header button").first());
    await settled();
    await look(b.start - 0.1, player, label);
    await shoot(b.start + 1);
    await look(at("label", "15.7."), label);
    await label.getByText("Why this is here").click();
    await look(at("label", "rule"), label);
    await shoot(at("label", "rule"));

    const word = finding("is not a permitted label");
    await title(word, ["collab"]);
    await look(beats.word.start - 0.1, word);
    await shoot(beats.word.start - 0.1);
    const price = finding("Price is");
    await title(price, ["₹1,299", "₹1,199"]);
    await click(beats.price.start + 0.7, price.locator("header button").first());
    await settled();
    await look(beats.price.start - 0.1, price);
    await shoot(beats.price.start + 0.8);

    // -- a person decides
    b = beats.override;
    const code = finding("GLOW20 is missing");
    await title(code, ["GLOW20"]);
    await look(b.start - 0.1, code);
    await click(at("override", "agreed"), code.getByRole("button", { name: "Override" }));
    await shoot(at("override", "agreed") + 0.1);
    await look(at("override", "agreed") + 0.1, code);
    const why = "Brand agreed the code can stay in the caption";
    const from = at("override", "agreed") + 0.5;
    const until = at("override", "overridden,") + 0.4;
    for (let n = 9; n <= why.length + 8; n += 9) {
      await code.locator("input").fill(why.slice(0, n));
      await shoot(from + ((until - from) * Math.min(n, why.length)) / why.length, { still: true });
    }
    await click(at("override", "reason,") + 0.5, code.getByRole("button", { name: "Override" }));
    await code.getByText("Overridden by").waitFor();
    await look(at("override", "reason,") + 0.6, code);
    await shoot(at("override", "reason,") + 0.6);

    // -- the verdict
    b = beats.verdict;
    for (const f of [word, label, price]) {
      await f.getByRole("button", { name: "Ask for this fix" }).click();
      await f.getByText("Asked for this fix").waitFor();
    }
    await page.getByRole("button", { name: "Changes requested" }).click();
    const handoff = page.getByRole("region", { name: "Send it on" });
    await handoff.waitFor();
    await look(b.start - 0.2, handoff.locator("textarea").first(), handoff.getByRole("heading").first());
    await shoot(b.start - 0.2);
    await look(at("verdict", "Composio"), handoff.getByText("To the team").first(), handoff.getByRole("button", { name: "Draft in Gmail" }), handoff.getByText("Slack channel"));

    // -- the next version
    b = beats.next;
    await page.goto(new URL(later, APP).href);
    await page.waitForLoadState("networkidle");
    const since = page.getByRole("heading", { name: /^Since version 1/ });
    await look(b.start - 0.2);
    await shoot(b.start - 0.2);
    await look(b.start + 1.2, since.locator(".."));

    // -- cards and captions, drawn with the product's own fonts
    const cards = await context.newPage();
    await cards.setViewportSize({ width: 1920, height: 1080 });
    await cards.goto(`${APP}/login`);
    const css = fs.readFileSync(path.join(__dirname, "cards.css"), "utf8");
    const draw = (html) => cards.evaluate(([h, c]) => { document.body.innerHTML = `<style>${c}</style>${h}`; return document.fonts.ready.then(() => 0); }, [html, css]);
    const still = async (t, html) => {
      await draw(html);
      const file = `card-${String(shots.length).padStart(3, "0")}.png`;
      await cards.screenshot({ path: path.join(TAKE, file), scale: "css" });
      shots.push({ t, file, card: true });
    };
    const logo = '<svg viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="#1c2522"/><path d="M6 11h20M6 21h20" stroke="#34413d" stroke-width="4" stroke-linecap="round"/><path d="M6 11h7" stroke="#e5533a" stroke-width="4" stroke-linecap="round"/><path d="M6 21h13" stroke="#57c78d" stroke-width="4" stroke-linecap="round"/></svg>';
    const bar = (p, needed) => `<div class="card open"><h1>Was the ad label up long enough?</h1><div class="bar"><i style="width:${p * 100}%"></i><b style="width:${Math.min(p, 2.8 / 47) * 100}%"></b>${needed ? '<u style="width:33.333%"></u>' : ""}</div><div class="ends"><span>0:00</span>${needed ? '<em>needed, 15.7 s</em>' : ""}<span>0:47</span></div></div>`;
    const steps = 45;
    for (let i = 0; i <= steps; i++) {
      const x = i / steps;
      await still(i ? 0.6 + x * 2.2 : 0, bar(x < 0.5 ? 2 * x * x : 1 - 2 * (1 - x) ** 2, false));
    }
    await still(at("open", "third"), bar(1, true));
    await still(at("open", "Cutcheck") - 0.15, `<div class="card name">${logo}<h1>Cutcheck</h1></div>`);
    const tools = [["Nemotron", "Nemotron 3.5 Super VL on Nebius Token Factory", "reads the video"], ["Tavily", "Tavily", "checks live facts"], ["Composio", "Composio", "handles the handoff"]];
    const close = (n, last) => `<div class="card close"><header>${logo}<h1>Cutcheck</h1></header><dl>${tools.map(([, who, what], i) => `<div class="${i < n ? "" : "wait"}"><dt>${who}</dt><dd>${what}</dd></div>`).join("")}</dl><p class="${last ? "" : "wait"}">A first pass. A person still decides.<span>github.com/keshav-kr-agrawal/cutcheck</span></p></div>`;
    await still(beats.close.start - 0.3, close(0));
    for (const [i, [cue]] of tools.entries()) await still(at("close", cue), close(i + 1));
    await still(at("close", "Cutcheck"), close(3, true));
    shots.sort((x, y) => x.t - y.t);

    const lines = parts.flatMap((p) => captions(beats[p.id].units));
    for (const [i, line] of lines.entries()) {
      await draw(`<div class="line"><span></span></div>`);
      await cards.evaluate((t) => { document.querySelector(".line span").textContent = t; document.documentElement.style.background = document.body.style.background = "transparent"; }, line.text);
      line.file = `line-${i}.png`;
      await cards.screenshot({ path: path.join(TAKE, line.file), clip: { x: 0, y: 960, width: 1920, height: 110 }, omitBackground: true, scale: "css" });
      line.end = Math.min(line.end + 0.35, lines[i + 1]?.start ?? Infinity);
    }
    fs.writeFileSync(path.join(TAKE, "take.json"), JSON.stringify({
      total, scale: 2, rehearsal: !FINAL, shots, views: views.sort((x, y) => x.t - y.t), clicks, lines,
      voice: Object.values(beats).map(({ start, audio }) => ({ start, audio })),
    }, null, 1));
    const time = (s) => new Date(s * 1000).toISOString().slice(11, 23).replace(".", ",");
    fs.writeFileSync(path.join(OUT, `${NAME}.srt`), lines.map((l, i) => `${i + 1}\n${time(l.start)} --> ${time(l.end)}\n${l.text}\n`).join("\n"));
  } finally {
    await browser.close();
  }

  const video = path.join(OUT, `${NAME}.mp4`);
  run(process.env.PYTHON ?? "python3", [path.join(__dirname, "compose.py"), TAKE, video]);
  console.log(`${video}, ${Math.floor(total / 60)}:${String(Math.round(total % 60)).padStart(2, "0")}${total > 178 ? ". Too long: the limit is three minutes." : ""}`);
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
