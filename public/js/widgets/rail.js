/* Rail widgets: departures and arrivals boards. */
(function () {
  "use strict";

  const OS = window.DashboardOS;

  function h(tag, cls, text) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text !== undefined) el.textContent = text;
    return el;
  }

  // Only rebuild when the rows change, so scrolling text doesn't restart.
  function changed(el, data) {
    const key = JSON.stringify(data);
    if (el.dataset.key === key) return false;
    el.dataset.key = key;
    return true;
  }

  function title(text, sub) {
    const head = h("header", "board-title");
    head.appendChild(h("span", "board-title-main", text));
    if (sub) head.appendChild(h("span", "board-title-sub", sub));
    return head;
  }

  // Realtime Trains' terms require a visible credit linking to their site.
  // On a cafe TV (tiles layout) nobody can tap a link, so the credit is small
  // plain text that still names the site.
  function sourceBadge(rows, config) {
    if (!rows.label) return null;
    // While loading, the dot matrix board says so in its rows; a flap board says it here.
    if (rows.source === "loading" && config.boardStyle !== "flap") return null;
    if (rows.source !== "live") return h("div", "sample-badge", rows.label);
    if (config.layout === "tiles") return h("div", "sample-badge credit", rows.label + " · realtimetrains.co.uk");
    const badge = h("div", "sample-badge live-badge");
    const link = h("a", null, rows.label + " (realtimetrains.co.uk)");
    link.href = "https://www.realtimetrains.co.uk/";
    link.target = "_blank";
    link.rel = "noopener";
    badge.appendChild(link);
    return badge;
  }

  // Platforms not yet confirmed are shown dimmer, like a prediction.
  function platCell(r) {
    const el = h("span", "col-plat" + (r.platformConfirmed === false ? " plat-predicted" : ""), r.platform);
    if (r.platformConfirmed === false) el.title = "Planned or predicted platform, not yet confirmed";
    return el;
  }

  // Split flap style: the board is built once and then only the characters
  // that change flip, so it is never rebuilt on a refresh.
  const TONE = { bad: "flap-tone-bad", late: "flap-tone-late" };

  // A flap board has a fixed number of letters, so long names are shortened
  // the way real boards do it before anything is cut off.
  const SHORT = [[/\bInternational\b/i, "Intl"], [/\bParkway\b/i, "Pkwy"], [/\bStreet\b/i, "St"],
    [/\bRoad\b/i, "Rd"], [/\bJunction\b/i, "Jn"], [/\bCentral\b/i, "Ctrl"], [/\bAirport\b/i, "Apt"]];
  function shorten(name, width) {
    let t = String(name || "");
    for (const [re, abbr] of SHORT) {
      if (t.length <= width) break;
      t = t.replace(re, abbr);
    }
    return t;
  }

  function flapBoard(el, key, heading, columns, rowCount) {
    if (el.dataset.flapKey !== key || !el._flap) {
      el.innerHTML = "";
      delete el.dataset.key;
      el.dataset.flapKey = key;
      el.appendChild(heading);
      el._flap = OS.SplitFlap.create(el, columns, rowCount);
      el._badge = null;
    }
    return el._flap;
  }

  function flapBadge(el, rows, config) {
    const badge = sourceBadge(rows, config);
    const text = badge ? badge.textContent : "";
    if (el._badgeText === text) return;
    el._badgeText = text;
    if (el._badge) el._badge.remove();
    el._badge = badge;
    if (badge) el.appendChild(badge);
  }

  function clearFlap(el) {
    if (!el._flap) return;
    el._flap = null;
    el._badge = null;
    el._badgeText = undefined;
    delete el.dataset.flapKey;
  }

  OS.register({
    id: "departures",
    name: "Departures",
    refreshMs: 15000,
    render(el, ctx) {
      const { config, now, network } = ctx;
      const rows = network.departures(config.station, now, {
        towards: config.towards,
        limit: config.rows,
      });

      if (config.boardStyle === "flap") {
        const station = network.stations[config.station];
        const sub = config.towards ? "Towards " + network.stations[config.towards] : "All trains";
        const board = flapBoard(el, ["dep", config.station, config.towards, config.rows].join("|"),
          title("Departures  " + station, sub), [
            { label: "Time", width: 5 },
            { label: "Destination", width: 18 },
            { label: "Plat", width: 3, align: "center" },
            { label: "Expected", width: 9, align: "right" },
          ], config.rows);
        board.set(rows.map((r) => ({
          cells: [network.formatTime(r.scheduled), shorten(r.destination, 18), r.platform, r.status.text],
          tones: [null, null, r.platformConfirmed === false ? "flap-tone-dim" : null, TONE[r.status.kind]],
        })));
        flapBadge(el, rows, config);
        return;
      }
      clearFlap(el);
      const view = rows.map((r) => [network.formatTime(r.scheduled), r.destination,
        r.platform, r.platformConfirmed, r.status.text, r.callingAt]);
      view.push(rows.label);
      if (!changed(el, [config.station, config.towards, view])) return;

      el.innerHTML = "";
      const station = network.stations[config.station];
      const sub = config.towards ? "Towards " + network.stations[config.towards] : "All trains";
      el.appendChild(title("Departures  " + station, sub));

      const table = h("div", "board");
      const head = h("div", "row row-head");
      ["Time", "Destination", "Plat", "Expected"].forEach((t) => head.appendChild(h("span", null, t)));
      table.appendChild(head);

      if (rows.length === 0) {
        table.appendChild(h("div", "row row-message", rows.source === "loading" ? rows.label : "No more departures shown"));
      }

      rows.forEach((r, i) => {
        const row = h("div", "row" + (r.status.kind === "bad" ? " row-cancelled" : ""));
        row.appendChild(h("span", "col-time", network.formatTime(r.scheduled)));
        row.appendChild(h("span", "col-dest", r.destination));
        row.appendChild(platCell(r));
        row.appendChild(h("span", "col-status status-" + r.status.kind, r.status.text));
        table.appendChild(row);

        if (i === 0 && r.callingAt.length) {
          const calling = h("div", "row row-calling");
          calling.appendChild(h("span", "calling-label", "Calling at:"));
          const track = h("span", "calling-track");
          const text = r.callingAt.join(", ") + ".";
          const m = h("span", "marquee", text);
          m.style.setProperty("--marquee-time", Math.max(12, text.length * 0.3) + "s");
          track.appendChild(m);
          calling.appendChild(track);
          table.appendChild(calling);
        }
      });

      el.appendChild(table);
      const badge = sourceBadge(rows, config);
      if (badge) el.appendChild(badge);
    },
  });

  OS.register({
    id: "arrivals",
    name: "Arrivals",
    refreshMs: 15000,
    render(el, ctx) {
      const { config, now, network } = ctx;
      const rows = network.arrivals(config.station, now, { limit: Math.min(config.rows, 6) });

      if (config.boardStyle === "flap") {
        const count = Math.min(config.rows, 6);
        const board = flapBoard(el, ["arr", config.station, count].join("|"), title("Arrivals"), [
          { label: "Time", width: 5 },
          { label: "From", width: 14 },
          { label: "Plat", width: 3, align: "center" },
          { label: "Expected", width: 9, align: "right" },
        ], count);
        board.set(rows.map((r) => ({
          cells: [network.formatTime(r.scheduled), shorten(r.origin, 14), r.platform, r.status.text],
          tones: [null, null, r.platformConfirmed === false ? "flap-tone-dim" : null, TONE[r.status.kind]],
        })));
        flapBadge(el, rows, config);
        return;
      }
      clearFlap(el);
      const view = rows.map((r) => [network.formatTime(r.scheduled), r.origin, r.platform, r.platformConfirmed, r.status.text]);
      view.push(rows.label);
      if (!changed(el, [config.station, view])) return;

      el.innerHTML = "";
      el.appendChild(title("Arrivals"));
      const table = h("div", "board board-compact");
      const head = h("div", "row row-head");
      ["Time", "From", "Plat", "Expected"].forEach((t) => head.appendChild(h("span", null, t)));
      table.appendChild(head);
      if (rows.length === 0) table.appendChild(h("div", "row row-message", rows.source === "loading" ? rows.label : "No arrivals shown"));
      rows.forEach((r) => {
        const row = h("div", "row" + (r.status.kind === "bad" ? " row-cancelled" : ""));
        row.appendChild(h("span", "col-time", network.formatTime(r.scheduled)));
        row.appendChild(h("span", "col-dest", r.origin));
        row.appendChild(platCell(r));
        row.appendChild(h("span", "col-status status-" + r.status.kind, r.status.text));
        table.appendChild(row);
      });
      el.appendChild(table);
      const badge = sourceBadge(rows, config);
      if (badge) el.appendChild(badge);
    },
  });
})();
