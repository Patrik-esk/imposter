import { CATEGORIES } from './words.js';
import { OWN, maxImposters, drawWords, wordPool, newRound, score, norm } from './game.js';
import { call, onlineReady } from './online.js';

const $ = (s, el = document) => el.querySelector(s);
const app = $('#app');
const esc = (t) => String(t ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

// ---------- Speicher ----------
const load = (k, d) => { try { return JSON.parse(localStorage.getItem(`imposter.${k}`)) ?? d; } catch { return d; } };
const save = (k, v) => { try { localStorage.setItem(`imposter.${k}`, JSON.stringify(v)); } catch { /* Speicher voll oder gesperrt */ } };

const S = {
  screen: 'home', back: 'home',
  settings: { imposters: 1, hint: 'aus', timer: true, minutes: 3, cats: ['einfach'], ...load('settings', {}) },
  own: load('own', []), used: load('used', []),
  players: load('players', [{ name: '', points: 0 }, { name: '', points: 0 }, { name: '', points: 0 }]),
  round: load('round', null),
  lastStarter: load('lastStarter', ''), name: load('name', ''), session: load('session', null),
  room: null, skew: 0, peeked: false, picks: [], linkCode: '',
};
// Angefangene Runden aus älteren Versionen kennen die Namensliste noch nicht
if (S.round && !S.round.seen) Object.assign(S.round, { open: null, seen: Array.from({ length: S.round.turn ?? 0 }, (_, i) => i) });
S.settings.cats = S.settings.cats.filter((id) => id === OWN || CATEGORIES.some((c) => c.id === id));
const persist = () => {
  save('settings', S.settings); save('own', S.own); save('used', S.used.slice(-800));
  save('players', S.players); save('round', S.round); save('name', S.name); save('lastStarter', S.lastStarter); save('session', S.session);
};
const nameOf = (i) => S.players[i].name.trim() || `Person ${i + 1}`;
const joinNames = (l) => l.length < 2 ? l.join('') : `${l.slice(0, -1).join(', ')} und ${l.at(-1)}`;

// ---------- Kleine Helfer ----------
let toastTimer;
function toast(text) {
  const t = $('#toast'); t.textContent = text; t.classList.add('an');
  clearTimeout(toastTimer); toastTimer = setTimeout(() => t.classList.remove('an'), 3500);
}
function ask(title, text, yes, no = 'Zurück') {
  const d = $('#dialog');
  d.innerHTML = `<form method="dialog"><h2>${esc(title)}</h2><p>${esc(text)}</p>
    <button class="knopf haupt" value="ja">${esc(yes)}</button><button class="knopf" value="">${esc(no)}</button></form>`;
  d.returnValue = '';
  d.showModal();
  return new Promise((ok) => d.addEventListener('close', () => ok(d.returnValue === 'ja'), { once: true }));
}
let wake;
async function stayAwake(on) {
  try {
    if (on && !wake && document.visibilityState === 'visible') {
      wake = await navigator.wakeLock?.request('screen');
      wake?.addEventListener('release', () => { wake = null; });
    } else if (!on) { await wake?.release(); wake = null; }
  } catch { wake = null; }
}
let audio;
function alarm() {
  navigator.vibrate?.([300, 120, 300]);
  if (!audio) return;
  [0, .3, .6].forEach((t) => {
    const o = audio.createOscillator(), g = audio.createGain();
    o.frequency.value = 440; g.gain.setValueAtTime(.2, audio.currentTime + t);
    g.gain.exponentialRampToValueAtTime(.001, audio.currentTime + t + .25);
    o.connect(g).connect(audio.destination); o.start(audio.currentTime + t); o.stop(audio.currentTime + t + .26);
  });
}
const clock = (ms) => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };

// ---------- Bausteine ----------
const head = (title, act = 'go', arg = 'home', label = 'Zurück') => `<header class="kopf">
  <button class="zurueck" data-act="${act}" data-arg="${arg}" aria-label="${label}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="${act === 'go' || act === 'closeCard' ? 'M15 5l-7 7 7 7' : 'M6 6l12 12M18 6L6 18'}"/></svg></button>
  <h1>${esc(title)}</h1></header>`;
const btn = (text, act, arg = '', cls = '', attr = '') => `<button class="knopf ${cls}" data-act="${act}" data-arg="${esc(arg)}" ${attr}>${esc(text)}</button>`;
const stepper = (key, text, min, max, val) => `<div class="zahl">
  <button data-act="step" data-arg="${key}:-1" ${val <= min ? 'disabled' : ''} aria-label="Weniger">−</button><output>${text}</output>
  <button data-act="step" data-arg="${key}:1" ${val >= max ? 'disabled' : ''} aria-label="Mehr">+</button></div>`;
const torch = '<svg viewBox="0 0 64 64" fill="none" stroke="#e8923a" stroke-width="3" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true"><path d="M20 24h24l-5 9v24H25V33zM20 24v-6h24v6M32 40v5M32 4v7M18 7l4 5M46 7l-4 5"/></svg>';

function card({ who, imposter, word, category, hint }) {
  // Beide Rollen leuchten gleich, damit niemand am Lichtschein etwas erkennt.
  const inner = imposter
    ? `<p>${hint ? `Hinweis: ${esc(hint)}` : category ? `Kategorie: ${esc(category)}` : 'Lass dir nichts anmerken'}</p><div class="gross">Du bist der Imposter</div>`
    : `<p>${esc(category)}</p><div class="gross" lang="de">${esc(word)}</div>`;
  return `<button class="karte" data-karte aria-label="Karte von ${esc(who)}. Gedrückt halten zum Ansehen.">
    <span class="aussen">${torch}<span class="gross">${esc(who)}</span><span class="leise">Halte den Finger auf die Karte</span></span>
    <span class="innen" aria-live="polite">${inner}</span></button>`;
}

