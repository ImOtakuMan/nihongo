// Nihongo — fiszki, quiz, mini okno i statystyki. Dane w localStorage.
(function () {
  'use strict';
  const KEY = 'nihongo-v1';
  const DAY = 86400000;
  const MINI_MODE = new URLSearchParams(location.search).has('mini');

  // ---------- dane ----------
  function hash(s) { let h = 2166136261; for (const c of s) { h ^= c.codePointAt(0); h = Math.imul(h, 16777619); } return (h >>> 0).toString(36); }
  let WORDS = [], BY_ID = {};
  function buildWords() {
    WORDS = window.VOCAB.map(([l, r, k, h, p]) => ({ id: hash(l + '|' + h + '|' + r), l, r, k, h, p }));
    for (const c of state.custom) WORDS.push({ ...c, l: 99, own: true });
    BY_ID = {}; for (const w of WORDS) BY_ID[w.id] = w;
  }
  const LESSONS = () => [...new Set(WORDS.map(w => w.l))].sort((a, b) => a - b);
  const lname = l => l === 99 ? 'Moje' : 'Lekcja ' + l;
  const lshort = l => l === 99 ? 'Moje' : 'L' + l;

  const DEFAULTS = { lessons: null, dir: 'mix', answer: 'type', newPerDay: 15, miniMinutes: 5, sound: true, notify: true, reading: true, miniAnswer: 'type' };
  function load() {
    let s; try { s = JSON.parse(localStorage.getItem(KEY)); } catch (e) { }
    s = s || {};
    return { v: 1, settings: { ...DEFAULTS, ...(s.settings || {}) }, cards: s.cards || {}, days: s.days || {}, custom: s.custom || [], parts: s.parts || {} };
  }
  let state = load();
  function save() { localStorage.setItem(KEY, JSON.stringify(state)); }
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
  function speak(text) {
    if (!('speechSynthesis' in window)) return toast('Ta przeglądarka nie umie czytać na głos');
    const u = new SpeechSynthesisUtterance(cleanJp(text)); u.lang = 'ja-JP'; u.rate = 0.9;
    const v = speechSynthesis.getVoices().find(v => v.lang && v.lang.startsWith('ja'));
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
      <div class="meta"><span>${esc(lshort(w.l))} · ${jpQ ? 'JP → PL' : 'PL → JP'}${opts.tag ? ' · ' + opts.tag : ''}</span><span>${jpQ ? speakBtn : ''}${opts.right || ''}</span></div>
      ${q}<div class="zone"></div></div>`;
    const zone = $('.zone', root);
    root.querySelector('[data-a=speak]')?.addEventListener('click', () => speak(w.h));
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

  // ---------- widoki ----------
  const ROUTES = [
    ['home', '家', 'Start'], ['fiszki', '札', 'Fiszki'], ['quiz', '試', 'Quiz'], ['mini', '窓', 'Mini okno'],
    ['slowka', '語', 'Słówka'], ['gramatyka', '文', 'Gramatyka'], ['staty', '績', 'Postępy'], ['ustawienia', '設', 'Ustawienia']
  ];
  const route = () => (location.hash.slice(1) || 'home').split('?')[0];
  let view;
  function render() {
    if (MINI_MODE) return;
    const r = route();
    document.querySelectorAll('nav.tabs a').forEach(a => a.classList.toggle('on', a.dataset.r === r));
    view = $('#view');
    ({ home, fiszki, quiz, mini: miniTab, slowka, gramatyka, staty, ustawienia }[r] || home)();
    window.scrollTo(0, 0);
  }
  function streak() {
    let n = 0, t = Date.now();
    if (!(state.days[today(t)]?.rev)) t -= DAY;
    while (state.days[today(t)]?.rev) { n++; t -= DAY; }
    return n;
  }

  function home() {
    const c = counts(), ds = dayStat();
    const acc = ds.rev ? Math.round(100 * ds.ok / ds.rev) : null;
    view.innerHTML = `<div class="stack">
      <div class="card"><div class="row"><div><h2 style="margin:0">こんにちは!</h2>
        <div class="muted">${c.due + c.newToday ? `Na dziś: <b>${c.due}</b> do powtórki i <b>${c.newToday}</b> nowych` : 'Na dziś wszystko zrobione 🎉'}</div></div>
        <div class="sp"></div><a class="btn pri big" href="#fiszki">${c.due + c.newToday ? 'Zacznij naukę' : 'Ucz się dalej'}</a></div></div>
      <div class="grid g4">
        <div class="card stat accent"><div class="n">${streak()} 🔥</div><div class="l">dni z rzędu</div></div>
        <div class="card stat"><div class="n">${ds.rev}</div><div class="l">odpowiedzi dziś${acc !== null ? ` · ${acc}% dobrze` : ''}</div></div>
        <div class="card stat"><div class="n">${c.due}</div><div class="l">czeka na powtórkę</div></div>
        <div class="card stat"><div class="n">${c.all - c.fresh}<span class="muted small"> / ${c.all}</span></div><div class="l">kart poznanych</div></div>
      </div>
      ${(() => { const n = hardItems().length; return n ? `<div class="card row"><div><b>Trudne słówka: ${n}</b><div class="muted small">Te ostatnio sprawiały kłopot. Krótka seria pomoże je utrwalić.</div></div><span class="sp"></span><a class="btn" href="#fiszki" id="goHard">Utrwal trudne</a></div>` : ''; })()}
      <div class="grid g2">
        <a class="card" href="#quiz" style="text-decoration:none;color:inherit"><h3>Quiz</h3><div>Szybki test z wybranych lekcji, z wynikiem i listą błędów.</div></a>
        <a class="card" href="#mini" style="text-decoration:none;color:inherit"><h3>Mini okno</h3><div>Małe okienko na drugi ekran: co ${state.settings.miniMinutes} min nowe słówko i powiadomienie.</div></a>
      </div>
      <div class="muted small">Lekcje w nauce: ${state.settings.lessons.map(lshort).join(', ')} · kierunek: ${dirName(state.settings.dir)} · <a href="#ustawienia">zmień</a></div>
    </div>`;
  }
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
      </div>`;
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
        <div class="row" style="justify-content:center;margin-top:16px"><button class="btn pri" id="again">Wróć</button></div></div>`;
      $('#again').onclick = () => { session = null; fiszki(); };
      return;
    }
    const it = s.q[s.i];
    const isNew = !st(it);
    view.innerHTML = `<div class="stack"><div class="row"><div class="progress sp"><i style="width:${100 * s.i / s.q.length}%"></i></div>
      <span class="muted small">${s.i} / ${s.q.length}</span><button class="btn ghost" id="stop">Zakończ</button></div><div id="c"></div></div>`;
    $('#stop').onclick = () => { s.i = s.q.length; fiszki(); };
    cardView($('#c'), it, state.settings.answer, (g, ok) => {
      grade(it, g, !s.hard || isDue(it)); s.done++; if (ok) s.ok++; else s.wrong.push(it.id);
      if (g === 'again') s.q.splice(Math.min(s.q.length, s.i + 4), 0, it);
      s.i++; fiszki();
    }, { tag: isNew ? 'nowe' : s.hard || hardScore(st(it)) >= 3 ? 'trudne' : '', autoSpeak: false });
  }

  // --- Quiz ---
  let quizS = null;
  function quiz() {
    if (!quizS) {
      const sel = new Set(state.settings.quizLessons || state.settings.lessons);
      view.innerHTML = `<div class="card stack"><h2>Quiz</h2>
        <div class="muted">Losowe pytania z wybranych lekcji. Wynik nie zmienia planu powtórek, ale błędne słówka możesz dodać do powtórki.</div>
        <div><b>Lekcje</b><div class="chips" id="ls" style="margin-top:6px">${LESSONS().map(l => `<span class="chip ${sel.has(l) ? 'on' : ''}" data-l="${l}">${lshort(l)}</span>`).join('')}</div></div>
        <div class="row"><b>Pytań:</b> ${seg('n', String(state.settings.quizN || 20), [['10', '10'], ['20', '20'], ['40', '40'], ['all', 'Wszystkie']])}</div>
        <div class="row"><b>Kierunek:</b> ${seg('dir', state.settings.quizDir || 'mix', [['mix', 'Oba'], ['jp-pl', 'JP → PL'], ['pl-jp', 'PL → JP']])}</div>
        <div class="row"><b>Odpowiedzi:</b> ${seg('mode', state.settings.quizMode || 'choice', MODES)}</div>
        <div><button class="btn pri big" id="go">Rozpocznij quiz</button></div></div>`;
      view.querySelectorAll('#ls .chip').forEach(ch => ch.onclick = () => { ch.classList.toggle('on'); });
      bindSeg(view, 'n', v => { state.settings.quizN = v === 'all' ? 'all' : +v; save(); });
      bindSeg(view, 'dir', v => { state.settings.quizDir = v; save(); });
      bindSeg(view, 'mode', v => { state.settings.quizMode = v; save(); });
      $('#go').onclick = () => {
        const ls = [...view.querySelectorAll('#ls .chip.on')].map(c => +c.dataset.l);
        if (!ls.length) return toast('Wybierz co najmniej jedną lekcję');
        state.settings.quizLessons = ls; save();
        let pool = shuffle(items(ls, state.settings.quizDir || 'mix'));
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
        ${s.wrong.length ? `<h3>Błędy</h3><table class="words">${s.wrong.map(it => `<tr><td class="jp">${esc(it.w.k || it.w.h)}${it.w.k ? `<small>${esc(it.w.h)}</small>` : ''}</td><td>${esc(it.w.r)}</td><td>${esc(it.w.p)}</td></tr>`).join('')}</table>
        <button class="btn" id="add">Dodaj błędne do powtórki</button>` : '<div class="empty">Bez błędów! すごい!</div>'}
        <div class="row"><button class="btn pri" id="re">Nowy quiz</button><button class="btn" id="rew">Powtórz tylko błędy</button></div></div>`;
      $('#re').onclick = () => { quizS = null; quiz(); };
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
  function pickMiniItem() {
    const all = items(), now = Date.now();
    const due = all.filter(it => isDue(it, now)).sort((a, b) => st(a).due - st(b).due);
    if (due.length) return { it: due[0], kind: 'due' };
    if (newLeft() > 0) { const f = all.find(canStart); if (f) return { it: f, kind: 'new' }; }
    const hard = hardItems(30);
    if (hard.length && Math.random() < 0.6) return { it: hard[Math.floor(Math.random() * hard.length)], kind: 'hard' };
    const known = all.filter(it => st(it));
    if (!known.length) return all.length ? { it: all[0], kind: 'new' } : null;
    // najmniej pewne częściej
    known.sort((a, b) => (st(a).ivl - st(b).ivl) || (Math.random() - .5));
    return { it: known[Math.floor(Math.random() * Math.min(known.length, 30))], kind: 'extra' };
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
      root.innerHTML = `<div class="mini"><div class="bar"><span>${kind === 'new' ? 'nowe słówko' : kind === 'due' ? 'powtórka' : kind === 'hard' ? 'trudne — utrwalamy' : 'utrwalenie'}</span><span class="sp"></span><span>${mini.answered} dziś w okienku</span></div><div id="mc"></div></div>`;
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
    view.innerHTML = `<div class="stack"><div class="card stack"><h2>Mini okno — słówko co kilka minut</h2>
      <div class="muted">Otwórz małe okienko i przesuń je na drugi monitor. ${hasPip ? 'Okienko jest zawsze na wierzchu.' : ''} Co wybrany czas pojawi się w nim słówko do odpowiedzi, a Windows pokaże powiadomienie.</div>
      <div class="row"><b>Co ile:</b> <select class="txt" id="min" style="width:auto">${[1, 2, 3, 5, 10, 15, 20, 30, 45, 60].map(m => `<option value="${m}" ${m === S.miniMinutes ? 'selected' : ''}>${m} min</option>`).join('')}</select></div>
      <div class="row"><b>Jak odpowiadam:</b> ${seg('mode', S.miniAnswer, MODES)}</div>
      <div class="row"><button class="btn pri big" id="open">${mini.pip ? 'Okienko jest otwarte' : 'Otwórz mini okno'}</button>
        <button class="btn" id="here">${mini.timer && !mini.pip ? 'Zatrzymaj w tej karcie' : 'Uruchom w tej karcie'}</button></div>
      <div class="muted small">Powiadomienia: ${{ granted: 'włączone ✓', denied: 'zablokowane — włącz je w ustawieniach przeglądarki dla tej strony', default: 'jeszcze nie pozwolono (zapyta przy otwarciu)', unsupported: 'niedostępne w tej przeglądarce' }[perm]}</div>
      </div><div id="miniInline"></div></div>`;
    $('#min').onchange = e => { S.miniMinutes = +e.target.value; save(); };
    bindSeg(view, 'mode', v => { S.miniAnswer = v; save(); if (mini.current) miniRender(); });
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
    view.innerHTML = `<div class="stack"><div class="row">${seg('gt', tab, [['notes', 'Notatki z lekcji'], ['part', 'Ćwiczenia z partykuł']])}<span class="sp"></span>
      <label class="row small muted" style="gap:6px"><input type="checkbox" id="fu" ${S.furigana !== false ? 'checked' : ''}> furigana</label></div><div id="gv" class="${S.furigana === false ? 'nofuri' : ''}"></div></div>`;
    bindSeg(view, 'gt', v => { S.gramTab = v; save(); gramS = null; gramatyka(); });
    $('#fu').onchange = e => { S.furigana = e.target.checked; save(); $('#gv').classList.toggle('nofuri', !S.furigana); };
    (tab === 'notes' ? gramNotes : partEx)($('#gv'));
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
      <div class="gram">${items.filter(([t, h]) => !/^GRAMATYKA/.test(h)).map(([t, h]) => t === 'h' ? `<h4>${h}</h4>` : t === 'ex'
        ? `<div class="gex jp"><span>${h}</span><button class="icon-btn" data-say="${esc(plainJp(h).replace(/^[＊*･…\s]+|^[A-ZＡ-Ｚ]\s*[:：]\s*/g, ''))}" title="Posłuchaj">🔊</button></div>` : `<p>${h}</p>`).join('')}</div>
      <div class="muted small">Notatki z Twojego pliku GRAMATYKA do lekcji ${l}.</div></div>`;
    const go = x => { S.gramLesson = x; save(); gramNotes(root); window.scrollTo(0, 0); };
    $('#gl', root).onchange = e => go(+e.target.value);
    $('#gp', root).onclick = () => go(ls[ls.indexOf(l) - 1]);
    $('#gn', root).onclick = () => go(ls[ls.indexOf(l) + 1]);
    $('#gpart', root).onclick = () => { S.gramTab = 'part'; S.partLessons = [l]; save(); gramS = null; gramatyka(); };
    root.querySelectorAll('[data-say]').forEach(b => b.onclick = () => speak(b.dataset.say.split(/\s[-–]\s/)[0]));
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
  document.addEventListener('keydown', e => {
    if (route() !== 'gramatyka' || e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
    const n = parseInt(e.key, 10);
    if (n >= 1) document.querySelectorAll('.pchoices .btn')[n - 1]?.click();
  });

  // --- Słówka ---
  function slowka() {
    const f = state.settings.listLesson ?? 'all';
    view.innerHTML = `<div class="stack"><div class="card stack">
      <div class="row"><h2 style="margin:0">Słówka</h2><span class="sp"></span><button class="btn" id="add">+ Dodaj własne</button></div>
      <div class="row"><select class="txt" id="lf" style="width:auto"><option value="all">Wszystkie lekcje</option>${LESSONS().map(l => `<option value="${l}" ${String(l) === String(f) ? 'selected' : ''}>${lname(l)}</option>`).join('')}</select>
      <input class="txt sp" id="q" placeholder="Szukaj (polski, rōmaji, kana)…" style="min-width:160px"></div>
      <div id="form"></div>
      <div class="muted small"><span class="dot"></span> nowe &nbsp; <span class="dot l"></span> w nauce &nbsp; <span class="dot m"></span> opanowane &nbsp; <span class="dot b"></span> trudne</div>
      </div><div class="card" style="padding:6px 12px"><table class="words" id="tbl"></table></div></div>`;
    const draw = () => {
      const lf = $('#lf').value, q = $('#q').value.trim().toLowerCase();
      const qk = q ? Kana.key(q) : '';
      const rows = WORDS.filter(w => (lf === 'all' || String(w.l) === lf) && (!q || w.p.toLowerCase().includes(q) || w.h.includes(q) || (w.k || '').includes(q) || (qk && Kana.key(w.r).includes(qk))));
      $('#tbl').innerHTML = rows.slice(0, 400).map(w => {
        const a = state.cards[w.id + '>j'], b = state.cards[w.id + '>p'];
        const lv = [level(a), level(b)].includes('b') ? 'b' : (a || b) ? ([a, b].every(x => x && x.ivl >= 21) ? 'm' : 'l') : '';
        return `<tr><td><span class="dot ${lv}"></span></td><td class="jp">${esc(w.k || w.h)}${w.k ? `<small>${esc(w.h)}</small>` : ''}</td>
          <td><div>${esc(w.p)}</div><div class="muted small">${esc(w.r)} · ${lshort(w.l)}</div>${sentenceHtml(w, true)}</td>
          <td style="white-space:nowrap"><button class="icon-btn" data-s="${w.id}" title="Posłuchaj">🔊</button>${w.own ? `<button class="icon-btn" data-del="${w.id}" title="Usuń">🗑</button>` : ''}</td></tr>`;
      }).join('') || '<tr><td class="empty">Nic nie znaleziono</td></tr>';
      $('#tbl').querySelectorAll('[data-s]').forEach(b => b.onclick = () => speak(BY_ID[b.dataset.s].h));
      $('#tbl').querySelectorAll('[data-a=say-ex]').forEach(b => b.onclick = () => speak(b.dataset.t));
      $('#tbl').querySelectorAll('[data-del]').forEach(b => b.onclick = () => {
        if (!confirm('Usunąć to słówko?')) return;
        state.custom = state.custom.filter(c => c.id !== b.dataset.del); save(); buildWords(); draw();
      });
    };
    $('#lf').onchange = () => { state.settings.listLesson = $('#lf').value; save(); draw(); };
    $('#q').oninput = draw;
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
      <div class="muted small">Postęp jest zapisany na tym urządzeniu. Żeby przenieść go na telefon lub drugi komputer, zapisz plik i wczytaj go tam.</div>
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
    $('#rst').onclick = () => {
      if (!confirm('Na pewno wyzerować cały postęp? Tego nie da się cofnąć (chyba że masz kopię).')) return;
      state.cards = {}; state.days = {}; save(); toast('Postęp wyzerowany'); render();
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
    window.addEventListener('hashchange', () => { if (route() !== 'fiszki') { } render(); });
    render();
  }
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').catch(() => { });
    navigator.serviceWorker.addEventListener('message', e => { if (e.data === 'open-mini' && !MINI_MODE) location.hash = 'mini'; });
  }
  if ('speechSynthesis' in window) speechSynthesis.getVoices();
  window.__nihongo = { state: () => state, Kana: window.Kana, items, grade };
})();
