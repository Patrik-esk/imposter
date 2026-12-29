import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CATEGORIES } from '../public/words.js';
import { pickImposters, pickStarter, maxImposters, newRound, score, drawWords } from '../public/game.js';

test('Wortlisten sind vollständig und eindeutig', () => {
  assert.equal(new Set(CATEGORIES.map((c) => c.id)).size, CATEGORIES.length);
  for (const c of CATEGORIES) {
    assert.ok(c.words.length >= 20, c.id);
    assert.equal(new Set(c.words.map((x) => x.w)).size, c.words.length, c.id);
    for (const x of c.words) {
      assert.ok(x.w && x.h && x.w.length <= 60, `${c.id}: ${x.w}`);
      assert.ok(!x.w.toLowerCase().includes(x.h.toLowerCase()), `Hinweis verrät Wort: ${x.w}`);
      if (c.group === 'Bibel') assert.ok(x.r, `Bibelstelle fehlt: ${x.w}`);
      assert.ok(!/ß/.test(x.w + x.h));
    }
  }
});

test('Anzahl Imposter bleibt in der Minderheit', () => {
  assert.deepEqual([3, 4, 5, 6, 7, 20].map(maxImposters), [1, 1, 2, 2, 3, 3]);
});

test('Imposter werden gleichmässig verteilt', () => {
  const hits = [0, 0, 0, 0];
  for (let i = 0; i < 8000; i++) hits[newRound(Array(4).fill({}), { cats: ['einfach'], imposters: 1 }, [], []).imposters[0]]++;
  for (const h of hits) assert.ok(h > 1800 && h < 2200, String(hits));
});

test('Gespielte Wörter kommen erst wieder, wenn alle dran waren', () => {
  const all = CATEGORIES.find((c) => c.id === 'einfach').words.map((x) => x.w);
  assert.equal(drawWords(['einfach'], [], all.slice(1), 40)[0].w, all[0]);
  assert.equal(drawWords(['einfach'], [], all, 40).length, all.length);
});

test('Dieselbe Person beginnt nie zweimal nacheinander', () => {
  let last = -1;
  const hits = [0, 0, 0];
  for (let i = 0; i < 6000; i++) {
    const { starter } = newRound(Array(3).fill({}), { cats: ['einfach'], imposters: 1 }, [], [], last);
    assert.notEqual(starter, last);
    hits[last = starter]++;
  }
  for (const h of hits) assert.ok(h > 1850 && h < 2150, String(hits));
});

test('Imposter-Rolle gleicht sich aus, bleibt aber unvorhersehbar', () => {
  let spread = 0, repeats = 0, evenings = 3000;
  for (let e = 0; e < evenings; e++) {
    const times = [0, 0, 0, 0];
    let last = -1;
    for (let r = 0; r < 12; r++) { const [i] = pickImposters(times, 1); times[i]++; if (i === last) repeats++; last = i; }
    spread += Math.max(...times) - Math.min(...times);
  }
  assert.ok(spread / evenings < 1.1, `Abstand ${spread / evenings}`); // reiner Zufall: 3.5
  assert.ok(repeats > 0);
  assert.equal(new Set(pickImposters([5, 0, 0, 0, 0, 9, 1], 3)).size, 3);
});

test('Alle beginnen gleich oft, nie zweimal nacheinander', () => {
  for (const n of [3, 4, 6, 9]) for (let e = 0; e < 300; e++) {
    const starts = Array(n).fill(0);
    let last = -1;
    for (let r = 0; r < 4 * n; r++) {
      const s = pickStarter(starts, last);
      assert.notEqual(s, last);
      starts[s]++; last = s;
      assert.ok(Math.max(...starts) - Math.min(...starts) <= 2, starts.join());
    }
  }
});

test('Punkte', () => {
  const r = (suspects, guessOk, imposters = [0]) => score({ imposters, suspects, guessOk }, 5);
  assert.deepEqual(r([0], false), { winner: 'gruppe', gains: [0, 1, 1, 1, 1] });
  assert.deepEqual(r([0], true), { winner: 'imposter', gains: [2, 0, 0, 0, 0] });
  assert.deepEqual(r([1], false), { winner: 'imposter', gains: [3, 0, 0, 0, 0] });
  assert.deepEqual(r([0, 2], false, [0, 1]), { winner: 'imposter', gains: [0, 3, 0, 0, 0] });
});
