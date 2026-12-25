# How it is built

```
browser ── web (Next.js) ──┐
                           ├── Postgres 16: records, rules and the job queue
           worker (Python) ┘
             ├── ffmpeg: probe, sample frames
             ├── Token Factory: Nemotron 3.5 Super VL
             ├── Tavily: live price, claim sources, rule pages
             └── Composio: Slack, Sheets, Gmail draft, Linear
```

## The one idea that matters

The model never gives a time. It gets frames named `F0001`, `F0002` and so on, and says which of them show the label. It is not told when each frame is from. Code turns the names back into times and does the arithmetic.

Sampling cannot show the exact moment a label appears, only that it did so between two frames. So code looks again with extra frames at each edge, then keeps a shortest and a longest possible duration. If the rule is met or broken either way, that is the answer. If it depends on which one is right, the finding goes to a person.

## Where things are

| Part | File |
| --- | --- |
| Rules, as data | `rules/registry.json` |
| Frame ids to time | `worker/cutcheck/timing.py` |
| Sampling | `worker/cutcheck/media.py` |
| Model calls and answer shapes | `worker/cutcheck/passes.py`, `model.py` |
| One function per kind of rule | `worker/cutcheck/evaluators.py` |
| The review, start to finish | `worker/cutcheck/review.py` |
| Changes between versions | `worker/cutcheck/diff.py` |
| Tables and the limits they enforce | `web/db/schema.ts`, `web/drizzle/` |
| Who may do what | `web/lib/access.ts` |

## What the database enforces

- A finding points at one rule version. A measured finding must come from code, with its working, and cannot carry a confidence.
- Findings, decisions, verdicts, rule versions and the audit log can be added to and never changed.
- One file is reviewed once per campaign, whatever it is called.

## Choices the brief left open

- **A corrected caption is a new review of the same cut.** The same file cannot be uploaded twice, and a caption fix does not need a new file.
- **Frames go to the model without timestamps.** The brief asked for both timestamps and "never ask for a time". Leaving them out is the stricter reading.
- **Speech** comes from a caption file or a pasted script. With `SPEECH_MODEL` set, the worker listens for itself when there is neither, using an open Whisper model on its own processor. It can mishear, so a finding that rests on it is shown as judgment and never as measured. With no transcript and no speech model, the affected checks say that speech was not checked.
