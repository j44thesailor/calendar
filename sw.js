/* Sanctuary Calendar Service Worker (zero dependencies).
 * Integrator: keep CACHE_VERSION in sync with index.html ?v= and include all local Wave 3 scripts in PRECACHE_URLS.
 */
"use strict";

const CACHE_VERSION = "20261228d";
const CACHE_PREFIX = "sanctuary-cache-";
const CACHE_NAME = CACHE_PREFIX + CACHE_VERSION;

const PRECACHE_URLS = [
  "./",
  "./index.html",
  "./manifest.webmanifest",
  "./css/styles.css?v=" + CACHE_VERSION,
  "./js/date.js?v=" + CACHE_VERSION,
  "./js/lunar.js?v=" + CACHE_VERSION,
  "./js/icons.js?v=" + CACHE_VERSION,
  "./js/recurrence.js?v=" + CACHE_VERSION,
  "./js/store.js?v=" + CACHE_VERSION,
  "./js/audio.js?v=" + CACHE_VERSION,
  "./js/pixel-world.js?v=" + CACHE_VERSION,
  "./js/calendar-views.js?v=" + CACHE_VERSION,
  "./js/dialog.js?v=" + CACHE_VERSION,
  "./js/pickers.js?v=" + CACHE_VERSION,
  "./js/event-form.js?v=" + CACHE_VERSION,
  "./js/ics.js?v=" + CACHE_VERSION,
  "./js/modal.js?v=" + CACHE_VERSION,
  "./js/interactions.js?v=" + CACHE_VERSION,
  "./js/toast.js?v=" + CACHE_VERSION,
  "./js/habits.js?v=" + CACHE_VERSION,
  "./js/tasks.js?v=" + CACHE_VERSION,
  "./js/analytics.js?v=" + CACHE_VERSION,
  "./js/focus.js?v=" + CACHE_VERSION,
  "./js/ai.js?v=" + CACHE_VERSION,
  "./js/ai-ui.js?v=" + CACHE_VERSION,
  "./js/cmdk.js?v=" + CACHE_VERSION,
  "./js/firebase-config.js?v=" + CACHE_VERSION,
  "./js/sync-core.js?v=" + CACHE_VERSION,
  "./js/sync-ui.js?v=" + CACHE_VERSION,
  "./js/pwa.js?v=" + CACHE_VERSION,
  "./js/reminders.js?v=" + CACHE_VERSION,
  "./js/rollover.js?v=" + CACHE_VERSION,
  "./js/mobile-ui.js?v=" + CACHE_VERSION,
  "./js/app.js?v=" + CACHE_VERSION,
  "./js/sync.js?v=" + CACHE_VERSION,
  "./assets/icons/icon.svg",
  "./assets/icons/icon-192.png",
  "./assets/icons/icon-512.png",
  "./assets/icons/icon-maskable-512.png"
];

const BLOCKED_HOST_SUFFIXES = [
  "gstatic.com",
  "googleapis.com",
  "firebaseio.com",
  "firebaseapp.com",
  "openai.com",
  "openrouter.ai",
  "anthropic.com",
  "generativelanguage.googleapis.com",
  "youtube-nocookie.com"
];

function isBlockedHost(hostname) {
  const host = String(hostname || "").toLowerCase();
  for (let i = 0; i < BLOCKED_HOST_SUFFIXES.length; i++) {
    const suffix = BLOCKED_HOST_SUFFIXES[i];
    if (host === suffix || host.endsWith("." + suffix)) return true;
  }
  return false;
}

function shouldHandleRequest(requestUrl, method, selfOrigin) {
  if (String(method || "").toUpperCase() !== "GET") return false;
  if (!requestUrl || !selfOrigin) return false;
  let url;
  try {
    url = new URL(requestUrl, selfOrigin);
  } catch (_) {
    return false;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return false;
  if (url.origin !== selfOrigin) return false;
  if (isBlockedHost(url.hostname)) return false;
  const pathname = url.pathname || "";
  if (/(?:^|\/)(v1|api)(?:\/|$)/i.test(pathname)) return false;
  if (pathname.indexOf("/__/") === 0) return false;
  if (/\/sw\.js$/i.test(pathname)) return false;
  return true;
}

function isCacheableResponse(res) {
  return !!(res && res.ok && res.status === 200 && (!res.type || res.type === "basic"));
}

function matchNavigationFallback(cache) {
  return cache.match("./index.html").then(function (res) {
    if (res) return res;
    return cache.match("./");
  });
}

self.addEventListener("install", function (event) {
  // Controlled update: do NOT call self.skipWaiting() here; wait for user confirmation.
  event.waitUntil(
    caches.open(CACHE_NAME).then(function (cache) {
      return cache.addAll(PRECACHE_URLS);
    })
  );
});

self.addEventListener("message", function (event) {
  if (event && event.data && event.data.type === "SKIP_WAITING") {
    self.skipWaiting();
  }
});

self.addEventListener("activate", function (event) {
  event.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(
        keys.map(function (key) {
          if (key.indexOf(CACHE_PREFIX) === 0 && key !== CACHE_NAME) {
            return caches.delete(key);
          }
          return false;
        })
      );
    }).then(function () {
      if (self.clients && typeof self.clients.claim === "function") {
        return self.clients.claim();
      }
      return undefined;
    })
  );
});

self.addEventListener("fetch", function (event) {
  const req = event && event.request;
  if (!req) return;
  const selfOrigin = self.location && self.location.origin ? self.location.origin : "";
  if (!shouldHandleRequest(req.url, req.method, selfOrigin)) return;

  if (req.mode === "navigate") {
    event.respondWith(
      fetch(req).then(function (networkRes) {
        if (isCacheableResponse(networkRes)) {
          const copy = typeof networkRes.clone === "function" ? networkRes.clone() : networkRes;
          caches.open(CACHE_NAME).then(function (cache) {
            return cache.put("./index.html", copy);
          }).catch(function () {});
        }
        return networkRes;
      }).catch(function () {
        return caches.open(CACHE_NAME).then(matchNavigationFallback);
      })
    );
    return;
  }

  event.respondWith(
    caches.open(CACHE_NAME).then(function (cache) {
      return cache.match(req).then(function (cached) {
        if (cached) return cached;
        return fetch(req).then(function (networkRes) {
          if (isCacheableResponse(networkRes)) {
            const copy = typeof networkRes.clone === "function" ? networkRes.clone() : networkRes;
            cache.put(req, copy).catch(function () {});
          }
          return networkRes;
        });
      });
    })
  );
});

self.__SANCTUARY_SW__ = {
  CACHE_VERSION: CACHE_VERSION,
  CACHE_PREFIX: CACHE_PREFIX,
  CACHE_NAME: CACHE_NAME,
  PRECACHE_URLS: PRECACHE_URLS.slice(),
  shouldHandleRequest: shouldHandleRequest
};
