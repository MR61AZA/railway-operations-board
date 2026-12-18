/*
 * Traffic widget: road and lane closures near the chosen station, from
 * National Highways (England's motorways and major A roads only), fetched
 * through the site's Worker which holds the key.
 */
(function () {
  "use strict";

  const OS = window.DashboardOS;
  const FETCH_EVERY = 5 * 60 * 1000;
  const RADIUS_KM = 25;
  const cache = new Map(); // station -> { at, data, error, pending }

  function h(tag, cls, text) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text !== undefined) el.textContent = text;
    return el;
  }

  function load(station, coords, onDone) {
    let entry = cache.get(station);
    if (!entry) {
      entry = { at: 0, data: null, error: null, pending: false };
      cache.set(station, entry);
    }
    if (!entry.pending && Date.now() - entry.at > FETCH_EVERY) {
      entry.pending = true;
      const q = new URLSearchParams({ lat: coords[0], lon: coords[1], radius: RADIUS_KM });
      fetch("/api/traffic?" + q.toString())
        .then((r) => r.json().then((b) => (r.ok ? b : Promise.reject(new Error(r.status === 503 ? "not-set-up" : b.error || "HTTP " + r.status)))))
        .then((data) => { entry.data = data; entry.error = null; entry.at = Date.now(); })
        .catch((err) => { entry.error = err.message; entry.at = Date.now() - FETCH_EVERY + 120000; })
        .finally(() => { entry.pending = false; onDone(); });
    }
    return entry;
  }

  // Split flap traffic: one row per closure, kind, road text and end time.
  function drawFlap(el, config, network, entry) {
    if (!el._flap) {
      el.innerHTML = "";
      const head = h("header", "board-title");
      head.appendChild(h("span", "board-title-main", "Traffic"));
      head.appendChild(h("span", "board-title-sub", "Within " + RADIUS_KM + " km of " + network.stations[config.station]));
      el.appendChild(head);
      el._flap = OS.SplitFlap.create(el, [
        { label: "Type", width: 11 },
        { label: "Where", width: 12 },
        { label: "Until", width: 5, align: "right" },
      ], 4);
    }
    if (!entry.data) {
      const msg = entry.error === "not-set-up" ? "Not set up yet" : entry.error ? "Unavailable" : "Loading";
      el._flap.set([{ cells: ["", msg, ""] }]);
      return;
    }
    const items = entry.data.items;
    if (!items.length) {
      el._flap.set([{ cells: ["All clear", "Major roads", ""] }]);
      return;
    }
    el._flap.set(items.slice(0, 4).map((c) => ({
      cells: [c.kind, c.description, c.until ? network.formatTime(new Date(c.until)) : ""],
      tones: [c.unplanned ? "flap-tone-bad" : null, null, null],
    })));
  }

  function draw(el, config, network, entry) {
    if (config.boardStyle === "flap") return drawFlap(el, config, network, entry);
    const key = JSON.stringify([config.station, entry.data && entry.data.items, entry.error]);
    if (el.dataset.key === key) return;
    el.dataset.key = key;
    el.innerHTML = "";

    const head = h("header", "board-title");
    head.appendChild(h("span", "board-title-main", "Traffic"));
    head.appendChild(h("span", "board-title-sub", "Within " + RADIUS_KM + " km of " + network.stations[config.station]));
    el.appendChild(head);

    if (!entry.data) {
      const msg = entry.error === "not-set-up" ? "Traffic key not set up yet"
        : entry.error ? "Traffic unavailable" : "Loading traffic";
      el.appendChild(h("div", "weather-message", msg));
      return;
    }

    const items = entry.data.items;
    if (!items.length) {
      el.appendChild(h("div", "traffic-clear", "No closures reported on major roads nearby"));
    }
    items.slice(0, 5).forEach((c) => {
      const row = h("div", "traffic-row");
      row.appendChild(h("span", "traffic-kind" + (c.unplanned ? " traffic-unplanned" : ""), c.kind));
      row.appendChild(h("span", "traffic-desc", c.description));
      if (c.until) row.appendChild(h("span", "weather-dim", "until " + network.formatTime(new Date(c.until))));
      el.appendChild(row);
    });
    el.appendChild(h("div", "sample-badge", "National Highways: motorways and major A roads in England"));
  }

  OS.register({
    id: "traffic",
    name: "Traffic (National Highways)",
    refreshMs: 60000,
    render(el, ctx) {
      const { config, network } = ctx;
      const coords = network.coords[config.station];
      if (!coords) {
        el.textContent = "No location for this station";
        return;
      }
      const entry = load(config.station, coords, () => {
        if (el.isConnected) draw(el, config, network, cache.get(config.station));
      });
      draw(el, config, network, entry);
    },
  });
})();
