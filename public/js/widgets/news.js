/*
 * News ticker: Sky News headlines, fetched through the site's Worker
 * (/api/news) because browsers can't read the RSS feed directly.
 * Headlines are credited to Sky News. Personal, non-commercial use.
 */
(function () {
  "use strict";

  const OS = window.DashboardOS;
  const FETCH_EVERY = 10 * 60 * 1000;
  const cache = new Map(); // feed -> { at, data, pending }

  function load(feed, onData) {
    let entry = cache.get(feed);
    if (!entry) {
      entry = { at: 0, data: null, pending: false };
      cache.set(feed, entry);
    }
    if (!entry.pending && Date.now() - entry.at > FETCH_EVERY) {
      entry.pending = true;
      fetch("/api/news?feed=" + encodeURIComponent(feed))
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error("HTTP " + r.status))))
        .then((data) => { entry.data = data; entry.at = Date.now(); onData(); })
        .catch((err) => { entry.at = Date.now() - FETCH_EVERY + 120000; console.error("News:", err); })
        .finally(() => { entry.pending = false; });
    }
    return entry.data;
  }

  function draw(el, feed, data) {
    const text = data && data.items && data.items.length
      ? data.items.map((i) => i.title).join("   •   ")
      : "Loading headlines";
    if (el.dataset.text === text) return; // don't restart the scroll
    el.dataset.text = text;
    el.innerHTML = "";

    const label = document.createElement("a");
    label.className = "news-label";
    label.textContent = "Sky News";
    label.href = "https://news.sky.com/";
    label.target = "_blank";
    label.rel = "noopener";

    const track = document.createElement("div");
    track.className = "ticker-track";
    const span = document.createElement("span");
    span.className = "marquee";
    span.textContent = text;
    span.style.setProperty("--marquee-time", Math.max(20, text.length * 0.22) + "s");
    track.appendChild(span);

    el.appendChild(label);
    el.appendChild(track);
  }

  OS.register({
    id: "news",
    name: "News headlines (Sky News)",
    refreshMs: 60000,
    render(el, ctx) {
      const feed = ctx.config.newsFeed;
      const data = load(feed, () => { if (el.isConnected) draw(el, feed, cache.get(feed).data); });
      draw(el, feed, data);
    },
  });
})();
