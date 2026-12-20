// Never cache API, RPC, paymaster, or circle data. The offline page is generic.
// An installed app has no browser reload button, so the page offers "Try again" and reloads by
// itself when the connection returns. location.reload() keeps the URL fragment (an invite
// link's #t= ticket). The page shows the app's language (the NEXT_LOCALE cookie, else the
// browser's languages, with Filipino as Tagalog like src/i18n/config.ts; English otherwise) with Urdu right to left. Its policy allows only the
// one inline script and the one inline style, by sha256 (offlinePage.test.ts recomputes both).
const OFFLINE_SCRIPT_HASH = "sha256-JNzdvV5dWyuyWKgfCcE1w7pXELcWI3rkLIVDur1FeHU=";
const OFFLINE_STYLE_HASH = "sha256-lp7Ys5OEgsgDkSaQ//iGrZpzo+GTTOWv6l5zleeYPm0=";
const OFFLINE_PAGE = `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Offline</title>
  <style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;padding:24px;box-sizing:border-box;font-family:system-ui,-apple-system,"Segoe UI",sans-serif;background:#f8fafc;color:#0f172a}main{max-width:22rem;text-align:center}h1{font-size:1.25rem;margin:0 0 8px}p{margin:0 0 20px;color:#475569;line-height:1.5}button{min-height:44px;padding:0 20px;border:0;border-radius:12px;background:#0f766e;color:#fff;font:inherit;font-weight:600;cursor:pointer}button:focus-visible{outline:3px solid #99f6e4;outline-offset:2px}</style>
</head>
<body>
  <main>
    <h1 id="title">You are offline</h1>
    <p id="body">Reconnect to the internet. This page reloads by itself when you are back online.</p>
    <button id="retry" type="button">Try again</button>
  </main>
  <script>const T={"en":{"title":"You are offline","body":"Reconnect to the internet. This page reloads by itself when you are back online.","retry":"Try again"},"tl":{"title":"Offline ka","body":"Kumonekta muli sa internet. Kusang magre-reload ang page na ito kapag online ka na ulit.","retry":"Subukan ulit"},"ur":{"title":"آپ آف لائن ہیں","body":"انٹرنیٹ سے دوبارہ جڑیں۔ آن لائن ہوتے ہی یہ صفحہ خود دوبارہ لوڈ ہو جائے گا۔","retry":"دوبارہ کوشش کریں"}};const c=(document.cookie.match(/(?:^|; )NEXT_LOCALE=([a-z]+)/)||[])[1];const l=[c,...navigator.languages.map(x=>{const t=x.split("-")[0].toLowerCase();return t==="fil"?"tl":t})].find(x=>["en","tl","ur"].includes(x))||"en";const d=document.documentElement;d.lang=l;d.dir=l==="ur"?"rtl":"ltr";for(const k of ["title","body","retry"])document.getElementById(k).textContent=T[l][k];document.title=T[l].title;document.getElementById("retry").addEventListener("click",()=>location.reload());addEventListener("online",()=>location.reload());</script>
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
        "content-security-policy": `default-src 'none'; script-src '${OFFLINE_SCRIPT_HASH}'; style-src '${OFFLINE_STYLE_HASH}'; frame-ancestors 'none'`,
        "referrer-policy": "no-referrer",
      },
    }))
  );
});
