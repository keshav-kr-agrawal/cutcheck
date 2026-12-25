// The words of the demo video. "[two point eight|2.8]" is spoken as the first and captioned as the second.
const MARK = /\[([^|\]]+)\|([^\]]+)\]/g;

const parts = require("./narration.json").map(({ id, text }) => {
  const units = [];
  let at = 0;
  const plain = (t) => t.split(/\s+/).filter(Boolean).forEach((w) => units.push({ shown: w, words: 1 }));
  for (const m of text.matchAll(MARK)) {
    plain(text.slice(at, m.index));
    at = m.index + m[0].length;
    const after = text.slice(at).match(/^[.,]/)?.[0] ?? "";
    at += after.length;
    units.push({ shown: m[2] + after, words: m[1].split(/\s+/).length });
  }
  plain(text.slice(at));
  return { id, units, spoken: text.replace(MARK, "$1") };
});

/** Word times from character times. */
function wordsFrom(characters, starts, ends) {
  const words = [];
  let word = null;
  characters.forEach((c, i) => {
    if (/\s/.test(c)) word = null;
    else if (word) Object.assign(word, { text: word.text + c, end: ends[i] });
    else words.push((word = { text: c, start: starts[i], end: ends[i] }));
  });
  return words;
}

/** What is captioned, with the time each piece is spoken. */
function timed(part, words) {
  let n = 0;
  return part.units.map((u) => {
    const own = words.slice(n, (n += u.words));
    if (own.length !== u.words) throw new Error(`The voice for "${part.id}" does not match the words. Run demo/voice.cjs again.`);
    return { shown: u.shown, start: own[0].start, end: own.at(-1).end };
  });
}

const wide = (units) => units.map((u) => u.shown).join(" ").length;

/** Lines of a few words: broken where the sentence breathes, and long phrases near the middle so that no word is left alone. */
function captions(units) {
  const phrases = [[]];
  for (const u of units) {
    const last = phrases.at(-1);
    const ended = last.length && (/[.?]$/.test(last.at(-1).shown) || (/,$/.test(last.at(-1).shown) && wide(last) > 24));
    if (ended) phrases.push([u]);
    else last.push(u);
  }
  const fit = (line) => {
    if (wide(line) <= 56) return [line];
    const middle = line.findIndex((_, i) => wide(line.slice(0, i + 1)) >= wide(line) / 2);
    return [...fit(line.slice(0, middle)), ...fit(line.slice(middle))];
  };
  return phrases.flatMap(fit).map((l) => ({ text: l.map((u) => u.shown).join(" "), start: l[0].start, end: l.at(-1).end }));
}

module.exports = { parts, wordsFrom, timed, captions };
