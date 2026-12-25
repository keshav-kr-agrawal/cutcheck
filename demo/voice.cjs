// Speaks demo/narration.json with ElevenLabs, one clip per part, and keeps the time of every word for the captions.
//   ELEVENLABS_API_KEY=... node demo/voice.cjs            (VOICE_ID picks another voice, --voices lists yours)
// A part is only spoken again when its words or the voice change. This is for the demo video. The product does not use it.
const { createHash } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { parts, wordsFrom } = require("./script.cjs");

const API = "https://api.elevenlabs.io/v1";
const VOICE = process.env.VOICE_ID ?? "nPczCjzI2devNBz1zQrb"; // Brian, a calm narrator every account has
const MODEL = "eleven_multilingual_v2";
const SETTINGS = { stability: 0.5, similarity_boost: 0.8, style: 0.1, use_speaker_boost: true, speed: 0.98 };
const OUT = path.join(__dirname, "out", "voice");
const headers = { "xi-api-key": process.env.ELEVENLABS_API_KEY ?? "", "content-type": "application/json" };

async function call(url, options) {
  const answer = await fetch(url, { headers, ...options });
  if (!answer.ok) throw new Error(`ElevenLabs answered ${answer.status}: ${(await answer.text()).slice(0, 300)}`);
  return answer.json();
}

(async () => {
  if (process.argv.includes("--voices")) {
    for (const v of (await call(`${API}/voices`)).voices) console.log(v.voice_id, v.name, Object.values(v.labels ?? {}).join(", "));
    return;
  }
  fs.mkdirSync(OUT, { recursive: true });
  let spent = 0;
  for (const [i, part] of parts.entries()) {
    const hash = createHash("sha256").update(JSON.stringify([part.spoken, VOICE, MODEL, SETTINGS])).digest("hex");
    const note = path.join(OUT, `${part.id}.json`);
    if (fs.existsSync(note) && JSON.parse(fs.readFileSync(note, "utf8")).hash === hash) continue;
    const answer = await call(`${API}/text-to-speech/${VOICE}/with-timestamps?output_format=mp3_44100_128`, {
      method: "POST",
      body: JSON.stringify({ text: part.spoken, model_id: MODEL, voice_settings: SETTINGS, previous_text: parts[i - 1]?.spoken, next_text: parts[i + 1]?.spoken }),
    });
    fs.writeFileSync(path.join(OUT, `${part.id}.mp3`), Buffer.from(answer.audio_base64, "base64"));
    const a = answer.alignment;
    fs.writeFileSync(note, JSON.stringify({ hash, words: wordsFrom(a.characters, a.character_start_times_seconds, a.character_end_times_seconds) }));
    spent += part.spoken.length;
  }
  console.log(`${OUT}: ${parts.length} parts, ${spent} characters spoken this time`);
})().catch((e) => {
  console.error(e.message);
  process.exit(1);
});