const catNames = () => {
  const n = S.settings.cats.length;
  if (!n) return 'Keine gewählt';
  const first = S.settings.cats[0];
  const c = CATEGORIES.find((x) => x.id === first);
  const label = first === OWN ? 'Eigene Wörter' : c.group === 'Bibel' ? `Bibel: ${c.name}` : c.name;
  return n > 1 ? `${label} +${n - 1}` : label;
};
const hintNames = { aus: 'Kein Hinweis', kategorie: 'Kategorie', wort: 'Verwandtes Wort' };

// Gewählte Kategorien als Marken, dazu ein klarer Knopf zum Ändern
function catBlock() {
  const names = [...CATEGORIES.filter((c) => S.settings.cats.includes(c.id)).map((c) => c.group === 'Bibel' ? `Bibel: ${c.name}` : c.name),
    ...(S.settings.cats.includes(OWN) ? ['Eigene Wörter'] : [])];
  const show = names.length > 5 ? names.slice(0, 4) : names;
  return `<section class="stapel"><h2>Kategorien</h2>
    ${names.length ? `<div class="chips">${show.map((n) => `<span class="marke">${esc(n)}</span>`).join('')}${names.length > show.length ? `<span class="marke">und ${names.length - show.length} weitere</span>` : ''}</div>` : '<p class="verrat">Noch keine gewählt</p>'}
    ${btn('Kategorien auswählen', 'go', 'cats')}</section>`;
}

function settingsBlock(count) {
  const s = S.settings, max = maxImposters(count);
  const k = Math.min(s.imposters, max);
  return `<div>
    <div class="zeile"><b>Imposter</b>${stepper('imposters', k, 1, max, k)}</div>
    <div class="zeile"><b>Zeitlimit</b>${stepper('minutes', s.timer ? `${s.minutes} Min.` : 'Ohne', 0, 15, s.timer ? s.minutes : 0)}</div>
  </div>
  <div class="stapel"><b>Was sieht der Imposter?</b><div class="wahl">${Object.entries(hintNames).map(([v, t]) =>
    `<button data-act="hint" data-arg="${v}" aria-pressed="${s.hint === v}">${t}</button>`).join('')}</div></div>`;
}

function guessForm(act) {
  return `<label class="feld">Welches Wort war es?<input type="text" id="guess" maxlength="60" autocomplete="off" enterkeyhint="done"></label>
    ${btn('Tipp abgeben', act, '', 'haupt')}${btn('Keine Ahnung', act, 'leer')}`;
}

function resultBlock({ winner, imposters, word, category, ref, guess, guessOk, rows }) {
  return `<div class="mitte stapel"><h1>${winner === 'gruppe' ? 'Die Gruppe gewinnt' : imposters.length > 1 ? 'Die Imposter gewinnen' : 'Der Imposter gewinnt'}</h1>
    <p>${esc(joinNames(imposters))} ${imposters.length > 1 ? 'waren die Imposter' : 'war der Imposter'}.${guess ? ` Der Tipp «${esc(guess)}» war ${guessOk ? 'richtig' : 'falsch'}.` : ''}</p></div>
    <div class="papier"><span>${esc(category)}</span><span class="gross" lang="de">${esc(word)}</span>${ref ? `<b>${esc(ref)}</b>` : ''}</div>
    <ul class="liste" aria-label="Punktestand">${[...rows].sort((a, b) => b.points - a.points).map((p) => `<li><span class="name ${p.imposter ? 'verrat' : ''}">${esc(p.name)}</span>
      ${p.gain ? `<span class="plus">+${p.gain}</span>` : ''}<span class="punkte">${p.points}</span></li>`).join('')}</ul>`;
}

// ---------- Bildschirme ----------
const fig = (x) => `<path transform="translate(${x} 0)" d="M0 180c0-46 20-66 34-71-12-8-19-21-19-37 0-23 14-38 33-38s33 15 33 38c0 16-7 29-19 37 14 5 34 25 34 71z"/>`;
let installEvent;
const standalone = () => matchMedia('(display-mode: standalone)').matches || navigator.standalone;

