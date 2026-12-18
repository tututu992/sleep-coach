// Service Worker：网络优先 + 缓存回退（离线可用，且开发阶段能及时拿到最新资源）
const CACHE_NAME = "sleep-coach-v5";
const ASSETS = ["./", "./index.html", "./style.css", "./app.js", "./manifest.json", "./icon.svg", "./icon-192.png", "./icon-512.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(ASSETS))
  );
  self.skipWaiting();
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(
        keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener("fetch", (event) => {
  // 只处理 GET 请求
  if (event.request.method !== "GET") return;

  // 跨域请求（如 CDN 的 AI SDK）不缓存、直接放行，避免 opaque 响应缓存失败
  const url = new URL(event.request.url);
  if (url.origin !== self.location.origin) return;

  event.respondWith(
    fetch(event.request)
      .then((response) => {
        // 网络成功：更新缓存，返回最新内容
        const copy = response.clone();
        caches.open(CACHE_NAME).then((cache) => cache.put(event.request, copy));
        return response;
      })
      .catch(() => {
        // 网络失败（离线）：回退到缓存
        return caches.match(event.request).then((cached) => cached || caches.match("./index.html"));
      })
  );
});
