// Reine Spiellogik ohne Oberfläche.
import { CATEGORIES } from './words.js';

export const OWN = 'eigene';
export const maxImposters = (n) => Math.max(1, Math.min(3, Math.floor((n - 1) / 2)));

export function rand(n) { // gleichverteilt, 0 bis n-1
  const limit = Math.floor(2 ** 32 / n) * n;
  const buf = new Uint32Array(1);
  do crypto.getRandomValues(buf); while (buf[0] >= limit);
  return buf[0] % n;
}

export function shuffle(list) {
  const a = [...list];
  for (let i = a.length - 1; i > 0; i--) { const j = rand(i + 1); [a[i], a[j]] = [a[j], a[i]]; }
  return a;
}

export function wordPool(catIds, own) {
  const pool = CATEGORIES.filter((c) => catIds.includes(c.id))
    .flatMap((c) => c.words.map((x) => ({ ...x, c: c.label })));
  if (catIds.includes(OWN) && own.length >= 3) pool.push(...own.map((w) => ({ w, h: 'Eigenes Wort', c: 'Eigene Wörter' })));
  return pool;
}

// Zieht Wörter, die noch nicht dran waren. Ist alles gespielt, beginnt es von vorn.
export function drawWords(catIds, own, used, count) {
  const pool = wordPool(catIds, own);
  const fresh = pool.filter((x) => !used.includes(x.w));
  return shuffle(fresh.length ? fresh : pool).slice(0, count);
}

// Zieht k Imposter. Jedes Mal mehr als die seltenste Person senkt die Chance auf einen Viertel.
// Ausgeschlossen ist niemand, sonst liesse sich der Imposter abzählen.
export function pickImposters(times, k) {
  const min = Math.min(...times);
  return times.map((t, i) => ({ i, key: -Math.log((rand(2 ** 32) + 1) / 2 ** 32) * 4 ** Math.min(t - min, 50) }))
    .sort((a, b) => a.key - b.key).slice(0, k).map((x) => x.i);
}

// lastStarter: wer die letzte Diskussion begonnen hat, beginnt nicht gleich wieder (-1: niemand)
export function newRound(players, settings, own, used, lastStarter = -1) {
  const word = drawWords(settings.cats, own, used, 1)[0];
  if (!word) return null;
  const k = Math.min(settings.imposters, maxImposters(players.length));
  return {
    word, open: null, seen: [], phase: 'cards', suspects: [], guess: '', guessOk: false,
    imposters: pickImposters(players.map((p) => p.times ?? 0), k),
    starter: shuffle(players.map((_, i) => i).filter((i) => i !== lastStarter))[0], deadline: null, left: null,
  };
}

export const norm = (t) => t.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');

// Punkte: unentdeckt 3, enttarnt aber Wort erraten 2, Gruppe gewinnt je 1.
export function score(round, playerCount) {
  const caught = round.imposters.filter((i) => round.suspects.includes(i));
  const group = caught.length === round.imposters.length && !round.guessOk;
  const gains = Array.from({ length: playerCount }, (_, i) => {
    if (!round.imposters.includes(i)) return group ? 1 : 0;
    if (!caught.includes(i)) return 3;
    return round.guessOk ? 2 : 0;
  });
  return { winner: group ? 'gruppe' : 'imposter', gains };
}