const screens = {
  home: () => `<div class="stapel"><h1 class="titel">Imposter</h1><p class="leise">Alle kennen das Wort. Fast alle.</p></div>
    <div class="reihe" aria-hidden="true"><svg viewBox="0 0 390 176" preserveAspectRatio="xMidYMax slice">
      <circle class="kegel" cx="48" cy="86" r="82" fill="#e8923a"/>
      <g fill="#060302">${[-22, 52, 126, 222, 312].map(fig).join('')}</g>
      <g class="blick"><path d="M249 74q9-9 18 0-9 8-18 0zM275 74q9-9 18 0-9 8-18 0z" fill="#ffe6c4"/><circle cx="263" cy="73" r="3.6" fill="#d23b2d"/><circle cx="289" cy="73" r="3.6" fill="#d23b2d"/></g></svg></div>
    <div class="unten">
      ${S.round ? btn('Runde fortsetzen', 'go', 'round', 'haupt') : ''}
      ${S.session ? btn(`Zurück in Raum ${S.session.code}`, 'resume', '', 'haupt') : ''}
      ${btn('Ein Handy herumreichen', 'go', 'setup', S.round || S.session ? '' : 'haupt')}
      ${btn('Jeder am eigenen Handy', 'go', 'online')}
      <div class="mitte"><button class="link" data-act="go" data-arg="rules">So wird gespielt</button><button class="link" data-act="go" data-arg="own">Eigene Wörter</button>
      ${standalone() ? '' : '<button class="link" data-act="install">App installieren</button>'}</div></div>`,

  rules: () => `${head('So wird gespielt', 'go', S.back)}
    <ol class="regeln"><li>Alle schauen heimlich ihre Karte an. Darauf steht dasselbe Wort, nur der Imposter kennt es nicht. Ist euch das Wort fremd, startet «Wort unbekannt» sofort eine neue Runde.</li>
    <li>Reihum sagt jede Person ein einziges Wort, das zum geheimen Wort passt. Zu klar hilft dem Imposter, zu vage macht dich verdächtig.</li>
    <li>Diskutiert, bis die Zeit um ist, und stimmt dann ab.</li>
    <li>Ist der Imposter enttarnt, darf er noch einmal das Wort raten. Liegt er richtig, gewinnt er trotzdem.</li></ol>
    <div class="stapel"><h2>Punkte</h2><p>Unentdeckte Imposter erhalten 3 Punkte. Enttarnte erhalten 2, wenn sie das Wort erraten.</p>
    <p>Gewinnt die Gruppe, erhalten alle anderen 1 Punkt. Am eigenen Handy gibt es zusätzlich 1 Punkt für jeden Imposter, den du richtig gewählt hast.</p>
    <p>Bei mehreren Impostern gewinnt die Gruppe nur, wenn sie alle findet.</p></div>`,

  own: () => `${head('Eigene Wörter', 'go', S.back)}
    <p class="leise">${S.own.length < 3 ? 'Ab 3 Wörtern kannst du sie als Kategorie wählen.' : 'Du findest sie bei den Kategorien.'} Sie bleiben auf diesem Gerät.</p>
    <label class="feld">Neue Wörter, eines pro Zeile<textarea id="own" rows="3" maxlength="2000"></textarea></label>
    ${btn('Hinzufügen', 'ownAdd', '', 'haupt')}
    <ul class="liste">${S.own.map((w, i) => `<li><span class="name">${esc(w)}</span><button class="weg" data-act="ownDel" data-arg="${i}" aria-label="${esc(w)} entfernen">×</button></li>`).join('')}</ul>`,

  cats: () => {
    const groups = [...new Set(CATEGORIES.map((c) => c.group))];
    const chip = (id, name, dis = '') => `<button class="chip" data-act="cat" data-arg="${id}" aria-pressed="${S.settings.cats.includes(id)}" ${dis}>${esc(name)}</button>`;
    return `${head('Kategorien', 'go', S.back)}
      <div class="chips"><button class="link" data-act="catAll">Alle auswählen</button><button class="link" data-act="catNone">Alle abwählen</button></div>
      ${groups.map((g) => { const cs = CATEGORIES.filter((c) => c.group === g); const all = cs.every((c) => S.settings.cats.includes(c.id));
        return `<section class="gruppe"><div><h2>${esc(g)}</h2><button class="link" data-act="catGroup" data-arg="${esc(g)}" aria-label="${esc(g)}: ${all ? 'keine' : 'alle'}">${all ? 'Keine' : 'Alle'}</button></div>
        <div class="chips">${cs.map((c) => chip(c.id, c.name)).join('')}</div></section>`; }).join('')}
      <section class="gruppe"><div><h2>Eigene</h2></div><div class="chips">${S.own.length >= 3 ? chip(OWN, `Eigene Wörter (${S.own.length})`) : '<span class="leise">Du hast noch keine 3 eigenen Wörter.</span>'}</div></section>
      <div class="unten">${btn('Fertig', 'go', S.back, 'haupt')}</div>`;
  },

  setup: () => `${head('Ein Handy')}
    ${catBlock()}
    <section><h2>Wer spielt mit?</h2><ul class="liste">${S.players.map((p, i) => `<li><input type="text" id="p${i}" data-player="${i}" value="${esc(p.name)}" placeholder="Person ${i + 1}" maxlength="20" autocomplete="off" aria-label="Name von Person ${i + 1}">
      ${p.points ? `<span class="punkte">${p.points}</span>` : ''}${S.players.length > 3 ? `<button class="weg" data-act="pDel" data-arg="${i}" aria-label="${esc(nameOf(i))} entfernen">×</button>` : ''}</li>`).join('')}</ul>
      ${S.players.length < 20 ? '<button class="link" data-act="pAdd">Person hinzufügen</button>' : ''}${S.players.some((p) => p.points) ? '<button class="link" data-act="pReset">Punkte auf null</button>' : ''}</section>
    ${settingsBlock(S.players.length)}
    <div class="unten">${btn('Spiel starten', 'start', '', 'haupt')}</div>`,

  round: () => {
    const r = S.round;
    if (!r) return screens.setup();
    const imps = r.imposters.map(nameOf);
    if (r.phase === 'cards') {
      const i = r.open, open = S.players.length - r.seen.length;
      if (i == null) return `${head('Wer bist du?', 'quit', '', 'Runde beenden')}
        <p class="leise">Tippe auf deinen Namen und schau deine Karte allein an.</p>
        <div class="auswahl">${S.players.map((_, j) => `<button data-act="openCard" data-arg="${j}">${esc(nameOf(j))}${r.seen.includes(j) ? '<span class="status">gesehen</span>' : ''}</button>`).join('')}</div>
        <div class="unten">${btn(open ? `Noch ${open} ${open === 1 ? 'Person' : 'Personen'}` : 'Runde starten', 'talk', '', 'haupt', open ? 'disabled' : '')}</div>`;
      return `${head('Deine Karte', 'closeCard', '', 'Zurück zu den Namen')}
        ${card({ who: nameOf(i), imposter: r.imposters.includes(i), word: r.word.w,
          category: r.imposters.includes(i) && S.settings.hint === 'aus' ? '' : r.word.c, hint: S.settings.hint === 'wort' ? r.word.h : '' })}
        <div class="unten">${btn('Gesehen', 'next', '', 'haupt', S.peeked ? '' : 'disabled')}${btn('Wort unbekannt, neue Runde', 'renew', '', '', S.peeked ? '' : 'disabled')}</div>`;
    }
    if (r.phase === 'talk') return `${head('Wer blufft?', 'quit', '', 'Runde beenden')}
      ${r.deadline || r.left != null ? '<div class="uhr" id="uhr"></div>' : ''}
      <p class="mitte">${esc(nameOf(r.starter))} beginnt. Reihum sagt jede Person ein Wort.</p>
      <div class="unten">${btn('Abstimmen', 'toVote', '', 'haupt')}${r.deadline || r.left != null ? btn(r.left != null ? 'Weiterlaufen lassen' : 'Zeit anhalten', 'pause') : ''}<div class="mitte"><button class="link" data-act="renew" data-arg="frag">Neues Wort</button></div></div>`;
    if (r.phase === 'vote') { const k = r.imposters.length; return `${head('Wer ist es?', 'quit', '', 'Runde beenden')}
      <p class="leise">Einigt euch und wählt ${k > 1 ? `${k} Personen` : 'eine Person'} aus.</p>
      <div class="auswahl">${S.players.map((_, i) => `<button data-act="suspect" data-arg="${i}" aria-pressed="${r.suspects.includes(i)}">${esc(nameOf(i))}</button>`).join('')}</div>
      <div class="unten">${btn('Imposter aufdecken', 'reveal', '', 'haupt', r.suspects.length === k ? '' : 'disabled')}</div>`; }
    if (r.phase === 'guess') { const c = r.imposters.filter((i) => r.suspects.includes(i)).map(nameOf); return `${head('Enttarnt', 'quit', '', 'Runde beenden')}
      <p>${esc(joinNames(c))}, ${c.length > 1 ? 'ihr habt' : 'du hast'} noch einen Versuch.</p>${guessForm('guess')}`; }
    if (r.phase === 'judge') return `${head('Zählt das?', 'quit', '', 'Runde beenden')}
      <p>Der Tipp war «${esc(r.guess)}». Gesucht war:</p><div class="papier"><span class="gross" lang="de">${esc(r.word.w)}</span></div>
      <div class="unten">${btn('Falsch', 'judge', '', 'haupt')}${btn('Gilt als richtig', 'judge', 'ja')}</div>`;
    return `${resultBlock({ winner: r.winner, imposters: imps, word: r.word.w, category: r.word.c, ref: r.word.r, guess: r.guess, guessOk: r.guessOk,
      rows: S.players.map((p, i) => ({ name: nameOf(i), points: p.points, gain: r.gains[i], imposter: r.imposters.includes(i) })) })}
      <div class="unten">${btn('Nächste Runde', 'start', '', 'haupt')}${btn('Einstellungen ändern', 'endRound')}</div>`;
  },

  online: () => !onlineReady ? `${head('Eigene Handys')}<p>Die Online-Räume sind noch nicht eingerichtet. Mit einem Handy könnt ihr bereits spielen.</p>${btn('Ein Handy herumreichen', 'go', 'setup', 'haupt')}`
    : `${head('Eigene Handys')}
    <label class="feld">Dein Name<input type="text" id="name" value="${esc(S.name)}" maxlength="20" autocomplete="nickname"></label>
    <div class="stapel"><label class="feld">Raumcode<input type="text" class="code" id="code" value="${esc(S.linkCode)}" inputmode="numeric" maxlength="7" autocomplete="off" placeholder="000000"></label>
    ${btn('Raum beitreten', 'join', '', 'haupt')}</div>
    <div class="unten"><p class="leise mitte">Noch kein Raum offen?</p>${btn('Neuen Raum erstellen', 'create')}</div>`,

  room: () => {
    const v = S.room;
    if (!v) return `${head('Raum', 'leave', '', 'Raum verlassen')}<p>Verbinden …</p>`;
    const me = v.me, ps = v.players, host = ps.find((p) => p.host);
    const top = (t) => head(t, 'leave', '', 'Raum verlassen');
    const takeover = host?.away && !me.host ? btn(`${host.name} ist weg. Leitung übernehmen`, 'claim') : '';
    const waiting = (done) => { const open = ps.filter((p) => p.inRound && !p[done]).map((p) => p.name); return open.length ? `Es fehlen noch: ${open.join(', ')}` : ''; };
    const abort = me.host ? '<button class="link" data-act="abort">Runde abbrechen</button>' : '';

    if (v.phase === 'lobby') { const s = v.settings; return `${top('Raum')}
      <div class="papier mitte"><span>Code zum Beitreten</span><span class="gross code">${v.code.slice(0, 3)} ${v.code.slice(3)}</span></div>
      ${btn('Einladung teilen', 'share')}
      ${v.notice ? `<p class="verrat">${esc(v.notice)}</p>` : ''}
      ${me.host ? catBlock() : ''}
      <section><h2>${ps.length} ${ps.length === 1 ? 'Person' : 'Personen'}</h2><ul class="liste">${ps.map((p) => `<li><span class="name">${esc(p.name)}${p.id === me.id ? ' (du)' : ''}</span>
        <span class="leise">${p.away ? 'weg' : p.host ? 'leitet' : ''}</span>${p.points ? `<span class="punkte">${p.points}</span>` : ''}
        ${me.host && p.id !== me.id ? `<button class="weg" data-act="kick" data-arg="${p.id}" aria-label="${esc(p.name)} entfernen">×</button>` : ''}</li>`).join('')}</ul></section>
      ${me.host ? settingsBlock(ps.length) : s.cats ? `<div><div class="zeile"><b>Kategorien</b><span>${esc(s.cats)}</span></div><div class="zeile"><b>Imposter</b><span>${Math.min(+s.imposters || 1, maxImposters(ps.length))}</span></div>
        <div class="zeile"><b>Zeitlimit</b><span>${s.minutes ? `${esc(s.minutes)} Min.` : 'Ohne'}</span></div><div class="zeile"><b>Imposter sieht</b><span>${esc(hintNames[s.hint])}</span></div></div>` : ''}
      <div class="unten">${takeover}${me.host ? btn(ps.length < 3 ? 'Es braucht 3 Personen' : 'Spiel starten', 'oStart', '', 'haupt', ps.length < 3 ? 'disabled' : '') : `<p class="leise mitte">${esc(host.name)} startet das Spiel.</p>`}</div>`; }

    if (v.phase === 'result') { const r = v.result; return `${top(`Runde ${v.round}`)}
      ${resultBlock({ ...r, imposters: ps.filter((p) => p.imposter).map((p) => p.name), rows: ps })}
      <div class="unten">${takeover}${me.host ? btn('Nächste Runde', 'oStart', '', 'haupt') + btn('Einstellungen ändern', 'toLobby') : `<p class="leise mitte">${esc(host.name)} startet die nächste Runde.</p>`}</div>`; }

    if (!me.inRound) return `${top('Runde läuft')}<p>Du bist ab der nächsten Runde dabei.</p><div class="unten">${takeover}</div>`;
    const myCard = () => card({ who: ps.find((p) => p.id === me.id).name, imposter: me.imposter, word: me.word, category: me.category, hint: me.hint });

    if (v.phase === 'roles') return `${top('Deine Karte')}${myCard()}
      <div class="unten">${me.ready ? `<p class="leise mitte">${esc(waiting('ready'))}</p>` : btn('Gesehen', 'ready', '', 'haupt', S.peeked ? '' : 'disabled') + btn('Wort unbekannt, neue Runde', 'oRenew', '', '', S.peeked ? '' : 'disabled')}
      ${takeover}<div class="mitte">${me.host && me.ready ? '<button class="link" data-act="force">Trotzdem anfangen</button>' : ''}${abort}</div></div>`;
    if (v.phase === 'talk') return `${top('Wer blufft?')}${v.deadline ? '<div class="uhr" id="uhr"></div>' : ''}
      <p class="mitte">${esc(ps.find((p) => p.id === v.starter)?.name)} beginnt. Reihum sagt jede Person ein Wort.</p>${myCard()}
      <div class="unten">${takeover}${me.host ? btn('Abstimmen', 'force', '', 'haupt') : ''}<div class="mitte"><button class="link" data-act="oRenew" data-arg="frag">Neues Wort</button>${abort}</div></div>`;
    if (v.phase === 'vote') { const k = v.imposterCount; return `${top('Wer ist es?')}
      ${me.voted ? `<p>Deine Stimme ist abgegeben.</p><p class="leise">${esc(waiting('voted'))}</p>` : `<p class="leise">Wähle ${k > 1 ? `${k} Personen` : 'eine Person'} aus.</p>
      <div class="auswahl">${ps.filter((p) => p.inRound && p.id !== me.id).map((p) => `<button data-act="pick" data-arg="${p.id}" aria-pressed="${S.picks.includes(p.id)}">${esc(p.name)}</button>`).join('')}</div>`}
      <div class="unten">${me.voted ? '' : btn('Stimme abgeben', 'vote', '', 'haupt', S.picks.length === k ? '' : 'disabled')}${takeover}
      <div class="mitte">${me.host && me.voted ? '<button class="link" data-act="force">Ohne sie auszählen</button>' : ''}${abort}</div></div>`; }

    const caught = ps.filter((p) => p.imposter && p.accused);
    const mine = caught.some((p) => p.id === me.id);
    const names = joinNames(caught.map((p) => p.name));
    if (v.phase === 'guess') return `${top('Enttarnt')}${mine ? `<p>Du bist aufgeflogen. Errätst du das Wort, gewinnst du trotzdem.</p>${guessForm('oGuess')}`
      : `<p>${esc(names)} ${caught.length > 1 ? 'sind Imposter und raten' : 'ist Imposter und rät'} jetzt das Wort. Verrate nichts.</p>`}
      <div class="unten">${takeover}<div class="mitte">${me.host && !mine ? '<button class="link" data-act="force">Ohne Tipp weiter</button>' : ''}${abort}</div></div>`;
    return `${top('Zählt das?')}<p>Der Tipp von ${esc(names)} war «${esc(v.result.guess)}». Gesucht war:</p>
      <div class="papier"><span class="gross" lang="de">${esc(v.result.word)}</span></div>
      <div class="unten">${me.imposter ? '<p class="leise mitte">Die anderen entscheiden.</p>' : btn('Falsch', 'oJudge', '', 'haupt') + btn('Gilt als richtig', 'oJudge', 'ja')}${takeover}</div>`;
  },
};

