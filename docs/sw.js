// Weightlifting Analyzer – offline: aplikácia sa uloží do telefónu; videá idú na internet len pri zapnutej synchronizácii (vlastný účet)
const CACHE = 'wla-v0.6.1';
const SHELL = ['./', './index.html', './manifest.webmanifest', './icon-192.png', './icon-512.png', './apple-touch-icon.png', './icon-maskable-512.png', './vendor/supabase.js'];
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' })))).then(() => self.skipWaiting())); });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE && k !== 'wla-ffmpeg' && k !== 'wla-pose').map(k => caches.delete(k)))).then(() => self.clients.claim())); });
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.protocol === 'blob:') return;
  if (u.origin === location.origin && u.pathname.includes('/pose/')) {
    // model postavy (veľký, nemení sa): z pamäte, inak stiahnuť a uložiť
    e.respondWith(caches.open('wla-pose').then(c => c.match(e.request).then(r => r || fetch(e.request).then(n => { if (n.ok) c.put(e.request, n.clone()); return n; }))));
  } else if (u.origin === location.origin && u.pathname.includes('/ffmpeg/')) {
    // nástroj na strih (veľký, nemení sa): z pamäte, inak stiahnuť a uložiť
    e.respondWith(caches.open('wla-ffmpeg').then(c => c.match(e.request).then(r => r || fetch(e.request).then(n => { if (n.ok) c.put(e.request, n.clone()); return n; }))));
  } else if (u.origin === location.origin) {
    // aplikácia: vždy overiť novú verziu na serveri (no-cache = rýchla kontrola), bez siete z pamäte
    e.respondWith(fetch(e.request, { cache: 'no-cache' }).then(r => { const cp = r.clone(); if (r.ok) caches.open(CACHE).then(c => c.put(e.request, cp)); return r; })
      .catch(() => caches.match(e.request, { ignoreSearch: true }).then(r => r || caches.match('./index.html'))));
  } else if (/fonts\.(googleapis|gstatic)\.com$/.test(u.hostname)) {
    e.respondWith(caches.match(e.request).then(r => r || fetch(e.request).then(n => { const cp = n.clone(); caches.open(CACHE).then(c => c.put(e.request, cp)); return n; })));
  }
});
