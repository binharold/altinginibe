// Never cache API, RPC, paymaster, or circle data. The offline page is generic.
// An installed app has no browser reload button, so the page offers "Try again" and reloads by
// itself when the connection returns. location.reload() keeps the URL fragment (an invite
// link's #t= ticket). OFFLINE_SCRIPT_HASH is the sha256 of that one inline script; the page's
// policy allows only it.
const OFFLINE_SCRIPT_HASH = "sha256-CbHaAZDMM8OuXWNsZSsI+kbowwUXX2GClUBR22GSIr4=";
const OFFLINE_PAGE = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Offline</title>
</head>
<body>
  <main>
    <h1>You are offline</h1>
    <p>Reconnect to the internet. This page reloads by itself when you are back online.</p>
    <p><button id="retry" type="button">Try again</button></p>
  </main>
  <script>document.getElementById("retry").addEventListener("click",()=>location.reload());addEventListener("online",()=>location.reload());</script>
</body>
</html>`;

self.addEventListener("install", (event) => {
  event.waitUntil(self.skipWaiting());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(
        keys.filter((key) => /^savings-circle-shell-v\d+$/.test(key)).map((key) => caches.delete(key))
      ))
      .then(() => self.clients.claim())
  );
});

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET" || request.mode !== "navigate") return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname === "/api" || url.pathname.startsWith("/api/")) {
    return;
  }

  event.respondWith(
    fetch(request).catch(() => new Response(OFFLINE_PAGE, {
      status: 503,
      headers: {
        "content-type": "text/html; charset=utf-8",
        "cache-control": "no-store",
        "content-security-policy": `default-src 'none'; script-src '${OFFLINE_SCRIPT_HASH}'; frame-ancestors 'none'`,
        "referrer-policy": "no-referrer",
      },
    }))
  );
});