// ---------- Zeichnen ----------
let holding = false, pending = false, last = '', lastPlace = '';
function render() {
  if (holding) { pending = true; return; } // Karte nicht unter dem Finger austauschen
  const html = screens[S.screen]();
  if (html !== last) {
    const place = `${S.screen}/${S.round?.phase}/${S.round?.open}/${S.room?.phase}/${S.room?.round}`;
    const same = place === lastPlace, act = document.activeElement;
    const focus = act?.id ? `#${act.id}` : act?.dataset?.act ? `[data-act="${act.dataset.act}"][data-arg="${CSS.escape(act.dataset.arg ?? '')}"]` : null;
    const sel = act?.selectionStart != null ? [act.selectionStart, act.selectionEnd] : null;
    const typed = same ? [...app.querySelectorAll('input[id]:not([data-player]),textarea[id]')].map((e) => [e.id, e.value]) : [];
    app.innerHTML = html; last = html; lastPlace = place;
    typed.forEach(([id, val]) => { const e = document.getElementById(id); if (e) e.value = val; });
    if (same && focus) { const e = $(focus, app); e?.focus({ preventScroll: true }); if (sel && e?.setSelectionRange) e.setSelectionRange(...sel); }
    if (!same) scrollTo(0, 0);
  }
  tick();
  stayAwake(S.screen === 'round' || S.screen === 'room');
}
function go(screen) {
  if (['cats', 'own', 'rules'].includes(screen) && S.screen !== screen) S.back = S.screen;
  S.screen = screen; S.peeked = false; persist(); render();
}

