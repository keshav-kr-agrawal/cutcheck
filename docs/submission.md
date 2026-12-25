# Submission draft

For the Nebius AI Builder Hackathon. Lines in **[brackets]** need a person, or a fact that does not exist yet.

## Cutcheck: first-pass review for brand video before it goes live

An agency approving creator videos has to check that the ad label is there, that it stays long enough, that the price is right and that nobody promised too much. A person watching at double speed can see that a label exists. They cannot tell whether it stayed for a third of the video.

Cutcheck reads the cut, the caption and the brief, and gives the reviewer a short list of findings. Each one has its time in the video, the frames, the rule and a fix to send to the creator. The reviewer decides. It is a first pass, not legal advice.

## How it uses Nebius

All model work goes straight to **Nebius Token Factory**, using **NVIDIA Nemotron 3.5 Super VL**. It reads the brief into proposed fields, reads the text in the frames, finds the disclosure label and compares claims with the approved list.

The model never states a time. It says which numbered frames show the label, and code does the arithmetic against a rule kept as data. When the sampling cannot settle it, Cutcheck says so and asks a person.

**[Hosting: say where the worker runs, once it is deployed on Nebius AI Cloud.]**

## Partner tools

- **Tavily** reads the live product page and compares its price with the one on screen, looks for sources for claims, and watches the rule pages for changes.
- **Composio** holds the team's sign-ins and posts to Slack, adds a row to the campaign sheet and saves a Gmail draft. It never sends mail.

**[Run both with real accounts before claiming them.]**

## What it does not do

- Speech is checked from a caption file or script. Transcribing it on our own server is built but off by default. **[Switch it on, try it on real speech, then reword this.]**
- It does not check labels in live streams or audio-only posts.
- It has not been tuned on real creator cuts, and no agency has tested it.

## Still to do

- [ ] Score the real model with `evals/run.py --write` (see `docs/accuracy.md`), and copy the cost into `docs/cost.md`
- [ ] Try ten real cuts and count the wrong findings
- [ ] Host the demo (steps under "Put it on a public address" in `docs/setup.md`), and keep it up until 9 April 2027
- [ ] Record the video, under three minutes: `node demo/voice.cjs`, then `node demo/record.cjs --final` (see `docs/setup.md`). The voice is made with ElevenLabs, for the video only: the product does not use it
- [ ] Answer the feedback questions about Nebius and the partners, from real use
- [ ] Submit by 10 March 2027
