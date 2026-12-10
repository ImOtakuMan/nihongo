// Odmiana czasowników z formy ます: grupa (I, II, III) i formy て, た, ない, słownikowa.
// Czasowniki bierzemy ze słówek (window.VOCAB): wszystko, co kończy się na ます, poza zwrotami grzecznościowymi.
(function () {
  // Zwroty, które w słówkach kończą się na ます, ale nie są czasownikami do ćwiczenia odmiany.
  const SKIP = new Set(['ちがいます', 'これからおせわになります', '~でございます', 'おねがいします', 'そろそろしつれいします',
    'またこんどおねがいします', 'これでおねがいします', 'いただきます', 'いってまいります', 'しっています', 'すんでいます', 'いらっしゃいます']);
  // Grupa II, choć przed ます jest sylaba na „i” (klucz: kana|kanji; kanji „*” = dowolne).
  const G2_I = new Set(['おきます|起きます', 'みます|見ます', 'います|*', 'かります|借ります', 'あびます|浴びます', 'おります|降ります', 'できます|*', 'きます|着ます']);
  // Grupa I, choć kończą się na します (to nie jest „rzeczownik + します”).
  const G1_SHI = new Set(['かします', 'けします', 'はなします', 'だします', 'おします', 'おもいだします', 'さします', 'なくします', 'わたします', 'かえします']);
  const E_ROW = 'えけげせぜてでねへべぺめれ';
  const TE1 = { い: 'って', ち: 'って', り: 'って', み: 'んで', び: 'んで', に: 'んで', き: 'いて', ぎ: 'いで', し: 'して' };
  const I2A = { い: 'わ', き: 'か', ぎ: 'が', し: 'さ', ち: 'た', に: 'な', び: 'ば', み: 'ま', り: 'ら' };
  const I2U = { い: 'う', き: 'く', ぎ: 'ぐ', し: 'す', ち: 'つ', に: 'ぬ', び: 'ぶ', み: 'む', り: 'る' };

  const isKuru = v => v.h === 'きます' && (!v.k || v.k === '来ます');
  function group(v) {
    if (isKuru(v)) return 3;
    if (v.h.endsWith('します')) return G1_SHI.has(v.h) ? 1 : 3;
    const last = v.h.slice(-3, -2);
    if (E_ROW.includes(last)) return 2;
    if (G2_I.has(v.h + '|' + (v.k || '*')) || G2_I.has(v.h + '|*')) return 2;
    return 1;
  }
  // Zamiana końcówki w kana i w zapisie z kanji naraz.
  const tail = (v, cut, add, addK = add) => ({ h: v.h.slice(0, -cut) + add, k: v.k ? v.k.slice(0, -cut) + addK : '' });

  const FORMS = {
    te: {
      name: 'forma て', lesson: 14,
      make(v, g) {
        if (g === 3) return isKuru(v) ? tail(v, 3, 'きて', '来て') : tail(v, 3, 'して');
        if (g === 2) return tail(v, 2, 'て');
        const last = v.h.slice(-3, -2);
        if (v.h === 'いきます') return tail(v, 3, 'って');
        return tail(v, 3, TE1[last]);
      },
      rule(v, g) {
        if (g === 3) return isKuru(v) ? 'Grupa III · 来ます → 来て (きて)' : 'Grupa III · します → して';
        if (g === 2) return 'Grupa II · zamiast ます dodajemy て';
        const last = v.h.slice(-3, -2);
        if (v.h === 'いきます') return 'Grupa I · wyjątek: 行きます → 行って';
        return `Grupa I · ${last}ます → ${TE1[last]}`;
      },
    },
    ta: {
      name: 'forma た', lesson: 19,
      make(v, g) { const t = FORMS.te.make(v, g); const f = s => s && s.replace(/て$/, 'た').replace(/で$/, 'だ'); return { h: f(t.h), k: f(t.k) }; },
      rule(v, g) { return FORMS.te.rule(v, g) + ' · potem て → た, で → だ'; },
    },
    nai: {
      name: 'forma ない', lesson: 17,
      make(v, g) {
        if (g === 3) return isKuru(v) ? { h: 'こない', k: v.k ? '来ない' : '' } : tail(v, 3, 'しない');
        if (g === 2) return tail(v, 2, 'ない');
        if (v.h === 'あります') return { h: 'ない', k: '' };
        const last = v.h.slice(-3, -2);
        return tail(v, 3, I2A[last] + 'ない');
      },
      rule(v, g) {
        if (g === 3) return isKuru(v) ? 'Grupa III · 来ます → 来ない (こない)' : 'Grupa III · します → しない';
        if (g === 2) return 'Grupa II · zamiast ます dodajemy ない';
        if (v.h === 'あります') return 'Wyjątek: あります → ない';
        const last = v.h.slice(-3, -2);
        return `Grupa I · ${last} → ${I2A[last]} + ない`;
      },
    },
    dict: {
      name: 'forma słownikowa', lesson: 18,
      make(v, g) {
        if (g === 3) return isKuru(v) ? { h: 'くる', k: v.k ? '来る' : '' } : tail(v, 3, 'する');
        if (g === 2) return tail(v, 2, 'る');
        const last = v.h.slice(-3, -2);
        return tail(v, 3, I2U[last]);
      },
      rule(v, g) {
        if (g === 3) return isKuru(v) ? 'Grupa III · 来ます → 来る (くる)' : 'Grupa III · します → する';
        if (g === 2) return 'Grupa II · zamiast ます dodajemy る';
        const last = v.h.slice(-3, -2);
        return `Grupa I · ${last} → ${I2U[last]}`;
      },
    },
  };

  // Czasowniki ze słówek: bez zwrotów, bez dopisków w nawiasach, bez powtórek.
  function verbs() {
    const out = [], seen = new Set();
    for (const [l, r, k0, h0, p] of window.VOCAB || []) {
      let h = String(h0).split(' ')[0], k = String(k0 || '');
      const ctxH = (h.match(/^「(.*?)」/) || [])[1] || '', ctxK = (k.match(/^「(.*?)」/) || [])[1] || '';
      h = h.replace(/^「.*?」/, ''); k = k.replace(/^「.*?」/, '');
      if (!h.endsWith('ます') || SKIP.has(h) || /\s|~/.test(h)) continue;
      const id = h + '|' + k;
      if (seen.has(id)) continue; seen.add(id);
      const v = { id, l, r, h, k: k === h ? '' : k, p, ctx: ctxK || ctxH };
      v.g = group(v);
      out.push(v);
    }
    return out;
  }
  window.Conj = { FORMS, verbs, group };
})();
