// Service worker PWA: кеширует только статику, /api/ не трогает
const CACHE = "foodtinder-static-v2";
const STATIC_RE = /\.(html|css|js|svg|png|ico|webmanifest)$/;
const ICON_RE = /^\/common\/icons\//;

self.addEventListener("install", () => self.skipWaiting());

self.addEventListener("activate", (event) => {
    event.waitUntil(
        caches.keys()
            .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
            .then(() => self.clients.claim())
    );
});

// Safari не принимает для перехода ответ с редиректом от service worker — отдаём копию без этой пометки
async function clean(response) {
    if (!response.redirected) return response;
    const body = await response.blob();
    return new Response(body, { status: response.status, statusText: response.statusText, headers: response.headers });
}

// страницы: сначала сеть, из кеша только без сети
async function networkFirst(request) {
    const cache = await caches.open(CACHE);
    try {
        const response = await fetch(request);
        // ответ после редиректа в кеш не кладём
        if (response.ok && !response.redirected) cache.put(request, response.clone());
        return await clean(response);
    } catch (e) {
        const cached = await cache.match(request, { ignoreSearch: true });
        if (cached) return cached;
        throw e;
    }
}

// css/js/картинки: отдаём из кеша и обновляем в фоне
async function staleWhileRevalidate(request) {
    const cache = await caches.open(CACHE);
    const cached = await cache.match(request);
    const fresh = fetch(request).then((response) => {
        if (response.ok && !response.redirected) cache.put(request, response.clone());
        return response;
    }).catch(() => cached);
    return cached || fresh;
}

self.addEventListener("fetch", (event) => {
    const request = event.request;
    if (request.method !== "GET") return;
    const url = new URL(request.url);
    if (url.origin !== self.location.origin) return;
    if (url.pathname.startsWith("/api/")) return;

    if (request.mode === "navigate") {
        event.respondWith(networkFirst(request));
    } else if (STATIC_RE.test(url.pathname) || ICON_RE.test(url.pathname)) {
        event.respondWith(staleWhileRevalidate(request));
    }
});
