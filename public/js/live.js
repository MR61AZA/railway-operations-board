/*
 * Live train data layer.
 *
 * Asks the site's own Worker (/api/board) for live departures and arrivals.
 * The Worker holds the secret token, so nothing secret is in the browser.
 * If live data is not set up or not reachable, the boards fall back to the
 * sample timetable and say so on screen.
 *
 * Returned rows keep the same shape as the sample ones, so widgets don't care
 * where data came from. The array carries .source ("live" or "sample").
 */
(function () {
  "use strict";

  const network = window.DashboardOS.network;
  const sample = { departures: network.departures, arrivals: network.arrivals };
  const POLL_MS = 120000;     // Worker caches for 2 minutes anyway
  const STALE_MS = 10 * 60000; // older than this: fall back to sample
  const boards = new Map();    // "HWY|MYB" -> { at, data, pending, failedAt }
  let live = null;             // null = unknown, true/false once checked

  fetch("/api/health")
    .then((r) => (r.ok ? r.json() : { live: false }))
    .then((b) => { live = Boolean(b.live); redraw(); })
    .catch(() => { live = false; redraw(); });

  function redraw() {
    const OS = window.DashboardOS;
    if (OS.refresh) setTimeout(OS.refresh, 0);
  }

  function load(station, towards) {
    const key = station + "|" + (towards || "");
    let entry = boards.get(key);
    if (!entry) {
      entry = { at: 0, data: null, pending: false, failedAt: 0 };
      boards.set(key, entry);
    }
    const now = Date.now();
    const due = now - entry.at > POLL_MS && now - entry.failedAt > 60000;
    if (live && due && !entry.pending) {
      entry.pending = true;
      const q = new URLSearchParams({ station });
      if (towards) q.set("towards", towards);
      fetch("/api/board?" + q.toString())
        .then((r) => (r.ok ? r.json() : Promise.reject(new Error("HTTP " + r.status))))
        .then((data) => { entry.data = data; entry.at = Date.now(); redraw(); })
        .catch((err) => { entry.failedAt = Date.now(); console.error("Live trains:", err); })
        .finally(() => { entry.pending = false; });
    }
    if (entry.data && now - entry.at < STALE_MS) return entry.data;
    return null;
  }

  // True while the first live answer is still on its way: the page has just
  // opened and we don't yet know if live data is set up, or it is and the
  // first board hasn't arrived. The boards then say "Loading live times"
  // instead of flashing the sample timetable.
  function waiting(station, towards) {
    if (live === null) return true;
    const entry = boards.get(station + "|" + (towards || ""));
    return Boolean(live && entry && !entry.data && !entry.failedAt);
  }

  const LOADING = "Loading live times";

  function toRow(r, placeKey) {
    const scheduled = new Date(r.scheduled);
    const expected = r.expected ? new Date(r.expected) : null;
    let status;
    if (r.cancelled) status = { text: "Cancelled", kind: "bad" };
    else if (r.status === "AT_PLATFORM" || r.status === "DEPART_READY" || r.status === "DEPART_PREPARING") status = { text: "At plat", kind: "ok" };
    else if (r.status === "ARRIVING" || r.status === "APPROACHING") status = { text: "Arriving", kind: "ok" };
    else if (expected && Math.round((expected - scheduled) / 60000) >= 1) status = { text: "Exp " + network.formatTime(expected), kind: "late" };
    else status = { text: "On time", kind: "ok" };
    const row = {
      scheduled,
      platform: r.platform || "-",
      platformConfirmed: r.platformConfirmed,
      status,
      callingAt: [],
      bus: r.mode && r.mode !== "TRAIN",
    };
    row[placeKey] = r.place || "";
    return row;
  }

  function tag(rows, source, label) {
    rows.source = source;
    rows.label = label;
    return rows;
  }

  network.departures = function (crs, now, opts) {
    const options = opts || {};
    const data = load(crs, options.towards);
    if (!data && waiting(crs, options.towards)) return tag([], "loading", LOADING);
    if (!data) return tag(sample.departures(crs, now, opts), "sample", "Sample timetable, not live");
    const rows = data.departures.map((r) => toRow(r, "destination")).slice(0, options.limit || 10);
    return tag(rows, "live", "Live data from " + data.source + (data.stale ? " (delayed)" : ""));
  };

  network.arrivals = function (crs, now, opts) {
    const options = opts || {};
    const data = load(crs, "");
    if (!data && waiting(crs, "")) return tag([], "loading", LOADING);
    if (!data) return tag(sample.arrivals(crs, now, opts), "sample", "Sample timetable, not live");
    const rows = data.arrivals.map((r) => toRow(r, "origin")).slice(0, options.limit || 10);
    return tag(rows, "live", "Live data from " + data.source);
  };

  network.isSample = false;
})();
