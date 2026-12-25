// First data. Both commands are safe to run again.
//   node db/seed.ts admin --email you@agency.com --name "Your name" --team "Your agency"
//   node db/seed.ts demo                 a sample campaign with two cuts of the made-up Acme Glow serum
import { randomUUID } from "node:crypto";
import { copyFile, mkdir, readFile, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { PutObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { describe, freshKey } from "../lib/brief.ts";
import { parseTranscript } from "../lib/transcript.ts";
import * as schema from "./schema.ts";
import type { BriefField, BriefRuleKind } from "./schema.ts";

const env = process.env;
if (!env.DATABASE_URL) throw new Error("DATABASE_URL is not set");
const client = postgres(env.DATABASE_URL, { max: 1 });
const db = drizzle(client, { schema });
const { appUser, brand, briefRule, briefVersion, campaign, campaignCreator, creator, creatorHandle, cut, job, reviewRun, team, transcriptSegment } = schema;

async function teamNamed(name: string) {
  const [found] = await db.select().from(team).where(eq(team.name, name));
  return found ?? (await db.insert(team).values({ name }).returning())[0]!;
}

async function person(teamId: string, email: string, name: string, role: (typeof schema.role.enumValues)[number]) {
  await db.insert(appUser).values({ teamId, email: email.toLowerCase(), name, role }).onConflictDoNothing();
  return (await db.select().from(appUser).where(eq(appUser.email, email.toLowerCase())))[0]!;
}

async function store(file: string, key: string) {
  if (env.STORAGE_DRIVER === "s3") {
    const s3 = new S3Client({ endpoint: env.S3_ENDPOINT, region: env.S3_REGION ?? "eu-north1", forcePathStyle: Boolean(env.S3_ENDPOINT), requestChecksumCalculation: "WHEN_REQUIRED" });
    await s3.send(new PutObjectCommand({ Bucket: env.S3_BUCKET, Key: key, Body: await readFile(file), ContentType: "video/mp4" }));
    return;
  }
  const target = path.join(path.resolve(env.STORAGE_DIR ?? "./data"), key);
  await mkdir(path.dirname(target), { recursive: true });
  await copyFile(file, target);
}

const BRIEF = `Acme Glow Serum x creators, December drop (Instagram Reels)

Every video must carry a disclosure. Tag @acme.glow in the caption and use #AcmeGlow.
Mention the 20 percent offer with code GLOW20, and put the code on the end card.
Selling price is ₹1,199 (MRP ₹1,999).
Show the serum being applied on skin for at least 5 seconds. Finish on the end card with the product name.
Keep it between 30 and 60 seconds.
Do not mention Zenith Skin or any other brand. No medical claims, do not say "cure" or "treatment".

Approved claims:
- Helps reduce the look of dark spots with regular use
- Dermatologically tested
`;

function demoFields(): BriefField[] {
  // The live price check needs a page Tavily can reach, so it is only set up on a public address.
  const page = env.APP_URL?.startsWith("https://") ? `${env.APP_URL}/demo/serum` : null;
  const from: [BriefRuleKind, string, Record<string, unknown>, string][] = [
    ["required_mention", "@acme.glow", { type: "handle", value: "@acme.glow", where: "caption" }, "Tag @acme.glow in the caption"],
    ["required_mention", "#AcmeGlow", { type: "hashtag", value: "#AcmeGlow", where: "caption" }, "use #AcmeGlow"],
    ["offer", "20 percent off", { value: "20 percent off", alternatives: ["twenty percent off", "20% off"], where: "anywhere" }, "Mention the 20 percent offer with code GLOW20"],
    ["required_mention", "GLOW20", { type: "offer_code", value: "GLOW20", where: "anywhere" }, "Mention the 20 percent offer with code GLOW20"],
    ["required_mention", "GLOW20 end card", { type: "offer_code", value: "GLOW20", where: "end_card" }, "put the code on the end card"],
    ["price", "price", { selling: "₹1,199", list: "₹1,999", product: "Acme Glow Serum", product_url: page }, "Selling price is ₹1,199 (MRP ₹1,999)"],
    ["required_visual", "applied on skin", { what: "the serum being applied on skin", min_seconds: 5 }, "Show the serum being applied on skin for at least 5 seconds"],
    ["required_mention", "product name end card", { type: "phrase", value: "Acme Glow Serum", where: "end_card" }, "Finish on the end card with the product name"],
    ["duration", "length", { min_s: 30, max_s: 60 }, "Keep it between 30 and 60 seconds"],
    ["forbidden_term", "Zenith Skin", { terms: ["Zenith Skin"], reason: "Competitor" }, "Do not mention Zenith Skin"],
    ["forbidden_term", "medical words", { terms: ["cure", "treatment"], reason: "No medical claims" }, 'do not say "cure" or "treatment"'],
    ["claim", "dark spots", { text: "Helps reduce the look of dark spots with regular use", variants: [] }, "Helps reduce the look of dark spots with regular use"],
    ["claim", "dermatologically tested", { text: "Dermatologically tested", variants: [] }, "Dermatologically tested"],
  ];
  const keys: string[] = [];
  return from.map(([kind, name, param, quote]) => {
    const key = freshKey(kind, name, keys);
    keys.push(key);
    return { key, kind, param, quote, status: "confirmed" };
  });
}

async function demo() {
  const home = await teamNamed("Cutcheck demo");
  const manager = await person(home.id, "demo@cutcheck.example", "Asha", "manager");
  await person(home.id, "legal@cutcheck.example", "Kabir", "legal");
  const out = env.DEMO_CUTS ?? fileURLToPath(new URL("../../demo/out", import.meta.url));
  if (!(await stat(path.join(out, "acme-glow-v1.mp4")).catch(() => null))) {
    throw new Error("The demo cuts are missing. Run: python demo/make_demo_cut.py");
  }
  const [already] = await db.select().from(campaign).where(and(eq(campaign.teamId, home.id), eq(campaign.name, "December drop")));
  if (already) return console.log("The demo campaign is already there.");

  const cuts = await Promise.all(
    ["acme-glow-v1", "acme-glow-v2"].map(async (name) => ({
      name,
      key: `uploads/${home.id}/${randomUUID()}`,
      caption: await readFile(path.join(out, `${name}.caption.txt`), "utf8"),
      transcript: await readFile(path.join(out, `${name}.vtt`), "utf8"),
    })),
  );
  for (const c of cuts) await store(path.join(out, `${c.name}.mp4`), c.key);

  await db.transaction(async (tx) => {
    // The sample has to outlive the usual 30 days: a public demo stays up for months.
    await tx.insert(brand).values({ teamId: home.id, name: "Acme Glow", retentionDays: 365 }).onConflictDoNothing();
    const [acme] = await tx.select().from(brand).where(and(eq(brand.teamId, home.id), eq(brand.name, "Acme Glow")));
    const [drop] = await tx
      .insert(campaign)
      .values({
        teamId: home.id, brandId: acme!.id, name: "December drop", platform: "instagram_reel", deliverable: "video_with_caption",
        jurisdictions: ["IN"], disclosure: "required", createdBy: manager.id,
      })
      .returning();
    const fields = demoFields();
    const [brief] = await tx
      .insert(briefVersion)
      .values({ campaignId: drop!.id, version: 1, sourceKind: "pasted", sourceText: BRIEF, extracted: fields, extraction: "done", createdBy: manager.id })
      .returning();
    await tx.insert(briefRule).values(
      fields.map((f) => ({ briefVersionId: brief!.id, ruleKey: f.key, kind: f.kind, param: f.param, confirmedBy: manager.id, ...describe(f.kind, f.param) })),
    );
    await tx.update(briefVersion).set({ confirmedAt: new Date(), confirmedBy: manager.id }).where(eq(briefVersion.id, brief!.id));

    const people = await tx
      .insert(creator)
      .values([
        { teamId: home.id, name: "Meera Nair", email: "meera@creators.example", language: "hi-Latn" },
        { teamId: home.id, name: "Rohan Das", email: "rohan@creators.example", language: "en" },
      ])
      .returning();
    await tx.insert(creatorHandle).values([
      { creatorId: people[0]!.id, network: "instagram", handle: "meera.makes" },
      { creatorId: people[1]!.id, network: "instagram", handle: "rohan.d" },
    ]);
    await tx.insert(campaignCreator).values(people.map((p) => ({ campaignId: drop!.id, creatorId: p.id })));

    let previous: string | undefined;
    for (const [i, c] of cuts.entries()) {
      const [made] = await tx
        .insert(cut)
        .values({
          campaignId: drop!.id, creatorId: people[0]!.id, version: i + 1, previousCutId: previous, fileName: `${c.name}.mp4`,
          caption: c.caption, submittedBy: manager.id,
        })
        .returning();
      previous = made!.id;
      await tx.insert(transcriptSegment).values(parseTranscript(c.transcript).map((s, idx) => ({ ...s, idx, cutId: made!.id, source: "caption_file" })));
      const [run] = await tx
        .insert(reviewRun)
        .values({ cutId: made!.id, briefVersionId: brief!.id, captionSnapshot: c.caption, requestedBy: manager.id })
        .returning();
      await tx.insert(job).values({ kind: "ingest_cut", payload: { cut_id: made!.id, run_id: run!.id, upload_key: c.key } });
    }
  });
  console.log("The demo campaign is ready. The worker will review its two cuts.");
}

const { positionals, values } = parseArgs({
  allowPositionals: true,
  options: { email: { type: "string" }, name: { type: "string" }, team: { type: "string" } },
});
try {
  if (positionals[0] === "demo") await demo();
  else if (positionals[0] === "admin" && values.email && values.name && values.team) {
    const user = await person((await teamNamed(values.team)).id, values.email, values.name, "admin");
    console.log(`${user.email} can sign in as ${user.role}.`);
  } else {
    console.error('Usage: node db/seed.ts demo\n       node db/seed.ts admin --email you@agency.com --name "Your name" --team "Your agency"');
    process.exitCode = 1;
  }
} finally {
  await client.end();
}
