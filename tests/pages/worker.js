// Answers everything itself, like the ones that keep a site working offline.
addEventListener("install", () => skipWaiting());
addEventListener("activate", (event) => event.waitUntil(clients.claim()));
addEventListener("fetch", (event) => {
  event.respondWith(
    caches.open("all").then(async (cache) => {
      const known = await cache.match(event.request);
      if (known) return known;
      const answer = await fetch(event.request);
      if (answer.ok) await cache.put(event.request, answer.clone());
      return answer;
    }),
  );
});
