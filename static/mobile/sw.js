const key = "greenpack-field-13.1";
self.oninstall = (e) =>
  e.waitUntil(
    caches
      .open(key)
      .then((c) =>
        c.addAll([
          "./",
          "field.css",
          "field.js",
          "icon.png",
          "small.png",
          "app.webmanifest",
        ]),
      )
      .then(() => self.skipWaiting()),
  );
self.onactivate = (e) =>
  e.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith("greenpack-field-") && k !== key)
            .map((k) => caches.delete(k)),
        ),
      )
      .then(() => self.clients.claim()),
  );
self.onfetch = (e) => {
  if (e.request.method === "GET")
    e.respondWith(
      caches
        .open(key)
        .then((c) => c.match(e.request))
        .then((hit) => hit || fetch(e.request)),
    );
};
