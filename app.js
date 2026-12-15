// Kitoru — fiszki, quiz, mini okno i statystyki. Dane w localStorage.
(function () {
  'use strict';
  const KEY = 'nihongo-v1';
  const DAY = 86400000;
  const MINI_MODE = new URLSearchParams(location.search).has('mini');

  // ---------- dane ----------
  function hash(s) { let h = 2166136261; for (const c of s) { h ^= c.codePointAt(0); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); }
  // Polskie znaczenie z dużej litery (pomija nawiasy na początku, np. „(na) …”).
  const cap = p => String(p || '').replace(/^((?:\([^)]*\)\s*)*[^\p{L}]*)(\p{L})/u, (m, a, b) => a + b.toUpperCase());
  let WORDS = [], BY_ID = {};
  function buildWords() {
    WORDS = window.VOCAB.map(([l, r, k, h, p]) => ({ id: hash(l + '|' + h + '|' + r), l, r, k, h, p: cap(p) }));
    for (const c of state.custom) WORDS.push({ ...c, p: cap(c.p), l: 99, own: true });
    BY_ID = {}; for (const w of WORDS) BY_ID[w.id] = w;
  }
  const LESSONS = () => [...new Set(WORDS.map(w => w.l))].sort((a, b) => a - b);
  const lname = l => l === 99 ? 'Moje' : 'Lekcja ' + l;
  const lshort = l => l === 99 ? 'Moje' : 'L' + l;

  const DEFAULTS = { lessons: null, dir: 'mix', answer: 'type', newPerDay: 15, miniMinutes: 5, sound: true, notify: true, reading: true, miniAnswer: 'type' };
  function load() {
    let s; try { s = JSON.parse(localStorage.getItem(KEY)); } catch (e) { }
    s = s || {};
    return { v: 1, settings: { ...DEFAULTS, ...(s.settings || {}) }, cards: s.cards || {}, days: s.days || {}, custom: s.custom || [], parts: s.parts || {}, tests: s.tests || {}, groups: s.groups || [], notes: s.notes || [], stickies: s.stickies || [], kanji: s.kanji || {} };
  }
  let state = load();
  // Stan synchronizacji musi istnieć, zanim pierwszy raz wywołamy save() (np. na nowym urządzeniu).
  let syncTimer = null, syncApplying = false, syncLast = { ok: null, msg: '' };
  function save() { localStorage.setItem(KEY, JSON.stringify(state)); if (typeof scheduleSync === 'function') scheduleSync(); }
  buildWords();
  if (!state.settings.lessons) { state.settings.lessons = LESSONS(); save(); }
  window.addEventListener('storage', e => { if (e.key === KEY) { state = load(); buildWords(); if (!MINI_MODE && route() !== 'fiszki' && route() !== 'quiz') render(); } });

  const today = (t = Date.now()) => { const d = new Date(t); return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0'); };
  const dayStat = () => (state.days[today()] ||= { rev: 0, ok: 0, neu: 0 });

  // ---------- powtórki (uproszczone SM-2) ----------
  const cid = (w, d) => w.id + '>' + d;
  function items(lessons = state.settings.lessons, dir = state.settings.dir) {
    const dirs = dir === 'mix' ? ['j', 'p'] : dir === 'jp-pl' ? ['j'] : ['p'];
    const set = new Set(lessons), out = [];
    for (const w of WORDS) if (set.has(w.l)) for (const d of dirs) out.push({ w, d, id: cid(w, d) });
    return out;
  }
  // Grupy słówek (foldery użytkownika): { id, name, w: [id słówek] }.
  const grp = id => state.groups.find(g => g.id === id);
  // „⭐ Trudne”: specjalna grupa na słówka oznaczone ręcznie gwiazdką (w fiszkach, quizie, Randomkach i na liście).
  const HARD = 'hard';
  const gIco = g => g.id === HARD ? '⭐' : '📁';
  const isStar = id => !!grp(HARD)?.w.includes(id);
  function toggleStar(id) {
    let g = grp(HARD); if (!g) { g = { id: HARD, name: 'Trudne', w: [] }; state.groups.unshift(g); }
    g.w = g.w.includes(id) ? g.w.filter(x => x !== id) : [...g.w, id]; save(); return g.w.includes(id);
  }
  function starAll(ids) { let g = grp(HARD); if (!g) { g = { id: HARD, name: 'Trudne', w: [] }; state.groups.unshift(g); } g.w = [...new Set([...g.w, ...ids])]; save(); }
  const STAR_T = on => on ? 'W trudnych — kliknij, żeby usunąć' : 'Dodaj do trudnych';
  const starBtn = id => `<button class="icon-btn star ${isStar(id) ? 'on' : ''}" data-star="${id}" title="${STAR_T(isStar(id))}" aria-pressed="${isStar(id)}">${isStar(id) ? '★' : '☆'}</button>`;
  function bindStars(root, after) {
    root.querySelectorAll('[data-star]').forEach(b => b.onclick = e => {
      e.stopPropagation(); const on = toggleStar(b.dataset.star);
      root.querySelectorAll(`[data-star="${b.dataset.star}"]`).forEach(x => { x.classList.toggle('on', on); x.textContent = on ? '★' : '☆'; x.title = STAR_T(on); x.setAttribute('aria-pressed', on); });
      if (b.ownerDocument === document) toast(on ? '⭐ Dodane do trudnych' : 'Usunięte z trudnych');
      after?.(on);
    });
  }
  function groupItems(gids = [], dir = state.settings.dir) {
    const dirs = dir === 'mix' ? ['j', 'p'] : dir === 'jp-pl' ? ['j'] : ['p'];
    const ids = new Set(gids.flatMap(g => grp(g)?.w || [])), out = [];
    for (const id of ids) { const w = BY_ID[id]; if (w) for (const d of dirs) out.push({ w, d, id: cid(w, d) }); }
    return out;
  }
  // Słówka z lekcji i grup razem, bez powtórzeń.
  function poolItems(lessons, gids, dir) {
    const seen = new Set();
    return [...items(lessons, dir), ...groupItems(gids, dir)].filter(it => !seen.has(it.id) && seen.add(it.id));
  }
  const groupChips = (id, sel) => state.groups.length ? `<div><b>Grupy słówek</b><div class="chips" id="${id}" style="margin-top:6px">${state.groups.map(g => `<span class="chip grpchip ${sel.includes(g.id) ? 'on' : ''}" data-g="${g.id}">${gIco(g)} ${esc(g.name)} <small>${g.w.length}</small></span>`).join('')}</div></div>` : '';
  const st = it => state.cards[it.id];
  const isDue = (it, now = Date.now()) => st(it) && st(it).due <= now;
  // Nowa karta PL → JP pojawia się dopiero, gdy słówko było już widziane w kierunku JP → PL.
  const canStart = it => !st(it) && (it.d === 'j' || state.settings.dir !== 'mix' || !!state.cards[it.w.id + '>j']);
  const newLeft = () => Math.max(0, state.settings.newPerDay - (dayStat().neu || 0));

  function grade(it, g, scheduleIt = true) {
    const now = Date.now(), ds = dayStat();
    let s = state.cards[it.id];
    const wasNew = !s;
    if (!s) s = state.cards[it.id] = { ivl: 0, ease: 2.5, reps: 0, lapses: 0, seen: 0, ok: 0, due: now };
    s.seen++; if (g !== 'again') s.ok++;
    if (g === 'again') { s.fails = (s.fails || 0) + 2; s.wrongAt = now; } else s.fails = Math.max(0, (s.fails || 0) - 1);
    ds.rev++; if (g !== 'again') ds.ok++; if (wasNew) ds.neu++;
    if (scheduleIt || wasNew) {
      if (g === 'again') { if (s.reps > 0) s.lapses++; s.reps = 0; s.ivl = 0; s.ease = Math.max(1.3, s.ease - 0.2); s.due = now + 60e3; }
      else if (g === 'hard') {
        s.ease = Math.max(1.3, s.ease - 0.15);
        if (s.reps === 0) { s.due = now + 10 * 60e3; } else { s.ivl = Math.max(1, Math.round(s.ivl * 1.2)); s.reps++; s.due = now + s.ivl * DAY - 3 * 3600e3; }
      } else {
        if (g === 'easy') { s.ivl = s.reps === 0 ? 4 : Math.round(Math.max(s.ivl, 1) * s.ease * 1.3); s.ease += 0.15; }
        else s.ivl = s.reps === 0 ? 1 : s.reps === 1 ? 3 : Math.round(s.ivl * s.ease);
        // słówka, które często sprawiały kłopot, wracają częściej, dopóki się nie utrwalą
        if (s.lapses >= 2 && s.ivl > 1) s.ivl = Math.max(1, Math.round(s.ivl * 0.75));
        s.reps++; s.due = now + s.ivl * DAY - 3 * 3600e3;
      }
    } else if (g === 'again') { s.reps = 0; s.ivl = 0; s.due = now + 60e3; }
    s.last = now;
    save();
  }
  // Jak bardzo słówko sprawia kłopot: wpadki, świeże błędy, słaba trafność.
  function hardScore(s, now = Date.now()) {
    if (!s) return 0;
    return (s.ivl < 21 ? (s.lapses || 0) * 1.5 : 0) + (s.fails || 0) + (s.wrongAt && now - s.wrongAt < 3 * DAY ? 3 : 0)
      + (s.seen >= 3 && s.ivl < 21 ? (1 - s.ok / s.seen) * 4 : 0);
  }
  const hardItems = (limit = 20) => items().filter(it => hardScore(st(it)) >= 3).sort((a, b) => hardScore(st(b)) - hardScore(st(a))).slice(0, limit);
  const level = s => !s ? 'n' : hardScore(s) >= 3 ? 'b' : s.ivl >= 21 ? 'm' : 'l';

  function shuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
  function counts() {
    const all = items(), now = Date.now();
    const due = all.filter(it => isDue(it, now)).length;
    const fresh = all.filter(it => !st(it)).length, startable = all.filter(canStart).length;
    return { all: all.length, due, fresh, newToday: Math.min(startable, newLeft()) };
  }
  function buildQueue(extraNew = 0) {
    const all = items(), now = Date.now();
    // najpierw słówka, które sprawiały kłopot, potem reszta zaległych
    const due = shuffle(all.filter(it => isDue(it, now))).sort((a, b) => (hardScore(st(b), now) - hardScore(st(a), now)) || (st(a).due - st(b).due));
    const fresh = all.filter(canStart).slice(0, newLeft() + extraNew);
    const q = [];
    let di = 0, ni = 0;
    while (di < due.length || ni < fresh.length) {
      for (let k = 0; k < 3 && di < due.length; k++) q.push(due[di++]);
      if (ni < fresh.length) q.push(fresh[ni++]);
    }
    return q;
  }

  // ---------- pomocnicze ----------
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const $ = (sel, root = document) => root.querySelector(sel);
  function toast(msg) { const t = document.createElement('div'); t.className = 'toast'; t.textContent = msg; document.body.appendChild(t); setTimeout(() => t.remove(), 2200); }
  const cleanJp = s => (s || '').replace(/[「」~〜]/g, '');
  // Najładniejszy dostępny głos japoński: najpierw neuronowe (Edge: „Natural/Online”), potem Google, na końcu systemowe.
  function jaVoice() {
    const vs = speechSynthesis.getVoices().filter(v => v.lang && v.lang.replace('_', '-').startsWith('ja'));
    const rank = v => /Natural|Online|Neural/i.test(v.name) ? 0 : /Google/i.test(v.name) ? 1 : 2;
    return vs.sort((a, b) => rank(a) - rank(b))[0];
  }
  function speak(text) {
    if (!('speechSynthesis' in window)) return toast('Ta przeglądarka nie umie czytać na głos');
    const u = new SpeechSynthesisUtterance(cleanJp(text)); u.lang = 'ja-JP'; u.rate = 0.9;
    const v = jaVoice();
    if (v) u.voice = v; else if (speechSynthesis.getVoices().length) toast('Brak japońskiego głosu w systemie');
    speechSynthesis.cancel(); speechSynthesis.speak(u);
  }
  let actx;
  function chime(good = true) {
    if (!state.settings.sound) return;
    try {
      actx ||= new (window.AudioContext || window.webkitAudioContext)();
      const notes = good ? [880, 1320] : [330];
      notes.forEach((f, i) => {
        const o = actx.createOscillator(), g = actx.createGain(); o.type = 'sine'; o.frequency.value = f;
        const t = actx.currentTime + i * 0.12; g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(0.18, t + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, t + 0.35);
        o.connect(g).connect(actx.destination); o.start(t); o.stop(t + 0.4);
      });
    } catch (e) { }
  }

  // ---------- fiszka (wspólna dla nauki, quizu i mini okna) ----------
  // mode: 'type' | 'choice' | 'self'; onDone(grade, correct)
  function cardView(root, it, mode, onDone, opts = {}) {
    const w = it.w, jpQ = it.d === 'j';
    const doc = root.ownerDocument;
    const q = jpQ
      ? `<div class="q">${esc(w.k || w.h)}</div>${w.k && state.settings.reading ? `<div class="reading">${esc(w.h)}</div>` : ''}`
      : `<div class="q pl">${esc(w.p)}</div>`;
    const answerHtml = () => jpQ
      ? `<div class="pl">${esc(w.p)}</div><div class="jp ro small">${esc(w.k ? w.k + ' · ' : '')}${esc(w.h)} · ${esc(w.r)}</div>`
      : `<div class="big">${esc(w.k || w.h)}</div>${w.k ? `<div class="jp">${esc(w.h)}</div>` : ''}<div class="ro">${esc(w.r)}</div>`;
    const speakBtn = `<button class="icon-btn" data-a="speak" title="Posłuchaj">🔊</button>`;
    const ex = sentenceHtml(w);
    root.innerHTML = `<div class="flash ${opts.mini ? '' : 'card'}">
      <div class="meta"><span>${esc(lshort(w.l))} · ${jpQ ? 'JP → PL' : 'PL → JP'}${opts.tag ? ' · ' + opts.tag : ''}</span><span>${starBtn(w.id)}${jpQ ? speakBtn : ''}${opts.right || ''}</span></div>
      ${q}<div class="zone"></div></div>`;
    const zone = $('.zone', root);
    root.querySelector('[data-a=speak]')?.addEventListener('click', () => speak(w.h));
    bindStars($('.meta', root));
    let finished = false;

    function reveal(ok, extra = '') {
      const v = ok === null ? '' : `<div class="verdict ${ok ? 'ok' : 'bad'}">${ok ? 'Dobrze! ◯' : 'Nie tym razem ✕'}</div>`;
      zone.innerHTML = `<div class="ans">${v}${extra}${answerHtml()}
        ${!jpQ ? `<div style="margin-top:6px">${speakBtn}</div>` : ''}${ex}</div><div class="actions"></div>`;
      zone.querySelector('[data-a=speak]')?.addEventListener('click', () => speak(w.h));
      zone.querySelector('[data-a=say-ex]')?.addEventListener('click', e => speak(e.currentTarget.dataset.t));
      if (!jpQ && ok !== null && opts.autoSpeak) speak(w.h);
      return $('.actions', zone);
    }
    function finish(g, ok) { if (finished) return; finished = true; onDone(g, ok); }
    function nextBtn(actions, g, ok, label = 'Dalej') {
      const b = doc.createElement('button'); b.className = 'btn pri'; b.textContent = label;
      const hint = doc.createElement('div'); hint.className = 'keyhint'; hint.textContent = 'albo naciśnij Enter'; actions.after(hint);
      b.onclick = () => finish(g, ok); actions.appendChild(b);
      setTimeout(() => b.focus(), 30);
      return b;
    }

    if (mode === 'type') {
      zone.innerHTML = `<div style="margin-top:20px"><input class="answer ${jpQ ? '' : 'jp'}" autocomplete="off" autocapitalize="off" spellcheck="false"
        placeholder="${jpQ ? 'po polsku…' : 'rōmaji, kana albo kanji…'}"></div><div class="preview"></div>
        <div class="actions"><button class="btn ghost" data-a="idk">Nie wiem</button><button class="btn pri" data-a="check">Sprawdź</button></div><div class="keyhint">albo naciśnij Enter</div>`;
      const inp = $('input', zone), prev = $('.preview', zone);
      if (!jpQ) inp.addEventListener('input', () => { const v = inp.value; prev.textContent = /[a-z]/i.test(v) ? '→ ' + Kana.toHiragana(v) : ''; });
      const check = () => {
        const v = inp.value.trim(); if (!v) return inp.focus();
        const ok = jpQ ? Kana.checkPolish(v, w) : Kana.checkJapanese(v, w);
        chime(ok);
        const actions = reveal(ok, ok ? '' : `<div class="muted small">Twoja odpowiedź: ${esc(v)}</div>`);
        if (!ok) { const b = doc.createElement('button'); b.className = 'btn'; b.textContent = 'Miałem rację'; b.onclick = () => finish('good', true); actions.appendChild(b); }
        nextBtn(actions, ok ? 'good' : 'again', ok);
      };
      inp.addEventListener('keydown', e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); check(); } });
      $('[data-a=check]', zone).onclick = check;
      $('[data-a=idk]', zone).onclick = () => { chime(false); nextBtn(reveal(false), 'again', false); };
      setTimeout(() => inp.focus(), 30);
    } else if (mode === 'choice') {
      const key = x => jpQ ? x.p : (x.k || x.h);
      const pool = WORDS.filter(x => x.id !== w.id && key(x) !== key(w));
      const same = shuffle(pool.filter(x => x.l === w.l)), other = shuffle(pool.filter(x => x.l !== w.l));
      const opts4 = [w]; const used = new Set([key(w)]);
      for (const x of [...same, ...other]) { if (opts4.length >= 4) break; if (!used.has(key(x))) { used.add(key(x)); opts4.push(x); } }
      shuffle(opts4);
      zone.innerHTML = `<div class="choices">${opts4.map((x, i) => `<button class="btn ${jpQ ? '' : 'jp'}" data-i="${i}">${esc(jpQ ? x.p : (x.k ? x.k + '（' + x.h + '）' : x.h))}</button>`).join('')}</div><div class="actions"></div>`;
      const btns = [...zone.querySelectorAll('.choices .btn')];
      btns.forEach((b, i) => b.onclick = () => {
        if (b.disabled) return;
        const ok = opts4[i] === w; chime(ok);
        btns.forEach((bb, j) => { bb.disabled = true; if (opts4[j] === w) bb.classList.add('right'); else if (j === i) bb.classList.add('wrong'); });
        const actions = $('.actions', zone);
        if (!jpQ) { const s = doc.createElement('div'); s.className = 'muted'; s.style.width = '100%'; s.textContent = w.r; actions.before(s); }
        nextBtn(actions, ok ? 'good' : 'again', ok);
      });
      root.dataset.choice = '1';
    } else {
      zone.innerHTML = `<div class="muted small" style="margin-top:16px">Powiedz w myślach, a potem oceń się</div>
        <div class="actions"><button class="btn bad big" data-a="no">Nie znam</button><button class="btn ok big" data-a="yes">Znam</button></div>`;
      $('[data-a=no]', zone).onclick = () => { const a = reveal(null); nextBtn(a, 'again', false); };
      $('[data-a=yes]', zone).onclick = () => {
        const a = reveal(null);
        const b = doc.createElement('button'); b.className = 'btn'; b.textContent = 'Jednak nie znałem'; b.onclick = () => finish('again', false); a.appendChild(b);
        const e = doc.createElement('button'); e.className = 'btn'; e.textContent = 'Łatwe'; e.onclick = () => finish('easy', true); a.appendChild(e);
        nextBtn(a, 'good', true, 'Znałem');
      };
    }
    // skróty klawiszowe
    const keyH = e => {
      if (finished) { doc.removeEventListener('keydown', keyH); return; }
      if (e.target.tagName === 'INPUT') return;
      if (mode === 'choice' && /^[1-4]$/.test(e.key)) { zone.querySelectorAll('.choices .btn')[+e.key - 1]?.click(); }
      if (mode === 'self' && !zone.querySelector('.ans')) { if (e.key === '1' || e.key === 'ArrowLeft') $('[data-a=no]', zone)?.click(); if (e.key === '2' || e.key === 'ArrowRight' || e.key === ' ') { e.preventDefault(); $('[data-a=yes]', zone)?.click(); } }
    };
    doc.addEventListener('keydown', keyH);
  }


  // ---------- Motyw: auto / jasny / ciemny ----------
  const darkMq = matchMedia('(prefers-color-scheme: dark)');
  const themeNow = () => { const t = state.settings.theme || 'auto'; return t === 'auto' ? (darkMq.matches ? 'dark' : 'light') : t; };
  function applyTheme() {
    const t = themeNow();
    document.documentElement.dataset.theme = t;
    if (mini.pip) mini.pip.document.documentElement.dataset.theme = t;
    const b = document.getElementById('themeBtn'); if (b) { b.innerHTML = `<span class="i">${t === 'dark' ? '☀' : '☾'}</span><span class="hl">${t === 'dark' ? 'Jasny' : 'Ciemny'}</span>`; b.title = t === 'dark' ? 'Włącz jasny motyw' : 'Włącz ciemny motyw'; }
  }
  darkMq.addEventListener?.('change', applyTheme);

  // ---------- Tło z japońskimi akcentami (dopasowuje się do szerokości ekranu) ----------
  const PETAL = c => `<svg viewBox="0 0 20 20"><path d="M10 1 C15 5 16 12 10 19 C4 12 5 5 10 1 Z" fill="${c}"/><path d="M10 1 L10 5" stroke="#fff" stroke-width="1.2" opacity=".6"/></svg>`;
  const BGDECO = `<div class="bgdeco" aria-hidden="true">
    <div class="bd-sun"></div>
    <svg class="bd-sakura" viewBox="0 0 300 200"><path d="M-10 18 Q80 30 150 70 T300 120 M95 40 Q120 75 112 112 M190 88 Q205 52 245 40 M40 24 Q50 60 30 90" stroke="#6b4f3f" stroke-width="5" fill="none" stroke-linecap="round" opacity=".55"/>
      ${[[95, 40], [150, 70], [112, 112], [205, 92], [245, 40], [280, 116], [50, 22], [180, 80], [30, 90], [130, 58]].map(([x, y], i) => `<g transform="translate(${x} ${y}) rotate(${i * 31}) scale(${1 + (i % 3) * .2})">${[0, 72, 144, 216, 288].map(r => `<ellipse cx="0" cy="-6" rx="4.8" ry="7.4" fill="#f4b6c2" transform="rotate(${r})"/>`).join('')}<circle r="2.4" fill="#e0748a"/></g>`).join('')}</svg>
    <svg class="bd-fuji" viewBox="0 0 600 260" preserveAspectRatio="xMaxYMax meet"><path d="M40 260 L250 80 Q290 48 330 80 L560 260 Z" fill="#8b96a3"/><path d="M226 100 L250 80 Q290 48 330 80 L354 100 L334 94 L316 112 L298 94 L280 112 L264 96 L246 110 Z" fill="#fff" opacity=".9"/>
      <g fill="#4a4540" opacity=".7"><rect x="520" y="120" width="5" height="26"/><path d="M490 150 L556 150 L544 140 L502 140 Z"/><rect x="504" y="150" width="38" height="16"/><path d="M482 178 L564 178 L550 166 L496 166 Z"/><rect x="500" y="178" width="46" height="18"/><path d="M474 208 L572 208 L556 194 L490 194 Z"/><rect x="494" y="208" width="58" height="52"/></g></svg>
    <svg class="bd-torii" viewBox="0 0 120 130"><g fill="#c8402f"><path d="M2 14 Q60 0 118 14 L120 24 Q60 11 0 24 Z"/><rect x="14" y="32" width="92" height="9" rx="2"/><rect x="22" y="20" width="11" height="110"/><rect x="87" y="20" width="11" height="110"/><rect x="56" y="22" width="8" height="14"/></g></svg>
    <div class="bd-wave"></div>
    ${[[8, 30, '#f4b6c2'], [22, 62, '#f7c6d0'], [78, 18, '#f4b6c2'], [90, 48, '#f7c6d0'], [64, 80, '#f4b6c2'], [35, 12, '#f7c6d0'], [14, 86, '#f4b6c2'], [52, 40, '#f7c6d0']].map(([x, y, c], i) => `<span class="bd-petal" style="left:${x}%;top:${y}%;animation-delay:-${i * 2.3}s;--r:${i * 47}deg">${PETAL(c)}</span>`).join('')}
  </div>`;

  // ---------- Karteczki (samoprzylepne) i własne notatki ----------
  const STICKY_COLORS = [['y', 'Żółta'], ['p', 'Różowa'], ['g', 'Zielona'], ['b', 'Niebieska'], ['o', 'Pomarańczowa']];
  const fmtDate = t => new Date(t).toLocaleDateString('pl-PL', { day: 'numeric', month: 'short', year: 'numeric' });
  const nl2br = s => esc(s).replace(/\n/g, '<br>');
  function addSticky(text = '', color = 'y') { const n = { id: 's' + Date.now().toString(36), text, color, at: Date.now() }; state.stickies.unshift(n); save(); return n; }
  let saveTimer;
  const saveSoon = () => { clearTimeout(saveTimer); saveTimer = setTimeout(save, 400); };
  function stickyHtml(n, editable = true) {
    return `<div class="sticky c-${n.color}" data-sid="${n.id}" style="--rot:${(parseInt(n.id.slice(-2), 36) % 7) - 3}deg">
      ${editable ? `<button class="sx" data-sdel="${n.id}" title="Odklej karteczkę">×</button><button class="sbig" data-sbig="${n.id}" title="Powiększ karteczkę">⤢</button><button class="spin ${n.pin ? 'on' : ''}" data-spin="${n.id}" title="${n.pin ? 'Odepnij z ekranu' : 'Przypnij na ekranie (potem przeciągnij za taśmę)'}">📌</button>
      <textarea class="stext" data-stext="${n.id}" placeholder="Napisz coś…" maxlength="600">${esc(n.text)}</textarea>
      <div class="scol">${STICKY_COLORS.map(([c, l]) => `<button class="c-${c} ${c === n.color ? 'on' : ''}" data-scol="${c}" title="${l}"></button>`).join('')}</div>`
      : `<button class="spin small ${n.pin ? 'on' : ''}" data-hpin="${n.id}" title="${n.pin ? 'Odepnij z ekranu' : 'Przypnij na ekranie'}">📌</button><div class="stext ro">${nl2br(n.text) || '<span class="muted">pusta</span>'}</div>`}
      <div class="sdate">${fmtDate(n.at)}</div></div>`;
  }
  function bindStickies(root, redraw) {
    root.querySelectorAll('[data-stext]').forEach(t => t.oninput = () => { const n = state.stickies.find(x => x.id === t.dataset.stext); if (n) { n.text = t.value; n.up = Date.now(); saveSoon(); const o = document.querySelector(`[data-ptext="${n.id}"]`); if (o) o.value = t.value; } });
    root.querySelectorAll('[data-scol]').forEach(b => b.onclick = () => { const id = b.closest('[data-sid]').dataset.sid, n = state.stickies.find(x => x.id === id); n.color = b.dataset.scol; save(); redraw(); });
    root.querySelectorAll('[data-spin]').forEach(b => b.onclick = () => { togglePin(b.dataset.spin); redraw(); });
    root.querySelectorAll('[data-sdel]').forEach(b => b.onclick = () => {
      const n = state.stickies.find(x => x.id === b.dataset.sdel);
      if (n.text.trim() && !confirm('Odkleić tę karteczkę? Zniknie na zawsze.')) return;
      state.stickies = state.stickies.filter(x => x !== n); save(); redraw(); renderPins();
    });
  }
  // Karteczki przypięte na ekranie: pływają nad aplikacją na każdej zakładce, przeciąga się je za taśmę.
  // Pozycja jest zapisana jako ułamek szerokości i wysokości okna, więc pasuje do każdego monitora.
  function togglePin(id) {
    const n = state.stickies.find(x => x.id === id); if (!n) return;
    if (n.pin) n.pin = null;
    else { const k = state.stickies.filter(x => x.pin).length; n.pin = { x: Math.max(0, 1 - (k % 5) * .17), y: .08 + Math.floor(k / 5) % 4 * .25 }; toast('Przypięto — przeciągnij karteczkę za taśmę, gdzie chcesz'); }
    save(); renderPins();
  }
  function renderPins() {
    if (MINI_MODE) return;
    let layer = document.getElementById('pins');
    if (!layer) { layer = document.createElement('div'); layer.id = 'pins'; document.body.appendChild(layer); }
    const pinned = (state.stickies || []).filter(n => n.pin);
    layer.innerHTML = pinned.map(n => `<div class="sticky pinned c-${n.color} ${n.pin.min ? 'min' : ''} ${n.pin.w && !n.pin.min ? 'sized' : ''}" data-pid="${n.id}" style="--x:${n.pin.x};--y:${n.pin.y};${n.pin.w && !n.pin.min ? `--pw:${Math.round(Math.min(n.pin.w, innerWidth * (innerWidth < 760 ? .6 : .9)))}px;--ph:${Math.round(Math.min(n.pin.h, innerHeight * .6))}px` : ''}">
      <div class="stape" title="Przeciągnij, żeby przesunąć"></div>
      <div class="pbar"><button data-pmin="${n.id}" title="${n.pin.min ? 'Rozwiń' : 'Zwiń'}">${n.pin.min ? '▢' : '–'}</button><button data-punpin="${n.id}" title="Odepnij z ekranu (karteczka zostaje w Notatkach)">×</button></div>
      ${n.pin.min ? `<div class="pmin">${esc(n.text.split('\n')[0].slice(0, 40)) || '…'}</div>` : `<textarea class="stext" data-ptext="${n.id}" placeholder="Napisz coś…" maxlength="600">${esc(n.text)}</textarea>
      <div class="scol">${STICKY_COLORS.map(([c, l]) => `<button class="c-${c} ${c === n.color ? 'on' : ''}" data-pcol="${c}" title="${l}"></button>`).join('')}</div>
      <div class="pres" title="Przeciągnij, żeby zmienić rozmiar"></div>`}</div>`).join('');
    const find = id => state.stickies.find(x => x.id === id);
    layer.querySelectorAll('[data-ptext]').forEach(t => t.oninput = () => { { const n = find(t.dataset.ptext); n.text = t.value; n.up = Date.now(); } saveSoon(); const o = document.querySelector(`[data-stext="${t.dataset.ptext}"]`); if (o) o.value = t.value; });
    layer.querySelectorAll('[data-pcol]').forEach(b => b.onclick = () => { find(b.closest('[data-pid]').dataset.pid).color = b.dataset.pcol; save(); renderPins(); });
    layer.querySelectorAll('[data-pmin]').forEach(b => b.onclick = () => { const n = find(b.dataset.pmin); n.pin.min = !n.pin.min; save(); renderPins(); });
    layer.querySelectorAll('[data-punpin]').forEach(b => b.onclick = () => { find(b.dataset.punpin).pin = null; save(); renderPins(); if (['home', 'notatki'].includes(route())) render(); });
    layer.querySelectorAll('.pres').forEach(h => h.onpointerdown = e => {
      const el = h.closest('[data-pid]'), n = find(el.dataset.pid), r = el.getBoundingClientRect();
      el.classList.add('drag', 'sized'); el.parentNode.appendChild(el); h.setPointerCapture(e.pointerId);
      h.onpointermove = ev => {
        n.pin.w = Math.round(Math.min(innerWidth - r.left - 8, Math.max(140, ev.clientX - r.left)));
        n.pin.h = Math.round(Math.min(innerHeight - r.top - 8, Math.max(110, ev.clientY - r.top)));
        // pozycja liczona od lewego górnego rogu ma zostać na miejscu mimo zmiany rozmiaru
        n.pin.x = Math.min(1, r.left / Math.max(1, innerWidth - n.pin.w)); n.pin.y = Math.min(1, r.top / Math.max(1, innerHeight - n.pin.h));
        el.style.setProperty('--pw', n.pin.w + 'px'); el.style.setProperty('--ph', n.pin.h + 'px');
        el.style.setProperty('--x', n.pin.x); el.style.setProperty('--y', n.pin.y);
      };
      h.onpointerup = () => { h.onpointermove = h.onpointerup = null; el.classList.remove('drag'); save(); };
      e.preventDefault(); e.stopPropagation();
    });
    layer.querySelectorAll('.stape, .pmin').forEach(h => h.onpointerdown = e => {
      const el = h.closest('[data-pid]'), n = find(el.dataset.pid), r = el.getBoundingClientRect();
      const dx = e.clientX - r.left, dy = e.clientY - r.top;
      el.classList.add('drag'); el.parentNode.appendChild(el); h.setPointerCapture(e.pointerId);
      let moved = false;
      h.onpointermove = ev => {
        moved = true;
        const W = innerWidth - el.offsetWidth, H = innerHeight - el.offsetHeight;
        n.pin.x = Math.min(1, Math.max(0, (ev.clientX - dx) / Math.max(1, W)));
        n.pin.y = Math.min(1, Math.max(0, (ev.clientY - dy) / Math.max(1, H)));
        el.style.setProperty('--x', n.pin.x); el.style.setProperty('--y', n.pin.y);
      };
      h.onpointerup = () => { h.onpointermove = h.onpointerup = null; el.classList.remove('drag'); if (moved) save(); else if (h.classList.contains('pmin')) { n.pin.min = false; save(); renderPins(); } };
      e.preventDefault();
    });
  }
  // Powiększenie: element „wyrasta” płynnie z miejsca, w które kliknięto (from), i wraca tam przy zamykaniu.
  const REDUCE = matchMedia('(prefers-reduced-motion: reduce)');
  function zoomOpen(fromFn, html, cls, onClose) {
    const bg = document.createElement('div'); bg.className = 'zback';
    const box = document.createElement('div'); box.className = 'zbox ' + cls; box.innerHTML = html;
    document.body.append(bg, box);
    const fly = (el, back) => {
      const s = el?.getBoundingClientRect(), e = box.getBoundingClientRect();
      if (!s || !s.width || REDUCE.matches) return box.animate([{ opacity: 0, transform: 'scale(.96)' }, { opacity: 1, transform: 'none' }], { duration: 180, direction: back ? 'reverse' : 'normal', fill: 'both' });
      const from = { transform: `translate(${s.left - e.left}px, ${s.top - e.top}px) scale(${s.width / e.width}, ${s.height / e.height})`, opacity: .4, borderRadius: '8px' };
      return box.animate([from, { transform: 'none', opacity: 1 }], { duration: 340, easing: 'cubic-bezier(.2,.8,.2,1)', direction: back ? 'reverse' : 'normal', fill: 'both' });
    };
    fly(fromFn());
    bg.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 250, fill: 'both' });
    let closed = false;
    const close = () => {
      if (closed) return; closed = true;
      document.removeEventListener('keydown', esc_);
      onClose?.();
      bg.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 250, fill: 'both' });
      fly(fromFn(), true).onfinish = () => { bg.remove(); box.remove(); };
    };
    const esc_ = e => { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', esc_);
    bg.onclick = close;
    return { box, close };
  }

  let noteEdit = null;
  function notatki() {
    state.stickies ||= []; state.notes ||= [];
    const S = state.settings, nf = S.noteFilter ?? 'all';
    view.innerHTML = `<div class="stack">
      <div class="card stack"><div class="row"><div><h2 style="margin:0"><span class="jp hkanji">付箋</span> Karteczki</h2><div class="muted small">Krótkie przypomnienia, zapisują się same. ⤢ powiększa karteczkę, 📌 przypina ją na ekranie (przeciągasz za taśmę, rozmiar zmieniasz za róg).</div></div><span class="sp"></span><button class="btn pri" id="sadd">+ Nowa karteczka</button></div>
        <div class="stickies" id="stk"></div></div>
      <div class="card nboard">
        <button class="nplus" id="nadd" title="Nowa notatka">+</button>
        <h2 style="margin:0"><span class="jp hkanji">帳</span> Moje notatki</h2>
        <div class="muted small">Kliknij notatkę, żeby ją otworzyć. Notatki przypisane do lekcji widać też w Gramatyce.</div>
        <div class="row nfilters"><select class="txt" id="nf" style="width:auto"><option value="all">Wszystkie</option><option value="none" ${nf === 'none' ? 'selected' : ''}>Bez lekcji</option>${LESSONS().filter(l => l !== 99).map(l => `<option value="${l}" ${String(l) === String(nf) ? 'selected' : ''}>Lekcja ${l}</option>`).join('')}</select>
          <input class="txt sp" id="nq" placeholder="Szukaj…" style="min-width:140px"></div>
        <div class="npages" id="nl"></div></div></div>`;
    const drawSt = () => {
      $('#stk').innerHTML = state.stickies.map(n => stickyHtml(n)).join('') || '<div class="muted small empty-st">Nie masz jeszcze karteczek. Kliknij „+ Nowa karteczka”.</div>';
      bindStickies($('#stk'), drawSt);
      $('#stk').querySelectorAll('[data-sbig]').forEach(b => b.onclick = () => openSticky(b.dataset.sbig, drawSt));
    };
    const drawList = () => {
      const f = $('#nf').value, q = $('#nq').value.trim().toLowerCase();
      const list = state.notes.filter(n => (f === 'all' || (f === 'none' ? !n.l : String(n.l) === f)) && (!q || (n.title + ' ' + n.text).toLowerCase().includes(q)))
        .sort((a, b) => b.up - a.up);
      $('#nl').innerHTML = list.map(n => `<button class="npage" data-nid="${n.id}">
          <div class="nptitle">${esc(n.title) || '<span class="muted">Bez tytułu</span>'}</div>
          <div class="npbody">${esc(n.text.slice(0, 260))}</div>
          <div class="npfoot">${n.l ? `<span class="nbadge">L${n.l}</span>` : ''}<span class="sp"></span><span>${fmtDate(n.up)}</span></div></button>`).join('')
        || `<div class="muted small nempty">${state.notes.length ? 'Nic nie pasuje do filtra.' : 'Nie masz jeszcze notatek. Kliknij ＋ w rogu.'}</div>`;
      $('#nl').querySelectorAll('[data-nid]').forEach(b => b.onclick = () => openNote(b.dataset.nid, () => b));
    };
    const openNote = (id, fromFn) => {
      const n = state.notes.find(x => x.id === id); if (!n) return;
      noteEdit = id;
      const z = zoomOpen(fromFn, `<div class="zpage">
          <input class="ztitle" id="ztitle" placeholder="Tytuł notatki" value="${esc(n.title)}">
          <textarea class="ztext" id="ztext" placeholder="Treść notatki… (możesz pisać po japońsku)">${esc(n.text)}</textarea></div>
        <div class="row zbar"><select class="txt" id="zles" style="width:auto"><option value="">Bez lekcji</option>${LESSONS().filter(l => l !== 99).map(l => `<option value="${l}" ${l === n.l ? 'selected' : ''}>Lekcja ${l}</option>`).join('')}</select>
          <span class="muted small">Zapisuje się samo</span><span class="sp"></span><button class="btn ghost" id="zdel">Usuń</button><button class="btn pri" id="zok">Gotowe</button></div>`, 'znote', () => {
        clearTimeout(saveTimer);
        if (!n.title.trim() && !n.text.trim()) state.notes = state.notes.filter(x => x !== n);
        save(); noteEdit = null; drawList();
      });
      const b = z.box, upd = () => { n.title = $('#ztitle', b).value; n.text = $('#ztext', b).value; n.l = +$('#zles', b).value || null; n.up = Date.now(); saveSoon(); };
      $('#ztitle', b).oninput = upd; $('#ztext', b).oninput = upd; $('#zles', b).onchange = upd;
      $('#zok', b).onclick = z.close;
      $('#zdel', b).onclick = () => { if ((n.title || n.text).trim() && !confirm('Usunąć tę notatkę?')) return; n.title = n.text = ''; z.close(); };
      setTimeout(() => (n.title ? $('#ztext', b) : $('#ztitle', b)).focus({ preventScroll: true }), 60);
    };
    $('#sadd').onclick = () => { addSticky(); drawSt(); $('#stk textarea')?.focus(); };
    $('#nadd').onclick = () => { const n = newNote(nf !== 'all' && nf !== 'none' ? +nf : null); drawList(); openNote(n.id, () => $('#nadd')); };
    $('#nf').onchange = () => { S.noteFilter = $('#nf').value; save(); drawList(); };
    $('#nq').oninput = drawList;
    drawSt(); drawList();
    if (noteEdit && !document.querySelector('.zbox')) { const id = noteEdit; requestAnimationFrame(() => openNote(id, () => document.querySelector(`[data-nid="${id}"]`))); }
  }
  // Karteczka w powiększeniu (z listy karteczek).
  function openSticky(id, redraw) {
    const n = state.stickies.find(x => x.id === id); if (!n) return;
    const z = zoomOpen(() => document.querySelector(`#stk [data-sid="${id}"]`), `<textarea class="stext" id="zst" placeholder="Napisz coś…" maxlength="600">${esc(n.text)}</textarea>
      <div class="row"><div class="scol">${STICKY_COLORS.map(([c, l]) => `<button class="c-${c} ${c === n.color ? 'on' : ''}" data-zc="${c}" title="${l}"></button>`).join('')}</div><span class="sp"></span><button class="btn" id="zsok">Gotowe</button></div>`, `sticky zsticky c-${n.color}`, () => { clearTimeout(saveTimer); save(); redraw(); renderPins(); });
    const b = z.box;
    $('#zst', b).oninput = e => { n.text = e.target.value; n.up = Date.now(); saveSoon(); };
    b.querySelectorAll('[data-zc]').forEach(x => x.onclick = () => { n.color = x.dataset.zc; b.className = `zbox sticky zsticky c-${n.color}`; b.querySelectorAll('[data-zc]').forEach(y => y.classList.toggle('on', y === x)); });
    $('#zsok', b).onclick = z.close;
    setTimeout(() => $('#zst', b).focus({ preventScroll: true }), 60);
  }
  function newNote(l) {
    const n = { id: 'n' + Date.now().toString(36), title: '', text: '', l: l || null, at: Date.now(), up: Date.now() };
    state.notes.push(n); save(); noteEdit = n.id;
    if (route() !== 'notatki') location.hash = '#notatki';
    return n;
  }
  // Notatki do lekcji pod gramatyką.
  function lessonNotesHtml(l) {
    const list = (state.notes || []).filter(n => n.l === l).sort((a, b) => b.up - a.up);
    return `<div class="card stack lnotes"><div class="row"><h3 style="margin:0"><span class="jp hkanji">帳</span> Moje notatki do lekcji ${l}</h3><span class="sp"></span><button class="btn" id="lnadd">+ Dodaj notatkę</button></div>
      ${list.map(n => `<div class="lnote"><div class="row"><b>${esc(n.title) || 'Bez tytułu'}</b><span class="sp"></span><button class="btn ghost small" data-lned="${n.id}">Edytuj</button></div><div class="ltext">${nl2br(n.text)}</div></div>`).join('')
      || '<div class="muted small">Brak notatek do tej lekcji. Zapisz tu, co chcesz zapamiętać z zajęć.</div>'}</div>`;
  }
  function bindLessonNotes(root, l) {
    $('#lnadd', root).onclick = () => newNote(l);
    root.querySelectorAll('[data-lned]').forEach(b => b.onclick = () => { noteEdit = b.dataset.lned; location.hash = '#notatki'; });
  }
  // Szybka karteczka z każdego miejsca (pływający przycisk).
  function quickSticky() {
    document.querySelector('.qsticky')?.remove();
    let color = 'y';
    const m = document.createElement('div'); m.className = 'qsticky';
    m.innerHTML = `<div class="sticky c-y big"><textarea class="stext" id="qst" placeholder="Szybka karteczka… (Ctrl+Enter = przyklej)" maxlength="600"></textarea>
      <div class="scol">${STICKY_COLORS.map(([c, l]) => `<button class="c-${c} ${c === color ? 'on' : ''}" data-qc="${c}" title="${l}"></button>`).join('')}</div></div>
      <div class="row"><button class="btn ghost" id="qx">Anuluj</button><span class="sp"></span><button class="btn" id="qpin" title="Przyklej i przypnij na ekranie">📌 Na ekran</button><button class="btn pri" id="qok">Przyklej</button></div>`;
    document.body.appendChild(m);
    const st = m.querySelector('.sticky'), ta = m.querySelector('#qst');
    m.querySelectorAll('[data-qc]').forEach(b => b.onclick = () => { color = b.dataset.qc; st.className = `sticky c-${color} big`; m.querySelectorAll('[data-qc]').forEach(x => x.classList.toggle('on', x === b)); ta.focus(); });
    const close = () => m.remove();
    const ok = pin => { if (ta.value.trim()) { const n = addSticky(ta.value.trim(), color); if (pin) togglePin(n.id); else toast('Przyklejono karteczkę 📝'); if (['home', 'notatki'].includes(route())) render(); } close(); };
    m.querySelector('#qx').onclick = close; m.querySelector('#qok').onclick = () => ok(false); m.querySelector('#qpin').onclick = () => ok(true);
    ta.onkeydown = e => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) ok(false); if (e.key === 'Escape') close(); };
    ta.focus();
  }

  // ---------- widoki ----------
  const ROUTES = [['home', '家', 'Start'], ['fiszki', '札', 'Fiszki'], ['testy', '験', 'Testy'], ['gramatyka', '文', 'Gramatyka'], ['slowka', '語', 'Słówka'], ['kanji', '漢', 'Kanji'], ['notatki', '帳', 'Notatki']];
  const HICONS = [['mini', '窓', 'Randomki'], ['staty', '績', 'Postępy'], ['ustawienia', '⚙', 'Ustawienia']];
  const NAV_OF = { quiz: 'testy' };
  const route = () => (location.hash.slice(1) || 'home').split('?')[0];
  let view;
  function render() {
    if (MINI_MODE) return;
    const r = route();
    document.querySelectorAll('nav.tabs a, nav.hicons a').forEach(a => a.classList.toggle('on', a.dataset.r === (NAV_OF[r] || r)));
    view = $('#view');
    const draw = () => { ({ home, fiszki, quiz, testy, notatki, mini: miniTab, slowka, kanji: kanjiTab, gramatyka, staty, ustawienia }[r] || home)(); window.scrollTo(0, 0); };
    const changed = lastRoute && lastRoute !== r; lastRoute = r;
    if (!changed || REDUCE.matches) return draw();
    // Płynne przejście między zakładkami: nowa zawartość lekko się pojawia (tylko opacity i transform, więc bez obciążania przeglądarki).
    // Nie używamy View Transitions: robią zrzut całej długiej strony (np. Słówka), co na wolniejszych komputerach zacinało.
    draw(); view.classList.remove('vin'); void view.offsetWidth; view.classList.add('vin');
  }
  let lastRoute = null;
  function streak() {
    let n = 0, t = Date.now();
    if (!(state.days[today(t)]?.rev)) t -= DAY;
    while (state.days[today(t)]?.rev) { n++; t -= DAY; }
    return n;
  }

  // Ozdobna scena do ekranu Start: słońce, Fuji, torii, pagoda i gałązka sakury.
  const SCENE = `<svg class="scene" viewBox="0 0 520 200" aria-hidden="true" preserveAspectRatio="xMaxYMax meet">
    <circle cx="380" cy="62" r="40" fill="#c8402f" opacity=".16"/>
    <path d="M190 200 L300 92 Q318 76 336 92 L452 200 Z" fill="#8b96a3" opacity=".22"/>
    <path d="M286 106 L300 92 Q318 76 336 92 L350 106 L338 100 L326 112 L316 100 L304 112 L296 102 Z" fill="#fff" opacity=".85"/>
    <g fill="#c8402f" opacity=".55">
      <path d="M88 96 Q132 86 176 96 L178 104 Q132 95 86 104 Z"/><rect x="98" y="110" width="68" height="7" rx="2"/>
      <rect x="104" y="100" width="9" height="100"/><rect x="151" y="100" width="9" height="100"/><rect x="128" y="104" width="7" height="12"/>
    </g>
    <g fill="#4a4540" opacity=".28">
      <rect x="474" y="70" width="4" height="22"/><path d="M450 96 L502 96 L492 88 L460 88 Z"/><rect x="462" y="96" width="30" height="14"/>
      <path d="M444 118 L510 118 L498 108 L456 108 Z"/><rect x="458" y="118" width="38" height="16"/><path d="M438 142 L516 142 L502 132 L452 132 Z"/><rect x="454" y="142" width="46" height="58"/>
    </g>
    <path d="M0 196 Q130 186 260 194 T520 192" stroke="#8b8378" stroke-width="3" fill="none" opacity=".35" stroke-linecap="round"/>
  </svg>`;
  const SAKURA = `<svg class="sakura" viewBox="0 0 220 120" aria-hidden="true">
    <path d="M0 10 Q60 20 110 48 T210 70 M70 30 Q90 52 84 78 M140 58 Q150 34 178 26" stroke="#6b4f3f" stroke-width="4" fill="none" stroke-linecap="round" opacity=".5"/>
    ${[[60, 26], [104, 46], [84, 78], [150, 62], [178, 26], [200, 70], [36, 16], [128, 54]].map(([x, y], i) => `<g transform="translate(${x} ${y}) rotate(${i * 23})" opacity=".8">${[0, 72, 144, 216, 288].map(r => `<ellipse cx="0" cy="-6" rx="4.6" ry="7" fill="#f4b6c2" transform="rotate(${r})"/>`).join('')}<circle r="2.4" fill="#e0748a"/></g>`).join('')}
  </svg>`;
  function home() {
    const c = counts(), ds = dayStat();
    const acc = ds.rev ? Math.round(100 * ds.ok / ds.rev) : null;
    const hour = new Date().getHours(), nm = (state.settings.name || '').trim(),
      hi = (hour < 4 ? 'こんばんは' : hour < 10 ? 'おはよう' : hour < 18 ? 'こんにちは' : 'こんばんは') + (nm ? `、${esc(nm)}` : '') + '!';
    const pool = items(state.settings.lessons, 'jp-pl'), wod = pool.length ? pool[Math.floor(Date.now() / DAY) % pool.length].w : null;
    const nHard = hardItems().length;
    const tile = (href, k, t, d) => `<a class="card htile" href="${href}"><span class="hk">${k}</span><span><b>${t}</b><small>${d}</small></span></a>`;
    view.innerHTML = `<div class="stack home">
      <div class="card hero">${SCENE}${SAKURA}
        <div class="hero-in"><div class="hirow"><div class="hi jp">${hi}</div><button class="hname" id="hname" title="${nm ? 'Zmień imię' : 'Dodaj swoje imię do powitania'}">${nm ? '✎' : '✎ Twoje imię?'}</button></div>
          <div class="hsub">${c.due + c.newToday ? `Na dziś: <b>${c.due}</b> do powtórki i <b>${c.newToday}</b> nowych` : 'Na dziś wszystko zrobione 🎉'}</div>
          <a class="btn pri big" href="#fiszki">${c.due + c.newToday ? 'Zacznij naukę' : 'Ucz się dalej'}</a></div></div>
      <div class="hstats">
        <div class="hstat accent"><div class="n">${streak()}<span>🔥</span></div><div class="l"><span class="jp">連続</span> dni z rzędu</div></div>
        <div class="hstat"><div class="n">${ds.rev}</div><div class="l"><span class="jp">今日</span> odpowiedzi${acc !== null ? ` · ${acc}% dobrze` : ''}</div></div>
        <div class="hstat"><div class="n">${c.due}</div><div class="l"><span class="jp">復習</span> do powtórki</div></div>
        <div class="hstat"><div class="n">${c.all - c.fresh}<small> / ${c.all}</small></div><div class="l"><span class="jp">習得</span> kart poznanych</div></div>
      </div>
      ${wod ? `<div class="card wod"><div class="wl"><span class="jp">今日の言葉</span> słówko dnia</div>
        <div class="row"><div class="ww jp">${esc(wod.k || wod.h)}${wod.k ? `<small>${esc(wod.h)}</small>` : ''}</div><button class="icon-btn" id="wsay" title="Posłuchaj">🔊</button><span class="sp"></span><div class="wp">${esc(wod.p)}<div class="muted small">${esc(wod.r)} · ${lshort(wod.l)}</div></div></div>
        ${sentenceHtml(wod, true)}</div>` : ''}
      <div class="card stack hsticky"><div class="row"><b><span class="jp hkanji">付箋</span> Karteczki</b><span class="sp"></span><button class="btn small" id="hsadd">+ Karteczka</button><a class="btn ghost small" href="#notatki">Wszystkie notatki →</a></div>
        ${state.stickies.length ? `<div class="stickies mini-st">${state.stickies.slice(0, 6).map(n => stickyHtml(n, false)).join('')}</div>` : '<div class="muted small">Przyklej sobie ważną rzecz, np. „に przy godzinach, bez に przy あした”.</div>'}</div>
      ${grp(HARD)?.w.length ? `<div class="card row hard"><span class="hk small-k">⭐</span><div><b>Moje trudne: ${grp(HARD).w.length}</b><div class="muted small">Słówka oznaczone gwiazdką ☆.</div></div><span class="sp"></span><a class="btn" href="#fiszki" id="goStar">Powtórz</a></div>` : ''}
      ${nHard ? `<div class="card row hard"><span class="hk small-k">難</span><div><b>Trudne słówka: ${nHard}</b><div class="muted small">Te ostatnio sprawiały kłopot. Krótka seria pomoże je utrwalić.</div></div><span class="sp"></span><a class="btn" href="#fiszki" id="goHard">Utrwal trudne</a></div>` : ''}
      <div class="brush"><span>学ぶ · co dalej</span></div>
      <div class="htiles">
        ${tile('#testy', '験', 'Testy', 'Testy z lekcji, quiz i egzaminy próbne N5')}
        ${tile('#gramatyka', '文', 'Gramatyka', 'Notatki z lekcji i ćwiczenia z partykuł')}
        ${tile('#mini', '窓', 'Randomki', `Losowe słówko co ${state.settings.miniMinutes} min, z powiadomieniem`)}
        ${tile('#slowka', '語', 'Słówka', `Lista słówek i Twoje grupy${state.groups.length ? ` (${state.groups.length})` : ''}`)}
      </div>
      ${/Edg\//.test(navigator.userAgent) ? '' : `<div class="card row small voicenote"><span style="font-size:20px">🔊</span><div><b>Ładniejszy głos w Edge.</b> Lektor japoński brzmi najnaturalniej w przeglądarce Microsoft Edge (głosy „Natural”, potrzebny internet). Otwórz tę stronę w Edge albo zainstaluj z niego aplikację.</div></div>`}
      <div class="muted small">Lekcje w nauce: ${state.settings.lessons.map(lshort).join(', ')} · kierunek: ${dirName(state.settings.dir)} · <a href="#ustawienia">zmień</a></div>
    </div>`;
    $('#hsadd').onclick = quickSticky;
    // Imię w powitaniu: wpisujesz od razu na Starcie (to samo pole jest w Ustawieniach).
    $('#hname').onclick = () => {
      const row = $('.hirow');
      row.innerHTML = `<input class="txt" id="hnin" maxlength="24" placeholder="Twoje imię, np. Kitol" value="${esc(nm)}" style="max-width:220px"><button class="btn pri" id="hnok">Zapisz</button>`;
      const inp = $('#hnin'), ok = () => { state.settings.name = inp.value.trim(); save(); render(); };
      inp.onkeydown = e => { if (e.key === 'Enter') ok(); if (e.key === 'Escape') render(); };
      $('#hnok').onclick = ok; inp.focus();
    };
    view.querySelectorAll('.mini-st .sticky').forEach(x => x.onclick = e => { if (e.target.closest('[data-hpin]')) { togglePin(e.target.closest('[data-hpin]').dataset.hpin); return render(); } location.hash = '#notatki'; });
    if (wod) { $('#wsay').onclick = () => speak(wod.h); view.querySelectorAll('[data-a=say-ex]').forEach(b => b.onclick = () => speak(b.dataset.t)); }
  }
  document.addEventListener('click', e => { if (e.target.id === 'goStar') { const q = shuffle(groupItems([HARD])); if (q.length) session = { q, i: 0, done: 0, ok: 0, total: q.length, wrong: [], group: 'Trudne', gico: '⭐' }; } });
  document.addEventListener('click', e => { if (e.target.id === 'goHard') { const q = shuffle(hardItems()); if (q.length) session = { q, i: 0, done: 0, ok: 0, total: q.length, wrong: [], hard: true }; } });
  const dirName = d => ({ mix: 'oba kierunki', 'jp-pl': 'JP → PL', 'pl-jp': 'PL → JP' }[d]);
  const modeName = m => ({ type: 'wpisywanie', choice: 'wybór z 4', self: 'znam / nie znam' }[m]);
  function seg(name, value, opts) {
    return `<div class="seg" data-seg="${name}">${opts.map(([v, l]) => `<button data-v="${v}" class="${v === value ? 'on' : ''}">${l}</button>`).join('')}</div>`;
  }
  function bindSeg(root, name, cb) {
    root.querySelectorAll(`[data-seg=${name}] button`).forEach(b => b.onclick = () => {
      b.parentNode.querySelectorAll('button').forEach(x => x.classList.toggle('on', x === b)); cb(b.dataset.v);
    });
  }
  const MODES = [['type', 'Wpisuję'], ['choice', 'Wybieram'], ['self', 'Znam / nie znam']];

  // --- Fiszki ---
  let session = null;
  function fiszki() {
    if (!session) {
      const c = counts();
      view.innerHTML = `<div class="card stack">
        <h2>Fiszki z powtórkami</h2>
        <div class="muted">Aplikacja sama pilnuje, kiedy powtórzyć słówko: dobrze znane wracają coraz rzadziej, a trudne częściej.</div>
        <div class="row"><b>Jak odpowiadam:</b> ${seg('mode', state.settings.answer, MODES)}</div>
        <div class="row"><b>Kierunek:</b> ${seg('dir', state.settings.dir, [['mix', 'Oba'], ['jp-pl', 'JP → PL'], ['pl-jp', 'PL → JP']])}</div>
        <div class="muted small" id="cnt"></div>
        <div class="row"><button class="btn pri big" id="go">Start</button><button class="btn" id="more">+10 nowych</button><button class="btn" id="hard"></button></div>
        ${state.groups.some(g => g.id !== HARD) ? `<div class="stack" style="gap:6px"><b>Ucz się grupy słówek</b><div class="row">${state.groups.filter(g => g.id !== HARD).map(g => `<button class="btn" data-lg="${g.id}" ${g.w.length ? '' : 'disabled'}>${gIco(g)} ${esc(g.name)} (${g.w.length})</button>`).join('')}</div></div>` : ''}
      </div>
      <div class="card stack starbox"><div class="row"><span class="hk small-k">⭐</span><div><b>Moje trudne słówka${grp(HARD)?.w.length ? ` (${grp(HARD).w.length})` : ''}</b>
        <div class="muted small">${grp(HARD)?.w.length ? 'Słówka oznaczone gwiazdką. Ucz się ich osobno albo po prostu przejrzyj listę.' : 'Klikaj ☆ przy słówku w fiszkach, quizie, Randomkach albo na liście słówek, a trafi tutaj.'}</div></div></div>
        ${grp(HARD)?.w.length ? `<div class="row"><button class="btn pri" data-lg="${HARD}">Ucz się (fiszki)</button><button class="btn" id="sq">Quiz</button><button class="btn" id="sl">Lista do przypomnienia</button></div>` : ''}</div>`;
      $('#sq')?.addEventListener('click', () => { state.settings.quizGroups = [HARD]; state.settings.quizLessons = []; quizS = null; save(); location.hash = '#quiz'; });
      $('#sl')?.addEventListener('click', () => { state.settings.listGroup = HARD; save(); location.hash = '#slowka'; });
      view.querySelectorAll('[data-lg]').forEach(b => b.onclick = () => {
        const all = groupItems([b.dataset.lg]), now = Date.now();
        const q = shuffle(all).sort((a, c) => (+!!isDue(c, now)) - (+!!isDue(a, now)));
        if (q.length) { session = { q, i: 0, done: 0, ok: 0, total: q.length, wrong: [], group: grp(b.dataset.lg).name, gico: gIco(grp(b.dataset.lg)) }; fiszki(); }
      });
      const upd = () => { const c = counts(); $('#cnt').innerHTML = `Do powtórki: <b>${c.due}</b> · nowe na dziś: <b>${c.newToday}</b> (limit ${state.settings.newPerDay} dziennie) · lekcje: ${state.settings.lessons.map(lshort).join(', ')}`; };
      const updHard = () => { const n = hardItems().length; const b = $('#hard'); b.textContent = `Utrwal trudne (${n})`; b.disabled = !n; b.title = 'Słówka, które ostatnio sprawiały kłopot, nawet jeśli nie czekają jeszcze na powtórkę'; };
      upd(); updHard();
      bindSeg(view, 'mode', v => { state.settings.answer = v; save(); });
      bindSeg(view, 'dir', v => { state.settings.dir = v; save(); upd(); updHard(); });
      $('#hard').onclick = () => { const q = shuffle(hardItems()); if (q.length) { session = { q, i: 0, done: 0, ok: 0, total: q.length, wrong: [], hard: true }; fiszki(); } };
      const start = extra => {
        const q = buildQueue(extra);
        if (!q.length) return toast(extra ? 'Brak nowych słówek w wybranych lekcjach' : 'Nic do powtórki — kliknij „+10 nowych”');
        session = { q, i: 0, done: 0, ok: 0, total: q.length, wrong: [] }; fiszki();
      };
      $('#go').onclick = () => start(0);
      $('#more').onclick = () => start(10);
      return;
    }
    const s = session;
    if (s.i >= s.q.length) {
      const pct = s.done ? Math.round(100 * s.ok / s.done) : 0;
      view.innerHTML = `<div class="card empty"><div class="big">おつかれさま</div><h2>Sesja skończona</h2>
        <div>${s.done} odpowiedzi · ${pct}% dobrze</div>
        ${s.wrong.length ? `<div class="muted small" style="margin-top:10px">Do poprawy: ${[...new Set(s.wrong)].map(id => esc(BY_ID[id.split('>')[0]]?.h)).join('、 ')}</div>` : ''}
        <div class="row" style="justify-content:center;margin-top:16px"><button class="btn pri" id="again">Wróć</button>${s.wrong.length ? '<button class="btn" id="wstar">⭐ Dodaj błędne do trudnych</button>' : ''}</div></div>`;
      $('#again').onclick = () => { session = null; fiszki(); };
      $('#wstar')?.addEventListener('click', e => { starAll(s.wrong.map(id => id.split('>')[0])); e.currentTarget.disabled = true; toast('⭐ Dodane do trudnych'); });
      return;
    }
    const it = s.q[s.i];
    const isNew = !st(it);
    view.innerHTML = `<div class="stack"><div class="row"><div class="progress sp"><i style="width:${100 * s.i / s.q.length}%"></i></div>
      <span class="muted small">${s.i} / ${s.q.length}</span><button class="btn ghost" id="stop">Zakończ</button></div><div id="c"></div></div>`;
    $('#stop').onclick = () => { s.i = s.q.length; fiszki(); };
    cardView($('#c'), it, state.settings.answer, (g, ok) => {
      grade(it, g, s.group ? (!st(it) || isDue(it)) : (!s.hard || isDue(it))); s.done++; if (ok) s.ok++; else s.wrong.push(it.id);
      if (g === 'again') s.q.splice(Math.min(s.q.length, s.i + 4), 0, it);
      s.i++; fiszki();
    }, { tag: s.group && !isNew ? (s.gico || '📁') + ' ' + s.group : isNew ? 'nowe' : s.hard || hardScore(st(it)) >= 3 ? 'trudne' : '', autoSpeak: false });
  }

  // --- Quiz ---
  let quizS = null;
  function quiz() {
    if (!quizS) {
      const sel = new Set(state.settings.quizLessons || state.settings.lessons);
      view.innerHTML = `<div class="card stack"><h2>Quiz</h2>
        <div class="muted">Losowe pytania z wybranych lekcji. Wynik nie zmienia planu powtórek, ale błędne słówka możesz dodać do powtórki.</div>
        <div><b>Lekcje</b><div class="chips" id="ls" style="margin-top:6px">${LESSONS().map(l => `<span class="chip ${sel.has(l) ? 'on' : ''}" data-l="${l}">${lshort(l)}</span>`).join('')}</div></div>
        ${groupChips('qgs', state.settings.quizGroups || [])}
        <div class="row"><b>Pytań:</b> ${seg('n', String(state.settings.quizN || 20), [['10', '10'], ['20', '20'], ['40', '40'], ['all', 'Wszystkie']])}</div>
        <div class="row"><b>Kierunek:</b> ${seg('dir', state.settings.quizDir || 'mix', [['mix', 'Oba'], ['jp-pl', 'JP → PL'], ['pl-jp', 'PL → JP']])}</div>
        <div class="row"><b>Odpowiedzi:</b> ${seg('mode', state.settings.quizMode || 'choice', MODES)}</div>
        <div><button class="btn pri big" id="go">Rozpocznij quiz</button></div></div>`;
      view.querySelectorAll('#ls .chip, #qgs .chip').forEach(ch => ch.onclick = () => { ch.classList.toggle('on'); });
      bindSeg(view, 'n', v => { state.settings.quizN = v === 'all' ? 'all' : +v; save(); });
      bindSeg(view, 'dir', v => { state.settings.quizDir = v; save(); });
      bindSeg(view, 'mode', v => { state.settings.quizMode = v; save(); });
      $('#go').onclick = () => {
        const ls = [...view.querySelectorAll('#ls .chip.on')].map(c => +c.dataset.l);
        const gs = [...view.querySelectorAll('#qgs .chip.on')].map(c => c.dataset.g);
        if (!ls.length && !gs.length) return toast('Wybierz co najmniej jedną lekcję albo grupę');
        state.settings.quizLessons = ls; state.settings.quizGroups = gs; save();
        let pool = shuffle(poolItems(ls, gs, state.settings.quizDir || 'mix'));
        if (!pool.length) return toast('W wybranych grupach nie ma słówek');
        // jedno pytanie na słówko
        const seen = new Set(); pool = pool.filter(it => !seen.has(it.w.id) && seen.add(it.w.id));
        const n = state.settings.quizN || 20;
        quizS = { q: n === 'all' ? pool : pool.slice(0, n), i: 0, ok: 0, wrong: [] };
        quiz();
      };
      return;
    }
    const s = quizS;
    if (s.i >= s.q.length) {
      const pct = Math.round(100 * s.ok / s.q.length);
      const mark = pct >= 90 ? '優' : pct >= 70 ? '良' : pct >= 50 ? '可' : '頑張って';
      view.innerHTML = `<div class="card stack"><div class="empty" style="padding:10px"><div class="big">${mark}</div><h2>${s.ok} / ${s.q.length} (${pct}%)</h2></div>
        ${s.wrong.length ? `<h3>Błędy</h3><table class="words">${s.wrong.map(it => `<tr><td class="jp">${esc(it.w.k || it.w.h)}${it.w.k ? `<small>${esc(it.w.h)}</small>` : ''}</td><td>${esc(it.w.r)}</td><td>${esc(it.w.p)}</td><td>${starBtn(it.w.id)}</td></tr>`).join('')}</table>
        <div class="row"><button class="btn" id="add">Dodaj błędne do powtórki</button><button class="btn" id="wstar">⭐ Wszystkie błędne do trudnych</button></div>` : '<div class="empty">Bez błędów! すごい!</div>'}
        <div class="row"><button class="btn pri" id="re">Nowy quiz</button><button class="btn" id="rew">Powtórz tylko błędy</button></div></div>`;
      $('#re').onclick = () => { quizS = null; quiz(); };
      bindStars(view);
      $('#wstar')?.addEventListener('click', () => { starAll(s.wrong.map(it => it.w.id)); view.querySelectorAll('[data-star]').forEach(b => { b.classList.add('on'); b.textContent = '★'; }); toast('⭐ Dodane do trudnych'); });
      $('#rew').onclick = () => { if (!s.wrong.length) return; quizS = { q: shuffle([...s.wrong]), i: 0, ok: 0, wrong: [] }; quiz(); };
      $('#add') && ($('#add').onclick = () => { for (const it of s.wrong) { const c = state.cards[it.id]; if (c) c.due = Date.now(); else state.cards[it.id] = { ivl: 0, ease: 2.5, reps: 0, lapses: 0, seen: 0, ok: 0, due: Date.now() }; } save(); toast('Dodane do dzisiejszej powtórki'); });
      return;
    }
    const it = s.q[s.i];
    view.innerHTML = `<div class="stack"><div class="row"><div class="progress ok sp"><i style="width:${100 * s.i / s.q.length}%"></i></div>
      <span class="muted small">${s.i + 1} / ${s.q.length} · ${s.ok} ✓</span><button class="btn ghost" id="stop">Zakończ</button></div><div id="c"></div></div>`;
    $('#stop').onclick = () => { s.q = s.q.slice(0, s.i); quiz(); };
    cardView($('#c'), it, state.settings.quizMode || 'choice', (g, ok) => {
      const ds = dayStat(); ds.rev++; if (ok) { ds.ok++; s.ok++; } else s.wrong.push(it);
      const c = state.cards[it.id]; if (c) { c.seen++; if (ok) c.ok++; } save();
      s.i++; quiz();
    }, { tag: 'quiz' });
  }

  // --- Mini okno ---
  const mini = { pip: null, popup: null, nextAt: 0, current: null, timer: null, answered: 0 };
  // Mini okno: losowe słówko z lekcji wybranych dla okienka, bez powtórek z ostatnich kilkunastu.
  function pickMiniItem() {
    const S = state.settings, now = Date.now();
    const gs = (S.miniGroups || []).filter(grp);
    const pool = poolItems(S.miniLessons ? S.miniLessons : S.lessons, gs, S.miniDir || S.dir);
    if (!pool.length) return null;
    mini.recent ||= [];
    const fresh = pool.filter(it => !mini.recent.includes(it.w.id));
    const src = fresh.length ? fresh : pool;
    const it = src[Math.floor(Math.random() * src.length)];
    mini.recent.push(it.w.id); if (mini.recent.length > Math.min(15, Math.floor(pool.length / 2))) mini.recent.shift();
    return { it, kind: !st(it) ? 'new' : isDue(it, now) ? 'due' : hardScore(st(it)) >= 3 ? 'hard' : 'extra' };
  }
  function miniRoot() {
    if (mini.pip) return mini.pip.document.getElementById('mini');
    if (MINI_MODE) return document.getElementById('mini');
    return route() === 'mini' ? $('#miniInline') : null;
  }
  function notifyWord(it) {
    if (!state.settings.notify || !('Notification' in window) || Notification.permission !== 'granted') return;
    const title = 'Czas na słówko! 日本語';
    const body = it.d === 'j' ? `Co znaczy: ${it.w.k || it.w.h}?` : `Jak po japońsku: „${it.w.p}”?`;
    const opt = { body, tag: 'nihongo-word', renotify: true, icon: 'icons/icon-192.png', badge: 'icons/icon-192.png', silent: true };
    if (navigator.serviceWorker?.controller) navigator.serviceWorker.ready.then(r => r.showNotification(title, opt)).catch(() => { });
    else try { const n = new Notification(title, opt); n.onclick = () => { window.focus(); n.close(); }; } catch (e) { }
  }
  function miniTick() {
    const root = miniRoot();
    if (!mini.current && Date.now() >= mini.nextAt) {
      const p = pickMiniItem();
      if (p) { mini.current = p; chime(true); notifyWord(p.it); if (root) miniRender(); }
      else mini.nextAt = Date.now() + 60e3;
    }
    if (root && !mini.current) { const c = root.querySelector('.clock'); if (c) { const s = Math.max(0, Math.round((mini.nextAt - Date.now()) / 1000)); c.textContent = Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); } }
  }
  function miniStart() {
    if (mini.timer) return;
    mini.nextAt = Date.now() + 1500;
    const host = mini.pip || window;
    mini.timer = host.setInterval(miniTick, 1000);
  }
  function miniStop() {
    if (mini.timer) { (mini.pip || window).clearInterval(mini.timer); clearInterval(mini.timer); }
    mini.timer = null; mini.current = null;
  }
  function miniRender() {
    const root = miniRoot(); if (!root) return;
    const S = state.settings;
    if (mini.current) {
      const { it, kind } = mini.current;
      root.innerHTML = `<div class="mini"><div class="bar"><span>${kind === 'new' ? 'nowe słówko' : kind === 'due' ? 'powtórka' : kind === 'hard' ? 'trudne słówko' : 'losowe słówko'}</span><span class="sp"></span><span>${mini.answered} dziś w okienku</span></div><div id="mc"></div></div>`;
      cardView(root.querySelector('#mc'), it, S.miniAnswer, (g) => {
        grade(it, g, kind === 'due' || kind === 'new'); mini.answered++;
        mini.current = null; mini.nextAt = Date.now() + S.miniMinutes * 60e3; miniRender();
      }, { mini: true });
    } else {
      root.innerHTML = `<div class="mini"><div class="wait"><div class="muted small">Następne słówko za</div><div class="clock">–:–</div>
        <div class="row" style="justify-content:center"><button class="btn pri" data-a="now">Teraz</button>
        <select class="txt" data-a="min" style="width:auto">${[1, 2, 3, 5, 10, 15, 20, 30, 45, 60].map(m => `<option value="${m}" ${m === S.miniMinutes ? 'selected' : ''}>co ${m} min</option>`).join('')}</select></div>
        <div class="muted small">${mini.answered ? `Odpowiedzi w okienku: ${mini.answered}` : 'Okienko może zostać na drugim ekranie'}</div></div></div>`;
      root.querySelector('[data-a=now]').onclick = () => { mini.nextAt = 0; miniTick(); };
      root.querySelector('[data-a=min]').onchange = e => { S.miniMinutes = +e.target.value; save(); mini.nextAt = Date.now() + S.miniMinutes * 60e3; miniTick(); };
      miniTick();
    }
  }
  async function askNotify() {
    if (!('Notification' in window)) return 'unsupported';
    if (Notification.permission === 'default') try { await Notification.requestPermission(); } catch (e) { }
    return Notification.permission;
  }
  async function openPip() {
    await askNotify();
    if ('documentPictureInPicture' in window) {
      try {
        const pip = await documentPictureInPicture.requestWindow({ width: 360, height: 330 });
        mini.pip = pip;
        const link = pip.document.createElement('link'); link.rel = 'stylesheet'; link.href = new URL('style.css', location.href).href;
        pip.document.head.appendChild(link);
        const meta = pip.document.createElement('title'); meta.textContent = 'Słówko'; pip.document.head.appendChild(meta);
        pip.document.documentElement.dataset.theme = themeNow();
        pip.document.body.className = 'mini-body'; pip.document.body.innerHTML = '<div id="mini"></div>';
        miniStop(); miniStart(); miniRender();
        pip.addEventListener('pagehide', () => { miniStop(); mini.pip = null; if (route() === 'mini') miniTab(); });
        if (route() === 'mini') miniTab();
        return;
      } catch (e) { console.warn(e); }
    }
    mini.popup = window.open(location.pathname + '?mini=1', 'nihongo-mini', 'popup,width=380,height=400');
    if (!mini.popup) toast('Przeglądarka zablokowała okienko — użyj trybu w tej karcie');
  }
  function miniTab() {
    const S = state.settings, hasPip = 'documentPictureInPicture' in window;
    const perm = 'Notification' in window ? Notification.permission : 'unsupported';
    view.innerHTML = `<div class="stack"><div class="card stack"><h2>窓 Randomki — losowe słówko co kilka minut</h2>
      <div class="explain">
        <b>Co to robi?</b> Randomki przypominają Ci słówka, kiedy robisz coś innego: pracujesz, grasz albo oglądasz film.
        <ol>
          <li>Wybierz lekcje albo grupy słówek, co ile minut ma się pojawiać słówko i jak chcesz odpowiadać.</li>
          <li>Kliknij <b>„Otwórz Randomki”</b>. Pojawi się małe okienko${hasPip ? ', które jest zawsze na wierzchu' : ''}. Przesuń je np. na drugi monitor.</li>
          <li>Co wybrany czas okienko pokaże losowe słówko, a Windows wyśle powiadomienie. Odpowiadasz i wracasz do swoich spraw.</li>
        </ol>
        <span class="muted small">Słówka się nie powtarzają, dopóki nie przejdzie kilkanaście innych. Odpowiedzi na słówka, które czekają na powtórkę, liczą się też do fiszek. Bez otwierania okienka możesz użyć przycisku „Uruchom w tej karcie”.</span>
      </div>
      <div class="row"><b>Co ile:</b> <select class="txt" id="min" style="width:auto">${[1, 2, 3, 5, 10, 15, 20, 30, 45, 60].map(m => `<option value="${m}" ${m === S.miniMinutes ? 'selected' : ''}>${m} min</option>`).join('')}</select></div>
      <div class="row"><b>Jak odpowiadam:</b> ${seg('mode', S.miniAnswer, MODES)}</div>
      <div class="row"><b>Kierunek:</b> ${seg('mdir', S.miniDir || S.dir, [['mix', 'Oba'], ['jp-pl', 'JP → PL'], ['pl-jp', 'PL → JP']])}</div>
      <div><b>Losuj słówka z lekcji:</b><div class="chips" id="mls" style="margin-top:6px">${LESSONS().map(l => `<span class="chip ${(S.miniLessons || S.lessons).includes(l) ? 'on' : ''}" data-l="${l}">${lshort(l)}</span>`).join('')}</div></div>
      ${groupChips('mgs', S.miniGroups || [])}
      <div class="row"><button class="btn pri big" id="open">${mini.pip ? 'Okienko jest otwarte' : 'Otwórz Randomki'}</button>
        <button class="btn" id="here">${mini.timer && !mini.pip ? 'Zatrzymaj w tej karcie' : 'Uruchom w tej karcie'}</button></div>
      <div class="muted small">Powiadomienia: ${{ granted: 'włączone ✓', denied: 'zablokowane — włącz je w ustawieniach przeglądarki dla tej strony', default: 'jeszcze nie pozwolono (zapyta przy otwarciu)', unsupported: 'niedostępne w tej przeglądarce' }[perm]}</div>
      </div><div id="miniInline"></div></div>`;
    $('#min').onchange = e => { S.miniMinutes = +e.target.value; save(); };
    bindSeg(view, 'mode', v => { S.miniAnswer = v; save(); if (mini.current) miniRender(); });
    bindSeg(view, 'mdir', v => { S.miniDir = v; save(); });
    view.querySelectorAll('#mls .chip, #mgs .chip').forEach(c => c.onclick = () => {
      c.classList.toggle('on');
      const ls = [...view.querySelectorAll('#mls .chip.on')].map(x => +x.dataset.l);
      const gs = [...view.querySelectorAll('#mgs .chip.on')].map(x => x.dataset.g);
      if (!ls.length && !gs.length) { c.classList.add('on'); return toast('Zostaw co najmniej jedną lekcję albo grupę'); }
      S.miniLessons = ls; S.miniGroups = gs; mini.recent = []; save();
    });
    $('#open').onclick = () => { if (!mini.pip) openPip(); };
    $('#here').onclick = async () => {
      if (mini.timer && !mini.pip) { miniStop(); return miniTab(); }
      await askNotify(); miniStart(); miniTab();
    };
    if (mini.timer && !mini.pip) miniRender();
  }

  // Przykładowe zdanie do słówka (sentences.js), z furiganą i odsłuchem.
  const sentenceOf = w => (window.SENT || {})[w.l + '|' + w.h];
  function sentenceHtml(w, small) {
    const s = sentenceOf(w); if (!s) return '';
    const html = furi(s[0]);
    return `<div class="example ${state.settings.furigana === false ? 'nofuri' : ''} ${small ? 'small' : ''}"><div class="jp">${html}
      <button class="icon-btn" data-a="say-ex" data-t="${esc(plainJp(html))}" title="Posłuchaj zdania">🔊</button></div><div class="muted">${esc(s[1])}</div></div>`;
  }
  // --- Gramatyka: notatki z lekcji i ćwiczenia z partykuł ---
  const PART_INFO = {
    'は': 'temat zdania („jeśli chodzi o…”)',
    'が': 'podmiot; przy lubić / nie lubić / umieć / rozumieć / mieć / chcieć (ほしい) i przy opisie cech (背が高い)',
    'を': 'dopełnienie: kogo? co?; też miejsce, które się opuszcza (降ります, 出ます)',
    'に': 'konkretny czas; miejsce, gdzie coś jest lub gdzie się mieszka; komu (dać, uczyć); do czego się wsiada/wchodzi; cel (〜に行きます); ile razy w okresie',
    'で': 'miejsce czynności; narzędzie, środek transportu, język; zakres (全部で, 日本料理で)',
    'へ': 'kierunek ruchu (dokąd?)',
    'と': '„i” (pełna lista) albo „z kimś”',
    'も': '„też”; z przeczeniem: nic, nigdzie (何も, どこへも)',
    'の': 'łączy rzeczowniki: czyj, jaki, o czym; zastępuje rzeczownik (だれの)',
    'か': 'pytanie; „czy… czy…”; z zaimkiem: coś, gdzieś (何か)',
    'から': '„od” (czas, miejsce, od kogoś) albo „ponieważ” (po zdaniu)',
    'まで': '„do” (czas, miejsce)',
    'や': '„i” w niepełnej liście („m.in.”)',
    'より': '„niż” przy porównaniu'
  };
  const furi = s => esc(s).replace(/([\u4e00-\u9fff々〆]+)\[([^\]]+)\]/g, '<ruby>$1<rt>$2</rt></ruby>');
  const plainJp = html => html.replace(/<rt>.*?<\/rt>/g, '').replace(/<[^>]+>/g, '').replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&amp;/g, '&');
  let gramS = null;
  function gramatyka() {
    const S = state.settings, tab = S.gramTab || 'notes';
    view.innerHTML = `<div class="stack"><div class="gtiles">
        <button class="gtile ${tab === 'notes' ? 'on' : ''}" data-gt="notes"><span class="gi">文</span><span><b>Notatki z lekcji</b><small>Gramatyka z Twoich plików, z przykładami do odsłuchu</small></span></button>
        <button class="gtile ${tab === 'part' ? 'on' : ''}" data-gt="part"><span class="gi">は</span><span><b>Ćwiczenia z partykuł</b><small>Wstaw brakującą partykułę: は, が, を, に, で…</small></span></button>
        <button class="gtile ${tab === 'gex' ? 'on' : ''}" data-gt="gex"><span class="gi">練</span><span><b>Ćwiczenia z gramatyki</b><small>Formy czasowników, przeczenia, pytania, liczniki…</small></span></button>
        <button class="gtile ${tab === 'odm' ? 'on' : ''}" data-gt="odm"><span class="gi">活</span><span><b>Odmiana czasowników</b><small>Trener formy て; tu dojdą kolejne formy</small></span></button>
      </div>
      <div class="row"><span class="sp"></span><label class="row small muted" style="gap:6px"><input type="checkbox" id="fu" ${S.furigana !== false ? 'checked' : ''}> furigana</label></div>
      <div id="gv" class="${S.furigana === false ? 'nofuri' : ''}"></div></div>`;
    view.querySelectorAll('[data-gt]').forEach(b => b.onclick = () => { S.gramTab = b.dataset.gt; save(); gramS = null; gramatyka(); });
    $('#fu').onchange = e => { S.furigana = e.target.checked; save(); $('#gv').classList.toggle('nofuri', !S.furigana); };
    if (tab === 'gex' && testS?.practice) return testRun();
    ({ notes: gramNotes, part: partEx, gex: gramEx, odm: odmiana }[tab] || gramNotes)($('#gv'));
  }
  // Notatki z gramatyki podzielone na sekcje: numerowany nagłówek, opis, znaczenie, przykłady.
  function gramSections(items) {
    const secs = []; let cur = null;
    const plain = h => h.replace(/<rt>.*?<\/rt>/g, '').replace(/<[^>]+>/g, '');
    const say = h => esc(plainJp(h).replace(/^[＊*･…\s]+|^[A-ZＡ-Ｚ]\s*[:：]\s*/g, ''));
    for (const [t, h] of items) {
      if (/^GRAMATYKA/.test(h)) continue;
      if (t === 'h' && plain(h).length <= 70) { cur = { title: h, body: [] }; secs.push(cur); continue; }
      if (!cur) { cur = { title: '', body: [] }; secs.push(cur); }
      cur.body.push([t, h]);
    }
    return secs.map(sc => {
      const m = sc.title.match(/^\s*(\d+)\.\s*(.*)$/s);
      const head = sc.title ? `<div class="gsh">${m ? `<span class="gnum">${m[1]}</span>` : '<span class="gnum gdot">◆</span>'}<h4 class="jp-mix">${m ? m[2] : sc.title}</h4></div>` : '';
      let body = '', exs = [];
      const flush = () => { if (exs.length) { body += `<div class="gexs">${exs.join('')}</div>`; exs = []; } };
      for (const [t, h] of sc.body) {
        if (t === 'ex') { exs.push(`<div class="gex jp"><span>${h.replace(/^\s*[＊*]\s*/, "")}</span><button class="icon-btn" data-say="${say(h)}" title="Posłuchaj">🔊</button></div>`); continue; }
        flush();
        if (t === 'tbl') body += `<div class="gtbl">${h}</div>`;
        else if (t === 'tip') body += `<div class="gtip">${h}</div>`;
        else if (t === 'h') body += `<p class="glead">${h}</p>`;
        else if (/^\s*[-–]\s*\S/.test(plain(h)) && plain(h).length < 60) body += `<div class="gmean">${h.replace(/^\s*[-–]\s*/, '')}</div>`;
        else body += `<p>${h}</p>`;
      }
      flush();
      return `<section class="gsec">${head}${body}</section>`;
    }).join('');
  }
  function gramNotes(root) {
    const ls = Object.keys(window.GRAMMAR || {}).map(Number).sort((a, b) => a - b);
    const S = state.settings;
    let l = S.gramLesson && ls.includes(S.gramLesson) ? S.gramLesson : Math.max(...S.lessons.filter(x => ls.includes(x)), ls[0]);
    const items = window.GRAMMAR[l];
    root.innerHTML = `<div class="card stack">
      <div class="row"><button class="btn" id="gp" ${l === ls[0] ? 'disabled' : ''}>‹</button>
        <select class="txt" id="gl" style="width:auto">${ls.map(x => `<option value="${x}" ${x === l ? 'selected' : ''}>Lekcja ${x}</option>`).join('')}</select>
        <button class="btn" id="gn" ${l === ls[ls.length - 1] ? 'disabled' : ''}>›</button><span class="sp"></span>
        <button class="btn" id="gpart">Ćwicz partykuły z tej lekcji</button></div>
      <details class="legend" ${S.legendSeen ? '' : 'open'}><summary>❓ Co znaczą N, V, A, V1, N2…? <span class="muted small">(ściągawka z oznaczeniami)</span></summary>
        <div class="legend-in">
          <p>To skróty, którymi zapisuje się <b>wzory zdań</b>. Zamiast litery wstawiasz prawdziwe słowo.</p>
          <table class="lg"><tbody>
            <tr><td><b>N</b></td><td>rzeczownik (coś, ktoś, miejsce)</td><td class="jp">本, 学校, 田中さん</td></tr>
            <tr><td><b>V</b></td><td>czasownik (czynność)</td><td class="jp">行きます, 食べます</td></tr>
            <tr><td><b>A</b></td><td>przymiotnik (い-A: 高い, な-A: 静か)</td><td class="jp">高い, 静か</td></tr>
            <tr><td><b>S</b></td><td>całe zdanie</td><td class="jp">雨が降ります</td></tr>
          </tbody></table>
          <p><b>Cyfra</b> to tylko „pierwszy” i „drugi”, gdy we wzorze są dwa słowa tego samego rodzaju:</p>
          <div class="lg-ex"><b>V1てからV2</b> → zrób <b>V1</b>, a potem <b>V2</b><br><span class="jp">帰ってから、働きます</span> — „po powrocie będę pracować” (V1 = 帰る, V2 = 働く)</div>
          <div class="lg-ex"><b>N1にN2があります</b> → w <b>N1</b> (miejsce) jest <b>N2</b> (rzecz)<br><span class="jp">部屋に机があります</span> — „w pokoju jest biurko” (N1 = 部屋, N2 = 机)</div>
          <p><b>Dopisek przy literze</b> mówi, w jakiej formie ma być słowo:</p>
          <ul><li><b>Vて</b> — forma て: <span class="jp">行って, 食べて</span></li><li><b>Vます</b> — forma ます: <span class="jp">行きます</span></li><li><b>Vmasu</b> (rdzeń) — czasownik bez ます: <span class="jp">行き</span> → <span class="jp">行きたい</span></li></ul>
          <button class="btn small" id="lgok">Rozumiem, zwiń</button>
        </div></details>
      <div class="gram">${gramSections(items)}</div>
      <div class="muted small">Notatki z Twojego pliku GRAMATYKA do lekcji ${l}.</div></div>
      ${lessonNotesHtml(l)}`;
    bindLessonNotes(root, l);
    $('#lgok', root).onclick = () => { S.legendSeen = true; save(); $('.legend', root).open = false; };
    const go = x => { S.gramLesson = x; save(); gramNotes(root); window.scrollTo(0, 0); };
    $('#gl', root).onchange = e => go(+e.target.value);
    $('#gp', root).onclick = () => go(ls[ls.indexOf(l) - 1]);
    $('#gn', root).onclick = () => go(ls[ls.indexOf(l) + 1]);
    $('#gpart', root).onclick = () => { S.gramTab = 'part'; S.partLessons = [l]; save(); gramS = null; gramatyka(); };
    root.querySelectorAll('[data-say]').forEach(b => b.onclick = () => speak(b.dataset.say.split(/\s[-–]\s/)[0]));
  }
  function gramEx(root) {
    const S = state.settings, ls = Object.keys(window.LESSON_GRAMMAR_Q || {}).map(Number).sort((a, b) => a - b);
    const sel = new Set(S.gexLessons || S.lessons);
    root.innerHTML = `<div class="card stack"><h2>Ćwiczenia z gramatyki</h2>
      <div class="muted">10 losowych pytań z gramatyki wybranych lekcji, z wyjaśnieniem po każdej odpowiedzi. To te same pytania co w Teście 2, ale tutaj wynik się nie zapisuje — ćwicz do woli.</div>
      <div><b>Lekcje</b><div class="chips" id="xls" style="margin-top:6px">${ls.map(l => `<span class="chip ${sel.has(l) ? 'on' : ''}" data-l="${l}">L${l}</span>`).join('')}</div></div>
      <div class="row"><button class="btn pri big" id="xgo">Start (10 pytań)</button></div></div>`;
    root.querySelectorAll('#xls .chip').forEach(c => c.onclick = () => c.classList.toggle('on'));
    $('#xgo', root).onclick = () => {
      const chosen = [...root.querySelectorAll('#xls .chip.on')].map(c => +c.dataset.l);
      if (!chosen.length) return toast('Wybierz lekcję');
      S.gexLessons = chosen; save(); startPractice(chosen);
    };
  }
  function parseEx(s) {
    const blanks = [], parts = [];
    s.replace(/\{([^}]+)\}|([^{]+)/g, (m, b, t) => { if (b) { blanks.push(b.split('|')); parts.push({ blank: blanks.length - 1 }); } else parts.push({ t }); return m; });
    return { blanks, parts };
  }
  function partEx(root) {
    const S = state.settings, P = window.PARTICLES || [];
    state.parts ||= {};
    if (!gramS) {
      const ls = [...new Set(P.map(p => p[0]))];
      const sel = new Set(S.partLessons || S.lessons);
      root.innerHTML = `<div class="card stack"><h2>Ćwiczenia z partykuł</h2>
        <div class="muted">Wstaw brakującą partykułę. Zdania pasują do gramatyki z lekcji. Częściej wracają te, w których był błąd.</div>
        <div><b>Lekcje</b><div class="chips" id="pls" style="margin-top:6px">${ls.map(l => `<span class="chip ${sel.has(l) ? 'on' : ''}" data-l="${l}">L${l}</span>`).join('')}</div></div>
        <div class="row"><button class="btn pri big" id="pgo">Start (10 zdań)</button></div></div>`;
      root.querySelectorAll('#pls .chip').forEach(c => c.onclick = () => c.classList.toggle('on'));
      $('#pgo', root).onclick = () => {
        const chosen = [...root.querySelectorAll('#pls .chip.on')].map(c => +c.dataset.l);
        if (!chosen.length) return toast('Wybierz lekcję');
        S.partLessons = chosen; save();
        const pool = P.map((p, i) => ({ p, i })).filter(x => chosen.includes(x.p[0]));
        const w = x => { const r = state.parts[x.i]; return !r ? 2 : 1 + 3 * (1 - r.ok / r.seen) + (r.miss ? 2 : 0); };
        const pick = [];
        const rest = [...pool];
        while (pick.length < 10 && rest.length) {
          const tot = rest.reduce((a, x) => a + w(x), 0); let r = Math.random() * tot, k = 0;
          while ((r -= w(rest[k])) > 0 && k < rest.length - 1) k++;
          pick.push(rest.splice(k, 1)[0]);
        }
        const opts = new Set(['は', 'が', 'を', 'に', 'で', 'の']);
        pool.forEach(x => parseEx(x.p[1]).blanks.forEach(b => b.forEach(o => opts.add(o))));
        const order = Object.keys(PART_INFO);
        gramS = { q: pick, i: 0, ok: 0, total: 0, opts: order.filter(o => opts.has(o)) };
        partEx(root);
      };
      return;
    }
    const g = gramS;
    if (g.i >= g.q.length) {
      root.innerHTML = `<div class="card empty"><div class="big">${g.ok === g.total ? '完璧' : 'よし'}</div><h2>${g.ok} / ${g.total} partykuł dobrze</h2>
        <div class="row" style="justify-content:center;margin-top:14px"><button class="btn pri" id="pre">Jeszcze raz</button></div></div>`;
      $('#pre', root).onclick = () => { gramS = null; partEx(root); };
      return;
    }
    const { p, i } = g.q[g.i], ex = parseEx(p[1]);
    const filled = [];
    let cur = 0, wrongHere = false;
    const draw = () => {
      const sent = ex.parts.map(x => x.t !== undefined ? furi(x.t) : x.blank < cur
        ? `<span class="blank ${filled[x.blank].ok ? 'ok' : 'bad'}">${filled[x.blank].ok ? esc(filled[x.blank].v) : `<s>${esc(filled[x.blank].v)}</s> ${esc(ex.blanks[x.blank][0])}`}</span>`
        : `<span class="blank ${x.blank === cur ? 'cur' : ''}">　</span>`).join('');
      const done = cur >= ex.blanks.length;
      const used = [...new Set(ex.blanks.map(b => b[0]))];
      root.innerHTML = `<div class="stack"><div class="row"><div class="progress ok sp"><i style="width:${100 * g.i / g.q.length}%"></i></div><span class="muted small">${g.i + 1} / ${g.q.length}</span></div>
        <div class="card flash"><div class="meta"><span>L${p[0]} · partykuły</span><span><button class="icon-btn" id="psay">🔊</button></span></div>
        <div class="psent jp">${sent}</div><div class="muted" style="margin-top:8px">${esc(p[2])}</div>
        ${done ? `<div class="ans" style="text-align:left">${used.map(u => `<div class="small"><b class="jp">${esc(u)}</b> — ${esc(PART_INFO[u] || '')}</div>`).join('')}
          ${ex.blanks.some(b => b.length > 1) ? `<div class="small muted" style="margin-top:4px">Tu poprawne są też: ${ex.blanks.filter(b => b.length > 1).map(b => b.join(' / ')).join(', ')}</div>` : ''}</div>
          <div class="actions"><button class="btn pri" id="pnext">Dalej</button></div><div class="keyhint">albo naciśnij Enter</div>`
          : `<div class="choices pchoices">${g.opts.map((o, k) => `<button class="btn jp" data-o="${esc(o)}">${esc(o)}</button>`).join('')}</div>`}
        </div></div>`;
      $('#psay', root).onclick = () => speak(ex.parts.map(x => x.t !== undefined ? plainJp(furi(x.t)) : ex.blanks[x.blank][0]).join(''));
      if (done) { const b = $('#pnext', root); b.focus(); b.onclick = () => { g.i++; partEx(root); }; return; }
      root.querySelectorAll('[data-o]').forEach(b => b.onclick = () => {
        const v = b.dataset.o, ok = ex.blanks[cur].includes(v);
        filled[cur] = { v, ok }; cur++; g.total++; if (ok) g.ok++; else wrongHere = true;
        chime(ok);
        if (cur >= ex.blanks.length) {
          const r = state.parts[i] ||= { seen: 0, ok: 0 }; r.seen++; if (!wrongHere) r.ok++; r.miss = wrongHere;
          const ds = dayStat(); ds.rev++; if (!wrongHere) ds.ok++; save();
        }
        draw();
      });
    };
    draw();
  }
  // ---------- Odmiana czasowników (trener): na razie forma て, kolejne formy czekają na lekcje 17–19 ----------
  const ODM_FORMS = [['te', 'て', 'forma て'], ['nai', 'ない', 'forma ない'], ['dict', '辞書形', 'forma słownikowa'], ['ta', 'た', 'forma た']];
  const ODM_OPEN = new Set(['te']);   // formy już dostępne; kolejne odblokujemy, gdy dojdą lekcje
  let odmS = null;
  function odmiana(root) {
    const S = state.settings, V = Conj.verbs();
    const form = ODM_OPEN.has(S.odmForm) ? S.odmForm : 'te', F = Conj.FORMS[form];
    const vLessons = [...new Set(V.map(v => v.l))].sort((a, b) => a - b);
    const sel = (S.odmLessons || vLessons).filter(l => vLessons.includes(l));
    const mode = S.odmMode || 'type';
    const pool = V.filter(v => sel.includes(v.l));
    if (!odmS || odmS.form !== form || odmS.key !== sel.join(',')) odmS = { form, key: sel.join(','), ok: 0, all: 0, streak: 0, best: 0, recent: [], again: [] };
    root.innerHTML = `<div class="stack">
      <div class="card stack"><div><h2 style="margin:0"><span class="jp hkanji">活用</span> Odmiana czasowników</h2>
        <div class="muted small">Dostajesz czasownik w formie ます, a Ty podajesz inną formę. Po odpowiedzi widzisz grupę i regułę. Kolejne formy pojawią się tu razem z lekcjami.</div></div>
        <div class="row" style="flex-wrap:wrap;gap:6px"><b>Forma:</b>${ODM_FORMS.map(([k, j, n]) => ODM_OPEN.has(k)
          ? `<span class="chip ${k === form ? 'on' : ''}" data-of="${k}"><span class="jp">${j}</span> ${n}</span>`
          : `<span class="chip locked" data-lock="${Conj.FORMS[k].lesson}" title="Od lekcji ${Conj.FORMS[k].lesson}">🔒 <span class="jp">${j}</span> <small>L${Conj.FORMS[k].lesson}</small></span>`).join('')}</div>
        <div><b>Czasowniki z lekcji</b> <span class="muted small">(${pool.length} czasowników)</span>
          <div class="chips" id="ol" style="margin-top:6px">${vLessons.map(l => `<span class="chip ${sel.includes(l) ? 'on' : ''}" data-l="${l}">L${l}</span>`).join('')}
          <span class="chip" id="olall">wszystkie</span></div></div>
        <div class="row" style="flex-wrap:wrap"><b>Odpowiadam:</b>${seg('om', mode, [['type', 'Wpisuję'], ['choice', 'Wybieram']])}<span class="sp"></span>
          <span class="muted small" id="ost"></span></div>
        <details class="legend"><summary>📋 Ściągawka: jak tworzyć ${F.name}</summary><div class="legend-in">${odmCheat(form)}</div></details>
      </div>
      <div class="card odm" id="oq"></div></div>`;
    root.querySelectorAll('[data-of]').forEach(c => c.onclick = () => { S.odmForm = c.dataset.of; save(); odmiana(root); });
    root.querySelectorAll('[data-lock]').forEach(c => c.onclick = () => toast(`Ta forma odblokuje się, kiedy dojdziesz do lekcji ${c.dataset.lock}.`));
    root.querySelectorAll('#ol [data-l]').forEach(c => c.onclick = () => {
      c.classList.toggle('on');
      const ls = [...root.querySelectorAll('#ol [data-l].on')].map(x => +x.dataset.l);
      S.odmLessons = ls.length ? ls : null; save(); odmiana(root);
    });
    $('#olall', root).onclick = () => { S.odmLessons = null; save(); odmiana(root); };
    bindSeg(root, 'om', v => { S.odmMode = v; save(); odmiana(root); });
    const stat = () => $('#ost', root).textContent = odmS.all ? `Dobrze ${odmS.ok}/${odmS.all} · seria ${odmS.streak} (najlepsza ${odmS.best})` : '';
    stat();
    if (!pool.length) { $('#oq', root).innerHTML = '<div class="muted">Wybierz lekcje z czasownikami.</div>'; return; }

    const pick = () => {
      // Błędne czasowniki wracają po kilku pytaniach; ostatnie się nie powtarzają.
      const due = odmS.again.find(a => a.at <= odmS.all);
      if (due) { odmS.again = odmS.again.filter(a => a !== due); const v = pool.find(x => x.id === due.id); if (v) return v; }
      const fresh = pool.filter(v => !odmS.recent.includes(v.id));
      const list = fresh.length ? fresh : pool;
      return list[Math.floor(Math.random() * list.length)];
    };
    const show = () => {
      const v = pick(), ans = F.make(v, v.g);
      odmS.recent = [v.id, ...odmS.recent].slice(0, Math.min(8, pool.length - 1));
      const q = $('#oq', root);
      const wordHtml = v.k ? `<ruby>${esc(v.k)}<rt>${esc(v.h)}</rt></ruby>` : esc(v.h);
      q.innerHTML = `<div class="odm-q">
          ${v.ctx ? `<div class="muted small jp">${esc(v.ctx)} …</div>` : ''}
          <div class="odm-w jp">${wordHtml}</div>
          <div class="muted">${esc(cap(v.p))} · L${v.l}</div>
          <div class="odm-ask">Podaj: <b>${F.name}</b></div></div>
        <div id="oa"></div><div id="ofb"></div>`;
      const right = [ans.h, ans.k].filter(Boolean);
      const finish = (ok, given) => {
        odmS.all++; if (ok) { odmS.ok++; odmS.streak++; odmS.best = Math.max(odmS.best, odmS.streak); } else { odmS.streak = 0; odmS.again.push({ id: v.id, at: odmS.all + 3 }); }
        chime(ok); stat();
        const shown = ans.k ? `<ruby>${esc(ans.k)}<rt>${esc(ans.h)}</rt></ruby>` : esc(ans.h);
        $('#ofb', q).innerHTML = `<div class="odm-fb ${ok ? 'ok' : 'bad'}">
            <div class="row"><b>${ok ? '✔ Dobrze!' : '✘ Nie tym razem'}</b><span class="sp"></span><button class="icon-btn" id="osay" title="Posłuchaj">🔊</button></div>
            ${!ok && given ? `<div class="muted small">Twoja odpowiedź: <span class="jp">${esc(given)}</span></div>` : ''}
            <div class="odm-ans jp">${wordHtml} → ${shown}</div>
            <div class="odm-rule">${esc(F.rule(v, v.g))}</div>
            <button class="btn pri odm-next" id="onext">Dalej ⏎</button></div>`;
        $('#osay', q).onclick = () => speak(ans.h);
        $('#onext', q).onclick = show;
        setTimeout(() => $('#onext', q)?.focus(), 30);
      };
      if (mode === 'type') {
        $('#oa', q).innerHTML = `<div class="row"><input class="txt sp jp" id="oin" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="rōmaji, kana albo kanji…">
          <button class="btn pri" id="ochk">Sprawdź</button></div><div class="preview" id="oprev"></div>
          <button class="btn ghost small" id="oidk">Nie wiem</button>`;
        const inp = $('#oin', q);
        inp.oninput = () => $('#oprev', q).textContent = /[a-z]/i.test(inp.value) ? '→ ' + Kana.toHiragana(inp.value) : '';
        const check = () => {
          const raw = inp.value.trim(); if (!raw) return;
          const norm = s => Kana.kataToHira(s.replace(/\s+/g, ''));
          const g = norm(/[a-z]/i.test(raw) ? Kana.toHiragana(raw.toLowerCase()) : raw);
          const lat = /[a-z]/i.test(raw) && raw.toLowerCase().replace(/[\s']/g, '');
          const ok = right.some(r => norm(r) === g || (lat && Kana.toRomaji(r) === lat));
          inp.disabled = true; $('#ochk', q).disabled = true; $('#oidk', q).remove(); finish(ok, raw);
        };
        inp.onkeydown = e => { if (e.key === 'Enter' && !e.isComposing) { e.preventDefault(); check(); } };
        $('#ochk', q).onclick = check;
        $('#oidk', q).onclick = () => { inp.disabled = true; $('#ochk', q).disabled = true; $('#oidk', q).remove(); finish(false, ''); };
        setTimeout(() => inp.focus({ preventScroll: true }), 30);
      } else {
        // Złe odpowiedzi to typowe pomyłki: inne końcówki formy て dla tego samego czasownika.
        const stem = v.h.slice(0, -3), last = v.h.slice(-3, -2), base2 = v.h.slice(0, -2);
        const cand = (form === 'te' ? [stem + 'って', stem + 'んで', stem + 'いて', stem + 'いで', stem + 'して', base2 + 'て', base2 + 'って', base2 + 'んで'] : [])
          .filter(c => c.length >= 2 && !/^[っん]/.test(c));
        const opts = shuffle([ans.h, ...shuffle([...new Set(cand)].filter(c => c !== ans.h)).slice(0, 3)]);
        $('#oa', q).innerHTML = `<div class="pchoices">${opts.map((o, i) => `<button class="btn jp" data-o="${esc(o)}"><small>${i + 1}</small> ${esc(o)}</button>`).join('')}</div>`;
        q.querySelectorAll('[data-o]').forEach(b => b.onclick = () => {
          if (q.querySelector('.odm-fb')) return;
          const ok = b.dataset.o === ans.h;
          q.querySelectorAll('[data-o]').forEach(x => { x.disabled = true; x.classList.toggle('good', x.dataset.o === ans.h); x.classList.toggle('badc', x === b && !ok); });
          finish(ok, ok ? '' : b.dataset.o);
        });
      }
    };
    show();
  }
  function odmCheat(form) {
    if (form !== 'te') return '';
    const r = (k, f) => `<ruby>${k}<rt>${f}</rt></ruby>`;
    return `<table class="tiptbl"><tr><th>Grupa</th><th>przed ます</th><th>forma て</th><th>przykład</th></tr>
      <tr><td rowspan="5">I</td><td class="jp">い・ち・り</td><td class="jp">って</td><td class="jp">${r('買','か')}います → ${r('買','か')}って, ${r('待','ま')}ちます → ${r('待','ま')}って</td></tr>
      <tr><td class="jp">み・び・に</td><td class="jp">んで</td><td class="jp">${r('飲','の')}みます → ${r('飲','の')}んで, ${r('遊','あそ')}びます → ${r('遊','あそ')}んで</td></tr>
      <tr><td class="jp">き</td><td class="jp">いて</td><td class="jp">${r('書','か')}きます → ${r('書','か')}いて <small>(wyjątek: ${r('行','い')}きます → ${r('行','い')}って)</small></td></tr>
      <tr><td class="jp">ぎ</td><td class="jp">いで</td><td class="jp">${r('急','いそ')}ぎます → ${r('急','いそ')}いで</td></tr>
      <tr><td class="jp">し</td><td class="jp">して</td><td class="jp">${r('話','はな')}します → ${r('話','はな')}して</td></tr>
      <tr><td>II</td><td>ます → て</td><td class="jp">て</td><td class="jp">${r('食','た')}べます → ${r('食','た')}べて, ${r('見','み')}ます → ${r('見','み')}て</td></tr>
      <tr><td>III</td><td>nieregularne</td><td class="jp">して・きて</td><td class="jp">します → して, ${r('来','き')}ます → ${r('来','き')}て</td></tr></table>
      <div class="muted small">Jak rozpoznać grupę: przed ます jest sylaba na „え” (べ、せ…) → zwykle grupa II. Na „い” (き、み…) → zwykle grupa I, ale kilka czasowników z sylabą na „い” jest w grupie II: ${r('見','み')}ます, います, ${r('起','お')}きます, ${r('借','か')}ります, ${r('浴','あ')}びます, ${r('降','お')}ります.</div>`;
  }
  document.addEventListener('keydown', e => {
    if (route() !== 'gramatyka' || e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
    const n = parseInt(e.key, 10);
    if (n >= 1) document.querySelectorAll('.pchoices .btn')[n - 1]?.click();
  });

  // ---------- Testy: z lekcji (2 na lekcję) i egzaminy próbne w stylu JLPT N5 ----------
  const TEST_SEC = { vocab: 'Słownictwo', read: 'Czytanie kanji', listen: 'Słuchanie', sent: 'Zdania', gram: 'Gramatyka', part: 'Partykuły', goi: '文字・語彙 · słownictwo', bunpo: '文法 · gramatyka', dokkai: '読解 · czytanie', chokai: '聴解 · słuchanie' };
  function seeded(seed) { let a = seed >>> 0; return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
  function sshuffle(a, rnd) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }
  const jpText = s => furi(s).replace(/__([^_]+)__/g, '<u>$1</u>');
  const wordJp = w => w.k && w.k !== w.h ? `<span class="jp">${esc(w.k)}</span> <span class="tkana jp">${esc(w.h)}</span>` : `<span class="jp">${esc(w.h)}</span>`;
  // Test 1: słownictwo lekcji (stały zestaw pytań, połowa JP → PL, połowa PL → JP).
  const notUsed = used => w => !used || !(used.has(w.h) || used.has(w.p));
  function vocabQs(ws, n, rnd, used) {
    const pick = sshuffle([...ws], rnd).filter((w, i, a) => a.findIndex(x => x.p === w.p || x.h === w.h) === i).filter(notUsed(used)).slice(0, n);
    return pick.map((w, i) => {
      const others = sshuffle(ws.filter(x => x.p !== w.p && x.h !== w.h), rnd).slice(0, 3);
      return i % 2 === 0
        ? { sec: 'vocab', w: w.h, wp: w.p, head: 'Co znaczy to słówko?', q: `<span class="tbig">${wordJp(w)}</span>`, choices: [w, ...others].map(x => esc(x.p)), say: w.h }
        : { sec: 'vocab', w: w.h, wp: w.p, head: 'Jak to powiesz po japońsku?', q: `<span class="tbig">${esc(w.p)}</span>`, choices: [w, ...others].map(wordJp) };
    });
  }
  const lessonWords = l => WORDS.filter(w => w.l === l && !w.own);
  function vocabTest(l) { return vocabQs(lessonWords(l), 14, seeded(l * 7919)); }
  // Słówka zapisane kanji, bez wariantów i nawiasów (do pytań o czytanie).
  const kanjiWord = w => w.k && w.k !== w.h && /[\u4e00-\u9fff]/.test(w.k) && !/[「」\/・()（）~〜 　]/.test(w.k + w.h);
  const wordLabel = w => kanjiWord(w) ? `${w.k}（${w.h}）` : w.h;
  // Czytanie: słówko w kanji → wybierz zapis kaną (złe odpowiedzi o podobnej długości).
  function readQs(ws, n, rnd, used) {
    const kw = ws.filter(kanjiWord).filter((w, i, a) => a.findIndex(x => x.h === w.h || x.p === w.p) === i);
    if (kw.length < 4) return [];
    return sshuffle([...kw], rnd).filter(notUsed(used)).slice(0, n).map(w => {
      const others = sshuffle(kw.filter(x => x.h !== w.h), rnd).sort((a, b) => Math.abs(a.h.length - w.h.length) - Math.abs(b.h.length - w.h.length)).slice(0, 3);
      return { sec: 'read', w: w.h, wp: w.p, head: 'Jak czyta się to słówko?', q: `<span class="tbig jp">${esc(w.k)}</span>`, choices: [w, ...others].map(x => `<span class="jp">${esc(x.h)}</span>`), expl: `${wordLabel(w)} — ${w.p}` };
    });
  }
  // Słuchanie: głos czyta słówko → wybierz znaczenie (zapis widać dopiero po odpowiedzi).
  function listenQs(ws, n, rnd, used) {
    const ok = ws.filter(w => !/[\/]/.test(w.h)).filter((w, i, a) => a.findIndex(x => x.p === w.p || x.h === w.h) === i);
    return sshuffle([...ok], rnd).filter(notUsed(used)).slice(0, n).map(w => {
      const others = sshuffle(ok.filter(x => x.p !== w.p && x.h !== w.h), rnd).slice(0, 3);
      return { sec: 'listen', w: w.h, wp: w.p, head: 'Posłuchaj i wybierz znaczenie', q: '<span class="muted">Kliknij 🔊, żeby posłuchać jeszcze raz.</span>', say: w.h, auto: true, choices: [w, ...others].map(x => esc(x.p)), expl: `${wordLabel(w)} — ${w.p}` };
    });
  }
  // Zdania z przykładów: JP → PL i PL → JP.
  function sentQs(l, n, rnd) {
    const S = Object.entries(window.SENT || {}).filter(([k]) => k.split('|')[0] === String(l)).map(([, v]) => v)
      .filter((x, i, a) => a.findIndex(y => y[1] === x[1] || y[0] === x[0]) === i);
    if (S.length < 4) return [];
    return sshuffle([...S], rnd).slice(0, n).map((x, i) => {
      const others = sshuffle(S.filter(y => y !== x), rnd).slice(0, 3);
      return i % 2 === 0
        ? { sec: 'sent', head: 'Co znaczy to zdanie?', q: `<span class="jp tsent">${furi(x[0])}</span>`, say: plainJp(furi(x[0])), choices: [x, ...others].map(y => esc(y[1])) }
        : { sec: 'sent', head: 'Jak to powiesz po japońsku?', q: `<span class="tsent">${esc(x[1])}</span>`, choices: [x, ...others].map(y => `<span class="jp">${furi(y[0])}</span>`) };
    });
  }
  const gramQ = (l, more) => [...(window.LESSON_GRAMMAR_Q?.[l] || []), ...(more ? window.LESSON_GRAMMAR_Q2?.[l] || [] : [])]
    .map(([q, ch, ex]) => ({ sec: 'gram', head: `Lekcja ${l} · wybierz poprawną odpowiedź`, q: `<span class="jp">${jpText(q)}</span>`, choices: ch.map(c => `<span class="jp">${furi(c)}</span>`), expl: ex }));
  // Ćwiczenia z gramatyki (zakładka Gramatyka): losowe pytania z wybranych lekcji, wynik się nie zapisuje.
  function startPractice(ls) {
    const qs = shuffle(ls.flatMap(l => gramQ(l, true))).slice(0, 10);
    qs.forEach(q => { q.order = shuffle(q.choices.map((_, i) => i)); });
    testS = { practice: true, lessons: ls, title: 'Ćwiczenia z gramatyki · ' + (ls.length > 4 ? ls.length + ' lekcji' : ls.map(l => 'L' + l).join(', ')), qs, i: 0, picks: [], pass: 80 };
    testRun();
  }
  // Partykuły: zdania z jedną luką.
  // Zdanie bez furigany, tłumaczenia w nawiasie i interpunkcji, z wpisaną odpowiedzią (do wykrywania powtórek).
  const flatJp = s => s.replace(/\[[^\]]*\]/g, '').replace(/[（(][^）)]*[）)]/g, '').replace(/[\s　。、「」…・?？!！]/g, '');
  const gramSents = (l, more) => [...(window.LESSON_GRAMMAR_Q?.[l] || []), ...(more ? window.LESSON_GRAMMAR_Q2?.[l] || [] : [])]
    .map(([q, ch]) => flatJp(q.replace('＿＿', ch[0]))).filter(x => x.length > 5);
  function partQs(l, n, rnd, more) {
    const pool = Object.keys(PART_INFO), G = gramSents(l, more);
    const P = (window.PARTICLES || []).filter(p => p[0] === l && parseEx(p[1]).blanks.length === 1);
    const same = p => { const ex = parseEx(p[1]), f = flatJp(ex.parts.map(x => x.t !== undefined ? x.t : ex.blanks[0][0]).join('')); return G.some(g => g === f || (Math.min(g.length, f.length) >= 8 && (g.includes(f) || f.includes(g)))); };
    return sshuffle([...P], rnd).filter(p => !same(p)).slice(0, n).map(p => {
      const ex = parseEx(p[1]), ok = ex.blanks[0];
      const wrong = sshuffle(pool.filter(o => !ok.includes(o)), rnd).slice(0, 3);
      return { sec: 'part', head: 'Jaka partykuła pasuje w lukę?', q: `<span class="jp">${ex.parts.map(x => x.t !== undefined ? furi(x.t) : '<span class="blank">　</span>').join('')}</span><div class="muted small" style="margin-top:4px">${esc(p[2])}</div>`,
        choices: [ok[0], ...wrong].map(o => `<span class="jp">${esc(o)}</span>`), expl: `${ok.join(' / ')} — ${PART_INFO[ok[0]] || ''}` };
    });
  }
  // Test 2: gramatyka lekcji + partykuły (zdania z jedną luką).
  function grammarTest(l) {
    const rnd = seeded(l * 104729), qs = [...gramQ(l), ...partQs(l, 5, rnd, true)];
    // Za mało zdań z partykułami: dopełnij do 10 dodatkowymi pytaniami z gramatyki.
    const extra = gramQ(l, true).slice(qs.filter(q => q.sec === 'gram').length);
    return [...qs, ...sshuffle(extra, rnd).slice(0, Math.max(0, 10 - qs.length))];
  }
  // Test 3: czytanie kanji i słuchanie (stały zestaw).
  function readListenTest(l) {
    const rnd = seeded(l * 31337), ws = lessonWords(l), r = readQs(ws, 6, rnd);
    return [...r, ...listenQs(ws, 12 - r.length, rnd, new Set(r.flatMap(q => [q.w, q.wp])))];
  }
  // Test 4: zdania (stały zestaw).
  function sentTest(l) { return sentQs(l, 10, seeded(l * 65537)); }
  // Test losowy: wszystkiego po trochu, za każdym razem inne pytania.
  function randomQs(ls, n) {
    const rnd = Math.random, per = k => Math.ceil(k * n / 20) + 1;
    const ws = WORDS.filter(w => ls.includes(w.l) && !w.own), lp = () => ls[Math.floor(rnd() * ls.length)];
    const many = (f, k) => { const out = []; for (let i = 0; i < k * 3 && out.length < k; i++) out.push(...f(lp())); return out.slice(0, k); };
    const used = new Set(), mark = qs => { qs.forEach(q => { used.add(q.w); used.add(q.wp); }); return qs; };
    return shuffle([
      ...mark(vocabQs(ws, per(4), rnd)), ...mark(readQs(ws, per(3), rnd, used)), ...listenQs(ws, per(3), rnd, used),
      ...shuffle(ls.flatMap(l => sentQs(l, per(3), rnd))).slice(0, per(3)),
      ...shuffle(ls.flatMap(l => gramQ(l, true))).slice(0, per(4)),
      ...many(l => partQs(l, 1, rnd, true), per(3)),
    ].filter((q, i, a) => a.findIndex(x => x.q === q.q) === i)).slice(0, n);
  }
  const TEST_NAME = { 1: 'słownictwo', 2: 'gramatyka i partykuły', 3: 'czytanie i słuchanie', 4: 'zdania', r: '🎲 test losowy' };
  function jlptTest(e) {
    const qs = [];
    e.parts.forEach(pt => pt.qs.forEach(([q, ch, order]) => qs.push({ sec: pt.sec, head: `${pt.title}　${pt.instr}`, sub: pt.pl, q: `<span class="jp">${jpText(q)}</span>`,
      choices: ch.map(c => `<span class="jp">${furi(c)}</span>`), expl: order ? `Całe zdanie: ${order}` : '', passage: pt.passage, listen: pt.listen })));
    return qs;
  }
  function sayLines(lines) {
    if (!('speechSynthesis' in window)) return toast('Ta przeglądarka nie umie czytać na głos');
    speechSynthesis.cancel();
    const v = jaVoice();
    lines.forEach(([, s]) => { const u = new SpeechSynthesisUtterance(cleanJp(plainJp(furi(s)))); u.lang = 'ja-JP'; u.rate = 0.85; if (v) u.voice = v; speechSynthesis.speak(u); });
  }
  let testS = null, mixLs = null;
  function startTest(id) {
    let title, qs, pass = 80;
    if (id.startsWith('n5')) { const e = window.JLPT_N5.find(x => x.id === id); title = e.title; qs = jlptTest(e); pass = 60; }
    else if (id === 'mix') { title = `🎲 Test losowy · ${mixLs.length > 1 ? `lekcje ${mixLs[0]}–${mixLs[mixLs.length - 1]}` : `lekcja ${mixLs[0]}`}`; qs = randomQs(mixLs, 20); }
    else {
      const [, l, n] = id.match(/^l(\d+)-(\w)$/);
      title = `Lekcja ${l} · ${n === 'r' ? '' : `Test ${n}: `}${TEST_NAME[n]}`;
      qs = { 1: vocabTest, 2: grammarTest, 3: readListenTest, 4: sentTest, r: l2 => randomQs([l2], 15) }[n](+l);
    }
    qs.forEach(q => { q.order = shuffle(q.choices.map((_, i) => i)); });
    testS = { id, title, qs, i: 0, picks: [], pass };
    testy();
  }
  function testy() {
    if (testS) return testRun();
    state.tests ||= {};
    const res = (id, pass) => { const r = state.tests[id]; return r ? `<span class="tscore ${r.best >= pass ? 'ok' : ''}" title="ostatnio ${r.last}%">${r.best >= pass ? '✓ ' : ''}${r.best}%</span>` : '<span class="tscore none">—</span>'; };
    const ls = Object.keys(window.LESSON_GRAMMAR_Q || {}).map(Number).sort((a, b) => a - b);
    const n5 = window.JLPT_N5 || [];
    const mix = state.settings.mixRange || [ls[0], ls[ls.length - 1]];
    view.innerHTML = `<div class="stack">
      <div class="card row"><div><h2 style="margin:0">Quiz ze słówek</h2><div class="muted small">Losowe pytania z wybranych lekcji, za każdym razem inne.</div></div><span class="sp"></span><a class="btn pri" href="#quiz">Otwórz quiz</a></div>
      <div class="card stack"><h2>Egzaminy próbne w stylu JLPT N5</h2>
        <div class="muted">Układ jak na prawdziwym egzaminie: 文字・語彙 (słownictwo), 文法 (gramatyka), 読解 (czytanie) i 聴解 (słuchanie — nagranie czyta głos przeglądarki). Pytania ułożyłem sam w stylu egzaminu, w zakresie lekcji 1–16; to nie są pytania z prawdziwego JLPT. Polecenia są po japońsku jak na egzaminie, pod nimi tłumaczenie.</div>
        ${n5.map(e => `<div class="row trow"><b>${esc(e.title)}</b><span class="muted small">${e.parts.reduce((a, p) => a + p.qs.length, 0)} pytań</span><span class="sp"></span>${res(e.id, 60)}<button class="btn pri" data-t="${e.id}">Start</button></div>`).join('')}
      </div>
      <div class="card stack"><h2>🎲 Test losowy</h2>
        <div class="muted">20 pytań wszystkiego po trochu: słówka, czytanie kanji, słuchanie, zdania, gramatyka i partykuły. Za każdym razem inne.</div>
        <div class="row"><label class="muted small">od lekcji</label><select class="txt" id="mxa" style="width:auto">${ls.map(l => `<option ${l === mix[0] ? 'selected' : ''}>${l}</option>`).join('')}</select>
          <label class="muted small">do</label><select class="txt" id="mxb" style="width:auto">${ls.map(l => `<option ${l === mix[1] ? 'selected' : ''}>${l}</option>`).join('')}</select>
          <span class="sp"></span>${res('mix', 80)}<button class="btn pri" id="mxgo">Start</button></div>
      </div>
      <div class="card stack"><h2>Testy z lekcji</h2>
        <div class="muted">Do każdej lekcji: <b>Test 1</b> — słownictwo (14 pytań), <b>Test 2</b> — gramatyka i partykuły (10), <b>Test 3</b> — czytanie kanji i słuchanie (12), <b>Test 4</b> — zdania z przykładów (10). Pytania w testach 1–4 są zawsze te same, więc widać postęp między podejściami. <b>🎲 Losowy</b> (15 pytań) za każdym razem losuje nowe, także z dodatkowych pytań z gramatyki. Zaliczenie od 80%.</div>
        <div class="tgrid">${ls.map(l => `<div class="tl"><b>Lekcja ${l}</b>
          ${[1, 2, 3, 4, 'r'].map(n => `<div class="row"><button class="btn" data-t="l${l}-${n}">${n === 'r' ? '🎲 Losowy' : `Test ${n} · ${['słówka', 'gramatyka', 'czytanie i słuch', 'zdania'][n - 1]}`}</button><span class="sp"></span>${res(`l${l}-${n}`, 80)}</div>`).join('')}</div>`).join('')}</div>
      </div></div>`;
    const mxSel = () => { const a = +$('#mxa').value, b = +$('#mxb').value; return ls.filter(l => l >= Math.min(a, b) && l <= Math.max(a, b)); };
    $('#mxgo').onclick = () => { mixLs = mxSel(); state.settings.mixRange = [mixLs[0], mixLs[mixLs.length - 1]]; save(); startTest('mix'); };
    view.querySelectorAll('[data-t]').forEach(b => b.onclick = () => startTest(b.dataset.t));
  }
  function testRun() {
    const t = testS;
    if (t.i >= t.qs.length) return testEnd();
    const q = t.qs[t.i], picked = t.picks[t.i], ans = picked !== undefined;
    const nf = state.settings.furigana === false ? 'nofuri' : '';
    view.innerHTML = `<div class="stack"><div class="row"><div class="progress sp"><i style="width:${100 * t.i / t.qs.length}%"></i></div>
        <span class="muted small">${t.i + 1} / ${t.qs.length}</span><button class="btn ghost" id="tstop">Przerwij</button></div>
      <div class="card stack ttest ${nf}">
        <div class="tmeta"><span>${esc(t.title)}</span><span>${esc(TEST_SEC[q.sec])}</span></div>
        <div class="thead jp">${esc(q.head)}</div>${q.sub ? `<div class="muted small">${esc(q.sub)}</div>` : ''}
        ${q.passage ? `<div class="passage jp">${furi(q.passage).replace(/\n/g, '<br>')}</div>` : ''}
        ${q.listen ? `<div class="row"><button class="btn" id="tplay">▶ Odtwórz nagranie</button>${ans ? '' : '<span class="muted small">Tekst nagrania zobaczysz po odpowiedzi.</span>'}</div>
          ${ans ? `<div class="passage jp">${q.listen.map(([who, s]) => `<div><b>${esc(who)}:</b> ${furi(s)}</div>`).join('')}</div>` : ''}` : ''}
        <div class="tq">${q.q}${q.say ? ` <button class="icon-btn" id="tsay" title="Posłuchaj">🔊</button>` : ''}</div>
        <div class="choices tchoices">${q.order.map((ci, k) => `<button class="btn ${ans ? (ci === 0 ? 'right' : ci === picked ? 'wrong' : '') : ''}" data-c="${ci}" ${ans ? 'disabled' : ''}><span class="tnum">${k + 1}</span> ${q.choices[ci]}</button>`).join('')}</div>
        ${ans ? `${q.expl ? `<div class="texpl">${furi(q.expl)}</div>` : ''}<div class="actions"><button class="btn pri" id="tnext">${t.i + 1 < t.qs.length ? 'Dalej' : 'Zobacz wynik'}</button></div><div class="keyhint">albo naciśnij Enter</div>` : ''}
      </div></div>`;
    $('#tstop').onclick = () => { if (t.practice) { testS = null; return gramatyka(); } if (confirm('Przerwać test? Wynik nie zostanie zapisany.')) { testS = null; testy(); } };
    if (q.listen) $('#tplay').onclick = () => sayLines(q.listen);
    if (q.say) $('#tsay').onclick = () => speak(q.say);
    if (q.auto && !ans) setTimeout(() => speak(q.say), 150);
    if (ans) { const b = $('#tnext'); b.focus(); b.onclick = () => { t.i++; testRun(); window.scrollTo(0, 0); }; return; }
    view.querySelectorAll('[data-c]').forEach(b => b.onclick = () => { const c = +b.dataset.c; t.picks[t.i] = c; chime(c === 0); testRun(); });
  }
  function testEnd() {
    const t = testS, ok = t.qs.filter((q, i) => t.picks[i] === 0).length, pct = Math.round(100 * ok / t.qs.length), passed = pct >= t.pass;
    if (!t.saved && !t.practice) { const r = state.tests[t.id] ||= { best: 0 }; r.last = pct; r.best = Math.max(r.best, pct); r.at = Date.now(); save(); t.saved = true; }
    const secs = [...new Set(t.qs.map(q => q.sec))].map(s => {
      const qi = t.qs.map((q, i) => i).filter(i => t.qs[i].sec === s), o = qi.filter(i => t.picks[i] === 0).length;
      return `<div class="row"><span>${esc(TEST_SEC[s])}</span><span class="sp"></span><b>${o} / ${qi.length}</b></div>`;
    }).join('');
    const wrong = t.qs.map((q, i) => ({ q, i })).filter(x => t.picks[x.i] !== 0);
    view.innerHTML = `<div class="stack"><div class="card empty"><div class="big">${passed ? '合格' : 'もう少し'}</div>
        <h2>${ok} / ${t.qs.length} · ${pct}%</h2><div>${passed ? 'Zaliczone!' : `Jeszcze trochę — do zaliczenia potrzeba ${t.pass}%.`}</div>
        <div class="muted small">${esc(t.title)}</div>
        <div class="tsecs">${secs}</div>
        <div class="row" style="justify-content:center;margin-top:16px"><button class="btn pri" id="tagain">Powtórz test</button><button class="btn" id="tback">${t.practice ? 'Wróć do gramatyki' : 'Wszystkie testy'}</button></div></div>
      ${wrong.length ? `<div class="card stack ${state.settings.furigana === false ? 'nofuri' : ''}"><h3>Błędy (${wrong.length})</h3>${wrong.map(({ q, i }) => `<div class="twrong">
        <div>${q.q}</div><div class="small"><span class="tbad">✕ ${q.choices[t.picks[i]]}</span>　<span class="tgood">◯ ${q.choices[0]}</span></div>
        ${q.expl ? `<div class="muted small">${furi(q.expl)}</div>` : ''}</div>`).join('')}</div>` : ''}</div>`;
    $('#tagain').onclick = () => t.practice ? startPractice(t.lessons) : startTest(t.id);
    $('#tback').onclick = () => { testS = null; t.practice ? gramatyka() : testy(); };
  }
  document.addEventListener('keydown', e => {
    if (!['testy', 'gramatyka'].includes(route()) || e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT' || e.ctrlKey || e.altKey) return;
    const n = parseInt(e.key, 10);
    if (n >= 1 && n <= 4) document.querySelectorAll('.tchoices .btn:not(:disabled)')[n - 1]?.click();
  });

  // --- Słówka ---
  function slowka() {
    const f = state.settings.listLesson ?? 'all';
    view.innerHTML = `<div class="stack"><div class="card stack">
      <div class="row"><h2 style="margin:0">Słówka</h2><span class="sp"></span><button class="btn" id="add">+ Dodaj własne</button></div>
      <div class="row"><select class="txt" id="lf" style="width:auto"><option value="all">Wszystkie lekcje</option>${LESSONS().map(l => `<option value="${l}" ${String(l) === String(f) ? 'selected' : ''}>${lname(l)}</option>`).join('')}</select>
      <input class="txt sp" id="q" placeholder="Szukaj (polski, rōmaji, kana)…" style="min-width:160px"></div>
      <div class="grpbar"><b>Grupy:</b><div class="chips" id="gf"></div><button class="btn" id="gnew">+ Nowa grupa</button></div>
      <div id="ginfo"></div>
      <div id="form"></div>
      <div class="muted small"><span class="dot"></span> nowe &nbsp; <span class="dot l"></span> w nauce &nbsp; <span class="dot m"></span> opanowane &nbsp; <span class="dot b"></span> trudne</div>
      </div><div class="card" style="padding:6px 12px"><table class="words" id="tbl"></table></div></div>`;
    const drawGroups = () => {
      let gsel = state.settings.listGroup; if (gsel && !grp(gsel)) gsel = state.settings.listGroup = '';
      $('#gf').innerHTML = `<span class="chip ${!gsel ? 'on' : ''}" data-gf="">Wszystkie słówka</span>` + state.groups.map(g => `<span class="chip grpchip ${gsel === g.id ? 'on' : ''}" data-gf="${g.id}">${gIco(g)} ${esc(g.name)} <small>${g.w.length}</small></span>`).join('');
      $('#gf').querySelectorAll('[data-gf]').forEach(c => c.onclick = () => { state.settings.listGroup = c.dataset.gf; save(); drawGroups(); draw(); });
      $('#lf').style.display = gsel ? 'none' : '';
      const g = gsel && grp(gsel);
      $('#ginfo').innerHTML = g ? `<div class="ginfo"><div><b>${gIco(g)} ${esc(g.name)}</b> <span class="muted small">${g.w.length} słówek</span></div><span class="sp"></span>
        <button class="btn pri" id="glearn" ${g.w.length ? '' : 'disabled'}>Ucz się (fiszki)</button><button class="btn" id="gquiz" ${g.w.length ? '' : 'disabled'}>Quiz</button>
        <button class="btn ghost" id="gren">Zmień nazwę</button><button class="btn ghost" id="gdel">Usuń grupę</button></div>
        ${g.w.length ? '' : `<div class="muted small" style="margin-top:6px">Grupa jest pusta. Przejdź do „Wszystkie słówka” i kliknij ${g.id === HARD ? '☆' : '📁'} przy słówku, żeby je tu dodać.</div>`}` : '';
      if (!g) return;
      $('#glearn').onclick = () => { const q = shuffle(groupItems([g.id])); session = { q, i: 0, done: 0, ok: 0, total: q.length, wrong: [], group: g.name, gico: gIco(g) }; location.hash = '#fiszki'; };
      $('#gquiz').onclick = () => { state.settings.quizGroups = [g.id]; state.settings.quizLessons = []; quizS = null; save(); location.hash = '#quiz'; };
      $('#gren').onclick = () => { const n = prompt('Nowa nazwa grupy:', g.name); if (n && n.trim()) { g.name = n.trim(); save(); drawGroups(); } };
      $('#gdel').onclick = () => { if (!confirm(`Usunąć grupę „${g.name}”? Słówka zostaną w aplikacji, zniknie tylko grupa.`)) return; state.groups = state.groups.filter(x => x !== g); state.settings.listGroup = ''; save(); drawGroups(); draw(); };
    };
    const newGroup = name => { const g = { id: 'g' + Date.now().toString(36), name: name.trim(), w: [] }; state.groups.push(g); save(); return g; };
    $('#gnew').onclick = () => { const n = prompt('Nazwa nowej grupy (np. „Jedzenie”, „Czasowniki ruchu”):'); if (n && n.trim()) { const g = newGroup(n); state.settings.listGroup = g.id; save(); drawGroups(); draw(); toast('Utworzono grupę. Dodawaj słówka przyciskiem 📁 w „Wszystkie słówka”.'); } };
    // Okienko z wyborem grup dla jednego słówka.
    const groupMenu = (w, btn) => {
      document.querySelector('.gmenu')?.remove();
      const m = document.createElement('div'); m.className = 'gmenu card';
      const fill = () => {
        m.innerHTML = `<div class="small muted">Dodaj „${esc(w.k || w.h)}” do grup:</div>
          ${state.groups.map(g => `<label class="row"><input type="checkbox" data-mg="${g.id}" ${g.w.includes(w.id) ? 'checked' : ''}> ${gIco(g)} ${esc(g.name)}</label>`).join('') || '<div class="small">Nie masz jeszcze grup.</div>'}
          <div class="row"><input class="txt" id="mgn" placeholder="Nowa grupa…" style="flex:1;min-width:0"><button class="btn" id="mga">Dodaj</button></div>
          <div class="row"><span class="sp"></span><button class="btn pri" id="mgx">Gotowe</button></div>`;
        m.querySelectorAll('[data-mg]').forEach(c => c.onchange = () => {
          const g = grp(c.dataset.mg); g.w = c.checked ? [...new Set([...g.w, w.id])] : g.w.filter(x => x !== w.id); save();
        });
        const add = () => { const n = m.querySelector('#mgn').value; if (!n.trim()) return; newGroup(n).w.push(w.id); save(); fill(); };
        m.querySelector('#mga').onclick = add;
        m.querySelector('#mgn').onkeydown = e => { if (e.key === 'Enter') add(); };
        m.querySelector('#mgx').onclick = close;
      };
      const close = () => { m.remove(); document.removeEventListener('mousedown', out); drawGroups(); draw(); };
      const out = e => { if (!m.contains(e.target)) close(); };
      fill(); document.body.appendChild(m);
      const r = btn.getBoundingClientRect();
      m.style.top = Math.min(window.scrollY + r.bottom + 4, window.scrollY + window.innerHeight - m.offsetHeight - 10) + 'px';
      m.style.left = Math.max(8, Math.min(r.right - m.offsetWidth, window.innerWidth - m.offsetWidth - 8)) + 'px';
      setTimeout(() => document.addEventListener('mousedown', out), 0);
    };
    const draw = () => {
      const lf = $('#lf').value, q = $('#q').value.trim().toLowerCase();
      const qk = q ? Kana.key(q) : '';
      const g = state.settings.listGroup && grp(state.settings.listGroup);
      const rows = WORDS.filter(w => (g ? g.w.includes(w.id) : (lf === 'all' || String(w.l) === lf)) && (!q || w.p.toLowerCase().includes(q) || w.h.includes(q) || (w.k || '').includes(q) || (qk && Kana.key(w.r).includes(qk))));
      $('#tbl').innerHTML = rows.slice(0, 400).map(w => {
        const a = state.cards[w.id + '>j'], b = state.cards[w.id + '>p'];
        const lv = [level(a), level(b)].includes('b') ? 'b' : (a || b) ? ([a, b].every(x => x && x.ivl >= 21) ? 'm' : 'l') : '';
        return `<tr><td><span class="dot ${lv}"></span></td><td class="jp">${esc(w.k || w.h)}${w.k ? `<small>${esc(w.h)}</small>` : ''}</td>
          <td><div>${esc(w.p)}</div><div class="muted small">${esc(w.r)} · ${lshort(w.l)}</div>${sentenceHtml(w, true)}</td>
          <td style="white-space:nowrap">${starBtn(w.id)}<button class="icon-btn gbtn ${state.groups.some(x => x.w.includes(w.id)) ? 'in' : ''}" data-gm="${w.id}" title="Dodaj do grupy">📁</button><button class="icon-btn" data-s="${w.id}" title="Posłuchaj">🔊</button>${w.own ? `<button class="icon-btn" data-del="${w.id}" title="Usuń">🗑</button>` : ''}</td></tr>`;
      }).join('') || `<tr><td class="empty">${g && !g.w.length ? 'Grupa jest pusta' : 'Nic nie znaleziono'}</td></tr>`;
      $('#tbl').querySelectorAll('[data-s]').forEach(b => b.onclick = () => speak(BY_ID[b.dataset.s].h));
      bindStars($('#tbl'), () => { drawGroups(); if (state.settings.listGroup === HARD) draw(); });
      $('#tbl').querySelectorAll('[data-gm]').forEach(b => b.onclick = () => groupMenu(BY_ID[b.dataset.gm], b));
      $('#tbl').querySelectorAll('[data-a=say-ex]').forEach(b => b.onclick = () => speak(b.dataset.t));
      $('#tbl').querySelectorAll('[data-del]').forEach(b => b.onclick = () => {
        if (!confirm('Usunąć to słówko?')) return;
        state.custom = state.custom.filter(c => c.id !== b.dataset.del); save(); buildWords(); draw();
      });
    };
    $('#lf').onchange = () => { state.settings.listLesson = $('#lf').value; save(); draw(); };
    $('#q').oninput = draw;
    drawGroups();
    $('#add').onclick = () => {
      $('#form').innerHTML = `<div class="grid g2" style="background:var(--soft);padding:12px;border-radius:12px">
        <label class="field"><span>Rōmaji *</span><input class="txt" id="fr"></label>
        <label class="field"><span>Kana (puste = z rōmaji)</span><input class="txt jp" id="fh"></label>
        <label class="field"><span>Kanji</span><input class="txt jp" id="fk"></label>
        <label class="field"><span>Po polsku *</span><input class="txt" id="fp"></label>
        <div class="row"><button class="btn pri" id="fsave">Zapisz w „Moje”</button><button class="btn ghost" id="fx">Anuluj</button></div></div>`;
      $('#fr').oninput = () => $('#fh').placeholder = Kana.toHiragana($('#fr').value);
      $('#fx').onclick = () => $('#form').innerHTML = '';
      $('#fsave').onclick = () => {
        const r = $('#fr').value.trim(), p = $('#fp').value.trim();
        if (!r || !p) return toast('Wpisz rōmaji i tłumaczenie');
        const c = { id: 'c' + Date.now().toString(36), r, h: $('#fh').value.trim() || Kana.toHiragana(r), k: $('#fk').value.trim(), p };
        state.custom.push(c);
        if (!state.settings.lessons.includes(99)) state.settings.lessons.push(99);
        save(); buildWords(); toast('Dodano: ' + c.h); $('#form').innerHTML = ''; draw();
      };
      $('#fr').focus();
    };
    draw();
  }

  // --- Postępy ---
  function staty() {
    const all = items(LESSONS(), 'mix');
    const lv = { n: 0, l: 0, m: 0, b: 0 }; for (const it of all) lv[level(st(it))]++;
    const days = []; for (let i = 13; i >= 0; i--) { const t = Date.now() - i * DAY, k = today(t); days.push({ k, d: new Date(t), ...(state.days[k] || { rev: 0, ok: 0 }) }); }
    const max = Math.max(10, ...days.map(d => d.rev));
    const week = days.slice(7).reduce((a, d) => ({ rev: a.rev + d.rev, ok: a.ok + d.ok }), { rev: 0, ok: 0 });
    const totalRev = Object.values(state.days).reduce((a, d) => a + d.rev, 0);
    const hard = Object.entries(state.cards).filter(([, s]) => hardScore(s) >= 3).sort((a, b) => hardScore(b[1]) - hardScore(a[1])).slice(0, 12);
    view.innerHTML = `<div class="stack">
      <div class="grid g4">
        <div class="card stat accent"><div class="n">${streak()} 🔥</div><div class="l">dni z rzędu</div></div>
        <div class="card stat"><div class="n">${week.rev ? Math.round(100 * week.ok / week.rev) : 0}%</div><div class="l">trafność (7 dni)</div></div>
        <div class="card stat"><div class="n">${lv.m}</div><div class="l">kart opanowanych</div></div>
        <div class="card stat"><div class="n">${totalRev}</div><div class="l">odpowiedzi łącznie</div></div>
      </div>
      <div class="card"><h3>Ostatnie 14 dni</h3><div class="bars">${days.map(d => `<div class="b" title="${d.k}: ${d.rev} odp., ${d.ok} dobrze">
        <i style="height:${100 * (d.rev - d.ok) / max}%"></i><i class="okp" style="height:${100 * d.ok / max}%;border-radius:0"></i><span>${d.d.getDate()}</span></div>`).join('')}</div>
        <div class="muted small" style="margin-top:6px"><span class="dot m"></span> dobrze &nbsp; <span class="dot b"></span> źle</div></div>
      <div class="card"><h3>Stan kart (oba kierunki)</h3>
        <div class="progress" style="height:14px;display:flex"><i style="width:${100 * lv.m / all.length}%;background:var(--ok);border-radius:0"></i><i style="width:${100 * lv.l / all.length}%;background:var(--warn);border-radius:0"></i><i style="width:${100 * lv.b / all.length}%;background:var(--bad);border-radius:0"></i></div>
        <div class="muted small" style="margin-top:6px"><span class="dot m"></span> opanowane ${lv.m} &nbsp; <span class="dot l"></span> w nauce ${lv.l} &nbsp; <span class="dot b"></span> trudne ${lv.b} &nbsp; <span class="dot"></span> nowe ${lv.n}</div></div>
      <div class="card"><h3>Lekcje</h3>${LESSONS().map(l => {
        const li = all.filter(it => it.w.l === l), seen = li.filter(it => st(it)).length, m = li.filter(it => level(st(it)) === 'm').length;
        return `<div class="lessonbar"><span>${lname(l)}</span><div class="progress" style="height:10px;display:flex"><i style="width:${100 * m / li.length}%;background:var(--ok);border-radius:0"></i><i style="width:${100 * (seen - m) / li.length}%;background:var(--warn);border-radius:0"></i></div><span class="muted small">${Math.round(100 * seen / li.length)}%</span></div>`;
      }).join('')}</div>
      ${hard.length ? `<div class="card"><h3>Najtrudniejsze</h3><table class="words">${hard.map(([id, s]) => { const w = BY_ID[id.split('>')[0]]; if (!w) return ''; return `<tr><td class="jp">${esc(w.k || w.h)}${w.k ? `<small>${esc(w.h)}</small>` : ''}</td><td>${esc(w.p)}</td><td class="muted small">${s.ok}/${s.seen} dobrze</td></tr>`; }).join('')}</table></div>` : ''}
    </div>`;
  }

  // --- Ustawienia ---
  let installEvt = null;
  window.addEventListener('beforeinstallprompt', e => { e.preventDefault(); installEvt = e; if (route() === 'ustawienia') render(); });
  function ustawienia() {
    const S = state.settings, sel = new Set(S.lessons);
    const standalone = matchMedia('(display-mode: standalone)').matches;
    view.innerHTML = `<div class="stack"><div class="card">
      <h2>Ustawienia</h2>
      <div class="setting" style="display:block"><b>Lekcje w nauce</b><div class="d">Z tych lekcji biorą się fiszki i mini okno.</div>
        <div class="chips" id="ls" style="margin-top:8px">${LESSONS().map(l => `<span class="chip ${sel.has(l) ? 'on' : ''}" data-l="${l}">${lshort(l)}</span>`).join('')}</div>
        <div class="row" style="margin-top:8px"><button class="btn ghost small" id="lall">Wszystkie</button><button class="btn ghost small" id="lnone">Żadna</button></div></div>
      <div class="setting"><div><b>Twoje imię</b><div class="d">Na ekranie Start powitanie z imieniem, np. „おはよう、Kitol!”.</div></div><input class="txt" id="uname" maxlength="24" placeholder="np. Kitol" value="${esc(S.name || '')}" style="width:160px"></div>
      <div class="setting"><div><b>Motyw</b><div class="d">„Auto” = jak w systemie. Szybko przełączysz też ikoną ☾/☀ w rogu.</div></div>${seg('thm', S.theme || 'auto', [['auto', 'Auto'], ['light', '☀ Jasny'], ['dark', '☾ Ciemny']])}</div>
      <div class="setting"><div><b>Kierunek</b></div>${seg('dir', S.dir, [['mix', 'Oba'], ['jp-pl', 'JP → PL'], ['pl-jp', 'PL → JP']])}</div>
      <div class="setting"><div><b>Nowe słówka dziennie</b><div class="d">Ile nowych kart dochodzi każdego dnia</div></div><input type="number" class="txt" id="np" min="0" max="200" value="${S.newPerDay}" style="width:90px"></div>
      <div class="setting"><div><b>Czytanie przy kanji</b><div class="d">Pokazuj hiraganę pod kanji w pytaniu</div></div>${seg('rd', S.reading ? '1' : '0', [['1', 'Tak'], ['0', 'Nie']])}</div>
      <div class="setting"><div><b>Furigana</b><div class="d">Czytanie nad kanji w zdaniach i notatkach z gramatyki</div></div>${seg('fur', S.furigana !== false ? '1' : '0', [['1', 'Tak'], ['0', 'Nie']])}</div>
      <div class="setting"><div><b>Dźwięki</b></div>${seg('snd', S.sound ? '1' : '0', [['1', 'Tak'], ['0', 'Nie']])}</div>
      <div class="setting"><div><b>Powiadomienia mini okna</b></div>${seg('ntf', S.notify ? '1' : '0', [['1', 'Tak'], ['0', 'Nie']])}</div>
    </div>
    <div class="card stack"><h3>Aplikacja</h3>
      ${standalone ? '<div>Aplikacja jest zainstalowana ✓</div>' : installEvt ? '<button class="btn pri" id="inst">Zainstaluj jako aplikację</button>' : '<div class="muted small">Aby zainstalować: w Edge/Chrome kliknij ikonę instalacji w pasku adresu (albo menu ⋯ → Aplikacje → Zainstaluj). Na telefonie: menu przeglądarki → „Dodaj do ekranu głównego”.</div>'}
    </div>
    <div class="card stack"><h3>Postęp i kopia</h3>
      <div class="muted small">Postęp jest zapisany na tym urządzeniu. Najwygodniej przenosi go synchronizacja (wyżej); możesz też zapisać plik z kopią i wczytać go na innym urządzeniu.</div>
      <div class="row"><button class="btn" id="exp">Zapisz kopię postępu</button><label class="btn">Wczytaj kopię<input type="file" id="imp" accept=".json,application/json" hidden></label><span class="sp"></span><button class="btn bad" id="rst">Wyzeruj postęp</button></div>
    </div></div>`;
    const ls = () => { S.lessons = [...view.querySelectorAll('#ls .chip.on')].map(c => +c.dataset.l); save(); };
    view.querySelectorAll('#ls .chip').forEach(ch => ch.onclick = () => { ch.classList.toggle('on'); ls(); });
    $('#lall').onclick = () => { view.querySelectorAll('#ls .chip').forEach(c => c.classList.add('on')); ls(); };
    $('#lnone').onclick = () => { view.querySelectorAll('#ls .chip').forEach(c => c.classList.remove('on')); ls(); };
    bindSeg(view, 'dir', v => { S.dir = v; save(); });
    bindSeg(view, 'rd', v => { S.reading = v === '1'; save(); });
    bindSeg(view, 'snd', v => { S.sound = v === '1'; save(); });
    bindSeg(view, 'fur', v => { S.furigana = v === '1'; save(); });
    bindSeg(view, 'thm', v => { S.theme = v; save(); applyTheme(); });
    $('#uname').oninput = e => { S.name = e.target.value.trim(); saveSoon(); };
    bindSeg(view, 'ntf', async v => { S.notify = v === '1'; save(); if (S.notify) await askNotify(); });
    $('#np').onchange = e => { S.newPerDay = Math.max(0, Math.min(200, +e.target.value || 0)); save(); };
    $('#inst') && ($('#inst').onclick = async () => { installEvt.prompt(); await installEvt.userChoice; installEvt = null; render(); });
    $('#exp').onclick = () => {
      const blob = new Blob([JSON.stringify(state)], { type: 'application/json' });
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = `nihongo-postep-${today()}.json`; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    };
    $('#imp').onchange = async e => {
      const f = e.target.files[0]; if (!f) return;
      try {
        const data = JSON.parse(await f.text());
        if (!data.cards || !data.settings) throw 0;
        if (!confirm('Zastąpić obecny postęp tym z pliku?')) return;
        localStorage.setItem(KEY, JSON.stringify(data)); state = load(); buildWords(); toast('Wczytano postęp'); render();
      } catch (err) { toast('To nie jest plik z postępem'); }
    };
    view.querySelector('.stack > .card').insertAdjacentHTML('afterend', '<div class="card stack" id="synccard"></div>'); drawSyncCard();
    $('#rst').onclick = () => {
      if (!confirm('Na pewno wyzerować cały postęp? Tego nie da się cofnąć (chyba że masz kopię).')) return;
      state.cards = {}; state.days = {}; save(); toast('Postęp wyzerowany'); render();
    };
  }

  // ---------- Kanji: znaki z lekcji, poziomy JLPT (N5–N1), karta z kolejnością kresek i quiz ----------
  const KJ_SRC = window.KANJI || { groups: [], lessons: {}, list: [] };
  // Przed czytaniem w kanji.js: * = występuje w słówkach z lekcji (stopień 0), ^ = podstawowe (1), bez znaku = na później (2).
  const kjRd = s => (s ? s.split('、') : []).map(r => [r.replace(/^[*^]+/, ''), r[0] === '*' ? 0 : r[0] === '^' ? 1 : 2]);
  const KJ_ALL = KJ_SRC.list.map(([k, lv, m, on, kun, s, g]) => { const a = kjRd(on), b = kjRd(kun); return { k, lv, m, on: a.map(x => x[0]), onT: a.map(x => x[1]), kun: b.map(x => x[0]), kunT: b.map(x => x[1]), s, g }; });
  const KJ_BY = {}; for (const o of KJ_ALL) KJ_BY[o.k] = o;
  const KJ_GNAME = Object.fromEntries(KJ_SRC.groups);
  const KJ_LESSONS = Object.keys(KJ_SRC.lessons).map(Number).sort((a, b) => a - b);
  const KJ_LES = {}; for (const l of KJ_LESSONS) for (const k of KJ_SRC.lessons[l]) KJ_LES[k] = l;
  const KJ_LVS = [5, 4, 3, 2, 1];
  const kjOfLesson = l => KJ_SRC.lessons[l].map(k => KJ_BY[k]).filter(Boolean);
  const kjOfLevel = n => KJ_ALL.filter(o => o.lv === n);
  const lvName = n => n ? 'N' + n : 'poza JLPT';
  const kjSt = k => (state.kanji ||= {})[k] || {};
  const kjLevel = k => { const s = kjSt(k); return (s.n || 0) >= 3 ? 'known' : s.seen ? 'learn' : 'new'; };
  const KJ_LV = { new: 'nowy', learn: 'uczę się', known: 'znam' };
  const toHira = s => s.replace(/[\u30a1-\u30f6]/g, c => String.fromCharCode(c.charCodeAt(0) - 0x60));
  const kunHtml = r => { const [a, b] = r.split('.'); return esc(a) + (b ? `<span class="okuri">${esc(b)}</span>` : ''); };
  const kunPlain = r => r.replace('.', '');
  const kjMain = o => { const m = [o.onT[0] < 2 && o.on[0], o.kunT[0] < 2 && kunPlain(o.kun[0])].filter(Boolean); return (m.length ? m : [o.on[0] || kunPlain(o.kun[0] || '')]).join('・'); };
  const kjSay = o => (o.kun[0] && (!o.on[0] || o.kunT[0] <= o.onT[0])) ? kunPlain(o.kun[0]) : toHira(o.on[0] || '');
  const KJ_TT = ['W Twoich słówkach z lekcji', 'Podstawowe — warto znać', 'Rzadsze — na później'];
  function kjReads(o, kind) {   // przyciski czytań; rzadsze schowane pod „+N”
    const list = o[kind], T = o[kind + 'T'];
    const one = (r, i) => `<button class="kjr jp t${T[i]}" title="${KJ_TT[T[i]]}" data-say="${esc(kind === 'on' ? toHira(r) : kunPlain(r))}">${kind === 'on' ? esc(r) : kunHtml(r)}</button>`;
    const main = list.map((r, i) => T[i] < 2 ? one(r, i) : '').join(''), rare = list.map((r, i) => T[i] === 2 ? one(r, i) : '').join('');
    const nRare = T.filter(t => t === 2).length;
    if (!list.length) return '<span class="muted">—</span>';
    if (!main) return rare;
    return main + (nRare ? `<button class="kjmore" data-more>+${nRare} ${nRare === 1 ? 'rzadsze' : 'rzadszych'}</button><span class="kjrare" hidden>${rare}</span>` : '');
  }
  const fold = s => String(s).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/ł/g, 'l');
  const kreski = n => n + ' ' + (n === 1 ? 'kreska' : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 12 || n % 100 > 14) ? 'kreski' : 'kresek');
  let KJ_WORDS = null, KJ_ROMA = null;
  function kjWords(k) {
    if (!KJ_WORDS) { KJ_WORDS = {}; for (const w of WORDS) if (w.k) for (const c of new Set(w.k)) if (KJ_BY[c]) (KJ_WORDS[c] ||= []).push(w); }
    return (KJ_WORDS[k] || []).slice().sort((a, b) => a.l - b.l || a.k.length - b.k.length);
  }
  // Kreski są w osobnych plikach na poziom (kvg/n5.json…), wczytywane dopiero przy otwarciu karty.
  const KJ_STROKES = {};
  function kjPaths(o) {
    const f = o.lv ? 'n' + o.lv : 'x';
    KJ_STROKES[f] ||= fetch(`kvg/${f}.json`).then(r => { if (!r.ok) throw 0; return r.json(); }).catch(e => { delete KJ_STROKES[f]; throw e; });
    return KJ_STROKES[f].then(m => m[o.k] || []);
  }
  function kjSvg(ps, upto, cls = '') {   // upto: ile kresek narysować (reszta blado); null = wszystkie
    const n = upto ?? ps.length;
    return `<svg class="kjsvg ${cls}" viewBox="0 0 109 109" aria-hidden="true">${ps.map((d, i) => `<path d="${d}" class="${i < n ? (upto != null && i === n - 1 ? 'cur' : 'ink') : 'ghost'}"/>`).join('')}</svg>`;
  }
  function kjAnimate(svg) {
    if (!svg) return;
    const ps = [...svg.querySelectorAll('path')];
    svg.getAnimations?.({ subtree: true }).forEach(a => a.cancel());
    ps.forEach(p => p.setAttribute('class', 'ink'));
    if (REDUCE.matches) return;
    let t = 150;
    ps.forEach(p => {
      const L = p.getTotalLength(), d = Math.max(260, L * 9);
      p.style.strokeDasharray = L;
      p.animate([{ strokeDashoffset: L }, { strokeDashoffset: 0 }], { duration: d, delay: t, easing: 'ease-in-out', fill: 'backwards' });
      t += d + 120;
    });
  }
  let kjList = [];   // kolejność aktualnie widocznych znaków (do strzałek w karcie)
  function kjCard(k, fromEl) {
    let o = KJ_BY[k]; if (!o) return;
    const body = () => {
      const ws = kjWords(o.k), lv = kjLevel(o.k), s = kjSt(o.k), les = KJ_LES[o.k];
      const ex = ws.map(w => [w, sentenceOf(w)]).find(([, x]) => x);
      const hl = t => esc(t).split(o.k).join(`<b>${o.k}</b>`);
      return `<div class="row zbar"><span class="kjbadge">${lvName(o.lv)}</span>${les ? `<span class="kjbadge">Lekcja ${les}</span>` : ''}${o.g ? `<span class="kjgrp">${esc(KJ_GNAME[o.g] || '')}</span>` : ''}<span class="sp"></span>
          <button class="btn ghost" data-kjnav="-1" aria-label="Poprzedni znak">‹</button><button class="btn ghost" data-kjnav="1" aria-label="Następny znak">›</button>
          <button class="btn" id="kjx" aria-label="Zamknij">✕</button></div>
        <div class="kjtop">
          <div class="kjanim"><div class="kjbig"><span class="kjph jp">${o.k}</span></div>
            <button class="btn" id="kjplay" disabled>▶ Kolejność kresek</button><div class="muted small">${kreski(o.s)}</div></div>
          <div class="kjinfo">
            <div class="kjmean">${esc(cap(o.m))}</div>
            <div class="kjread"><span class="kjlab">on</span>${kjReads(o, 'on')}</div>
            <div class="kjread"><span class="kjlab">kun</span>${kjReads(o, 'kun')}</div>
            <div class="kjleg small"><span><i class="t0"></i>w Twoich słówkach</span><span><i class="t1"></i>podstawowe</span><span><i class="t2"></i>na później</span></div>
            <div class="muted small">on — czytanie chińskie (katakaną), zwykle w słowach z kilku kanji · kun — japońskie (hiraganą), zwykle gdy znak stoi sam; <span class="okuri">szare</span> to końcówka pisana hiraganą.</div>
            <div class="seg kjlv">${Object.entries(KJ_LV).map(([v, l]) => `<button data-kjlv="${v}" class="${lv === v ? 'on' : ''}">${l}</button>`).join('')}</div>
            ${s.seen ? `<div class="muted small">W quizie: ${s.ok || 0} dobrze, ${s.miss || 0} źle.</div>` : ''}
          </div></div>
        <div class="kjsteps"></div>
        <h3 class="kjh">Słówka z Twoich lekcji ${ws.length ? `<span class="muted small">(${ws.length > 24 ? 'pierwsze 24 z ' : ''}${ws.length})</span>` : ''}</h3>
        ${ws.length ? `<div class="kjwords">${ws.slice(0, 24).map(w => `<button class="kjw" data-say="${esc(w.h)}"><span class="jp kjwk">${hl(w.k)}</span><span class="jp muted">${esc(w.h)}</span><span class="kjwp">${esc(w.p)}</span><span class="kjtag">${lshort(w.l)}</span></button>`).join('')}</div>`
          : '<div class="muted small">Tego znaku nie ma w słówkach z lekcji 1–16.</div>'}
        ${ex ? `<div class="example"><div class="jp">${furi(ex[1][0])} <button class="btn ghost" data-say="${esc(plainJp(furi(ex[1][0])))}" aria-label="Posłuchaj">🔊</button></div><div class="muted">${esc(ex[1][1])}</div></div>` : ''}`;
    };
    const z = zoomOpen(() => fromEl && document.body.contains(fromEl) ? fromEl : document.querySelector(`.ktile[data-k="${o.k}"]`), body(), 'kjzoom', () => { document.removeEventListener('keydown', keys); if (route() === 'kanji') redrawTiles(); });
    const box = z.box;
    const wire = () => {
      const cur = o;
      kjPaths(o).then(ps => {
        if (cur !== o || !ps.length) return;
        $('.kjbig', box).innerHTML = kjSvg(ps);
        $('.kjsteps', box).innerHTML = ps.map((_, i) => `<div class="kjstep">${kjSvg(ps, i + 1)}<span>${i + 1}</span></div>`).join('');
        const play = $('#kjplay', box); play.disabled = false; play.onclick = () => kjAnimate($('.kjbig svg', box));
        kjAnimate($('.kjbig svg', box));
      }).catch(() => { if (cur === o) $('.kjsteps', box).innerHTML = '<div class="muted small">Kolejność kresek wczyta się, gdy będzie internet.</div>'; });
      $('#kjx', box).onclick = z.close;
      box.querySelectorAll('[data-say]').forEach(b => b.onclick = () => speak(b.dataset.say));
      box.querySelectorAll('[data-more]').forEach(b => b.onclick = () => { b.nextElementSibling.hidden = false; b.remove(); });
      box.querySelectorAll('[data-kjlv]').forEach(b => b.onclick = () => {
        const v = b.dataset.kjlv, s = (state.kanji ||= {})[o.k] ||= {};
        if (v === 'new') { s.seen = 0; s.n = 0; } else { s.seen ||= 1; s.n = v === 'known' ? 3 : 0; } s.last = Date.now();
        save(); box.querySelectorAll('[data-kjlv]').forEach(x => x.classList.toggle('on', x === b));
      });
      box.querySelectorAll('[data-kjnav]').forEach(b => b.onclick = () => go(+b.dataset.kjnav));
    };
    const go = d => {
      const list = kjList.length ? kjList : KJ_ALL.map(x => x.k), i = list.indexOf(o.k);
      o = KJ_BY[list[(i + d + list.length) % list.length]]; fromEl = null;
      box.innerHTML = body(); wire(); box.scrollTop = 0;
    };
    const keys = e => { if (e.target.tagName === 'INPUT') return; if (e.key === 'ArrowRight') go(1); if (e.key === 'ArrowLeft') go(-1); };
    document.addEventListener('keydown', keys);
    wire();
  }
  let kjSet = { name: '', list: [] };   // zestaw, którego dotyczy pasek postępu
  function redrawTiles() { document.querySelectorAll('.ktile[data-k]').forEach(t => { t.dataset.lv = kjLevel(t.dataset.k); }); kjSummary(); }
  function kjSummary() {
    const el = document.getElementById('kjsum'); if (!el) return;
    const all = kjSet.list, c = { new: 0, learn: 0, known: 0 }; all.forEach(o => c[kjLevel(o.k)]++);
    const pc = x => all.length ? x / all.length * 100 : 0;
    el.innerHTML = `<div class="kjbar"><i style="width:${pc(c.known)}%" class="k"></i><i style="width:${pc(c.learn)}%" class="l"></i></div>
      <div class="muted small"><b>${esc(kjSet.name)}</b>: <span class="kjdot" data-lv="known"></span> znam ${c.known} · <span class="kjdot" data-lv="learn"></span> uczę się ${c.learn} · <span class="kjdot" data-lv="new"></span> nowe ${c.new} — razem ${all.length}</div>`;
  }

  function kanjiTab() {
    const S = state.settings, tab = ['les', 'jlpt', 'quiz'].includes(S.kjView) ? S.kjView : 'les';
    view.innerHTML = `<div class="stack"><div class="card stack">
        <div class="row"><div><h2 style="margin:0"><span class="jp hkanji">漢字</span> Kanji</h2>
          <div class="muted small">Znaki z Twoich lekcji i wszystkie poziomy JLPT. Kliknij znak: zobaczysz kolejność kresek, czytania i słówka z lekcji.</div></div></div>
        <div class="seg" id="kjtab">${[['les', '📚 Z lekcji'], ['jlpt', '🎌 JLPT'], ['quiz', '✎ Quiz']].map(([v, l]) => `<button data-t="${v}" class="${tab === v ? 'on' : ''}">${l}</button>`).join('')}</div>
        <div id="kjsum"></div>
      </div><div id="kjbody" class="stack"></div>
      <div class="muted small" style="text-align:center">Kształty i kolejność kresek: <a href="https://kanjivg.tagaini.net" target="_blank" rel="noopener">KanjiVG</a> © Ulrich Apel (CC BY-SA 3.0). Czytania i poziomy: kanji-data (MIT), na podstawie KANJIDIC.</div></div>`;
    view.querySelectorAll('#kjtab button').forEach(b => b.onclick = () => { S.kjView = b.dataset.t; save(); kanjiTab(); });
    (tab === 'quiz' ? kjQuiz : kjLibrary)($('#kjbody'), tab);
  }
  const tilesHtml = list => `<div class="kgrid">${list.map(o => `<button class="ktile" data-k="${o.k}" data-lv="${kjLevel(o.k)}" title="${esc(o.m)}"><span class="kc jp">${o.k}</span><span class="km">${esc(o.m.split(/[;,(]/)[0].trim())}</span></button>`).join('')}</div>`;
  function kjLibrary(root, tab) {
    const S = state.settings, f = S.kjFilter || 'all';
    const sel = tab === 'les' ? (S.kjLes === 'all' || KJ_LESSONS.includes(S.kjLes) ? S.kjLes : KJ_LESSONS[0]) : (KJ_LVS.includes(S.kjLv) ? S.kjLv : 5);
    const chips = tab === 'les'
      ? KJ_LESSONS.map(l => `<span class="chip ${sel === l ? 'on' : ''}" data-s="${l}">L${l} <small>${KJ_SRC.lessons[l].length}</small></span>`).join('') + `<span class="chip ${sel === 'all' ? 'on' : ''}" data-s="all">Cała biblioteka <small>${Object.keys(KJ_LES).length}</small></span>`
      : KJ_LVS.map(n => `<span class="chip ${sel === n ? 'on' : ''}" data-s="${n}">N${n} <small>${kjOfLevel(n).length}</small></span>`).join('');
    root.innerHTML = `<div class="card stack">
        <div class="chips kjsel" id="kjs">${chips}</div>
        ${tab === 'jlpt' ? '<div class="muted small">N5 — najłatwiejsze, N1 — najtrudniejsze. W N4–N1 znaki są ułożone od najczęściej używanych.</div>' : '<div class="muted small">Przy każdej lekcji są kanji, które pojawiają się w jej słówkach po raz pierwszy (od najczęstszych w lekcji).</div>'}
        <input class="txt" id="kjq" type="search" placeholder="Szukaj we wszystkich: woda, みず, mizu albo 水" autocomplete="off">
        <div class="seg" id="kjf">${[['all', 'Wszystkie'], ['new', 'Nowe'], ['learn', 'Uczę się'], ['known', 'Znam']].map(([v, l]) => `<button data-f="${v}" class="${f === v ? 'on' : ''}">${l}</button>`).join('')}</div>
      </div><div id="kjgrid" class="stack"></div>`;
    // bloki do pokazania: [tytuł, lista]
    const blocks = tab === 'les'
      ? (sel === 'all' ? KJ_LESSONS.map(l => [`Lekcja ${l}`, kjOfLesson(l)]) : [[`Lekcja ${sel}`, kjOfLesson(sel)]])
      : (sel === 5 ? KJ_SRC.groups.map(([id, n]) => [n, kjOfLevel(5).filter(o => o.g === id)]) : [[`N${sel}`, kjOfLevel(sel)]]);
    const setName = tab === 'les' ? (sel === 'all' ? 'Cała biblioteka z lekcji' : `Lekcja ${sel}`) : `N${sel}`;
    kjSet = { name: setName, list: blocks.flatMap(b => b[1]) }; kjSummary();
    const draw = () => {
      const raw = $('#kjq', root).value.trim().toLowerCase().normalize('NFC'), q = fold(raw), qh = toHira(raw);
      const ok = o => f === 'all' || kjLevel(o.k) === f;
      let shown;
      if (raw) {
        if (!KJ_ROMA && /^[a-z]+$/.test(q) && window.Kana) { KJ_ROMA = {}; for (const o of KJ_ALL) KJ_ROMA[o.k] = [...o.on, ...o.kun].map(r => Kana.toRomaji(toHira(kunPlain(r)))); }
        const wre = new RegExp('(^|[^a-z])' + q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
        const inWord = /[\u4e00-\u9fff々]/.test(raw) ? new Set(raw) : null;
        const hit = o => o.k === raw || inWord?.has(o.k) || wre.test(fold(o.m)) || [...o.on, ...o.kun].some(r => toHira(kunPlain(r)).startsWith(qh)) || (/^[a-z]+$/.test(q) && KJ_ROMA && KJ_ROMA[o.k].some(r => r.startsWith(q)));
        const res = KJ_ALL.filter(o => ok(o) && hit(o));
        const rank = o => o.k === raw || inWord?.has(o.k) ? 0 : wre.test(fold(o.m)) ? 1 : 2;
        res.sort((a, b) => rank(a) - rank(b) || (b.lv || 0) - (a.lv || 0));
        shown = [[`Wyniki (${res.length}${res.length > 200 ? ', pokazuję 200' : ''})`, res.slice(0, 200)]];
      } else shown = blocks.map(([t, l]) => [t, l.filter(ok)]).filter(([, l]) => l.length);
      kjList = shown.flatMap(b => b[1].map(o => o.k));
      $('#kjgrid', root).innerHTML = shown.length && kjList.length ? shown.map(([t, l]) => `<div class="card kjblock"><h3 class="kjh" style="margin-top:0">${esc(t)} <span class="muted small">${l.length}</span></h3>${tilesHtml(l)}</div>`).join('')
        : '<div class="card muted">Nic tu nie ma dla tego filtra.</div>';
      root.querySelectorAll('.ktile').forEach(t => t.onclick = () => kjCard(t.dataset.k, t));
    };
    let deb; $('#kjq', root).oninput = () => { clearTimeout(deb); deb = setTimeout(draw, 120); };
    root.querySelectorAll('#kjs .chip').forEach(c => c.onclick = () => { const v = c.dataset.s === 'all' ? 'all' : +c.dataset.s; if (tab === 'les') S.kjLes = v; else S.kjLv = v; save(); kjLibrary(root, tab); });
    root.querySelectorAll('#kjf button').forEach(b => b.onclick = () => { S.kjFilter = b.dataset.f; save(); kjLibrary(root, tab); });
    draw();
  }

  let kjQ = null;   // stan quizu w tej sesji: { ok, all, streak, best, again: [], prev }
  function kjQuiz(root) {
    const S = state.settings, mode = S.kjMode || 'm', src = S.kjQSrc === 'jlpt' ? 'jlpt' : 'les';
    const les = new Set((S.kjQLes || KJ_LESSONS).filter(l => KJ_LESSONS.includes(l))), lvs = new Set((S.kjQLv || [5]).filter(n => KJ_LVS.includes(n)));
    if (!les.size) KJ_LESSONS.forEach(l => les.add(l)); if (!lvs.size) lvs.add(5);
    kjQ ||= { ok: 0, all: 0, streak: 0, best: 0, again: [], prev: null };
    const pool = (src === 'les' ? KJ_ALL.filter(o => les.has(KJ_LES[o.k])) : KJ_ALL.filter(o => lvs.has(o.lv))).filter(o => mode !== 'r' || o.on.length || o.kun.length);
    kjSet = { name: src === 'les' ? (les.size === KJ_LESSONS.length ? 'Wszystkie lekcje' : 'Lekcje ' + [...les].sort((a, b) => a - b).join(', ')) : [...lvs].sort((a, b) => b - a).map(n => 'N' + n).join(', '), list: pool }; kjSummary();
    root.innerHTML = `<div class="card stack">
        <div class="row" style="flex-wrap:wrap;gap:8px"><div class="seg" id="kjqs"><button data-s="les" class="${src === 'les' ? 'on' : ''}">Z lekcji</button><button data-s="jlpt" class="${src === 'jlpt' ? 'on' : ''}">JLPT</button></div>
          <div class="seg" id="kjm">${[['m', '漢 → znaczenie'], ['r', '漢 → czytanie'], ['k', 'znaczenie → 漢']].map(([v, l]) => `<button data-m="${v}" class="${mode === v ? 'on' : ''}">${l}</button>`).join('')}</div></div>
        <div class="chips kjsel" id="kjqg">${src === 'les'
          ? KJ_LESSONS.map(l => `<span class="chip ${les.has(l) ? 'on' : ''}" data-v="${l}">L${l}</span>`).join('') + '<span class="chip ghostchip" data-v="all">wszystkie</span>'
          : KJ_LVS.map(n => `<span class="chip ${lvs.has(n) ? 'on' : ''}" data-v="${n}">N${n}</span>`).join('')}</div>
        <div class="muted small" id="kjst"></div></div>
      <div class="card odm kjqcard" id="kjqc"></div>`;
    root.querySelectorAll('#kjqs button').forEach(b => b.onclick = () => { S.kjQSrc = b.dataset.s; save(); kjQuiz(root); });
    root.querySelectorAll('#kjm button').forEach(b => b.onclick = () => { S.kjMode = b.dataset.m; save(); kjQuiz(root); });
    root.querySelectorAll('#kjqg .chip').forEach(c => c.onclick = () => {
      const set = src === 'les' ? les : lvs;
      if (c.dataset.v === 'all') KJ_LESSONS.forEach(l => set.add(l));
      else { const v = +c.dataset.v; set.has(v) ? set.delete(v) : set.add(v); if (!set.size) { set.add(v); return toast('Zostaw co najmniej jedną'); } }
      if (src === 'les') S.kjQLes = [...set]; else S.kjQLv = [...set];
      save(); kjQuiz(root);
    });
    const stat = () => { $('#kjst', root).textContent = kjQ.all ? `Dobrze ${kjQ.ok} z ${kjQ.all} · seria ${kjQ.streak} (najlepsza ${kjQ.best}) · w puli ${pool.length} znaków` : `W puli ${pool.length} znaków. Odpowiadaj myszką albo klawiszami 1–4. Znaki, z którymi masz kłopot, wracają częściej.`; };
    stat();
    const poolSet = new Set(pool.map(o => o.k)); kjList = pool.map(o => o.k);
    const pick = () => {
      const due = kjQ.again.find(a => a.at <= kjQ.all && poolSet.has(a.k));
      if (due) { kjQ.again.splice(kjQ.again.indexOf(due), 1); return KJ_BY[due.k]; }
      const w = o => { const s = kjSt(o.k), lv = kjLevel(o.k); return (lv === 'known' ? 1 : lv === 'learn' ? 4 : 3) + Math.min(4, s.miss || 0); };
      const cand = pool.length > 1 ? pool.filter(o => o.k !== kjQ.prev) : pool; let r = Math.random() * cand.reduce((a, o) => a + w(o), 0);
      for (const o of cand) { r -= w(o); if (r <= 0) return o; } return cand[0];
    };
    const same = (a, b) => src === 'les' ? KJ_LES[a.k] === KJ_LES[b.k] : (a.lv === b.lv && (a.lv !== 5 || a.g === b.g));
    const ask = () => {
      const o = pick(); if (!o) { $('#kjqc', root).innerHTML = '<div class="muted">Brak znaków w wybranym zakresie — zaznacz inne lekcje albo poziomy.</div>'; return; } kjQ.prev = o.k;
      const label = x => mode === 'm' ? cap(x.m) : mode === 'r' ? kjMain(x) : x.k;
      const near = shuffle(pool.filter(x => x.k !== o.k && same(x, o))), far = shuffle(pool.filter(x => x.k !== o.k && !same(x, o)));
      const more = pool.length < 8 ? shuffle(KJ_ALL.filter(x => x.lv === (o.lv || 5) && x.k !== o.k)) : [];
      const opts = [o]; for (const x of [...near.slice(0, mode === 'r' ? 1 : 2), ...far, ...near, ...more]) { if (opts.length >= 4) break; if (label(x) && !opts.some(y => label(y) === label(x) || (mode !== 'r' && cap(y.m) === cap(x.m)))) opts.push(x); }
      shuffle(opts);
      const box = $('#kjqc', root);
      box.innerHTML = `<div class="muted small">${mode === 'm' ? 'Co znaczy ten znak?' : mode === 'r' ? 'Jak czyta się ten znak? (on・kun)' : 'Który znak to…'}</div>
        ${mode === 'k' ? `<div class="kjqmean">${esc(cap(o.m))}</div>` : `<div class="kjqk jp">${o.k}</div>`}
        <div class="grid pchoices kjch ${mode === 'k' ? 'big' : ''}">${opts.map((x, i) => `<button class="btn ${mode === 'm' ? '' : 'jp'}" data-i="${i}"><small>${i + 1}</small> ${esc(label(x))}</button>`).join('')}</div>
        <div id="kjfb"></div>`;
      box.querySelectorAll('.kjch .btn').forEach(b => b.onclick = () => {
        if (box.dataset.done) return; box.dataset.done = 1;
        const x = opts[+b.dataset.i], good = x === o, s = (state.kanji ||= {})[o.k] ||= {};
        s.seen = (s.seen || 0) + 1; s.last = Date.now();
        if (good) { s.ok = (s.ok || 0) + 1; s.n = (s.n || 0) + 1; kjQ.ok++; kjQ.streak++; kjQ.best = Math.max(kjQ.best, kjQ.streak); }
        else { s.miss = (s.miss || 0) + 1; s.n = 0; kjQ.streak = 0; kjQ.again.push({ k: o.k, at: kjQ.all + 3 }); }
        kjQ.all++; save(); chime(good); stat(); kjSummary();
        box.querySelectorAll('.kjch .btn').forEach((y, i) => { if (opts[i] === o) y.classList.add('good'); else if (y === b) y.classList.add('badc'); y.disabled = true; });
        $('#kjfb', box).innerHTML = `<div class="kjfb ${good ? 'ok' : 'bad'}"><button class="kjfbk jp" title="Otwórz kartę znaku">${o.k}</button>
          <div><b>${esc(cap(o.m))}</b><div class="jp kjfbr">${o.on.map((r, i) => `<span class="t${o.onT[i]}">${esc(r)}</span>`).join('、')}${o.on.length && o.kun.length ? ' ・ ' : ''}${o.kun.map((r, i) => `<span class="t${o.kunT[i]}">${kunHtml(r)}</span>`).join('、')}</div></div>
          <span class="sp"></span><button class="btn pri" id="kjnext">Dalej ⏎</button></div>`;
        $('.kjfbk', box).onclick = e => kjCard(o.k, e.currentTarget);
        $('#kjnext', box).onclick = () => { delete box.dataset.done; ask(); };
        if (good) speak(kjSay(o));
      });
    };
    ask();
  }
  document.addEventListener('keydown', e => {
    if (route() !== 'kanji' || e.target.tagName === 'INPUT' || document.querySelector('.kjzoom')) return;
    const n = parseInt(e.key, 10);
    if (n >= 1 && n <= 4) document.querySelectorAll('.kjch .btn')[n - 1]?.click();
    if (e.key === 'Enter' && e.target.tagName !== 'BUTTON') document.getElementById('kjnext')?.click();
  });

  // ---------- Synchronizacja (GitHub Gist, szyfrowane hasłem) ----------
  const BUSY_ROUTES = new Set(['fiszki', 'quiz', 'testy', 'mini']);
  function applySynced(merged) {
    syncApplying = true;
    for (const k of Object.keys(merged)) state[k] = merged[k];
    save(); buildWords(); renderPins();
    syncApplying = false;
    if (!BUSY_ROUTES.has(route()) && !document.querySelector('.zbox, .qsticky') && !(route() === 'gramatyka' && document.querySelector('.odm-q, .pchoices'))) render();
    toast('🔄 Pobrano zmiany z drugiego urządzenia');
  }
  async function runSync(manual) {
    if (MINI_MODE || !window.KSync || !KSync.conf()) return;
    clearTimeout(syncTimer); syncTimer = null;
    try {
      await KSync.sync(() => state, applySynced);
      syncLast = { ok: true, msg: '' };
      if (manual) toast('✔ Zsynchronizowano');
    } catch (e) {
      syncLast = { ok: false, msg: KSync.errText(e) };
      if (manual || e.message !== 'offline') toast(syncLast.msg);
    }
    if (route() === 'ustawienia' && document.getElementById('syncst')) drawSyncCard();
  }
  function scheduleSync() {
    if (syncApplying || MINI_MODE || !window.KSync || !KSync.conf()) return;
    clearTimeout(syncTimer); syncTimer = setTimeout(() => runSync(false), 20000);
  }
  function drawSyncCard() {
    const box = document.getElementById('synccard'); if (!box) return;
    const c = KSync.conf();
    const when = t => t ? new Date(t).toLocaleString('pl-PL', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'jeszcze nie';
    if (c) {
      box.innerHTML = `<h3 style="margin:0">🔄 Synchronizacja telefon ↔ komputer</h3>
        <div id="syncst" class="syncst ${syncLast.ok === false ? 'bad' : 'ok'}">${syncLast.ok === false ? '⚠ ' + esc(syncLast.msg) : '✔ Połączono'} · ostatnia synchronizacja: ${when(c.at)}</div>
        <div class="muted small">Synchronizuje się samo: przy otwarciu aplikacji, chwilę po każdej zmianie i przy zamykaniu. Dane są szyfrowane Twoim hasłem jeszcze na urządzeniu — GitHub widzi tylko zaszyfrowany tekst. Motyw i podobne drobiazgi zostają osobno na każdym urządzeniu.</div>
        <div class="row" style="flex-wrap:wrap"><button class="btn pri" id="snow">Synchronizuj teraz</button><span class="sp"></span>
          <button class="btn ghost" id="soff">Odłącz to urządzenie</button><button class="btn ghost sdanger" id="sdelr">Usuń kopię z GitHuba</button></div>`;
      $('#snow', box).onclick = async e => { e.target.disabled = true; e.target.textContent = 'Synchronizuję…'; await runSync(true); };
      $('#soff', box).onclick = async () => { if (!confirm('Odłączyć to urządzenie? Dane na nim zostaną, przestaną się tylko synchronizować. Token i klucz zostaną usunięte z tego urządzenia.')) return; await KSync.disconnect(); syncLast = { ok: null, msg: '' }; drawSyncCard(); toast('Odłączono'); };
      $('#sdelr', box).onclick = async () => {
        if (!confirm('Usunąć zaszyfrowaną kopię z GitHuba? Dane na urządzeniach zostaną, ale synchronizacja przestanie działać na wszystkich urządzeniach, dopóki nie połączysz ich od nowa.')) return;
        try { await KSync.deleteRemote(); syncLast = { ok: null, msg: '' }; toast('Usunięto kopię z GitHuba'); } catch (e) { toast(KSync.errText(e)); }
        drawSyncCard();
      };
      return;
    }
    box.innerHTML = `<h3 style="margin:0">🔄 Synchronizacja telefon ↔ komputer</h3>
      <div class="muted small">Postępy, notatki, karteczki i grupy będą takie same na wszystkich Twoich urządzeniach. Potrzebne jest konto GitHub (bez niego aplikacja działa normalnie, tylko lokalnie).</div>
      <ul class="syncsafe small">
        <li>🔒 Dane szyfruje <b>Twoje hasło</b> (AES-256) jeszcze na urządzeniu. GitHub dostaje tylko zaszyfrowany tekst, w <b>prywatnym</b> Giście na Twoim koncie.</li>
        <li>🔑 Hasło nie jest nigdzie zapisane. Urządzenie trzyma tylko klucz, którego nie da się z niego wyciągnąć jako tekstu.</li>
        <li>⚠ Hasła <b>nie da się odzyskać</b> — bez niego nie odczytasz kopii (dane na urządzeniach zostaną).</li>
      </ul>
      <ol class="syncsteps">
        <li>Otwórz <a href="https://github.com/settings/tokens/new?scopes=gist&description=Kitoru" target="_blank" rel="noopener">stronę tworzenia tokenu na GitHubie</a> i zaloguj się.</li>
        <li>Sprawdź, że zaznaczone jest <b>tylko „gist”</b> (nic więcej nie jest potrzebne). W „Expiration” wybierz np. 90 dni albo rok.</li>
        <li>Kliknij <b>„Generate token”</b>, skopiuj go (zaczyna się od <code>ghp_</code>) i wklej tutaj:</li>
      </ol>
      <div class="row"><input class="txt sp" id="stok" type="password" autocomplete="off" spellcheck="false" placeholder="ghp_…"><button class="btn pri" id="sgo">Dalej</button></div>
      <div id="sstep2"></div>`;
    $('#sgo', box).onclick = async () => {
      const token = $('#stok', box).value.trim(); if (!token) return;
      const b = $('#sgo', box); b.disabled = true; b.textContent = 'Sprawdzam…';
      let info;
      try { info = await KSync.probe(token); } catch (e) { toast(KSync.errText(e)); b.disabled = false; b.textContent = 'Dalej'; return; }
      b.textContent = '✔';
      const existing = !!info.id;
      $('#sstep2', box).innerHTML = `${info.extra.length ? `<div class="syncwarn">⚠ Ten token ma więcej uprawnień niż potrzeba (${esc(info.extra.join(', '))}). Dla bezpieczeństwa lepiej utworzyć nowy, tylko z „gist”.</div>` : ''}
        <div class="stack" style="margin-top:10px">
        ${existing ? `<b>Na GitHubie jest już kopia z innego urządzenia.</b><div class="muted small">Wpisz hasło, którym ją zabezpieczyłeś. Dane z tego urządzenia połączą się z nią (nic nie zginie).</div>
            <input class="txt" id="spw" type="password" autocomplete="current-password" placeholder="Hasło do synchronizacji">`
        : `<b>Ustal hasło do szyfrowania</b><div class="muted small">Co najmniej 10 znaków — najlepiej kilka słów, np. „sakura-ramen-poniedziałek”. Użyjesz go raz na każdym urządzeniu.</div>
            <input class="txt" id="spw" type="password" autocomplete="new-password" placeholder="Hasło"><input class="txt" id="spw2" type="password" autocomplete="new-password" placeholder="Powtórz hasło">`}
        <div class="row"><span class="sp"></span><button class="btn pri" id="sconn">Połącz i zsynchronizuj</button></div></div>`;
      $('#sconn', box).onclick = async () => {
        const pw = $('#spw', box).value;
        if (!existing) {
          if (pw.length < 10) return toast('Hasło musi mieć co najmniej 10 znaków');
          if (pw !== $('#spw2', box).value) return toast('Hasła się różnią');
        } else if (!pw) return;
        const cb = $('#sconn', box); cb.disabled = true; cb.textContent = 'Szyfruję i wysyłam… (kilka sekund)';
        try {
          await KSync.connect(token, pw, () => state, applySynced);
          syncLast = { ok: true, msg: '' }; toast('✔ Synchronizacja włączona'); drawSyncCard();
        } catch (e) { toast(KSync.errText(e)); cb.disabled = false; cb.textContent = 'Połącz i zsynchronizuj'; }
      };
      $('#spw', box).focus();
    };
  }
  // ---------- start ----------
  if (MINI_MODE) {
    document.title = 'Słówko';
    document.body.className = 'mini-body';
    document.body.innerHTML = '<div id="mini"></div>';
    miniStart(); miniRender();
  } else {
    $('nav.tabs').innerHTML = ROUTES.map(([r, i, l]) => `<a href="#${r}" data-r="${r}"><span class="i">${i}</span>${l}</a>`).join('');
    $('nav.hicons').innerHTML = HICONS.map(([r, i, l]) => `<a href="#${r}" data-r="${r}" title="${l}" aria-label="${l}"><span class="i">${i}</span><span class="hl">${l}</span></a>`).join('') + '<button class="themebtn" id="themeBtn"></button>';
    $('#themeBtn').onclick = () => { state.settings.theme = themeNow() === 'dark' ? 'light' : 'dark'; save(); applyTheme(); if (route() === 'ustawienia') render(); };
    document.body.insertAdjacentHTML('afterbegin', BGDECO);
    document.body.insertAdjacentHTML('beforeend', '<button class="fab" id="fab" title="Szybka karteczka" aria-label="Szybka karteczka">📝</button>');
    $('#fab').onclick = quickSticky;
    applyTheme(); renderPins();
    window.addEventListener('hashchange', () => { if (route() !== 'fiszki') { } render(); });
    render();
    // Synchronizacja: przy otwarciu, po powrocie do aplikacji (jeśli minęła minuta) i przy chowaniu/zamykaniu, gdy są zmiany.
    if (window.KSync && KSync.conf()) setTimeout(() => runSync(false), 1500);
    document.addEventListener('visibilitychange', () => {
      if (!window.KSync || !KSync.conf()) return;
      if (document.visibilityState === 'hidden') { if (syncTimer) runSync(false); }
      else if (Date.now() - (KSync.conf().at || 0) > 60000) runSync(false);
    });
  }
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').catch(() => { });
    navigator.serviceWorker.addEventListener('message', e => { if (e.data === 'open-mini' && !MINI_MODE) location.hash = 'mini'; });
  }
  if ('speechSynthesis' in window) speechSynthesis.getVoices();
  window.__nihongo = { state: () => state, Kana: window.Kana, items, grade };
})();
