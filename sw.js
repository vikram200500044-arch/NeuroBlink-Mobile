
// =====================================================
// NEUROBLINK CONNECT AI
// Mobile Clinical Edition V1.0
// Progressive Web App Service Worker
// =====================================================

const CACHE_NAME = "neuroblink-mobile-v1.0.0";
const RUNTIME_CACHE = "neuroblink-runtime-v1.0.0";

const APP_FILES = [
    "./",
    "./index.html",
    "./style.css",
    "./app.js",
    "./blink_engine.js",
    "./manifest.json"
];

// =====================================================
// INSTALL APPLICATION CACHE
// =====================================================

self.addEventListener("install", event => {

    event.waitUntil(

        caches.open(CACHE_NAME)
            .then(cache => cache.addAll(APP_FILES))
            .then(() => self.skipWaiting())

    );
});

// =====================================================
// REMOVE OUTDATED CACHES
// =====================================================

self.addEventListener("activate", event => {

    event.waitUntil(

        caches.keys()
            .then(keys => Promise.all(

                keys
                    .filter(key =>
                        key.startsWith("neuroblink-") &&
                        key !== CACHE_NAME &&
                        key !== RUNTIME_CACHE
                    )
                    .map(key => caches.delete(key))

            ))
            .then(() => self.clients.claim())

    );
});

// =====================================================
// NETWORK AND CACHE MANAGEMENT
// =====================================================

self.addEventListener("fetch", event => {

    const request = event.request;

    if (request.method !== "GET") return;

    const url = new URL(request.url);

    if (!["http:", "https:"].includes(url.protocol)) {
        return;
    }

    // Application navigation: network first.

    if (request.mode === "navigate") {

        event.respondWith(

            fetch(request)
                .catch(async () => {

                    const cached =
                        await caches.match("./index.html");

                    return cached || new Response(
                        "NeuroBlink is unavailable offline.",
                        {
                            status: 503,
                            headers: {
                                "Content-Type": "text/plain"
                            }
                        }
                    );

                })

        );

        return;
    }

    // Local application resources.

    if (url.origin === self.location.origin) {

        event.respondWith(

            fetch(request)
                .then(async response => {

                    if (response.ok) {

                        const cache =
                            await caches.open(CACHE_NAME);

                        await cache.put(
                            request,
                            response.clone()
                        );
                    }

                    return response;

                })
                .catch(async () => {

                    return await caches.match(request) ||
                        new Response("Resource unavailable", {
                            status: 503
                        });

                })

        );

        return;
    }

    // MediaPipe libraries and AI model resources.

    const allowedHosts = [
        "cdn.jsdelivr.net",
        "storage.googleapis.com"
    ];

    if (allowedHosts.includes(url.hostname)) {

        event.respondWith(

            caches.open(RUNTIME_CACHE)
                .then(async cache => {

                    const cached =
                        await cache.match(request);

                    if (cached) return cached;

                    const response = await fetch(request);

                    if (response.ok) {

                        await cache.put(
                            request,
                            response.clone()
                        );
                    }

                    return response;

                })

        );
    }
});