let warned = false;
function tick() {
  const el = $('#uhr'); if (!el) { warned = false; return; }
  const r = S.round, online = S.screen === 'room';
  const ms = online ? S.room.deadline - (Date.now() + S.skew) : r.left ?? r.deadline - Date.now();
  el.textContent = clock(ms); el.classList.toggle('knapp', ms <= 15000);
  if (ms <= 0 && !warned) {
    warned = true; alarm();
    if (!online) { r.phase = 'vote'; r.deadline = null; persist(); render(); }
  }
}
setInterval(tick, 250);

// ---------- Online ----------
let pollTimer, busy = 0, seq = 0;
function take(v) {
  if (v.error || !v.me) {
    if (v.gone) { S.session = null; S.room = null; S.screen = 'home'; persist(); render(); }
    if (v.error) toast(v.error);
    return false;
  }
  const old = S.room;
  if (!old || old.round !== v.round || old.phase !== v.phase) { S.peeked = false; S.picks = []; }
  S.picks = S.picks.filter((id) => v.players.some((p) => p.id === id));
  S.skew = v.now - Date.now();
  if (v.phase === 'result' && old?.phase !== 'result') { S.used.push(v.result.word); persist(); }
  const skip = v.settings?.skipped;
  if (skip && S.used.at(-1) !== skip) { S.used.push(skip); persist(); }
  if (old && v.phase === 'roles' && old.round !== v.round && v.notice) toast(v.notice);
  S.room = v; render();
  return true;
}
async function send(action, data = {}) {
  const at = S.room && !['settings', 'leave', 'claim', 'kick'].includes(action) ? { phase: S.room.phase, round: S.room.round } : {};
  busy++; seq++;
  try { return take(await call(action, { ...S.session, data: { ...data, ...at } })); } finally { busy--; }
}
let offlineSince = 0;
async function poll() {
  clearTimeout(pollTimer);
  if (!S.session || S.screen === 'home') return;
  if (document.visibilityState === 'visible' && !busy) {
    const mine = ++seq, v = await call('state', S.session);
    if (v.offline) { offlineSince ||= Date.now(); if (Date.now() - offlineSince > 5000) { toast(v.error); offlineSince = Date.now(); } }
    else { offlineSince = 0; if (mine === seq && S.session) take(v); } // überholte Antworten verwerfen
  }
  clearTimeout(pollTimer);
  pollTimer = setTimeout(poll, 1500);
}
document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') { poll(); render(); } });
async function enter(action) {
  S.name = $('#name').value.trim();
  const code = $('#code').value.replace(/\D/g, '');
  if (!S.name) { toast('Gib zuerst deinen Namen ein.'); $('#name').focus(); return; }
  if (action === 'join' && code.length !== 6) { toast('Der Raumcode hat 6 Ziffern.'); $('#code').focus(); return; }
  const v = await call(action, { code: action === 'join' ? code : null, data: { name: S.name } });
  if (!v.me) { toast(v.error); return; }
  S.session = { code: v.code, token: v.me.token }; S.screen = 'room'; S.linkCode = ''; S.room = null;
  history.replaceState(null, '', '/'); persist(); take(v); poll();
  if (action === 'create') pushSettings();
}
const pushSettings = () => S.session && S.room?.me.host && S.room.phase === 'lobby' && send('settings', {
  cats: catNames(), imposters: S.settings.imposters, minutes: S.settings.timer ? S.settings.minutes : 0, hint: S.settings.hint });

