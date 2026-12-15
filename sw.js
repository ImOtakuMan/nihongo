// Pozwala działać bez internetu i obsługuje kliknięcie w powiadomienie.
const CACHE = 'nihongo-v34';
const FILES = ['./', 'index.html', 'style.css', 'app.js', 'kana.js', 'conj.js', 'sync.js', 'kanji.js', 'kvg/n5.json', 'kvg/n4.json', 'kvg/n3.json', 'kvg/n2.json', 'kvg/n1.json', 'kvg/x.json', 'vocab.js', 'grammar.js', 'particles.js', 'sentences.js', 'tests.js', 'manifest.webmanifest', 'icons/icon.svg', 'icons/icon-192.png', 'icons/icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
// Najpierw sieć (żeby poprawki docierały od razu), bez sieci — kopia.
self.addEventListener('fetch', e => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== location.origin) return;
  e.respondWith(
    // cache: 'no-cache' = zawsze pytaj serwer o nowszą wersję (bez tego przeglądarka potrafi pokazać stare pliki).
    fetch(e.request.url, { cache: 'no-cache' }).then(r => {
      if (r.ok) { const copy = r.clone(); caches.open(CACHE).then(c => c.put(e.request, copy)); }
      return r;
    }).catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('index.html')))
  );
});
self.addEventListener('notificationclick', e => {
  e.notification.close();
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
    const mini = list.find(c => c.url.includes('mini=1'));
    const target = mini || list[0];
    if (target) { target.focus(); if (!mini) target.postMessage('open-mini'); return; }
    return self.clients.openWindow('./#mini');
  }));
});
