/*
 * Weather widget: current conditions and the next few hours at the chosen
 * station, from Open-Meteo (https://open-meteo.com). No account or key is
 * needed for non-commercial use. Data is fetched at most every 10 minutes.
 */
(function () {
  "use strict";

  const OS = window.DashboardOS;
  const FETCH_EVERY = 10 * 60 * 1000;
  const HOURS = 6;
  const cache = new Map(); // station code -> { at, data } or { at, error }

  // WMO weather codes, shortened to fit a board.
  const CODES = {
    0: "Clear", 1: "Mostly clear", 2: "Partly cloudy", 3: "Overcast",
    45: "Fog", 48: "Freezing fog",
    51: "Light drizzle", 53: "Drizzle", 55: "Heavy drizzle",
    56: "Freezing drizzle", 57: "Freezing drizzle",
    61: "Light rain", 63: "Rain", 65: "Heavy rain",
    66: "Freezing rain", 67: "Freezing rain",
    71: "Light snow", 73: "Snow", 75: "Heavy snow", 77: "Snow grains",
    80: "Showers", 81: "Heavy showers", 82: "Violent showers",
    85: "Snow showers", 86: "Heavy snow showers",
    95: "Thunderstorm", 96: "Storm, hail", 99: "Storm, hail",
  };

  function describe(code) {
    return CODES[code] || "Unknown";
  }

  function h(tag, cls, text) {
    const el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text !== undefined) el.textContent = text;
    return el;
  }

  function url(lat, lon) {
    const p = new URLSearchParams({
      latitude: String(lat),
      longitude: String(lon),
      current: "temperature_2m,apparent_temperature,weather_code,wind_speed_10m",
      hourly: "temperature_2m,weather_code,precipitation_probability",
      forecast_hours: String(HOURS + 1),
      timezone: "Europe/London",
      wind_speed_unit: "mph",
    });
    return "https://api.open-meteo.com/v1/forecast?" + p.toString();
  }

  function load(station, coords) {
    const hit = cache.get(station);
    if (hit && (hit.pending || Date.now() - hit.at < FETCH_EVERY)) return hit;
    const entry = { at: Date.now(), pending: true, data: hit && hit.data };
    cache.set(station, entry);
    entry.promise = fetch(url(coords[0], coords[1]))
      .then((r) => {
        if (!r.ok) throw new Error("HTTP " + r.status);
        return r.json();
      })
      .then((data) => cache.set(station, { at: Date.now(), data }))
      .catch((err) => {
        console.error("Weather:", err);
        // Keep showing the last good forecast if there is one; retry in 2 minutes.
        cache.set(station, { at: Date.now() - FETCH_EVERY + 120000, data: entry.data, error: true });
      });
    return entry;
  }

  function nextHours(data) {
    const c = data.current, hourly = data.hourly, out = [];
    for (let i = 0; i < hourly.time.length && out.length < HOURS; i++) {
      if (hourly.time[i] <= c.time) continue;
      out.push(i);
    }
    return out;
  }

  // Split flap weather: now on two rows, then the next hours as a little timetable.
  function drawFlap(el, config, network, entry) {
    const data = entry.data;
    if (!el._flapNow) {
      el.innerHTML = "";
      const head = h("header", "board-title");
      head.appendChild(h("span", "board-title-main", "Weather"));
      head.appendChild(h("span", "board-title-sub", network.stations[config.station]));
      el.appendChild(head);
      el._flapNow = OS.SplitFlap.create(el, [{ width: 18 }], 2);
      el._flapHours = OS.SplitFlap.create(el, [
        { label: "Time", width: 5 },
        { label: "Temp", width: 4, align: "right" },
        { label: "Rain", width: 4, align: "right" },
      ], 3);
    }
    if (!data) {
      el._flapNow.set([{ cells: [entry.error ? "Unavailable" : "Loading"] }]);
      el._flapHours.set([]);
      return;
    }
    const c = data.current;
    el._flapNow.set([
      { cells: [Math.round(c.temperature_2m) + "°C " + describe(c.weather_code)] },
      { cells: ["Feels " + Math.round(c.apparent_temperature) + "° " + Math.round(c.wind_speed_10m) + "mph"] },
    ]);
    el._flapHours.set(nextHours(data).slice(0, 3).map((i) => ({
      cells: [data.hourly.time[i].slice(11, 16), Math.round(data.hourly.temperature_2m[i]) + "°", (data.hourly.precipitation_probability[i] || 0) + "%"],
    })));
  }

  function draw(el, config, network, entry) {
    if (config.boardStyle === "flap") return drawFlap(el, config, network, entry);
    const data = entry.data;
    const key = JSON.stringify([config.station, data && data.current && data.current.time, !!entry.error]);
    if (el.dataset.key === key) return;
    el.dataset.key = key;
    el.innerHTML = "";

    const head = h("header", "board-title");
    head.appendChild(h("span", "board-title-main", "Weather"));
    head.appendChild(h("span", "board-title-sub", network.stations[config.station]));
    el.appendChild(head);

    if (!data) {
      el.appendChild(h("div", "weather-message", entry.error ? "Weather unavailable" : "Loading weather"));
      return;
    }

    const c = data.current;
    const now = h("div", "weather-now");
    now.appendChild(h("span", "weather-temp", Math.round(c.temperature_2m) + "°C"));
    const detail = h("span", "weather-detail");
    detail.appendChild(h("span", null, describe(c.weather_code)));
    detail.appendChild(h("span", "weather-dim", "Feels " + Math.round(c.apparent_temperature) + "°  Wind " + Math.round(c.wind_speed_10m) + " mph"));
    now.appendChild(detail);
    el.appendChild(now);

    // Next hours, starting from the hour after the current reading.
    const hourly = data.hourly;
    const strip = h("div", "weather-hours");
    let shown = 0;
    for (let i = 0; i < hourly.time.length && shown < HOURS; i++) {
      if (hourly.time[i] <= c.time) continue;
      const cell = h("div", "weather-hour");
      cell.appendChild(h("span", "weather-dim", hourly.time[i].slice(11, 16)));
      cell.appendChild(h("span", null, Math.round(hourly.temperature_2m[i]) + "°"));
      cell.appendChild(h("span", "weather-dim", (hourly.precipitation_probability[i] || 0) + "%"));
      cell.title = describe(hourly.weather_code[i]);
      strip.appendChild(cell);
      shown++;
    }
    el.appendChild(strip);
    if (entry.error) el.appendChild(h("div", "sample-badge", "Weather update failed, showing last forecast"));
  }

  OS.register({
    id: "weather",
    name: "Weather",
    refreshMs: 30000,
    render(el, ctx) {
      const { config, network } = ctx;
      const coords = network.coords[config.station];
      if (!coords) {
        el.textContent = "No location for this station";
        return;
      }
      const entry = load(config.station, coords);
      draw(el, config, network, entry);
      if (entry.promise) {
        entry.promise.then(() => {
          if (el.isConnected) draw(el, config, network, cache.get(config.station));
        });
      }
    },
  });
})();