// ---------- Aktionen ----------
function finishLocal() {
  const r = S.round, { winner, gains } = score(r, S.players.length);
  Object.assign(r, { phase: 'result', winner, gains });
  gains.forEach((g, i) => { S.players[i].points += g; });
  S.used.push(r.word.w);
}
const changed = () => { persist(); render(); if (S.session && S.back === 'room') pushSettings(); };
const needWords = () => { if (wordPool(S.settings.cats, S.own).length) return false; toast('Wähle mindestens eine Kategorie.'); go('cats'); return true; };

const actions = {
  go: (a) => { go(a); if (a === 'room') { poll(); pushSettings(); } },
  resume: () => { S.screen = 'room'; render(); poll(); },
  step: (a) => {
    const [key, d] = a.split(':'), s = S.settings, count = S.screen === 'room' ? S.room.players.length : S.players.length;
    if (key === 'imposters') s.imposters = Math.max(1, Math.min(maxImposters(count), Math.min(s.imposters, maxImposters(count)) + +d));
    else { const m = Math.max(0, Math.min(15, (s.timer ? s.minutes : 0) + +d)); s.timer = m > 0; if (m) s.minutes = m; }
    persist(); render(); pushSettings();
  },
  hint: (a) => { S.settings.hint = a; persist(); render(); pushSettings(); },
  cat: (a) => { const c = S.settings.cats; S.settings.cats = c.includes(a) ? c.filter((x) => x !== a) : [...c, a]; changed(); },
  catAll: () => { S.settings.cats = [...CATEGORIES.map((c) => c.id), ...(S.own.length >= 3 ? [OWN] : [])]; changed(); },
  catNone: () => { S.settings.cats = []; changed(); },
  catGroup: (g) => {
    const ids = CATEGORIES.filter((c) => c.group === g).map((c) => c.id), rest = S.settings.cats.filter((x) => !ids.includes(x));
    S.settings.cats = ids.every((x) => S.settings.cats.includes(x)) ? rest : [...rest, ...ids]; changed();
  },
  ownAdd: () => {
    const neu = $('#own').value.split(/[\n,;]/).map((w) => w.trim().slice(0, 40)).filter(Boolean);
    if (!neu.length) { toast('Schreib zuerst ein Wort ins Feld.'); return; }
    neu.forEach((w) => { if (S.own.length < 500 && !S.own.some((x) => norm(x) === norm(w))) S.own.push(w); });
    $('#own').value = ''; persist(); render();
  },
  ownDel: (i) => { S.own.splice(i, 1); if (S.own.length < 3) S.settings.cats = S.settings.cats.filter((c) => c !== OWN); persist(); render(); },
  install: async () => {
    if (installEvent) { installEvent.prompt(); installEvent = null; return; }
    const ios = /iPhone|iPad|iPod/.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.userAgent));
    await ask('App installieren', ios ? 'Öffne diese Seite in Safari, tippe auf Teilen und wähle «Zum Home-Bildschirm».'
      : 'Öffne das Menü deines Browsers und wähle «App installieren» oder «Zum Startbildschirm hinzufügen».', 'Verstanden');
  },

  // Ein Handy
  pAdd: () => { S.players.push({ name: '', points: 0, times: Math.min(...S.players.map((p) => p.times ?? 0)), starts: Math.min(...S.players.map((p) => p.starts ?? 0)) }); persist(); render(); $(`#p${S.players.length - 1}`)?.focus(); },
  pDel: (i) => { S.players.splice(i, 1); persist(); render(); },
  pReset: () => { S.players.forEach((p) => { p.points = 0; p.times = 0; p.starts = 0; }); persist(); render(); },
  start: () => {
    const names = S.players.map((_, i) => nameOf(i).toLowerCase());
    if (new Set(names).size < names.length) { toast('Zwei Personen heissen gleich. Ändere einen Namen.'); S.round = null; go('setup'); return; }
    if (needWords()) return;
    S.round = newRound(S.players, S.settings, S.own, S.used, S.players.findIndex((_, i) => nameOf(i) === S.lastStarter)); go('round');
  },
  next: () => {
    const r = S.round; S.peeked = false;
    if (!r.seen.includes(r.open)) r.seen.push(r.open);
    r.open = null; persist(); render();
  },
  openCard: (i) => { S.round.open = +i; S.peeked = false; persist(); render(); },
  closeCard: () => { S.round.open = null; S.peeked = false; persist(); render(); },
  talk: () => { const r = S.round; r.phase = 'talk'; S.lastStarter = nameOf(r.starter); S.players.forEach((p, i) => { p.was = r.imposters.includes(i); p.times = (p.times ?? 0) + p.was; p.starts = (p.starts ?? 0) + (i === r.starter); }); if (S.settings.timer) r.deadline = Date.now() + S.settings.minutes * 60000; persist(); render(); },
  renew: async (a) => {
    if (a && !await ask('Neues Wort?', 'Die laufende Runde endet. Wort und Rollen werden neu verteilt.', 'Neue Runde', 'Weiterspielen')) return;
    if (!S.round) return;
    S.used.push(S.round.word.w); actions.start();
    if (S.round) toast('Neues Wort, neue Rollen. Alle schauen nochmals.');
  },
  pause: () => {
    const r = S.round;
    if (r.left != null) { r.deadline = Date.now() + r.left; r.left = null; } else { r.left = Math.max(0, r.deadline - Date.now()); r.deadline = null; }
    persist(); render();
  },
  toVote: () => { Object.assign(S.round, { phase: 'vote', deadline: null, left: null }); persist(); render(); },
  suspect: (a) => { S.round.suspects = toggle(S.round.suspects, +a, S.round.imposters.length); persist(); render(); },
  reveal: () => { const r = S.round; if (r.imposters.some((i) => r.suspects.includes(i))) r.phase = 'guess'; else finishLocal(); persist(); render(); },
  guess: (a) => {
    const r = S.round, t = a ? '' : $('#guess').value.trim();
    if (!a && !t) { toast('Schreib zuerst deinen Tipp ins Feld.'); return; }
    r.guess = t;
    if (!t) finishLocal(); else if (norm(t) === norm(r.word.w)) { r.guessOk = true; finishLocal(); } else r.phase = 'judge';
    persist(); render();
  },
  judge: (a) => { S.round.guessOk = !!a; finishLocal(); persist(); render(); },
  endRound: () => { S.round = null; go('setup'); },
  quit: async () => { if (await ask('Runde beenden?', 'Diese Runde zählt dann nicht. Der Punktestand bleibt.', 'Runde beenden', 'Weiterspielen')) { S.round = null; go('setup'); } },

  // Eigene Handys
  create: () => enter('create'), join: () => enter('join'),
  share: async () => {
    const url = `${location.origin}/?raum=${S.session.code}`;
    try {
      if (navigator.share) await navigator.share({ title: 'Imposter', text: `Spiel mit. Der Raumcode ist ${S.session.code}.`, url });
      else { await navigator.clipboard.writeText(url); toast('Link kopiert.'); }
    } catch (e) { if (e.name !== 'AbortError') toast(`Teilen geht hier nicht. Gib den Code ${S.session.code} weiter.`); }
  },
  oStart: () => {
    if (needWords()) return;
    const s = S.settings;
    return send('start', { imposters: s.imposters, hint: s.hint, seconds: s.timer ? s.minutes * 60 : null, words: drawWords(s.cats, S.own, S.used, 40) });
  },
  ready: () => send('ready'), force: () => send('force'), claim: () => send('claim'),
  oRenew: async (a) => {
    if (a && !await ask('Neues Wort?', 'Die laufende Runde endet für alle. Wort und Rollen werden neu verteilt.', 'Neue Runde', 'Weiterspielen')) return;
    await send('skip');
  },
  toLobby: async () => { await send('abort'); pushSettings(); },
  abort: async () => { if (await ask('Runde abbrechen?', 'Alle landen wieder im Raum. Diese Runde zählt nicht.', 'Runde abbrechen', 'Weiterspielen')) await send('abort'); },
  pick: (id) => { S.picks = toggle(S.picks, id, S.room.imposterCount); render(); },
  vote: () => send('vote', { ids: S.picks }),
  oGuess: (a) => { const t = a ? '' : $('#guess').value.trim(); if (!a && !t) { toast('Schreib zuerst deinen Tipp ins Feld.'); return; } return send('guess', { text: t }); },
  oJudge: (a) => send('judge', { ok: !!a }),
  kick: async (id) => { const p = S.room.players.find((x) => x.id === id); if (p && await ask(`${p.name} entfernen?`, 'Mit dem Code ist ein neuer Beitritt möglich, die Punkte sind aber weg.', 'Entfernen')) await send('kick', { id }); },
  leave: async () => {
    if (!await ask('Raum verlassen?', 'Deine Punkte gehen verloren.', 'Verlassen', 'Bleiben')) return;
    const s = S.session; S.session = null; S.room = null; seq++; go('home');
    if (s) await call('leave', s);
  },
};
const toggle = (list, x, max) => list.includes(x) ? list.filter((y) => y !== x) : [...list, x].slice(-max);

