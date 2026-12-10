// Dr Rasheed Wellness Clinic: service worker
// Always loads fresh from the internet (updates show straight away). If the internet is down,
// it shows a small "you're offline" screen instead of the browser's error page.
const OFFLINE = "drw-offline-v1";
const OFFLINE_PAGE = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>Offline · Dr Rasheed Wellness Clinic</title><style>body{margin:0;min-height:100vh;display:grid;place-items:center;background:#f6f6f2;color:#231f20;font:17px/1.5 system-ui,sans-serif;text-align:center;padding:24px}
img{width:72px;height:72px;border-radius:16px}button{margin-top:14px;border:0;border-radius:12px;background:#231f20;color:#fff;font:inherit;font-weight:700;padding:12px 22px}</style></head>
<body><div><img src="icon-192.png" alt=""><h1 style="font-size:1.3rem;margin:12px 0 4px">You're offline</h1><p style="margin:0;color:#5f5c57">Check the Wi-Fi or mobile data, then try again.</p>
<button onclick="location.reload()">Try again</button></div></body></html>`;

self.addEventListener("install", e => {
  e.waitUntil(caches.open(OFFLINE).then(c => c.addAll(["icon-192.png"])).catch(() => {}));
  self.skipWaiting();
});
self.addEventListener("activate", e => e.waitUntil(self.clients.claim()));
self.addEventListener("fetch", e => {
  if(e.request.method !== "GET") return;
  if(e.request.mode === "navigate"){
    e.respondWith(fetch(e.request).catch(() => new Response(OFFLINE_PAGE, {headers: {"Content-Type": "text/html; charset=utf-8"}})));
    return;
  }
  const url = new URL(e.request.url);
  if(url.origin === location.origin) e.respondWith(fetch(e.request).catch(() => caches.match(e.request)));
});
// Tapping a notification brings the app back to the front
self.addEventListener("notificationclick", e => {
  e.notification.close();
  e.waitUntil(clients.matchAll({type: "window", includeUncontrolled: true}).then(list => {
    const c = list.find(w => new URL(w.url).origin === location.origin);
    return c ? c.focus() : clients.openWindow(self.registration.scope);
  }));
});
