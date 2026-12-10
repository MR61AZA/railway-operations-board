/*
 * Sample rail network and timetable generator.
 *
 * This is NOT live data. It builds a believable, repeatable timetable from a
 * few route patterns so the board has something real-looking to show until a
 * live feed (Darwin, Realtime Trains, Open Rail Data) is plugged in.
 *
 * To swap in live data later, replace DashboardOS.network.departures() and
 * DashboardOS.network.arrivals() with functions that return the same shape.
 */
(function () {
  "use strict";

  const STATIONS = {
    MYB: "London Marylebone",
    HOH: "Harrow-on-the-Hill",
    AMR: "Amersham",
    GMN: "Great Missenden",
    WEN: "Wendover",
    AYS: "Aylesbury",
    BCF: "Beaconsfield",
    HWY: "High Wycombe",
    PRR: "Princes Risborough",
    BCS: "Bicester North",
    BAN: "Banbury",
    LMS: "Leamington Spa",
    WRW: "Warwick",
    DDG: "Dorridge",
    SOL: "Solihull",
    BMO: "Birmingham Moor Street",
    BIT: "Bicester Village",
    OXP: "Oxford Parkway",
    OXF: "Oxford",
  };


  // Approximate station locations (latitude, longitude), used by the weather widget.
  const COORDS = {
    MYB: [51.5225, -0.1631], HOH: [51.5793, -0.3371], AMR: [51.6744, -0.6075],
    GMN: [51.7035, -0.7089], WEN: [51.7594, -0.7473], AYS: [51.8137, -0.8152],
    BCF: [51.6112, -0.6438], HWY: [51.6295, -0.7454], PRR: [51.7175, -0.8437],
    BCS: [51.9036, -1.1504], BAN: [52.0604, -1.3280], LMS: [52.2845, -1.5361],
    WRW: [52.2864, -1.5818], DDG: [52.3720, -1.7529], SOL: [52.4144, -1.7883],
    BMO: [52.4791, -1.8924], BIT: [51.8935, -1.1484], OXP: [51.8044, -1.2741],
    OXF: [51.7535, -1.2700],
  };

  // Add every UK station (from js/stations-uk.js) so any station can be chosen.
  // Live data and weather work anywhere; the sample timetable only covers the
  // routes below.
  (window.DashboardOS && window.DashboardOS.ukStations || []).forEach(([crs, name, lat, lon]) => {
    if (!STATIONS[crs]) STATIONS[crs] = name;
    if (!COORDS[crs]) COORDS[crs] = [lat, lon];
  });

  // Each route: stops with minutes from London, and how often trains run.
  // "downFirst" and "upFirst" are the minute past the hour of the first train
  // from each end. Times are approximate and for display only.
  const ROUTES = [
    {
      id: "BHM",
      stops: [["MYB", 0], ["BCF", 22], ["HWY", 28], ["PRR", 38], ["BCS", 52], ["BAN", 68],
              ["LMS", 85], ["WRW", 90], ["DDG", 102], ["SOL", 108], ["BMO", 118]],
      every: 30, downFirst: 10, upFirst: 15,
    },
    {
      id: "OXF",
      stops: [["MYB", 0], ["HWY", 27], ["BIT", 52], ["OXP", 60], ["OXF", 68]],
      every: 30, downFirst: 40, upFirst: 5,
    },
    {
      id: "AYS",
      stops: [["MYB", 0], ["HOH", 13], ["AMR", 33], ["GMN", 43], ["WEN", 50], ["AYS", 58]],
      every: 30, downFirst: 27, upFirst: 20,
    },
  ];

  const FIRST_TRAIN = 6 * 60;      // 06:00
  const LAST_TRAIN = 23 * 60 + 30; // 23:30

  // Small deterministic hash so the same train always gets the same delay.
  function hash(str) {
    let h = 2166136261;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0) / 4294967295;
  }

  function startOfDay(date) {
    const d = new Date(date);
    d.setHours(0, 0, 0, 0);
    return d;
  }

  function addMinutes(date, mins) {
    return new Date(date.getTime() + mins * 60000);
  }

  // Build every train on every route for the given service day.
  function servicesForDay(day) {
    const services = [];
    const dayKey = day.toISOString().slice(0, 10);
    for (const route of ROUTES) {
      const length = route.stops[route.stops.length - 1][1];
      for (const dir of ["down", "up"]) {
        const pattern = dir === "down"
          ? route.stops
          : route.stops.slice().reverse().map(([crs, m]) => [crs, length - m]);
        const first = dir === "down" ? route.downFirst : route.upFirst;
        for (let h = 0; h < 24; h++) {
          for (let m = first % route.every; m < 60; m += route.every) {
            const origin = h * 60 + m;
            if (origin < FIRST_TRAIN || origin > LAST_TRAIN) continue;
            const id = `${route.id}-${dir}-${dayKey}-${origin}`;
            const r = hash(id);
            let delay = 0;
            let cancelled = false;
            if (r < 0.03) cancelled = true;
            else if (r < 0.17) delay = 1 + Math.floor(hash(id + "d") * 12);
            services.push({
              id,
              route: route.id,
              direction: dir,
              cancelled,
              delay,
              calls: pattern.map(([crs, mins]) => ({
                crs,
                name: STATIONS[crs],
                time: addMinutes(day, origin + mins),
              })),
            });
          }
        }
      }
    }
    return services;
  }

  function platformFor(crs, service) {
    if (crs === "MYB") return String(1 + Math.floor(hash(service.id + "p") * 6));
    return service.direction === "down" ? "1" : "2";
  }

  function statusFor(service, scheduled) {
    if (service.cancelled) return { text: "Cancelled", kind: "bad" };
    if (service.delay === 0) return { text: "On time", kind: "ok" };
    const exp = addMinutes(scheduled, service.delay);
    return { text: "Exp " + formatTime(exp), kind: "late", expected: exp };
  }

  function formatTime(date) {
    return date.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
  }

  // Trains that call at `crs` in the next `hours` hours.
  // Options: towards (CRS a train must call at later on), limit.
  function departures(crs, now, opts) {
    const options = opts || {};
    const limit = options.limit || 10;
    const until = addMinutes(now, (options.hours || 3) * 60);
    const today = startOfDay(now);
    const days = [addMinutes(today, -1440), today, addMinutes(today, 1440)];
    const rows = [];
    for (const day of days) {
      for (const s of servicesForDay(day)) {
        const idx = s.calls.findIndex((c) => c.crs === crs);
        if (idx === -1 || idx === s.calls.length - 1) continue; // terminates here
        const call = s.calls[idx];
        const leaves = addMinutes(call.time, s.delay);
        if (leaves < addMinutes(now, -1) || call.time > until) continue;
        const after = s.calls.slice(idx + 1);
        if (options.towards && !after.some((c) => c.crs === options.towards)) continue;
        rows.push({
          scheduled: call.time,
          destination: s.calls[s.calls.length - 1].name,
          platform: platformFor(crs, s),
          status: statusFor(s, call.time),
          callingAt: after.map((c) => c.name),
          direction: s.direction,
        });
      }
    }
    rows.sort((a, b) => a.scheduled - b.scheduled);
    return label(rows.slice(0, limit));
  }

  function label(rows) {
    rows.source = "sample";
    rows.label = "Sample timetable, not live";
    return rows;
  }

  // Trains that arrive at `crs` (including ones that terminate here).
  function arrivals(crs, now, opts) {
    const options = opts || {};
    const limit = options.limit || 10;
    const until = addMinutes(now, (options.hours || 3) * 60);
    const today = startOfDay(now);
    const days = [addMinutes(today, -1440), today, addMinutes(today, 1440)];
    const rows = [];
    for (const day of days) {
      for (const s of servicesForDay(day)) {
        const idx = s.calls.findIndex((c) => c.crs === crs);
        if (idx <= 0) continue; // starts here or doesn't call
        const call = s.calls[idx];
        const arrives = addMinutes(call.time, s.delay);
        if (arrives < addMinutes(now, -1) || call.time > until) continue;
        rows.push({
          scheduled: call.time,
          origin: s.calls[0].name,
          platform: platformFor(crs, s),
          status: statusFor(s, call.time),
          direction: s.direction,
        });
      }
    }
    rows.sort((a, b) => a.scheduled - b.scheduled);
    return label(rows.slice(0, limit));
  }

  // Stations reachable directly from `crs`, for the "towards" filter.
  function destinationsFrom(crs) {
    const set = new Set();
    for (const route of ROUTES) {
      const codes = route.stops.map(([c]) => c);
      if (!codes.includes(crs)) continue;
      codes.forEach((c) => { if (c !== crs) set.add(c); });
    }
    return Array.from(set).sort((a, b) => STATIONS[a].localeCompare(STATIONS[b]));
  }

  window.DashboardOS = window.DashboardOS || {};
  window.DashboardOS.network = {
    stations: STATIONS,
    coords: COORDS,
    departures,
    arrivals,
    destinationsFrom,
    formatTime,
    isSample: true,
  };
})();
