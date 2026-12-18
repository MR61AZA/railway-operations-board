/*
 * Hills Cafe bus board (hills-cafe.html): next bus into High Wycombe from
 * Herbert Road South, the next bus coming round the Micklefield loop, and the
 * dashboard's weather widget. Live data comes from /api/hills-cafe.
 *
 * Add ?demo=1 to the address to see made-up times (for checking the design
 * before the bus data key is set up).
 */
(function () {
  "use strict";

  const REFRESH_MS = 30000;
  const CAFE = [51.6277, -0.7135]; // Hills Cafe, Micklefield Road
  const demo = new URLSearchParams(location.search).has("demo");

  // The weather widget registers itself with DashboardOS. This page only needs
  // that one widget, so give it a tiny stand-in and draw it into our panel.
  const widgets = {};
  window.DashboardOS = { register: (w) => (widgets[w.id] = w) };

  function h(tag, cls, text) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text !== undefined) el.textContent = text;
    return el;
  }

  function minsText(m) {
    return m <= 0 ? "Due" : m + " min";
  }

  function where(row) {
    if (row.via === "terminus") return "Waiting at Woodside Road, leaves " + row.leaves;
    if (row.via === "loop") return "On the loop now, near " + row.near;
    return "Still coming from town, near " + row.near;
  }

  function drawTown(el, rows) {
    el.innerHTML = "";
    if (!rows.length) {
      el.appendChild(h("div", "hc-message", "No buses on the road right now"));
      return;
    }
    const first = rows[0];
    const big = h("div", "hc-big");
    big.appendChild(h("span", "hc-mins", minsText(first.mins)));
    big.appendChild(h("span", "hc-at", first.line + "  " + first.at));
    el.appendChild(big);
    el.appendChild(h("div", "hc-where", where(first)));
    if (rows.length > 1) {
      const then = h("div", "hc-then");
      then.appendChild(h("span", "hc-label", "Then"));
      rows.slice(1).forEach((r) => then.appendChild(h("span", null, minsText(r.mins) + " (" + r.at + ")")));
      el.appendChild(then);
    }
  }

  function drawLoop(el, rows) {
    el.innerHTML = "";
    if (!rows.length) {
      el.appendChild(h("div", "hc-message", "No bus heading this way from town right now"));
      return;
    }
    const first = rows[0];
    const big = h("div", "hc-big");
    big.appendChild(h("span", "hc-mins", minsText(first.mins)));
    big.appendChild(h("span", "hc-at", first.line + "  " + first.at));
    el.appendChild(big);
    el.appendChild(h("div", "hc-where", "Now near " + first.near));
    el.appendChild(h("div", "hc-back", "Back this side for town about " + first.backAt));
  }

  function showError(text) {
    ["hc-town", "hc-loop"].forEach((id) => {
      const el = document.getElementById(id);
      el.innerHTML = "";
      el.appendChild(h("div", "hc-message", text));
    });
  }

  function demoData() {
    const now = Date.now();
    const at = (m) => new Date(now + m * 60000).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
    return {
      toTown: [
        { line: "32", mins: 4, at: at(4), near: "Ash Hill School", via: "loop" },
        { line: "32A", mins: 17, at: at(17), near: "Hennerton Way North", via: "town" },
        { line: "32", mins: 33, at: at(33), near: "High Street", via: "town" },
      ],
      intoLoop: [{ line: "32A", mins: 3, at: at(3), near: "Hennerton Way North", backAt: at(17) }],
    };
  }

  let failures = 0;
  async function loadBuses() {
    let data;
    if (demo) {
      data = demoData();
    } else {
      try {
        const res = await fetch("/api/hills-cafe", { cache: "no-store" });
        data = await res.json();
        if (!res.ok) throw new Error(data.error || "HTTP " + res.status);
        failures = 0;
      } catch (err) {
        console.error("Buses:", err);
        if (++failures >= 2 || !document.querySelector(".hc-big")) {
          showError(/key/i.test(String(err.message)) ? "Live bus times are not switched on yet" : "Bus times unavailable, trying again");
        }
        return;
      }
    }
    drawTown(document.getElementById("hc-town"), data.toTown || []);
    drawLoop(document.getElementById("hc-loop"), data.intoLoop || []);
    document.body.classList.toggle("hc-stale", Boolean(data.stale));
  }

  function tickClock() {
    document.getElementById("hc-clock").textContent = new Date().toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  }

  function drawWeather() {
    const w = widgets.weather;
    if (!w) return;
    w.render(document.getElementById("hc-weather"), {
      config: { station: "HILLS" },
      network: { stations: { HILLS: "Micklefield" }, coords: { HILLS: CAFE } },
      now: new Date(),
    });
  }

  window.HillsCafe = {
    start() {
      tickClock();
      setInterval(tickClock, 1000);
      loadBuses();
      setInterval(loadBuses, REFRESH_MS);
      drawWeather();
      setInterval(drawWeather, widgets.weather ? widgets.weather.refreshMs : 30000);
    },
  };
})();