let working = false;
document.addEventListener('click', async (e) => {
  audio ||= window.AudioContext ? new AudioContext() : null; // iOS erlaubt Ton erst nach einer Berührung
  if (audio?.state === 'suspended') audio.resume();
  const b = e.target.closest('[data-act]');
  if (!b || b.disabled || working) return;
  working = true;
  try { await actions[b.dataset.act](b.dataset.arg); } finally { working = false; }
});
app.addEventListener('input', (e) => { const i = e.target.dataset.player; if (i != null) { S.players[i].name = e.target.value; persist(); } });
app.addEventListener('keydown', (e) => {
  if (e.key !== 'Enter' || e.target.tagName !== 'INPUT') return;
  e.preventDefault();
  if (e.target.dataset.player != null) { const n = $(`#p${+e.target.dataset.player + 1}`); n ? n.focus() : e.target.blur(); }
  else if (e.target.id === 'guess') $('.knopf.haupt', app).click();
  else if (e.target.id === 'code') $('[data-act=join]').click();
  else e.target.blur();
});

// Karte: Licht geht beim Finger auf und steht dann still, bis er loslässt
let finger = null;
function hold(k, e) {
  const r = k.getBoundingClientRect();
  const x = e ? e.clientX - r.left : r.width / 2, y = e ? e.clientY - r.top : r.height / 2;
  k.style.setProperty('--x', `${x}px`); k.style.setProperty('--y', `${y}px`);
  k.style.setProperty('--weit', `${Math.ceil(Math.hypot(Math.max(x, r.width - x), Math.max(y, r.height - y)))}px`);
  finger = e?.pointerId ?? null; holding = true; k.classList.add('an');
}
function release() {
  if (!holding) return;
  holding = false; S.peeked = true; $('[data-karte]')?.classList.remove('an');
  app.querySelectorAll('[data-act=next],[data-act=ready],[data-act=renew],[data-act=oRenew]').forEach((b) => { b.disabled = false; });
  if (pending) { pending = false; setTimeout(render, 230); }
}
app.addEventListener('pointerdown', (e) => { const k = e.target.closest('[data-karte]'); if (k && !holding) { k.setPointerCapture(e.pointerId); hold(k, e); } });
['pointerup', 'pointercancel'].forEach((t) => window.addEventListener(t, (e) => { if (e.pointerId === finger) release(); }));
window.addEventListener('blur', release);
app.addEventListener('contextmenu', (e) => { if (e.target.closest('[data-karte]')) e.preventDefault(); });
app.addEventListener('keydown', (e) => { const k = e.target.closest('[data-karte]'); if (k && (e.key === ' ' || e.key === 'Enter')) { e.preventDefault(); if (!holding) hold(k); } });
window.addEventListener('keyup', release);

window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installEvent = e; });
window.addEventListener('appinstalled', () => render());
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});

const code = new URLSearchParams(location.search).get('raum')?.replace(/\D/g, '');
if (code?.length === 6 && S.session?.code !== code) { S.linkCode = code; S.screen = 'online'; }
else if (S.session && onlineReady) S.screen = 'room';
render(); poll();
