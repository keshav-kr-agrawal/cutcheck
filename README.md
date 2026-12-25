# Cutcheck: first-pass review for brand video before it goes live

Cutcheck reads a video cut, its caption and the campaign brief, and gives a reviewer a short list of findings, each with its time in the video, the frames, the rule and a suggested fix. A person decides. It is not legal advice.

**Run it** (needs Docker and a [Token Factory](https://tokenfactory.nebius.com) key):

```bash
cp .env.example .env
```

Fill in the three values at the top and set `DEMO_MODE=1`, then:

```bash
docker compose --profile demo up -d --build
```

Open <http://localhost:3000>.

- [Setup](docs/setup.md): your own team, a public address, the partner tools, backups, tests
- [How it is built](docs/architecture.md)
- [How accurate it is](docs/accuracy.md), and the command that measures it
- [What a review costs](docs/cost.md)
- [Submission draft and what is left to do](docs/submission.md)

**Status, 25 December 2026.** The product in sections 6 and 9 is built and tested with a stand-in for the model. It has not yet been run against the real Nemotron model, Tavily or Composio, or tried on real creator cuts. Object storage was tested with a local S3 server, not with Nebius Object Storage. Speech to text is built and off by default, and has not been tried with a real speech model. Not built: the live and audio disclosure rules, and Airtable and Jira.

The rest of this file is the brief the product was built from, corrected where the live sources said something else.

---

This document is the build context for Cutcheck, a review tool for influencer and brand video. It is written to be handed to a coding agent as the single source of truth so that the agent can build without coming back with questions. It describes the problem, the user, the rules the product checks, the feature surface, what the Nebius platform actually provides, the data model, the build order, the demo, and the parts that are genuinely hard.

Read section 16 first if you only have five minutes. It lists what this document could not verify.

## 1. What is being built, in one paragraph

A reviewer drops in a video cut and the campaign brief. Cutcheck watches the whole cut, reads the on-screen text and the caption, and returns a list of findings, each pinned to a timestamp and a named rule: the disclosure label is missing from the start of the caption, the on-screen #ad is visible for 2.1 seconds where the guideline for a 60 second video without a label in its caption requires 20, the spoken claim "clinically proven" is not in the approved claim sheet, the price said on screen does not match the price on the brand's product page today, the end card is missing the offer code, the creator says "collab" which is not one of the permitted disclosure words. Each finding carries the frame it came from, the rule it breaks, and a suggested fix the reviewer can paste back to the creator. The reviewer accepts or overrides each finding, and the verdict goes out through the tools the team already uses: a Slack message in the campaign channel, a row in the campaign sheet, a reply to the creator with the timestamped fixes.

The promise is not "AI for marketing compliance". It is that a reviewer can go from a 60 second cut to a decision in under two minutes, with every objection backed by a timestamp and a rule, instead of watching at 2x and hoping they did not miss the third second where the label disappeared.

## 2. Who this is for

Three kinds of team, in the order they are worth building for.

**An influencer marketing agency of 5 to 50 people.** It runs 4 to 20 campaigns at a time for different brands. Each campaign has 5 to 60 creators. Each creator sends 1 to 4 cuts. Somebody on the team has to watch every cut before it is approved, because the agency, not the creator, is the party the brand will call when a post goes wrong. The reviewer is usually a 24 year old account executive who is also running the creator group chat, chasing invoices, and writing the report. They are not a lawyer and they are not paid to be one.

**An in-house brand marketing team of 2 to 15 people.** It has a legal or regulatory affairs function somewhere else in the building, which reviews maybe one cut in ten because it has no capacity for the rest. The marketing team signs off the other nine on its own judgment.

**A creator management company or a large creator's own team.** It reviews its own roster's brand work before submission because a rejected cut costs a week and a payment.

The first two are the buyers. The third is a user but rarely a payer.

Two things follow from that shape and they drive most of the design.

First, the unit of work is not the video. It is the video against a specific brief for a specific brand on a specific platform. The same 45 second cut can be compliant for one campaign and non-compliant for another, because the brief changes the required mentions, the disclosure obligation, the claim set, and the platform changes where the label has to sit and for how long. Any data model that treats "video" as the record will fail on the second campaign.

Second, the output that matters is not a score. It is a list of things a human being can act on, in the order they matter, each with a timestamp they can jump to and a sentence they can send to the creator. A tool that returns "72 percent compliant" gets opened once and never again.

## 3. How the work happens today, and where it breaks

This section is the problem statement. Each item is a failure that repeats every campaign.

### 3.1 The review is a person watching at 2x

The reviewer opens a shared drive folder with 30 files named `final_v3_REAL_final.mp4`, watches each one on a laptop, and keeps the brief open in another tab. A 60 second cut takes about 4 minutes to review properly: 30 seconds to watch, then scrubbing back to check the label, the price, the offer, the logo, and the claim. At 40 cuts in a campaign that is most of two days of one person's week, and it is the part of the job that gets compressed when the campaign is late, which it always is.

### 3.2 The rules are timing rules, and humans are bad at timing

The disclosure requirement is not just "is #ad there". It is where it is and how long it stays. In India a label at the start of the caption is enough when the post has a caption. When it has none, or the caption does not carry the label, the label has to be on the video, and one shown for the first second of a 90 second video fails the duration requirement. In the US the disclosure should be in the video itself. A reviewer can see that a label exists. Estimating whether it stayed for a third of the runtime is not something a human does by eye, so it is not checked at all, and the failure only appears when someone complains.

### 3.3 The brief is prose and the checks are implicit

A brief says "creator must mention the 20 percent offer, must not make medical claims, must show the product in use for at least five seconds, must tag the brand, must not mention competitors". Nothing in that sentence is machine readable, and the reviewer is holding it in their head while watching. When a different reviewer covers for them, the standard changes. When the brand asks why a cut was approved, there is no record of what was checked.

### 3.4 Claims drift from the approved set

The brand has an approved claim list, usually in a legal email thread from three months ago. The creator paraphrases. "Helps support immunity" becomes "boosts your immunity". "Up to 40 percent off" becomes "40 percent off". Nobody compares the cut to the approved set, because the approved set is in an email and the cut is in a drive folder. This is the finding that costs the most money, because a substantiated-claim complaint goes to the brand, not to the creator.

### 3.5 The price and the offer are live facts

A cut is reviewed on the 3rd and posted on the 21st. The price on screen was correct when the brief was written. The product page changed on the 11th. Nobody rechecks, because rechecking means opening the brand's site and comparing a number to a frame, and there are 40 cuts.

### 3.6 The verdict lives in the wrong place

The reviewer's notes go into a WhatsApp message to the creator, a comment on the drive file, and a line in a spreadsheet, in three different formats. When the creator sends v4, nobody diffs it against v3, so a fixed finding can quietly come back and a new break can go unnoticed because the reviewer only rechecks what they complained about last time.

### 3.7 The cost of all of this

Take an agency doing 8 campaigns a month with 20 cuts each: 160 cuts. At 4 minutes of review per cut that is about 10.5 hours a month of one person's time, and that is the optimistic case where nothing goes wrong. The cost is not the hours. It is that the review is shallow, uneven between reviewers, undocumented, and stops happening when the team is busy, which is exactly when the volume of cuts is highest.

## 4. Users and what each one needs

### 4.1 Reviewer (account executive)

Needs a queue, a fast player, findings pinned to timestamps, and a one-click way to send the list to the creator. Needs to be able to disagree with a finding in one click and have that disagreement stick. Needs to see what changed since the last version.

### 4.2 Campaign manager

Needs the state of the campaign: how many cuts are in, how many are cleared, which ones are stuck, and which creator is holding up the schedule. Needs the brief to be a structured object so the same checks run for every creator on the campaign, not a PDF that each reviewer reads differently.

### 4.3 Brand side (client, limited access)

Needs to see the verdict and the evidence for any cut without being given edit rights, and needs a record that the agency checked the things the brand asked to be checked. This is the artefact that protects the agency when something goes wrong.

### 4.4 Legal or regulatory reviewer

Needs only the cuts that are high risk, with the specific claim and its source, not the whole queue. Needs to be able to add a ruling that becomes a rule for every future cut in that campaign.

### 4.5 Creator (external, no account)

Needs a plain list of fixes with timestamps, in the language they work in, without being asked to log into another tool. Usually this is an email or a WhatsApp message.

### 4.6 Administrator

Needs the rule set to be editable, versioned, and attributable, because the rules change and a finding has to be explainable six months later against the version that was live at the time.

## 5. What the rules actually require, as of December 2026

This is the part most tools get wrong. The checks have to come from the actual text, not from a model's memory of it. Everything below was read from the source on 25 December 2026 and the sources are listed in section 17.

### 5.1 India: the ASCI influencer guidelines

The Advertising Standards Council of India requires a disclosure label on any advertisement published by an influencer where there is a material connection with the advertiser. The parts that are checkable by machine:

- **Permitted words.** The label has to use one of the listed words: Advertisement, Ad, Sponsored, Collaboration, Partnership, Employee, Free gift, Affiliate. The guidelines also accept the "Paid Partnership" tag on Instagram and the "Includes Paid Promotion" tag on YouTube. A creator writing "collab" or "sp" or "thanks to Acme" is not using a permitted label. This is a text check against a closed list, and it is the single highest-yield check in the product.
- **Placement.** The label must be upfront, prominent and hard to miss, and a viewer must not have to click "more" to see it. A label only in the bio, at the end of the caption or buried in a group of hashtags fails. The ASCI pages do not give a number of lines. "Within the first two lines and 125 characters" is Cutcheck's reading, is marked as such in the registry, and can be edited.
- **Caption-less video and stories.** If there is no accompanying text, the label must be superimposed over the video and be clearly visible.
- **Duration, which is arithmetic.** These apply to a video **without accompanying text**. The FAQ says that when there is a caption, the disclosure goes in the caption. Cutcheck therefore applies them when there is no caption, when the caption has no permitted label, or when the brief asks for a label on screen. For a video of 15 seconds or less the label must stay for at least 3 seconds. For a video longer than 15 seconds and shorter than 2 minutes the label must stay for at least one third of the length. For a video of 2 minutes or longer the label must stay for the entire duration of the section in which the brand or its features are mentioned.
- **Language.** The disclosure must be in English or in the language of the advertisement.
- **Virtual influencers.** They must also say that the viewer is not dealing with a real person.
- **Health and finance advice.** The 2023 addendum, included in the 2025 PDF, asks influencers who give it to show their qualifications.
- **Live and audio.** In a live stream the label must be announced at the beginning and the end. In audio the label must be announced at the start and the end and around breaks.

The duration rules are the reason this product can exist. They are exact, they are stated in seconds and fractions, and no human being checks them by eye.

### 5.2 United States: the FTC endorsement guides

16 CFR Part 255 requires disclosure of a material connection, clearly and conspicuously. Section 255.0(f) defines clear and conspicuous in a way that is unusually mechanical: a visual representation needs a disclosure in the visual portion, an audible one needs it in the audible portion, both means both, and a disclosure in both is more likely to qualify. A visual disclosure has to stand out by size, contrast, location and the length of time it appears. On social media the disclosure should be unavoidable, and it must not be contradicted by anything else in the communication.

The FTC's own guidance for influencers adds the operational points a checker can use: disclosures are likely to be missed if they appear only on a profile page, at the end of a post, or behind a "more" click; a disclosure mixed into a group of hashtags is a problem; for video the disclosure should be in the video and not only in the description; vague terms like "sp", "spon" and "collab" do not work. (ftc.gov refused automated reading during the build, so the registry entry for this is a paraphrase and says so. Section 255.0 was read from eCFR.)

What this means for the product: "present" is not the check. Position in the frame, size relative to the frame, contrast, and duration are the check, and those are measurable from the sampled frames plus a bounding box.

### 5.3 What is not checkable, and must not be pretended

Truthfulness of a claim is not checkable by this tool. Substantiation is a legal judgment about evidence the brand holds. Whether a creator genuinely used the product is not checkable from a video. Whether a testimonial is typical is not checkable. The product must mark those as "needs a human" rather than produce a confident finding, because a confident wrong finding is worse than no finding in a tool whose entire value is that a reviewer can trust the list.

### 5.4 Why the rules have to be data, not prompt text

The ASCI list of permitted words will change. The duration thresholds could change. A campaign can add its own rules. If the rules live inside a prompt, every change is a code change and every historical finding becomes unexplainable. So the rules live in a versioned registry in the database, each finding points at a rule version, and the prompt is assembled from the registry at run time.

## 6. The feature surface

Grouped by the four things the product does: it turns a brief into rules, it turns a video into evidence, it turns the two into findings, and it moves the findings to the people who act on them.

### 6.1 Campaign and brief intake

- Create a campaign with a brand, a platform (Instagram Reel, Instagram Story, YouTube video, YouTube Short, TikTok, X), a deliverable type (video with caption, video without caption, story frames), and a due date per creator.
- Paste the brief as text, or upload the PDF or DOCX the brand sent. Extract a structured brief: required mentions (handle, hashtag, link, offer code), required visual elements (product in use, logo, end card), forbidden content (competitor names, prohibited claim words, prohibited music note), required claims and approved claim variants, price and offer as displayed, required disclosure, duration bounds, and any brand-specific rule the brief states in prose.
- Every extracted field is shown to the human for confirmation before it becomes a rule. The extraction is a proposal, not a fact. This is the difference between a tool that is trusted and a tool that silently invents requirements.
- The structured brief is versioned. Editing it after cuts have been reviewed creates a new version and marks which findings were made against the old one.

### 6.2 Cut intake

- Upload a video file, or paste a link to a file in the team's drive.
- Capture the caption text exactly as it will be posted, because the caption is where the disclosure usually lives and where the permitted-word check runs.
- Optional: the creator's script or transcript, if the team already has one.
- Store the file, its duration, frame rate, resolution, and a content hash. The hash is what lets the system know a "new" file is actually the same cut renamed, which happens constantly.
- Version chain: a cut belongs to a creator and a campaign, and v4 links to v3. The review of v4 can be a diff against v3.

### 6.3 The review run

This is the core. It runs as a job, not in a request, because a 3 minute video takes tens of seconds to a couple of minutes to process and reviewers submit in batches.

1. **Probe and sample.** Read duration and dimensions. Build a sampling plan: a base rate of roughly one frame every 1.5 to 2 seconds for the body, plus denser sampling in the first 5 seconds and the last 5 seconds, where labels and end cards live, plus scene-change frames so a hard cut to an end card is never missed. Every frame has an exact timestamp, which stays in code. The model gets frame ids only, so it cannot be tempted to do the arithmetic (see 10.1).
2. **On-screen text pass.** One call per batch of frames, asking only for what is legible: supers, hashtags, handles, prices, offer codes, logos, disclaimers, and the frame ids they appear in. Structured output, frame ids, no prose.
3. **Disclosure pass.** A second, focused pass over the frames in the first five seconds and any frame with text in it: is a permitted label present, where in the frame, how large relative to the frame, and in which frame ids. The model returns frame ids, not seconds. Code converts frame ids to a time range and does the arithmetic against the rule version. This split is deliberate: models are unreliable at "how many seconds was it on screen" and reliable at "which of these labelled frames contain it".
4. **Caption pass.** Text only, against the permitted-word list, the placement rule, the required hashtags, the required handle, and the required link.
5. **Claim pass.** Extract every factual or health or efficacy or price claim made on screen and in speech, then match each against the approved claim set with a similarity threshold, and flag paraphrases that drift in meaning rather than wording. The model proposes a mapping with a confidence and a quote; anything below the threshold becomes "unverified claim" for a human.
6. **Live fact pass.** For price, offer, availability and product name, fetch the brand's current page through Tavily and compare the number or string on screen to the number or string live today. This is the only pass whose answer can change between two reviews of the same cut, which is correct, because that is how reality works.
7. **Brief pass.** The structured brief as a checklist: required mentions present, product visible for the required duration, logo present, end card present, forbidden terms absent, competitor mentions absent.
8. **Assemble findings.** Each finding gets a rule id and version, a severity, a timestamp range or a text span, the frame evidence, a quoted observation, and a fix sentence. Deterministic checks (duration, count, exact string) are computed in code and cannot be overridden by the model. Judgment checks carry a confidence and are always shown as judgment.

### 6.4 The review screen

- Video player with the findings as markers on the timeline, coloured by severity, so the reviewer can jump to each one.
- Each finding is a card: what the rule says, what was observed, the frame, the fix, and three buttons (accept, override with a reason, mark as not applicable to this campaign).
- A summary bar that answers the only question the reviewer has first: can this go out, what must change, and what needs a human.
- The brief, always visible next to the video, because the reviewer is checking the cut against the brief and not against their memory.
- A diff view against the previous version of the cut: what was fixed, what came back, what is new.

### 6.5 Decisions and the record

- Every accept, override and not-applicable is stored with the user, the time, and the reason. Overrides are the training signal for the campaign's own rule set: if the same rule is overridden by the same team three times with the same reason, the campaign gets a suggestion to change the rule, and a human decides.
- A per-cut verdict record that can be exported as a PDF for the brand: what was checked, what was found, what the reviewer decided, and which rule versions were live. This is the artefact that answers "why did you approve this" six months later.
- Nothing in the product ever says "compliant" or "legally approved". The verdict language is "cleared by review", "changes requested", "needs legal". The tool is a first pass, and the wording has to keep that honest.

### 6.6 Handoff through the tools the team already uses

- **Slack**: post the verdict in the campaign channel with the findings list and a link. One message per cut, not one per finding.
- **Google Sheets or Airtable**: one row per cut with campaign, creator, version, verdict, count of findings by severity, reviewer, and timestamp. This is the campaign tracker most agencies already keep, and writing to it is the difference between a tool and a demo.
- **Gmail**: a reply to the creator thread with the fixes, in plain language, with timestamps. Drafted, never auto-sent. The reviewer reads it and sends it.
- **Linear or Jira**: optional, for teams that track rework as tickets.
- Every outbound action goes through Composio, which holds the OAuth for the team's accounts, so the product never stores a Google or Slack token itself.

### 6.7 Administration

- Rule registry with versions, effective dates, and the source text of each rule.
- Team and role management: reviewer, campaign manager, brand viewer, admin.
- Retention: creator videos are pre-launch material. Default retention of 30 days for the video file with the findings kept, configurable per brand, and a hard delete that removes the file and the derived frames.
- Audit log of every finding, decision and outbound message.

## 7. What the Nebius platform actually gives you

The hackathon requires the entry to use Nebius AI Cloud or Nebius Token Factory, and the rules are specific: if the project uses hosted model inference, it must go to Token Factory directly, not through a router or a third party provider. So the whole model path is Token Factory.

### 7.1 Token Factory

- OpenAI-compatible API. Base URL `https://api.tokenfactory.nebius.com/v1/`, bearer key in the `Authorization` header. The official quickstart uses the standard `openai` Python and JS clients pointed at that base URL, so there is no new SDK to learn and no lock-in beyond the base URL and the model id.
- API keys are created in the Token Factory console, shown once, and can be revoked.
- Image input is documented and works as `image_url` content parts, either a public URL or a base64 data URL. The documentation notes a real gotcha: some image hosts refuse Token Factory's fetcher and return a 422, in which case you download the frame and send it as base64. Cutcheck should always send base64 frames from its own storage, which removes that failure mode entirely.
- Structured output and tool calling are available on the model this product uses, which is what makes the frame-id contract in 6.3 enforceable rather than aspirational.

### 7.2 Nemotron 3.5 Super VL, the model this product is built on

Read from the Nebius model page on 25 December 2026:

- 121B parameter multimodal model from NVIDIA, licensed under OpenMDW-1.1.
- Input: text, image and video. Output: text.
- Context: 1M tokens. This is the number that makes the product practical, because a full brief, a rule set, a transcript and dozens of labelled frames fit in one request without chunking gymnastics.
- Tool calling: available. Reasoning: available. Structured output: available. Streaming: available. Responses API: available.
- Public serverless endpoint pricing: $0.30 per 1M input tokens, $0.06 per 1M cached input tokens, $0.90 per 1M output tokens. A dedicated endpoint on reserved GPUs is $0.323 per minute per replica.
- The page also lists a dedicated endpoint as available, which matters only if volume ever justifies it. For a hackathon build it does not.

Why this model for this product, in one line: the job is to reason about what is visible in a sequence of frames together with a long written brief and a rulebook, which is exactly a long-context vision-language task, and it is the model the NVIDIA bonus prize is judged on.

### 7.3 What a review actually costs

Worked example, with the assumption stated because the tokenization of image input is not published in what I read:

- A 60 second cut, sampled at one frame per 1.5 seconds plus denser first and last five seconds, produces about 50 frames.
- Frames are sent in batches of 8 to 10 per call with a fixed system prompt and the rule set, which is the same on every call and therefore cacheable at the $0.06 rate.
- Text in: the system prompt and rules are roughly 3k tokens and are cached. Per batch, the frame descriptions and instructions are a few hundred tokens. Output per batch is a structured object of a few hundred tokens.
- As built, a 47 second cut gives 64 frames, and because more than one pass looks at a frame, about 165 images in 23 to 24 calls. If a frame costs one to two thousand input tokens, that is $0.05 to $0.10 at $0.30 per 1M, plus about a cent for text and output.
- Caching is automatic and best effort. There is no way to guarantee the $0.06 rate.

So a review costs cents, not dollars. The $25 in Token Factory credits from the Builder Program is therefore not a constraint on the build. Measure the real number on day one with the `usage` field rather than trusting this paragraph, and put the measured number in [docs/cost.md](docs/cost.md). It has not been measured yet.

### 7.4 Nebius AI Cloud, and the honest compute answer

- GPU on-demand prices read from the Nebius pricing page on 25 December 2026: L40S from $1.55 per GPU-hour, RTX PRO 6000 $1.80, H100 $4.50, H200 $5.40, B200 $8.50. Preemptible instances start lower, from around $0.74 to $0.99 per GPU-hour depending on the card, and spot prices move.
- CPU instances from $0.06 per CPU-hour (Intel Ice Lake) and $0.13 (AMD EPYC Genoa).
- Object storage Standard at $0.0147 per GiB-month, egress at $0.0150 per GiB. Block volumes from $0.0530 per GiB-month. Managed Kubernetes is free, you pay for the nodes.

The honest answer on compute: this product does not need a GPU cluster. Its heavy AI work is inference, which is priced per token on Token Factory. What it does need from Nebius AI Cloud is somewhere to run the worker, the queue and the frame storage, which is CPU and object storage, and that is cheap. A 4 vCPU worker at $0.13 per CPU-hour is about $0.52 an hour if left on continuously, so $25 of AI Cloud credit is roughly 48 hours of an always-on worker, or two weeks if the worker is only up during working hours, or the entire build if the worker runs locally during development and is deployed only for the demo and the judging period. That last option is what the build order in section 11 assumes.

The one place a GPU would genuinely be needed is self-hosted speech to text, discussed in 7.5. If that is built, it is a short batch job on a preemptible L40S, and the cost of transcribing a 60 second cut is a fraction of the hourly rate. It is not a reason to rent a cluster.

### 7.5 Speech, and staying inside the rule

The ASCI and FTC requirements are explicitly audio and visual. A disclosure announced at the start of the audio counts, and a claim made only in speech is still a claim. So the product needs the spoken words with timings.

Three options, in order of preference:

1. **The creator's own caption file or the platform's auto-caption export.** Free, exact, and often available. If the team has it, use it. This is the v1 path.
2. **A speech to text model self-hosted on Nebius AI Cloud.** A short GPU job on a preemptible L40S, batched across the campaign's cuts. This keeps the "core AI workload on Nebius" promise intact and costs cents per video.
3. **A third party ASR API.** This is the option that quietly breaks the eligibility rule, because speech to text for a video review tool is part of the core AI workload. If a third party is used, say so in the submission and accept that the "uses Nebius for its core AI" claim gets weaker. Do not do it by accident.

For the hackathon build, ship option 1 with option 2 as a stretch, and be explicit in the submission about which one is running.

## 8. Tavily and Composio: what they add, what they cost

Both are optional for eligibility and both have their own Best Use prize. Both are also genuinely useful here, which is the only reason to include them.

### 8.1 Tavily

- The API is a single endpoint per operation: search, extract, crawl, map, and research, with `https://api.tavily.com/search` as the common entry point and a bearer token. Parameters that matter here are `search_depth`, `include_domains`, `max_results`, `include_raw_content`, and date filters.
- Pricing: a free tier with 1,000 API credits a month and no card, pay as you go at $0.008 per credit, and a $30 a month plan with 4,000 credits. The hackathon's Builder Program adds $25 in Tavily credits, which at pay-as-you-go rates is a little over 3,000 credits.
- What Cutcheck uses it for, all three of which are load bearing rather than decorative:
  1. **Live price and offer verification.** Fetch the brand's product page for the SKU named in the brief and extract the current price, the strikethrough price, and the offer terms, then compare with what is on screen. Cache the extracted value for the day so 40 cuts in one campaign do not cost 40 searches.
  2. **Policy currency.** Fetch the regulator's current guidance page and the platform's current branded content rules on a schedule, hash the text, and open a review task when it changes. This is what stops the rule registry from going stale, which is the failure mode of every compliance tool.
  3. **Claim source check.** For a claim that names an external fact (an award, a certification, a comparison, a ranking), search for a primary source and record the URL next to the finding. This never decides truth. It gives the human reviewer the link they would otherwise spend ten minutes looking for.

### 8.2 Composio

- Composio holds the OAuth for the team's apps and exposes tools to execute against them, with connect links per user, tool discovery by intent, and sessions that can load tools as a task unfolds. The docs describe 1,500+ apps, with the pricing page saying 2,000+.
- Free tier: up to 3 members, 10,000 tool calls a month, a one time $2 in credits. That is enough for the whole hackathon build and enough for a small agency's real volume.
- What Cutcheck uses it for: posting the verdict to Slack, appending the row to the campaign sheet, drafting the creator email in Gmail, and optionally creating the rework ticket. The important design decision is that Composio is used for authorization and execution, not as a generic "agent can do anything" layer: the product decides the exact actions and their arguments, and Composio carries the credentials.

### 8.3 Why not skip the partners

A version of this product without Tavily checks price against a number a human typed into the brief, which is the thing that goes stale. A version without Composio emails a PDF and asks the team to copy the rows into the sheet by hand. Both would still demo, and both would be worse products. Since the partners also carry their own prize money and the integration is a day of work each, there is no reason to skip them.

## 9. The data model

Enough detail to settle arguments, not a migration file.

### 9.1 Core entities

- `brand` and `team`: the agency or brand that owns the account, and the users in it with roles.
- `campaign`: brand, platform, deliverable type, start and end dates, and the disclosure obligation (required, not required, unclear). One campaign has many creators.
- `brief_version`: campaign, version number, source (pasted text, uploaded file), extracted JSON, and the human confirmation state of each field. Immutable once confirmed; edits create a new version.
- `brief_rule`: brief_version, rule kind (required mention, forbidden term, required visual, claim, price, duration, custom), the parameter, and the human who confirmed it.
- `rule_registry_entry`: the global rules, separate from campaign rules. Each entry has a code (for example `ASCI_DISCLOSURE_LABEL_WORD`, `ASCI_DISCLOSURE_DURATION_LE_15S`, `FTC_CC_VISUAL_PRESENCE`), a version, an effective date, the human readable text, the source URL, and a check type (`deterministic` or `judgment`). Findings point here.
- `creator`: name, handle per platform, contact email. No account required.
- `cut`: creator, campaign, version number, previous cut id, file reference, duration, dimensions, frame rate, content hash, caption text, submitted at.
- `frame_sample`: cut, timestamp, storage reference, and the sampling reason (base, scene change, head, tail).
- `transcript_segment`: cut, start, end, text, source (caption file, self-hosted ASR, creator supplied). Optional in v1.
- `review_run`: cut, brief_version, model id and version, rule versions used, started and finished, token usage, cost estimate, status, error.
- `finding`: review_run, rule_registry_entry version or brief_rule, severity, check type, timestamp start and end or text span, observation quote, fix sentence, confidence, frame_sample evidence, and state (open, accepted, overridden, not applicable).
- `finding_decision`: finding, user, action, reason, timestamp.
- `policy_snapshot`: URL, fetched at, content hash, extracted value (for a price, a number; for a policy page, a summary), and the Tavily operation used.
- `delivery`: cut, channel (slack, sheet, gmail, linear), target identifier, payload, external id, status, timestamp.

### 9.2 Rules the schema must enforce

- A finding must point at exactly one rule version, and that version must exist. No free text rules in findings.
- A deterministic finding cannot be created by the model. It is created by code, and the model's output can only supply the observation it is computed from (for example, the frame ids where a label was visible).
- A review run records the model id and the rule versions it used, so a verdict can be reproduced.
- A cut's content hash is unique per campaign, so re-uploading the same file does not create a second review. A corrected caption is a new review of the same cut.
- Deleting a video file must cascade to frames and transcript, but must not delete findings or decisions, which are the record.
- Decisions are append only. An override is a new row, never an update.

### 9.3 Identifiers and matching

- Platform handles are stored per platform and normalised, because the same creator is `@name` on Instagram and `@name_` on YouTube.
- Price comparisons store the raw string seen on screen and the raw string fetched live, plus parsed numbers, because "Rs 1,299" and "₹1,299" and "1299" are the same price and "MRP ₹1,999, now ₹1,299" is two numbers.
- Claim matching stores the model's proposed match, the similarity score, and the human's confirmation. The claim set is per campaign, inherited from a brand level set.

## 10. The hard problems that decide whether this ships

Each of these can kill the product on its own. They are listed in the order they will hurt.

### 10.1 Timestamps from a vision model

Vision language models are unreliable at reporting precise times. Ask for "how long was the label on screen" and you get a plausible wrong number. The fix is architectural, not prompt tuning: never ask the model for a time. Ask which of a numbered set of frames contain the thing, and convert frame ids to time in code. Then the duration is exact to the sampling interval, and the sampling plan is designed around the rule (dense at the head and tail, scene changes always sampled) so the interval never exceeds the tolerance the rule needs. Get this wrong and the most impressive feature in the demo becomes the one that produces a wrong number in front of a judge.

### 10.2 The judgment boundary

Some checks are arithmetic: a permitted word is present or not, the label stayed for the required fraction, the price matches. Some are judgment: does this paraphrase of a claim drift, is this product use substantial enough. If judgment checks are presented with the same certainty as arithmetic ones, reviewers stop trusting the whole list after the first false positive. So the interface has to separate them, the severity model has to separate them, and the deterministic ones have to be visibly computed rather than generated.

### 10.3 False positives are the whole ballgame

A reviewer who gets 14 findings on a clean cut will not open the tool a second time. The design target is not recall, it is precision on the top five. That means a high threshold for surfacing, a "why this is here" line on every finding, and a campaign level learning loop from overrides. Expect the first version to be too noisy and budget a week for calibration against real cuts, not synthetic ones.

### 10.4 Speech, and the eligibility trap

Covered in 7.5. The decision that matters is made before the build, not during it, because retrofitting self-hosted ASR in the last week is how hackathon projects end up disqualifying themselves from the "uses Nebius for the core AI" claim.

### 10.5 Hinglish and mixed language captions

Indian creator content is routinely Hindi or Hinglish written in Latin script, sometimes in Devanagari, with English brand names inside it. The disclosure check has to find `#ad` inside that, and the claim check has to read a claim written half in Hindi. Test on real Indian creator captions early. This is also where a generic English-only compliance tool visibly fails, which is an argument for building this from India rather than a limitation.

### 10.6 Video token cost and the 1M context temptation

A 1M context invites sending everything. That is the wrong instinct: it is slower, it costs more, and it makes the model's attention worse, not better. Sample deliberately, cache the fixed prefix, send batches, and aggregate in code. Measure the real token cost per review on day one and keep it in the repo.

### 10.7 The video input path is not fully documented

The model page lists video as an input modality. The documented chat completions example shows images. So v1 must be frame sampling with `image_url` base64 parts, which is documented and works, and video input is an optimisation to verify later, not a dependency. If video input does work, it changes the sampling design, not the product.

### 10.8 Confidential pre-launch material

Creator cuts are unreleased campaign material. Holding them means holding something the brand would not want leaked. Retention defaults, deletion that actually deletes, no public bucket, and a clear statement in the submission about where the files live. This is also why the demo should use a cut made for the demo, not a real brand's unreleased work.

### 10.9 The diff between versions

The most valuable thing a reviewer can see is what changed since they last looked, and it is also the hardest to compute well, because a re-cut changes frame timing and the model's descriptions are not stable across runs. Anchor the diff on findings, not frames: the same rule at roughly the same point in the video is the same finding. Accept that the diff is approximate and label it as such.

### 10.10 Nobody buys a new tool mid-campaign

Adoption happens between campaigns. So the product has to be useful in a single campaign without a migration: paste a brief, upload three cuts, get a list. No setup wizard, no onboarding call, no import of last year's data. The first ten minutes decide it.

## 11. Build order

Ten working weeks, assuming evenings and weekends with some full days, which is the realistic shape for a solo student build. The deadline is 11 March 2027, and the last five days are for the video and the submission, not for features.

**Week 1: the spine, with no AI.** Upload a video, probe it, sample frames, store them, and show a player with a timeline. Brief intake as a form with structured fields. A findings table with a fake rule. If this week slips, the project is in trouble, because everything else hangs off it.

**Week 2: the first real pass on Token Factory.** Token Factory account, API key, one call that reads 8 labelled frames and returns structured JSON about on-screen text. Measure tokens and cost. This week ends with a number in the repo, not a feeling.

**Week 3: disclosure detection and the arithmetic.** The frame id contract, the label detection pass, the code that turns frame ids into a duration, and the ASCI duration rules as data. This is the week the product becomes real, because this is the check nobody else does.

**Week 4: caption and claim checks.** Permitted word list, placement, required mentions, and the claim extraction plus match against an approved set with a threshold. First calibration pass against ten real cuts from one campaign.

**Week 5: Tavily.** Live price and offer verification, with caching, plus the policy snapshot job. Handle the failure cases: page changed, product discontinued, price not found. A missing price must not become a finding.

**Week 6: the review screen.** Findings as timeline markers, accept and override, the brief side by side, the verdict language. This is the week that decides whether the product feels like a tool or a demo.

**Week 7: Composio.** Slack, the campaign sheet, the Gmail draft. Test accounts, one real workspace. Drafts only, never auto-send.

**Week 8: the record.** Verdict PDF, audit log, retention and delete, the diff between versions.

**Week 9: hardening and calibration.** Run 30 cuts through it, count false positives, fix the worst three, cut the noisiest rule or move it behind a flag. Write the README setup section properly, add the license, make the demo deployment work from a clean clone.

**Week 10: the video, the write-up, the submission.** Script, record, edit, upload, and fill the Devpost form. The video is not optional polish. It is one of four equally weighted judging criteria and the only one a judge can evaluate in three minutes.

What to cut if time runs short, in order: the diff view, the Linear integration, the PDF export, the transcript. What never gets cut: the disclosure duration check, the review screen, the Slack handoff, the video.

## 12. The demo video script

Under three minutes, because judges are not required to watch beyond that. One cut, one campaign, real interface, no slides except the opening card.

- **0:00 to 0:12.** The problem in one sentence over a shot of a timeline being scrubbed: 40 cuts, one reviewer, and the label has to be on screen for a third of the video. Then the product name.
- **0:12 to 0:30.** A campaign already set up: brief on the left as a checklist, three cuts queued. Drop in a 47 second cut and paste its caption.
- **0:30 to 1:05.** The review runs. Show the frames being sampled and the model call happening, briefly, because technological implementation is a judged criterion and a black box scores nothing. Then the findings appear.
- **1:05 to 1:45.** Walk the three findings that matter. One: the on-screen `#ad` is visible from 0.4 seconds to 3.1 seconds, and for a 47 second video whose caption has no permitted label the guideline requires at least 15.7 seconds, so it fails, with the frames and the arithmetic on screen. Two: the caption says `collab`, which is not a permitted label word, and the permitted list is on screen next to it. Three: the price on the end card says 1,299 and the brand's live product page, fetched through Tavily a second ago, says 1,199. Each finding shows its rule and its source.
- **1:45 to 2:05.** Override one finding, with a reason, and show the override recorded. This is the moment the tool proves it is a tool for professionals and not an oracle.
- **2:05 to 2:25.** Send the verdict. Slack message appears in the campaign channel, row appears in the sheet, Gmail draft to the creator with the three fixes and their timestamps. Say plainly that the email is a draft.
- **2:25 to 2:45.** Close on the architecture in one line: Nemotron 3.5 Super VL on Nebius Token Factory for the visual reasoning, Tavily for live facts, Composio for the handoff, and the worker on Nebius AI Cloud. Then the honest line: this is a first pass, the human still decides, and here is the repo.

Rules for the video: record the real interface, do not fake a finding, keep the cursor still, and never say "revolutionary" or "seamless".

## 13. The hackathon fit, and the rules that constrain it

Read from the official rules and the Devpost pages on 25 December 2026.

### 13.1 Eligibility

India is on the eligible country list in section 3 of the Official Rules, so a resident of India who is above the age of majority can enter, solo or as a team. The submission period opened on 18 December 2026 at 10:00 am Pacific and closes on 11 March 2027 at 12:00 pm Pacific, which is 12 March 2027 at 1:30 am India time. The Devpost page header shows a 3:00 pm EST figure and the deadline line shows 12:00 pm PST; the rules say Pacific, so treat 12:00 pm Pacific as the real deadline and submit a day early. Judging runs to 9 April 2027 and winners are announced around 27 April 2027.

### 13.2 What the entry must contain

- A public code repository on GitHub, GitLab or Bitbucket with all source, assets and setup instructions, and an OSI-approved open source license at the root that shows up in the About section. MIT is the simplest choice.
- A URL to a working demo, hosted application or test build. If the project only runs locally, the repository with install instructions is acceptable, but for this product a hosted demo is far stronger because the whole value is visual.
- A text description that names the Nebius products used and explains how.
- Answers to the feedback questions about Nebius products and partner technologies.
- Selection of the partner tools used.
- A demonstration video under three minutes, public on YouTube, with audio explaining how the project uses Nebius.

### 13.3 Judging

Stage one is a pass or fail on whether the project meets the requirements and reasonably applies Nebius AI Cloud or Token Factory. Stage two scores four criteria equally: technological implementation, presentation and documentation, potential impact, and quality of the idea. Note the fourth criterion's wording: a creative, non-obvious use of Nebius and evidence that the team understands the problem space. That is where a product with a specific, documented problem and an unusual technical core beats a generic assistant.

### 13.4 Prizes

Grand Prize $20,000, second $15,000, third $10,000, plus Best Use of NVIDIA at $5,000 for a meaningful use of Nemotron 3.5 Super VL, Best Use of Tavily at $5,000 in Tavily credits for a functional runtime call to the Tavily API, and Best Use of Composio at one year of Composio Pro plus $4,000 in instant credits. A project can win one overall prize and one bonus prize. Building on all three partner technologies therefore keeps three bonus prizes live at once, which is a reason to keep the Tavily and Composio integrations in scope rather than treating them as optional.

### 13.5 The restrictions that actually bite

- **When the work may be built.** Projects must be newly created, or if they existed before the submission period, significantly updated after 18 December 2026, and the entry should explain how. Cutcheck does not exist yet, so this is clean, and it must stay clean: do not paste in code from another project of yours without being able to explain what was newly built.
- **One project, one entry.** Multiple submissions are allowed but each must be unique and substantially different. Do not enter Cutcheck twice with cosmetic changes.
- **No sponsor support.** The project must not have been developed with financial or preferential support from Nebius or Devpost. The Builder Program credits are explicitly part of the rules, so using them is fine; a private arrangement would not be.
- **Free for judges until judging ends.** The demo has to stay up and free to use until 9 April 2027, which means keeping the hosted worker alive past the submission date. Budget for that in section 7.4's numbers.
- **Third party IP.** Music, trademarks and brand assets in the demo video need permission. Use a cut made for the demo with your own assets.
- **Language.** Everything in English.

### 13.6 Credits and access, practically

Join the Nebius Builder Program early, because approval can take up to two business days, and the credits are $25 in Token Factory, $25 in AI Cloud, and $25 in Tavily. Additional credits can be requested through the Nebius Discord, and the rules say requests are granted at the sponsor's discretion with the project's resource needs as a factor. Tavily's own free tier is 1,000 credits a month with no card, and Composio's free tier is 10,000 tool calls a month, so the partner side needs no payment either. The honest total: this build is possible with zero cash spend if the worker runs locally during development and on credits for the demo, and the only real cash risk is leaving a cloud worker running for six weeks after submission, which at CPU prices is tens of dollars, not hundreds.

## 14. The stack

Boring on purpose. Every hour spent on infrastructure is an hour not spent on the two things that decide this entry: the disclosure arithmetic and the video.

- **Frontend and app server.** Next.js with the App Router and TypeScript, Tailwind for styling, server actions for the small mutations. Hosted with the worker from the same compose file. Vercel is possible with `STORAGE_DRIVER=s3`, where the browser uploads straight to the bucket, and a worker address the app can reach. The review screen is the only screen that needs care.
- **Database.** Postgres, either plain Postgres 16 on the same VM as the worker or a hosted free tier. Drizzle for the schema and migrations. The data model in section 9 is small enough that there is no reason for anything else.
- **Queue.** Postgres with `SELECT ... FOR UPDATE SKIP LOCKED`, or Redis with a small worker library if that is already familiar. A review run takes tens of seconds; it does not need a distributed system.
- **Worker.** Python 3.12 with FastAPI for the internal endpoints, `ffmpeg` and `ffprobe` for probing and frame extraction, the `openai` Python client pointed at `https://api.tokenfactory.nebius.com/v1/`, `tavily-python`, and the Composio SDK. Python rather than Node because ffmpeg orchestration, frame handling and the OpenAI-compatible client are all better trodden there.
- **Storage.** S3-compatible object storage. Nebius Object Storage at $0.0147 per GiB-month keeps the whole thing inside Nebius and costs cents for a demo, with signed URLs so the browser streams video without proxying through the app.
- **Auth.** Email magic link is enough. The brand viewer role gets a signed link, not an account.
- **Deployment.** The app, the worker and Postgres on one Nebius AI Cloud CPU instance with docker compose, and a nightly `pg_dump` to wherever the files are stored. One instance, one compose file, one command to bring it up, because the judges may need to run it.
- **What not to add.** No Kubernetes, no vector database, no message broker, no separate inference service, no custom model. Every one of those is a week and none of them is judged.

## 15. What this is not

- It is not a legal opinion and it must never be described as one. It produces findings a human decides on.
- It is not a truth detector. It checks claims against an approved set and against live sources; it does not establish whether a claim is true.
- It is not a video editor. It does not fix the cut, it tells a human what to fix.
- It is not a social listening or analytics tool. It does not measure performance after posting.
- It is not a general purpose agent that browses on its own. The passes are fixed, the tools are fixed, and the model does not choose its own actions. That constraint is why the output is reliable enough to be useful.
- It is not a replacement for the reviewer. The product's own language, in the interface and in the submission, has to say so, because the first question every agency asks is whether it is trying to replace them.

## 16. What is uncertain, and what to verify before building on it

1. **Video as a direct model input.** The Nemotron 3.5 Super VL model page lists video among its input modalities, but the Token Factory chat completions documentation I read shows image parts only. The published API schema does have a `video_url` content part, found during the build. It has not been tried with this model, and its cost is not stated. The build in section 11 assumes frame sampling, which is documented.
2. **Token cost of an image.** The published prices are per token; how many tokens an image becomes is not stated on the pages I read. Measure it with the `usage` field on the first real request and replace the estimate in 7.3 with the measured number.
3. **The ASCI guideline version.** The rules quoted in section 5.1 are from the 2025 PDF, which has the same labels and thresholds as the 2024 one and adds two addenda. The URL and date are in the rule registry. The FAQ and do's and don'ts pages leave "Affiliate" out of their label lists; the guideline includes it, so Cutcheck does. Check again before launch, because the permitted word list and the duration thresholds are the two things this product depends on most.
4. **Platform label mechanics.** The Instagram Paid Partnership tag and the YouTube paid promotion setting are named as acceptable disclosures in the ASCI material, but their exact rendering (where the label appears, whether it is inside the video frame) varies by app version and by placement. The product should treat a platform tag as satisfying the disclosure only when the brief says it does, and should not assume the tag is visible in the video file itself, because it is not.
5. **Whether Composio's free tier covers the demo.** 10,000 tool calls a month and 3 members is the published free tier. Confirm at signup, and keep the demo inside one workspace so the call count stays trivial.
6. **Whether Tavily's hackathon credits stack with the free tier.** The Builder Program grants $25 in Tavily credits and Tavily's own free tier gives 1,000 credits a month. Assume they are separate pools until the account page says otherwise.
7. **The exact deadline instant.** The rules say 12:00 pm Pacific on 11 March 2027 and the Devpost page shows both an EST figure and a PST figure. Submit by 10 March 2027 to make the ambiguity irrelevant.
8. **Whether the demo must stay up for judging.** The rules require the project to be available free of charge until the judging period ends on 9 April 2027. Confirm this applies to a hosted demo and plan the hosting cost accordingly.
9. **Whether an Indian entrant needs anything beyond residency.** The rules list India as an eligible country and require the age of majority. Prize payment involves a W-8BEN for non-US winners. Nothing else is stated, but read section 8 and 9 of the rules before submitting.
10. **Real demand.** Everything in section 2 is a hypothesis built from how agency review work is described publicly and how the rules are written, not from interviews. Ten conversations with reviewers before week 1 would change the feature order. If they cannot happen, the demo cut and the rule set are the next best evidence, and the submission should not claim market validation it does not have.

## 17. Sources checked for this document

All read on 25 December 2026.

- Nebius AI Builder Hackathon, Devpost overview: https://nebiusaibuilderhackathon.devpost.com/
- Nebius AI Builder Hackathon, Official Rules (eligibility list, submission requirements, judging criteria, prizes, restrictions): https://nebiusaibuilderhackathon.devpost.com/rules
- Nebius AI Builder Hackathon, Resources page (partner tracks and what each Best Use prize requires): https://nebiusaibuilderhackathon.devpost.com/resources
- Nebius model page, Nemotron 3.5 Super VL (parameters, modalities, pricing, endpoint types): https://nebius.com/models/nvidia/Nemotron-3.5-Super-VL
- Nebius Token Factory quickstart (base URL, OpenAI compatibility, key handling): https://docs.tokenfactory.nebius.com/quickstart
- Nebius Token Factory, create chat completion API reference: https://docs.tokenfactory.nebius.com/api-reference/inference/create-chat-completion
- Nebius Token Factory, vision capabilities (image parts, URL and base64, the 422 image host note): https://docs.tokenfactory.nebius.com/api-reference/examples/vision-capabilities
- Nebius Token Factory, switch from OpenAI: https://docs.tokenfactory.nebius.com/switch
- Nebius AI Cloud pricing (GPU, CPU, storage, networking): https://nebius.com/prices
- Nebius AI Cloud documentation index: https://docs.nebius.com
- Tavily API reference introduction (endpoint, auth, parameters): https://docs.tavily.com/documentation/api-reference/introduction
- Tavily pricing (free tier, pay as you go, plans): https://www.tavily.com/pricing
- Composio documentation (tools, auth, sessions, app count): https://docs.composio.dev/
- Composio pricing (free tier limits, tool call allowances): https://composio.dev/pricing
- ASCI, Guidelines for Influencer Advertising in Digital Media (PDF, disclosure labels, placement, duration rules): https://www.ascionline.in/social/wp-content/uploads/2024/03/ASCI-Guidelines-Influencer-Advertising-In-Digital-Media-1.pdf
- ASCI, Influencer Guidelines 2025 PDF: https://www.ascionline.in/social/wp-content/uploads/2025/04/ASCI-Influencer-Guidelines.pdf
- ASCI, influencer advertising FAQs (live streams, audio, caption-less video, permitted labels): https://www.ascionline.in/social/faqs/
- ASCI, influencer do's and don'ts: https://www.ascionline.in/social/dos-dont/
- eCFR, 16 CFR 255.0, definition of clear and conspicuous: https://www.ecfr.gov/current/title-16/section-255.0
- eCFR, 16 CFR 255.5, disclosure of material connections: https://www.ecfr.gov/current/title-16/section-255.5
- FTC, Disclosures 101 for Social Media Influencers: https://www.ftc.gov/business-guidance/resources/disclosures-101-social-media-influencers

## 18. If you are the coding agent building this

Start with section 11 weeks 1 to 3 and do not touch Tavily, Composio or the UI until the disclosure arithmetic works end to end on one real cut. The frame id contract in 10.1 is the piece everything else assumes; build it first and test it with a video where you know the answer.

Keep the rule registry as data from day one. Write the ASCI duration rules as three separate entries with their thresholds in the parameters, not as one clever function, because they will be edited by a non-engineer.

Never let the model produce a number that the interface presents as measured. The model reports which labelled frames contain a thing. Code measures.

When the documentation in this file conflicts with what you find in the live Nebius, Tavily, Composio or ASCI pages, the live page wins, and update the line in this file that is now wrong. The whole point of this document is that the next person can trust it.

