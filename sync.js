// Synchronizacja między urządzeniami przez prywatnego Gista na GitHubie, z szyfrowaniem po stronie urządzenia.
// - Klucz powstaje z hasła (PBKDF2-SHA256, 600 000 rund) i jest trzymany w IndexedDB jako klucz NIEEKSPORTOWALNY:
//   hasło nigdzie nie jest zapisane, a klucza nie da się z przeglądarki wyciągnąć jako tekstu.
// - Na GitHub trafia tylko szyfrogram AES-256-GCM (+ sól i IV, które nie są tajne). GitHub nie widzi treści.
// - Łączenie danych jest trójstronne (wspólna wersja z ostatniej synchronizacji + to urządzenie + kopia z chmury),
//   więc zmiany z obu urządzeń się zachowują, a usunięte rzeczy nie wracają.
(function () {
  const FILE = 'kitoru-sync.json';
  const DESC = 'Kitoru — synchronizacja (zaszyfrowane)';
  const ITER = 600000;
  const API = 'https://api.github.com';
  const CONF = 'kitoru-sync', BASE = 'kitoru-sync-base';
  // Co synchronizujemy: wszystko z postępów, poza ustawieniami, które dotyczą tylko tego urządzenia.
  const PARTS = ['settings', 'cards', 'days', 'custom', 'parts', 'tests', 'groups', 'notes', 'stickies', 'kanji'];
  const LOCAL_SETTINGS = new Set(['theme', 'gramTab', 'noteFilter', 'listGroup', 'legendSeen', 'odmMode', 'kjTab', 'kjGroup', 'kjFilter', 'kjMode', 'kjGroups', 'kjView', 'kjLes', 'kjLv', 'kjQSrc', 'kjQLes', 'kjQLv']);

  // ---------- pomocnicze ----------
  const enc = new TextEncoder(), dec = new TextDecoder();
  const b64 = buf => { let s = ''; const a = new Uint8Array(buf); for (let i = 0; i < a.length; i += 0x8000) s += String.fromCharCode.apply(null, a.subarray(i, i + 0x8000)); return btoa(s); };
  const unb64 = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));
  const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
  async function gz(bytes, back) {
    if (!('CompressionStream' in window)) return null;
    const cs = back ? new DecompressionStream('gzip') : new CompressionStream('gzip');
    return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(cs)).arrayBuffer());
  }

  // ---------- IndexedDB na klucz ----------
  function idb() {
    return new Promise((res, rej) => { const r = indexedDB.open('kitoru-sync', 1); r.onupgradeneeded = () => r.result.createObjectStore('kv'); r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
  }
  async function kv(op, k, v) {
    const db = await idb();
    return new Promise((res, rej) => {
      const tx = db.transaction('kv', op === 'get' ? 'readonly' : 'readwrite'), st = tx.objectStore('kv');
      const r = op === 'get' ? st.get(k) : op === 'del' ? st.delete(k) : st.put(v, k);
      r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error);
    });
  }

  // ---------- szyfrowanie ----------
  async function deriveKey(password, salt) {
    const raw = await crypto.subtle.importKey('raw', enc.encode(password.normalize('NFC')), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: ITER }, raw, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }
  async function encrypt(key, salt, data) {
    let bytes = enc.encode(JSON.stringify(data)), zip = await gz(bytes);
    if (zip) bytes = zip;
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode('kitoru-v1') }, key, bytes);
    return { app: 'kitoru', v: 1, kdf: { alg: 'PBKDF2-SHA256', iter: ITER, salt: b64(salt) }, enc: 'AES-256-GCM', gzip: !!zip, iv: b64(iv), ct: b64(ct), at: Date.now() };
  }
  async function decrypt(key, env) {
    const pt = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(env.iv), additionalData: enc.encode('kitoru-v1') }, key, unb64(env.ct));
    let bytes = new Uint8Array(pt);
    if (env.gzip) bytes = await gz(bytes, true);
    return JSON.parse(dec.decode(bytes));
  }

  // ---------- GitHub (Gist) ----------
  async function gh(token, path, opt = {}) {
    let r;
    try {
      r = await fetch(API + path, { ...opt, cache: 'no-store', headers: { Accept: 'application/vnd.github+json', Authorization: 'Bearer ' + token, 'X-GitHub-Api-Version': '2022-11-28', ...(opt.body ? { 'Content-Type': 'application/json' } : {}) } });
    } catch (e) { throw new Error('offline'); }
    if (r.status === 401) throw new Error('token');
    if (r.status === 403 || r.status === 404) { const t = await r.text(); throw new Error(/rate limit/i.test(t) ? 'limit' : 'perm'); }
    if (!r.ok) throw new Error('http' + r.status);
    return { json: r.status === 204 ? null : await r.json(), scopes: r.headers.get('x-oauth-scopes') };
  }
  async function findGist(token) {
    for (let page = 1; page <= 10; page++) {
      const { json } = await gh(token, `/gists?per_page=100&page=${page}`);
      const g = json.find(x => x.files && x.files[FILE] && x.description === DESC);
      if (g) return g.id;
      if (json.length < 100) return null;
    }
    return null;
  }
  async function readGist(token, id) {
    const { json } = await gh(token, '/gists/' + id);
    const f = json.files[FILE]; if (!f) throw new Error('gone');
    const text = f.truncated ? await (await fetch(f.raw_url, { cache: 'no-store' })).text() : f.content;
    return { env: JSON.parse(text), updated: json.updated_at };
  }
  async function writeGist(token, id, env) {
    const body = JSON.stringify({ description: DESC, files: { [FILE]: { content: JSON.stringify(env) } } });
    if (id) return (await gh(token, '/gists/' + id, { method: 'PATCH', body })).json;
    return (await gh(token, '/gists', { method: 'POST', body: JSON.stringify({ description: DESC, public: false, files: { [FILE]: { content: JSON.stringify(env) } } }) })).json;
  }

  // ---------- łączenie trójstronne ----------
  const toMap = (arr) => Object.fromEntries((arr || []).map(x => [x.id, x]));
  const RESOLVE = {   // obie strony zmieniły to samo: kto wygrywa
    cards: (l, r) => ((r.last || 0) > (l.last || 0) ? r : l),
    days: (l, r) => ({ rev: Math.max(l.rev || 0, r.rev || 0), ok: Math.max(l.ok || 0, r.ok || 0), neu: Math.max(l.neu || 0, r.neu || 0) }),
    parts: (l, r) => ((r.seen || 0) > (l.seen || 0) ? r : l),
    tests: (l, r) => ({ ...((r.at || 0) > (l.at || 0) ? r : l), best: Math.max(l.best || 0, r.best || 0) }),
    notes: (l, r) => ((r.up || 0) > (l.up || 0) ? r : l),
    stickies: (l, r) => ((r.up || r.at || 0) > (l.up || l.at || 0) ? r : l),
    groups: (l, r) => ({ ...l, w: [...new Set([...(l.w || []), ...(r.w || [])])] }),
    kanji: (l, r) => ((r.last || 0) > (l.last || 0) ? r : l),
    custom: l => l,
    settings: l => l,
  };
  function merge3Map(base, loc, rem, resolve) {
    base ||= {}; loc ||= {}; rem ||= {};
    const out = {}, keys = new Set([...Object.keys(loc), ...Object.keys(rem), ...Object.keys(base)]);
    for (const k of keys) {
      const b = base[k], l = loc[k], r = rem[k];
      const lc = !same(l, b), rc = !same(r, b);
      let v;
      if (!lc && !rc) v = l;
      else if (lc && !rc) v = l;
      else if (!lc && rc) v = r;
      else if (same(l, r)) v = l;
      else if (l === undefined) v = r;            // tu usunięte, tam zmienione: zostawiamy zmienione
      else if (r === undefined) v = l;
      else v = resolve(l, r);
      if (v !== undefined) out[k] = v;
    }
    return out;
  }
  function merge(base, loc, rem) {
    base ||= {};
    const out = {};
    for (const p of PARTS) {
      const isArr = Array.isArray(loc[p]) || Array.isArray(rem[p]);
      if (p === 'settings') {
        const strip = o => Object.fromEntries(Object.entries(o || {}).filter(([k]) => !LOCAL_SETTINGS.has(k)));
        out.settings = { ...(loc.settings || {}), ...merge3Map(strip(base.settings), strip(loc.settings), strip(rem.settings), RESOLVE.settings) };
        continue;
      }
      if (!isArr) { out[p] = merge3Map(base[p], loc[p], rem[p], RESOLVE[p]); continue; }
      const m = merge3Map(toMap(base[p]), toMap(loc[p]), toMap(rem[p]), RESOLVE[p]);
      // kolejność: jak na tym urządzeniu, nowe z drugiego urządzenia na końcu (karteczki od najnowszych)
      const order = [...(loc[p] || []).map(x => x.id), ...(rem[p] || []).map(x => x.id)];
      let arr = [...new Set(order)].filter(id => m[id]).map(id => m[id]);
      if (p === 'stickies') arr.sort((a, b) => (b.at || 0) - (a.at || 0));
      out[p] = arr;
    }
    return out;
  }
  const pick = s => Object.fromEntries(PARTS.map(p => [p, s[p]]));

  // ---------- stan konfiguracji na tym urządzeniu ----------
  const conf = () => { try { return JSON.parse(localStorage.getItem(CONF)) || null; } catch (e) { return null; } };
  const setConf = c => c ? localStorage.setItem(CONF, JSON.stringify(c)) : localStorage.removeItem(CONF);

  // Sprawdza token i mówi, czy w chmurze jest już kopia (wtedy trzeba podać jej hasło).
  async function probe(token) {
    const { scopes } = await gh(token, '/gists?per_page=1');
    const extra = scopes ? scopes.split(',').map(s => s.trim()).filter(s => s && s !== 'gist') : [];
    const id = await findGist(token);
    return { id, extra };
  }
  // Pierwsze połączenie urządzenia: tworzy kopię albo otwiera istniejącą hasłem.
  async function connect(token, password, getLocal, setLocal) {
    const id = await findGist(token);
    let salt, key, remote = null, gistId = id;
    if (id) {
      const { env } = await readGist(token, id);
      salt = unb64(env.kdf.salt);
      key = await deriveKey(password, salt);
      try { remote = await decrypt(key, env); } catch (e) { throw new Error('password'); }
    } else {
      salt = crypto.getRandomValues(new Uint8Array(16));
      key = await deriveKey(password, salt);
    }
    await kv('put', 'key', key); await kv('put', 'salt', salt);
    setConf({ token, gistId, at: 0 });
    localStorage.removeItem(BASE);
    return sync(getLocal, setLocal, remote);
  }
  let running = null;
  // Właściwa synchronizacja: pobierz, połącz, zapisz u siebie i w chmurze.
  function sync(getLocal, setLocal, preRemote) {
    if (running) return running;
    running = (async () => {
      const c = conf(); if (!c) throw new Error('off');
      const key = await kv('get', 'key'), salt = await kv('get', 'salt');
      if (!key || !salt) throw new Error('nokey');
      let remote = preRemote || null, gistId = c.gistId;
      if (!remote) {
        if (!gistId) gistId = await findGist(c.token);
        if (gistId) {
          try {
            const { env } = await readGist(c.token, gistId);
            if (env.kdf.salt !== b64(salt)) throw new Error('password');
            try { remote = await decrypt(key, env); } catch (e) { throw new Error('password'); }
          } catch (e) { if (e.message !== 'gone') throw e; gistId = null; }
        }
      }
      let base = null; try { base = JSON.parse(localStorage.getItem(BASE)); } catch (e) { }
      const local = pick(getLocal());
      const merged = remote ? merge(base, local, pick(remote)) : local;
      const changedHere = !same(merged, local), changedThere = !remote || !same(merged, pick(remote));
      if (changedThere) { const g = await writeGist(c.token, gistId, await encrypt(key, salt, merged)); gistId = g.id; }
      localStorage.setItem(BASE, JSON.stringify(merged));
      setConf({ ...c, gistId, at: Date.now() });
      if (changedHere && setLocal) setLocal(merged);
      return { merged, changedHere, changedThere };
    })();
    return running.finally(() => { running = null; });
  }
  async function disconnect() { setConf(null); localStorage.removeItem(BASE); await kv('del', 'key'); await kv('del', 'salt'); }
  async function deleteRemote() {
    const c = conf(); if (!c) return;
    const id = c.gistId || await findGist(c.token);
    if (id) await gh(c.token, '/gists/' + id, { method: 'DELETE' });
    await disconnect();
  }
  const ERR = {
    offline: 'Brak internetu — zsynchronizuję, gdy wróci połączenie.',
    token: 'Token jest nieprawidłowy albo wygasł. Wklej nowy w Ustawieniach.',
    perm: 'Token nie ma uprawnienia do Gistów. Utwórz go z uprawnieniem „gist”.',
    limit: 'GitHub chwilowo ogranicza zapytania. Spróbuję później.',
    password: 'Złe hasło: kopia w chmurze jest zaszyfrowana innym hasłem.',
    nokey: 'Na tym urządzeniu brakuje klucza — połącz je ponownie w Ustawieniach.',
  };
  const errText = e => ERR[e?.message] || 'Nie udało się zsynchronizować (' + (e?.message || 'błąd') + ').';

  window.KSync = { conf, probe, connect, sync, disconnect, deleteRemote, errText, merge, encrypt, decrypt, deriveKey, _b64: b64 };
})();
