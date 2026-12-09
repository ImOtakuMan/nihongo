// Zamiana rōmaji ↔ kana i porównywanie odpowiedzi.
(function () {
  const T = {
    a:'あ',i:'い',u:'う',e:'え',o:'お',
    ka:'か',ki:'き',ku:'く',ke:'け',ko:'こ', ga:'が',gi:'ぎ',gu:'ぐ',ge:'げ',go:'ご',
    sa:'さ',shi:'し',si:'し',su:'す',se:'せ',so:'そ', za:'ざ',ji:'じ',zi:'じ',zu:'ず',ze:'ぜ',zo:'ぞ',
    ta:'た',chi:'ち',ti:'ち',tsu:'つ',tu:'つ',te:'て',to:'と', da:'だ',di:'ぢ',du:'づ',de:'で',do:'ど',
    na:'な',ni:'に',nu:'ぬ',ne:'ね',no:'の',
    ha:'は',hi:'ひ',fu:'ふ',hu:'ふ',he:'へ',ho:'ほ', ba:'ば',bi:'び',bu:'ぶ',be:'べ',bo:'ぼ', pa:'ぱ',pi:'ぴ',pu:'ぷ',pe:'ぺ',po:'ぽ',
    ma:'ま',mi:'み',mu:'む',me:'め',mo:'も', ya:'や',yu:'ゆ',yo:'よ',
    ra:'ら',ri:'り',ru:'る',re:'れ',ro:'ろ', wa:'わ',wo:'を',
    kya:'きゃ',kyu:'きゅ',kyo:'きょ', gya:'ぎゃ',gyu:'ぎゅ',gyo:'ぎょ',
    sha:'しゃ',shu:'しゅ',sho:'しょ',she:'しぇ',sya:'しゃ',syu:'しゅ',syo:'しょ',
    ja:'じゃ',ju:'じゅ',jo:'じょ',je:'じぇ',jya:'じゃ',jyu:'じゅ',jyo:'じょ',zya:'じゃ',zyu:'じゅ',zyo:'じょ',
    cha:'ちゃ',chu:'ちゅ',cho:'ちょ',che:'ちぇ',tya:'ちゃ',tyu:'ちゅ',tyo:'ちょ',
    nya:'にゃ',nyu:'にゅ',nyo:'にょ', hya:'ひゃ',hyu:'ひゅ',hyo:'ひょ', bya:'びゃ',byu:'びゅ',byo:'びょ', pya:'ぴゃ',pyu:'ぴゅ',pyo:'ぴょ',
    mya:'みゃ',myu:'みゅ',myo:'みょ', rya:'りゃ',ryu:'りゅ',ryo:'りょ',
    fa:'ふぁ',fi:'ふぃ',fe:'ふぇ',fo:'ふぉ', thi:'てぃ',dhi:'でぃ', wi:'うぃ',we:'うぇ', va:'ゔぁ',vi:'ゔぃ',vu:'ゔ',ve:'ゔぇ',vo:'ゔぉ',
    xa:'ぁ',xi:'ぃ',xu:'ぅ',xe:'ぇ',xo:'ぉ',xya:'ゃ',xyu:'ゅ',xyo:'ょ',xtsu:'っ',ltu:'っ',
    '-':'ー',',':'、','.':'。'
  };
  const MACRON = {'ā':'aa','ī':'ii','ū':'uu','ē':'ee','ō':'ou','â':'aa','î':'ii','û':'uu','ê':'ee','ô':'ou'};

  // Rōmaji → hiragana (dla podglądu przy wpisywaniu). Niepełne końcówki zostają literami.
  function toHiragana(input) {
    let s = input.toLowerCase().replace(/[āīūēōâîûêô]/g, c => MACRON[c]);
    let out = '', i = 0;
    while (i < s.length) {
      const c = s[i], n = s[i + 1];
      if (c === 'n') {
        if (n === "'") { out += 'ん'; i += 2; continue; }
        if (n === 'n') { out += 'ん'; i += /[aiueoy]/.test(s[i + 2] || '') ? 1 : 2; continue; }
        if (n === undefined || !/[aiueoy]/.test(n)) { out += 'ん'; i++; continue; }
      }
      if (c === n && /[bcdfghjklmpqrstvwxz]/.test(c)) { out += 'っ'; i++; continue; }
      if (c === 't' && n === 'c') { out += 'っ'; i++; continue; }
      let hit = false;
      for (let len = 4; len >= 1; len--) {
        const part = s.substr(i, len);
        if (T[part]) { out += T[part]; i += len; hit = true; break; }
      }
      if (!hit) { out += c; i++; }
    }
    return out;
  }

  // hiragana → rōmaji (do porównań)
  const REV = {};
  const order = Object.keys(T).filter(k => !/^(si|zi|ti|tu|hu|sya|syu|syo|jya|jyu|jyo|zya|zyu|zyo|tya|tyu|tyo|x|ltu)/.test(k) && k.length);
  for (const k of order) if (!REV[T[k]]) REV[T[k]] = k;
  function kataToHira(s) { return s.replace(/[ァ-ヶ]/g, c => String.fromCharCode(c.charCodeAt(0) - 0x60)); }
  function toRomaji(input) {
    let s = kataToHira(input), out = '', i = 0;
    while (i < s.length) {
      const two = s.substr(i, 2), one = s[i];
      if (one === 'っ') { const nx = toRomaji(s.substr(i + 1, 2)); out += nx ? (nx[0] === 'c' ? 't' : nx[0]) : ''; i++; continue; }
      if (one === 'ん') { out += 'n'; i++; continue; }
      if (one === 'ー') { const v = out.match(/[aiueo]$/); out += v ? v[0] : ''; i++; continue; }
      if (REV[two]) { out += REV[two]; i += 2; continue; }
      if (REV[one]) { out += REV[one]; i++; continue; }
      out += one; i++;
    }
    return out;
  }

  // Klucz porównania: wybacza długie samogłoski, zapis Hepburn/Kunrei, を/o, spacje i znaki.
  function key(s) {
    let r = toRomaji(String(s).normalize('NFC'));
    r = r.toLowerCase().replace(/[āīūēōâîûêô]/g, c => MACRON[c][0]);
    r = r.replace(/[^a-z一-鿿㐀-䶿々]/g, '');
    r = r.replace(/si/g, 'shi').replace(/ti/g, 'chi').replace(/tu/g, 'tsu').replace(/(^|[^sc])hu/g, '$1fu').replace(/zi/g, 'ji')
         .replace(/sy/g, 'sh').replace(/ty/g, 'ch').replace(/(zy|jy)/g, 'j').replace(/tch/g, 'cch').replace(/m(?=[bp])/g, 'n')
         .replace(/wo/g, 'o').replace(/nn/g, 'n');
    r = r.replace(/ou|oo/g, 'o').replace(/uu/g, 'u').replace(/aa/g, 'a').replace(/ee/g, 'e').replace(/ii/g, 'i');
    return r;
  }

  // Warianty zapisu: „suki (na)”, „すき「な」”, „~san”, „Ii (Yoi)”.
  function variants(s) {
    if (!s) return [];
    s = s.replace(/[~〜～…„”"]/g, '');
    const out = new Set();
    const without = s.replace(/\([^)]*\)|「[^」]*」|（[^）]*）/g, ' ');
    const inline = s.replace(/[()「」（）]/g, '');
    out.add(without); out.add(inline);
    (s.match(/\(([^)]*)\)|（([^）]*)）/g) || []).forEach(m => out.add(m.replace(/[()（）]/g, '')));
    for (const v of [...out]) v.split(/[,、／\/]/).forEach(p => out.add(p));
    return [...out].map(v => v.trim()).filter(Boolean);
  }

  function checkJapanese(input, card) {
    const k = key(input);
    if (!k) return false;
    const all = [...variants(card.r), ...variants(card.h), ...variants(card.k)];
    return all.some(v => key(v) === k);
  }

  function normPl(s) {
    return s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/ł/g, 'l')
      .replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
  }
  function lev(a, b) {
    const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
    for (let j = 1; j <= b.length; j++) d[0][j] = j;
    for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    return d[a.length][b.length];
  }
  function checkPolish(input, card) {
    const x = normPl(input);
    if (!x) return false;
    const base = card.p.replace(/\([^)]*\)/g, ' ').replace(/[　-鿿]+/g, ' ');
    const alts = new Set([base, card.p, ...base.split(/[,;\/]| lub | albo /)]);
    for (const a of alts) {
      const y = normPl(a);
      if (!y) continue;
      if (y === x) return true;
      const tol = y.length >= 9 ? 2 : y.length >= 5 ? 1 : 0;
      if (tol && lev(x, y) <= tol) return true;
    }
    return false;
  }

  window.Kana = { toHiragana, toRomaji, kataToHira, key, checkJapanese, checkPolish };
})();
