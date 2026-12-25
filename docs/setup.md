# Setup

## Try it on your own machine

You need Docker, and a Token Factory key from <https://tokenfactory.nebius.com>.

```bash
cp .env.example .env
```

Fill in `POSTGRES_PASSWORD`, `INTERNAL_TOKEN` and `NEBIUS_API_KEY`, and set `DEMO_MODE=1`. Then:

```bash
docker compose --profile demo up -d --build
```

Open <http://localhost:3000>. "Open as campaign manager" shows a sample campaign with two versions of a cut made for the demo. The cuts are drawn by `demo/make_demo_cut.py`, so no real brand's work is involved.

Without `NEBIUS_API_KEY` everything opens, but reviews stop with a message saying the key is missing.

## Use it with your team

Leave `DEMO_MODE=0`, start it, and create the first administrator:

```bash
docker compose up -d --build
```

```bash
docker compose run --rm migrate node db/seed.ts admin --email you@agency.com --name "Your name" --team "Your agency"
```

Sign in with that address. The link comes by mail when `SMTP_URL` is set. Until then it is written to the web log:

```bash
docker compose logs web | grep /auth/
```

Add the rest of the team under Settings, People.

## Put it on a public address

On a machine with ports 80 and 443 open and a domain pointing at it, set `DOMAIN` and an `https://` `APP_URL`, then:

```bash
docker compose --profile public up -d --build
```

Caddy gets the certificate. One 4 vCPU instance is enough: the heavy work is inference, which runs on Token Factory. Only the web app is reachable from outside. The worker and the database are not published, and the web app itself only listens on the machine's own address.

For a public demo set `DEMO_MODE=1` and add `--profile demo`. Every visitor shares one demo team, so they see each other's changes. `DEMO_DAILY_REVIEWS` limits what they can spend on reviews, brief readings and translations together. Visitors cannot delete videos, change brand settings or connect accounts, but they can upload, and other visitors see it. Look in now and then. Set `MAX_VIDEO_SECONDS=90` as well, because a long video costs more to review.

### On a new Nebius AI Cloud machine

1. Create an instance with 4 vCPUs, 16 GB of memory, a 50 GB disk, Ubuntu and a public address. No GPU is needed.
2. In its security rules, open ports 22, 80 and 443 and nothing else.
3. Point your domain's A record at the address.
4. Sign in to the machine and install Docker:

```bash
curl -fsSL https://get.docker.com | sudo sh
```

5. Clone this repository, copy `.env.example` to `.env` and fill it in. Generate each password with `openssl rand -hex 24`.
6. Start it with `sudo docker compose --profile public --profile demo up -d --build`.
7. Open the address, sign in as campaign manager and check that both sample cuts were reviewed.

## Speech to text

Without a transcript, speech is not checked. Set `SPEECH_MODEL=large-v3-turbo` in `.env` to have the worker listen for itself. It needs about 4 GB of free memory and downloads about 1.6 GB on first use. `small` needs less and is weaker in Hindi. The sound stays on your machine.

What it hears can be wrong, so the review marks those findings as judgment. A supplied transcript always wins.

## Partner tools

Each one works on its own. Without its key, the feature says it was not checked or not sent, and nothing else changes.

| Key | What it turns on |
| --- | --- |
| `TAVILY_API_KEY` | Live price and availability, sources for claims, and a daily check for changes to the rule pages |
| `COMPOSIO_API_KEY` | Slack message, Google Sheets row, Gmail draft, Linear issue |

After setting the Composio key, an administrator connects each account under Settings, Connected tools. Cutcheck can run exactly four Composio actions, listed in `worker/cutcheck/handoff.py`. Mail is only ever saved as a draft.

## Files, deletion and backups

- Videos are private. They are served only to someone signed in to the team, or through a brand link for a cut that has a verdict.
- A brand's videos are deleted after 30 days, or the number of days set under Brands. The file, its frames and its transcript go. Findings and decisions stay.
- `STORAGE_DRIVER=s3` keeps files in object storage, for example Nebius Object Storage. Keep the bucket private. Browsers upload straight to it, so it needs a CORS rule that allows `PUT` from your `APP_URL` with the `content-type` header.
- A database dump is written every night to `backups/` in the same storage and kept for 14 days. Transcripts and sign-ins are left out. A dump on the same disk does not survive losing that disk, so use object storage for anything that matters.

To restore a dump into an empty database called `restored`:

```bash
docker compose exec db createdb -U cutcheck restored
```

```bash
docker compose exec worker sh -c 'pg_restore --no-owner --exit-on-error -d "${DATABASE_URL%/cutcheck}/restored" /data/backups/cutcheck-YYYY-MM-DD.dump'
```

## What leaves your servers

- **Token Factory** gets the frames, the caption, the transcript and the brief. It never gets the sound.
- **Tavily** gets the address of the product page. For a claim about an award, a certification or a comparison it also gets the brand's name and the quoted words, to look for a source. Leave its key out if that is too much for unreleased work.
- **Composio** gets the message you send.

Beyond that there is only sign-in mail, the download when someone adds a cut by link, and the one-time download of the speech model from Hugging Face if you switch it on.

## Record the demo video

Start a fresh demo, so that Rohan has no cut yet. You need Node, ffmpeg, and Python with Pillow. Then:

```bash
python demo/make_demo_cut.py
```

```bash
npm install --no-save playwright && npx playwright install chromium
```

```bash
ELEVENLABS_API_KEY=your-key node demo/voice.cjs
```

```bash
APP_URL=http://localhost:3000 node demo/record.cjs
```

The words are in `demo/narration.json`. The voice is made first and sets the pace, so after changing a sentence, run the last two commands again. Only the changed parts are spoken again. The key needs ElevenLabs' text to speech permission. `VOICE_ID` picks another voice.

The recorder goes through the real product and stops if the review does not say what the narration says. It writes `rehearsal.mp4` and its subtitles to `demo/out`, marked as a rehearsal. Add `--final` once the real model is running. The narration also names Tavily and Composio, so have both working before you publish it.

## Work on the code

You need Node 22, Python 3.12, Postgres 16 and ffmpeg.

```bash
cd worker && python -m venv .venv && .venv/bin/pip install -e . pytest pytest-xdist ruff && .venv/bin/pytest -q -n 4
```

```bash
cd web && npm ci && npm test && npx tsc --noEmit
```

The worker tests use a Postgres they may create and drop databases on, set with `TEST_DATABASE_URL`. Model answers in the tests come from `worker/tests/stub_token_factory.py`, which is a stand-in that knows the demo cuts. It shows that the code around the model is right. It says nothing about how well the model reads a video.
