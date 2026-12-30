'use strict';
/* Copied strategy from thechurchofzacidriver/sp-chroma-djs | path: sw.js
   Updated for SP-VOX v4. */
const CACHE_NAME = 'sp-vox-v7.2.1';
const ASSETS = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './manifest.json',
  './engine/auto-mix.js',
  './engine/limits.js',
  './engine/carrier-core.js',
  './engine/carrier-worklet.js',
  './engine/sampler-core.js',
  './engine/sampler-worklet.js',
  './engine/note-owner.js',
  './engine/note-map.js',
  './engine/arp.js',
  './engine/mod-core.js',
  './engine/mod-worklet.js',
  './engine/crusher-worklet.js',
  './engine/fx-rack.js',
  './engine/presets.js',
  './engine/wav-codec.js',
  './engine/hq-core.js',
  './engine/schedule.js',
  './engine/space-engine.js',
  './engine/dsp-worklet.js',
  './engine/vocoder-core.js',
  './engine/vocoder-worklet.js',
  './engine/carrier.js',
  './engine/recorder.js',
  './engine/drum-lite.js',
  './engine/color-chain.js',
  './guide.html',
  './engine/guard-worklet.js',
  './engine/text-voice.js',
  './assets/Orbitron-700.woff2',
  './assets/Orbitron-900.woff2',
  './engine/voice-core.js',
  './engine/voice-worklet.js',
  './engine/worklets-inline.js',
  './engine/capture-worklet.js',
  './ui/controls.js',
  './ui/visuals.js',
  './assets/Vazirmatn.woff2',
  './assets/icon-192.png',
  './assets/icon-512.png'
];

self.addEventListener('install', (e) => {
  self.skipWaiting();
  e.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS)).catch(() => {})
  );
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => /^sp-vox-v/.test(k) && k !== CACHE_NAME).map((k) => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET') return;
  e.respondWith(
    fetch(e.request)
      .then((res) => {
        if (res && res.status === 200 && e.request.url.startsWith(self.location.origin)) {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(e.request, clone)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(e.request).then((cached) => cached || caches.match('./index.html')))
  );
});
