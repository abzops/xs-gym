// XS Gym service worker. It lets phones install the app from the home screen.
// It caches nothing: every page and file still comes from the network, so a new
// release reaches everyone at once. With no connection, page loads get a short
// "you're offline" screen instead of the browser's error page.
const OFFLINE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>XS Gym</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;font:16px/1.5 system-ui,sans-serif;background:#F6F6F4;color:#171719;text-align:center;padding:24px}
@media (prefers-color-scheme:dark){body{background:#171719;color:#F6F6F4}}button{margin-top:16px;font:inherit;font-weight:600;padding:12px 22px;border-radius:12px;border:0;background:currentColor}
button span{color:#F6F6F4;mix-blend-mode:difference}</style></head><body><div><h1 style="font-size:22px;margin:0 0 6px">You’re offline</h1>
<p style="margin:0;opacity:.7">XS Gym needs the internet. Check your connection and try again.</p><button onclick="location.reload()"><span>Try again</span></button></div></body></html>`;

self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()));
self.addEventListener('fetch', (event) => {
  if (event.request.mode !== 'navigate') return; // files and API calls go straight to the network
  event.respondWith(fetch(event.request).catch(() => new Response(OFFLINE, { headers: { 'content-type': 'text/html; charset=utf-8' } })));
});
