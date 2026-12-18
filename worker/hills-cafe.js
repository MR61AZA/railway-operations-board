/*
 * Hills Cafe bus board: live times for Carousel buses 32 and 32A at
 * Herbert Road South, Micklefield, High Wycombe.
 *
 *   GET /api/hills-cafe -> {
 *     toTown:   next buses from this side (stop 040000003214) into High Wycombe,
 *     intoLoop: next buses arriving from High Wycombe on the other side
 *               (stop 040000003213), each with when it should be back here
 *               heading into town after going round the estate loop,
 *   }
 *
 * Data: live bus positions (SIRI-VM) from the Department for Transport's Bus
 * Open Data Service, under the Open Government Licence. Needs the Worker
 * secret BODS_KEY (free key from https://data.bus-data.dft.gov.uk/).
 *
 * BODS gives where each bus is, not when it reaches a stop. So the Worker
 * places each bus on the route's stop list and turns the distance still to
 * go into minutes, using a speed taken from the timetable (High Street to
 * Herbert Road South is 10 minutes). Times are estimates, shown as such.
 */

import { OUT_32, OUT_32A, IN_32 } from "./hills-cafe-route.js";

const BODS_URL = "https://data.bus-data.dft.gov.uk/api/v1/datafeed/";
const OPERATOR = "CSLB"; // Carousel Buses
const LINES = new Set(["32", "32A"]);
// minLon,minLat,maxLon,maxLat: Booker to Micklefield.
const BOX = "-0.80,51.60,-0.70,51.645";

export const STOP_TO_TOWN = "040000003214"; // adj Herbert Road South, westbound
export const STOP_INTO_LOOP = "040000003213"; // opp Herbert Road South, eastbound
const TERMINUS_NAMES = /micklefield|woodside/i;

const MIN_PER_KM = 3.2; // straight-line km between stops, from the timetable
const LAYOVER_MIN = 6; // typical wait at Woodside Road before heading back
const OFF_ROUTE_KM = 0.5; // further than this from the route: ignore the bus
const STALE_MIN = 10; // ignore positions older than this
const CACHE_SECONDS = 20;

let memo = null; // { at, body }

const PATHS = {
  out32: build(OUT_32),
  out32A: build(OUT_32A),
  in: build(IN_32),
};

// Turn a stop list into points in km (flat projection is fine for a few km)
// with the distance along the route at each stop.
function build(stops) {
  let along = 0;
  return stops.map((s, i) => {
    const p = { atco: s[0], name: s[1], ...km(s[2], s[3]) };
    if (i) {
      const prev = toKm(stops[i - 1]);
      along += Math.hypot(p.x - prev.x, p.y - prev.y);
    }
    p.along = along;
    return p;
  });
}

function toKm(s) {
  return km(s[2], s[3]);
}

function km(lat, lon) {
  return { x: lon * 111.32 * Math.cos((51.62 * Math.PI) / 180), y: lat * 110.57 };
}

function alongAt(path, atco) {
  const stop = path.find((p) => p.atco === atco);
  return stop ? stop.along : null;
}

// Where along the path is this point? Returns { along, off, near } or null.
export function place(path, lat, lon) {
  const p = km(lat, lon);
  let best = null;
  for (let i = 0; i < path.length - 1; i++) {
    const a = path[i];
    const b = path[i + 1];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const len2 = dx * dx + dy * dy || 1e-9;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
    const off = Math.hypot(a.x + t * dx - p.x, a.y + t * dy - p.y);
    if (!best || off < best.off - 0.01) {
      best = { along: a.along + t * (b.along - a.along), off, near: t < 0.5 ? a : b };
    }
  }
  return best && best.off <= OFF_ROUTE_KM ? best : null;
}

export default async function hillsCafe(env, now = Date.now()) {
  if (!env.BODS_KEY) return json({ error: "No bus data key configured (BODS_KEY)" }, 503);
  if (memo && now - memo.at < CACHE_SECONDS * 1000) return json(memo.body, 200, cacheHeader());
  try {
    const p = new URLSearchParams({ boundingBox: BOX, operatorRef: OPERATOR, api_key: env.BODS_KEY });
    const res = await fetch(BODS_URL + "?" + p.toString(), { headers: { Accept: "application/xml" } });
    if (!res.ok) throw new Error("Bus Open Data Service replied " + res.status);
    const body = boardFrom(parseSiri(await res.text()), now);
    memo = { at: now, body };
    return json(body, 200, cacheHeader());
  } catch (err) {
    if (memo) return json({ ...memo.body, stale: true });
    return json({ error: String(err.message || err) }, 502);
  }
}

function cacheHeader() {
  return { "cache-control": `public, max-age=${CACHE_SECONDS}` };
}

function json(body, status = 200, extra = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...extra },
  });
}

// Minimal SIRI-VM reader: one object per VehicleActivity.
export function parseSiri(xml) {
  const out = [];
  const acts = xml.match(/<VehicleActivity\b[\s\S]*?<\/VehicleActivity>/g) || [];
  for (const a of acts) {
    const get = (tag) => {
      const m = a.match(new RegExp("<" + tag + "\\b[^>]*>([^<]*)</" + tag + ">"));
      return m ? m[1].trim() : "";
    };
    const lat = parseFloat(get("Latitude"));
    const lon = parseFloat(get("Longitude"));
    if (!isFinite(lat) || !isFinite(lon)) continue;
    out.push({
      recorded: Date.parse(get("RecordedAtTime")),
      line: get("PublishedLineName") || get("LineRef"),
      direction: get("DirectionRef").toLowerCase(),
      destinationRef: get("DestinationRef"),
      destination: get("DestinationName"),
      originDeparture: Date.parse(get("OriginAimedDepartureTime")),
      vehicle: get("VehicleRef"),
      lat,
      lon,
    });
  }
  return out;
}

// Work out the two lists for the board from the bus positions.
export function boardFrom(buses, now) {
  const latest = new Map();
  for (const b of buses) {
    if (!LINES.has(String(b.line).toUpperCase())) continue;
    if (isFinite(b.recorded) && now - b.recorded > STALE_MIN * 60000) continue;
    const key = b.vehicle || b.lat + "," + b.lon;
    const had = latest.get(key);
    if (!had || (b.recorded || 0) > (had.recorded || 0)) latest.set(key, b);
  }

  const toTown = [];
  const intoLoop = [];
  let placed = 0;
  for (const b of latest.values()) {
    const age = isFinite(b.recorded) ? Math.max(0, Math.min(3, (now - b.recorded) / 60000)) : 0;
    const outbound = TERMINUS_NAMES.test(b.destination) || b.destinationRef === "040000003219" ||
      (!b.destination && b.direction === "outbound");
    const line = String(b.line).toUpperCase();

    if (outbound) {
      const path = line === "32A" ? PATHS.out32A : PATHS.out32;
      const at = place(path, b.lat, b.lon);
      if (!at) continue;
      placed++;
      const wait = startWait(b, at, now);
      const toLoopStop = alongAt(path, STOP_INTO_LOOP) - at.along;
      const toEnd = path[path.length - 1].along - at.along;
      const backHere = wait + toEnd * MIN_PER_KM + LAYOVER_MIN + PATHS.in.find((p) => p.atco === STOP_TO_TOWN).along * MIN_PER_KM - age;
      if (toLoopStop > 0.02) {
        const mins = wait + toLoopStop * MIN_PER_KM - age;
        intoLoop.push(row(b, line, mins, now, at.near.name, { backMins: round(backHere), backAt: clock(now, round(backHere)) }));
        toTown.push(row(b, line, backHere, now, at.near.name, { via: "town" }));
      } else {
        toTown.push(row(b, line, backHere, now, at.near.name, { via: "loop" }));
      }
    } else {
      const path = PATHS.in;
      const at = place(path, b.lat, b.lon);
      if (!at) continue;
      placed++;
      const left = alongAt(path, STOP_TO_TOWN) - at.along;
      if (left < -0.02) continue; // already gone past towards town
      const wait = startWait(b, at, now);
      const mins = wait + Math.max(0, left) * MIN_PER_KM - (wait ? 0 : age);
      toTown.push(row(b, line, mins, now, at.near.name, { via: wait ? "terminus" : "loop", leaves: wait ? clock(now, round(wait)) : null }));
    }
  }

  const byTime = (a, b) => a.mins - b.mins;
  return {
    stop: "Herbert Road South, Micklefield",
    generated: new Date(now).toISOString(),
    source: "Bus Open Data Service (DfT), Open Government Licence v3.0",
    estimate: true,
    tracked: placed,
    toTown: toTown.sort(byTime).slice(0, 3),
    intoLoop: intoLoop.sort(byTime).slice(0, 3),
  };
}

// A bus sitting at the start of its journey leaves at its timetabled time.
function startWait(b, at, now) {
  if (at.along > 0.3 || !isFinite(b.originDeparture)) return 0;
  return Math.max(0, (b.originDeparture - now) / 60000);
}

function row(b, line, mins, now, near, extra) {
  return { line, mins: round(mins), at: clock(now, round(mins)), near, vehicle: b.vehicle || null, ...extra };
}

function round(mins) {
  return Math.max(0, Math.round(mins));
}

function clock(now, mins) {
  return new Date(now + Math.max(0, mins) * 60000).toLocaleTimeString("en-GB", {
    hour: "2-digit",
    minute: "2-digit",
    timeZone: "Europe/London",
  });
}
