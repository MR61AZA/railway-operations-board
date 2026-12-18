/*
 * Dashboard OS Worker.
 *
 * Serves the site from ./public and adds a small API so the browser never
 * sees the train data token:
 *
 *   GET /api/health                       -> { live: true|false }
 *   GET /api/board?station=HWY&towards=MYB -> departures and arrivals
 *   GET /api/hills-cafe                   -> live bus times for the Hills Cafe
 *       board (worker/hills-cafe.js, needs the secret BODS_KEY)
 *   GET /api/watch?station=MYB&towards=HWY&key=... -> next trains as short
 *       plain text for an iPhone Shortcut / Apple Watch notification.
 *       Needs the secret WATCH_KEY; key must match it.
 *
 * The Realtime Trains token is read from the secret RTT_TOKEN, which is set in
 * the Cloudflare dashboard (Worker > Settings > Variables and Secrets).
 * Realtime Trains allows about 10 calls a minute and 100 an hour, so each
 * board is cached for 2 minutes.
 */

import hillsCafe from "./hills-cafe.js";

const RTT_BASE = "https://data.rtt.io";
const CACHE_SECONDS = 120;
const CRS = /^[A-Z]{3}$/;

// Per-isolate memory. Workers may run several isolates, so this is best effort.
const memo = new Map();
let accessToken = null; // { token, until }

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === "/api/health") {
      return json({
        live: Boolean(env.RTT_TOKEN),
        source: env.RTT_TOKEN ? "Realtime Trains" : null,
        traffic: Boolean(env.NH_KEY),
        bus: Boolean(env.BODS_KEY),
      });
    }
    if (url.pathname === "/api/board") {
      return board(url, env);
    }
    if (url.pathname === "/api/watch") {
      return watch(url, env);
    }
    if (url.pathname === "/api/news") {
      return news(url);
    }
    if (url.pathname === "/api/hills-cafe") {
      return hillsCafe(env);
    }
    if (url.pathname === "/api/traffic") {
      return traffic(url, env);
    }
    if (url.pathname.startsWith("/api/")) {
      return json({ error: "Not found" }, 404);
    }
    return env.ASSETS.fetch(request);
  },
};

function json(body, status = 200, extra = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", ...extra },
  });
}

async function board(url, env) {
  if (!env.RTT_TOKEN) return json({ error: "No train data token configured" }, 503);

  const station = (url.searchParams.get("station") || "").toUpperCase();
  const towards = (url.searchParams.get("towards") || "").toUpperCase();
  if (!CRS.test(station) || (towards && !CRS.test(towards))) {
    return json({ error: "station and towards must be 3-letter station codes" }, 400);
  }

  try {
    const body = await getBoard(station, towards, env);
    return json(body, 200, body.stale ? {} : { "cache-control": `public, max-age=${CACHE_SECONDS}` });
  } catch (err) {
    return json({ error: String(err.message || err) }, 502);
  }
}

// Fetch a board from Realtime Trains, cached for CACHE_SECONDS. If RTT fails,
// return the last good board marked stale, so a blip doesn't blank the screen.
async function getBoard(station, towards, env) {
  const key = station + "|" + towards;
  const hit = memo.get(key);
  if (hit && Date.now() - hit.at < CACHE_SECONDS * 1000) return hit.body;

  try {
    const params = new URLSearchParams({ code: station, timeWindow: "120" });
    if (towards) params.set("filterTo", towards);
    const data = await rtt("/gb-nr/location?" + params.toString(), env);
    const body = {
      source: "Realtime Trains",
      station,
      towards,
      generated: new Date().toISOString(),
      departures: departuresFrom(data),
      arrivals: towards ? [] : arrivalsFrom(data),
    };
    memo.set(key, { at: Date.now(), body });
    return body;
  } catch (err) {
    if (hit) return { ...hit.body, stale: true };
    throw err;
  }
}

// ---- Apple Watch / iPhone Shortcut text ------------------------------------
// One short block of plain text that fits a watch notification, e.g.
//   Marylebone
//   17:27 High Wycombe P3
//   17:42 Aylesbury P5? (F)  <- "?" booked platform, not yet confirmed;
//                              (F) first of these to reach `towards`
// Protected by the secret WATCH_KEY so only your Shortcut can call it. This
// matters once platform data comes from the National Rail staff feed, whose
// licence bars showing predicted platforms publicly.

async function watch(url, env) {
  const text = (body, status = 200) =>
    new Response(body, {
      status,
      headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
    });
  if (!env.WATCH_KEY) return text("Watch alerts not set up (no WATCH_KEY secret).", 503);
  if (!(await sameText(url.searchParams.get("key") || "", env.WATCH_KEY))) return text("Wrong key.", 403);
  if (!env.RTT_TOKEN) return text("No train data token configured.", 503);

  const station = (url.searchParams.get("station") || "MYB").toUpperCase();
  const towards = (url.searchParams.get("towards") || "").toUpperCase();
  const count = Math.min(6, Math.max(1, Number(url.searchParams.get("count")) || 3));
  if (!CRS.test(station) || (towards && !CRS.test(towards))) {
    return text("station and towards must be 3-letter station codes.", 400);
  }

  let body;
  try {
    body = await getBoard(station, towards, env);
  } catch (err) {
    return text("Train times unavailable right now.", 502);
  }
  // Arrival times at the destination, so the first train to get there can be
  // marked (F). Best effort: without them the text is shown unmarked.
  let arrivals = null;
  if (towards) {
    try {
      arrivals = await getArrivals(towards, station, env);
    } catch (err) {
      /* no (F) marker this time */
    }
  }
  return text(watchText(body, count, arrivals));
}

// Arrivals at `at` from trains that called at `from`, as id -> arrival time
// (ms), cached like the boards. One extra Realtime Trains call per 2 minutes.
async function getArrivals(at, from, env) {
  const key = "arr|" + at + "|" + from;
  const hit = memo.get(key);
  if (hit && Date.now() - hit.at < CACHE_SECONDS * 1000) return hit.body;
  const params = new URLSearchParams({ code: at, filterFrom: from, timeWindow: "120" });
  const data = await rtt("/gb-nr/location?" + params.toString(), env);
  const times = {};
  for (const s of (data.services || []).filter(isPublic)) {
    const id = s.scheduleMetadata && s.scheduleMetadata.uniqueIdentity;
    const t = (s.temporalData || {}).arrival;
    if (!id || !t || t.isCancelled) continue;
    const when = Date.parse(t.realtimeActual || t.realtimeForecast || t.realtimeEstimate || t.scheduleAdvertised);
    if (when) times[id] = when;
  }
  memo.set(key, { at: Date.now(), body: times });
  return times;
}

const WATCH_NAMES = { MYB: "Marylebone" };

function watchText(body, count, arrivals) {
  const hhmm = (iso) =>
    new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" });
  const list = body.departures.slice(0, count);
  // (F) = the listed train that reaches the destination first. Only shown
  // when at least two listed trains have a known arrival time.
  let fastest = null;
  if (arrivals) {
    const known = list.filter((r) => !r.cancelled && r.id && arrivals[r.id]);
    if (known.length >= 2) fastest = known.reduce((a, b) => (arrivals[b.id] < arrivals[a.id] ? b : a));
  }
  const rows = list.map((r) => {
    const sched = hhmm(r.scheduled);
    let line = sched + " " + r.place;
    if (r.cancelled) return line + " CANCELLED";
    line += " " + (r.platform ? "P" + r.platform + (r.platformConfirmed ? "" : "?") : "P?");
    if (r.expected) {
      const exp = hhmm(r.expected);
      if (exp !== sched) line += " exp " + exp;
    }
    if (r === fastest) line += " (F)";
    return line;
  });
  const title = (WATCH_NAMES[body.station] || body.station) + (body.stale ? " (old data)" : "");
  return [title, ...(rows.length ? rows : ["No trains in the next 2 hours"])].join("\n");
}

// Compare two strings without leaking how much of them matched.
async function sameText(a, b) {
  const enc = new TextEncoder();
  const [ha, hb] = await Promise.all([
    crypto.subtle.digest("SHA-256", enc.encode(a)),
    crypto.subtle.digest("SHA-256", enc.encode(b)),
  ]);
  const x = new Uint8Array(ha);
  const y = new Uint8Array(hb);
  let diff = 0;
  for (let i = 0; i < x.length; i++) diff |= x[i] ^ y[i];
  return diff === 0;
}

// RTT tokens come in two kinds: a long-life refresh token that is swapped for
// a short-lived access token, or a long-life access token used directly.
// Try the swap first; if RTT refuses, use the token as it is.
async function bearer(env) {
  if (accessToken && accessToken.until > Date.now() + 60000) return accessToken.token;
  try {
    const res = await fetch(RTT_BASE + "/api/get_access_token", {
      headers: { Authorization: "Bearer " + env.RTT_TOKEN },
    });
    if (res.ok) {
      const body = await res.json();
      if (body.token) {
        const until = Date.parse(body.validUntil) || Date.now() + 10 * 60000;
        accessToken = { token: body.token, until };
        return body.token;
      }
    }
  } catch (e) {
    /* fall through */
  }
  accessToken = { token: env.RTT_TOKEN, until: Date.now() + 60 * 60000 };
  return env.RTT_TOKEN;
}

async function rtt(path, env, retried) {
  const res = await fetch(RTT_BASE + path, {
    headers: { Authorization: "Bearer " + (await bearer(env)), Accept: "application/json" },
  });
  if (res.status === 401 && !retried) {
    accessToken = null;
    return rtt(path, env, true);
  }
  if (res.status === 204) return { services: [] };
  if (!res.ok) throw new Error("Realtime Trains replied " + res.status);
  return res.json();
}

function names(list) {
  return (list || []).map((x) => x && x.location && x.location.description).filter(Boolean).join(" & ");
}

function platformOf(s) {
  const p = (s.locationMetadata && s.locationMetadata.platform) || {};
  if (p.actual) return { platform: p.actual, platformConfirmed: true };
  if (p.forecast) return { platform: p.forecast, platformConfirmed: false };
  if (p.planned) return { platform: p.planned, platformConfirmed: false };
  return { platform: "", platformConfirmed: false };
}

function rowFrom(s, t, place) {
  const temporal = s.temporalData || {};
  const cancelled = Boolean(t.isCancelled) || temporal.displayAs === "CANCELLED";
  const expected = t.realtimeActual || t.realtimeForecast || t.realtimeEstimate || null;
  return {
    id: (s.scheduleMetadata && s.scheduleMetadata.uniqueIdentity) || "",
    scheduled: t.scheduleAdvertised,
    expected,
    departed: Boolean(t.realtimeActual),
    lateness: t.realtimeAdvertisedLateness || 0,
    cancelled,
    place,
    operator: s.scheduleMetadata && s.scheduleMetadata.operator ? s.scheduleMetadata.operator.name : "",
    mode: s.scheduleMetadata ? s.scheduleMetadata.modeType : "TRAIN",
    status: temporal.status || null,
    ...platformOf(s),
  };
}

function isPublic(s) {
  const meta = s.scheduleMetadata || {};
  const call = (s.temporalData || {}).scheduledCallType;
  return meta.inPassengerService !== false && call !== "OPERATIONAL_ONLY";
}

function departuresFrom(data) {
  return (data.services || [])
    .filter(isPublic)
    .filter((s) => {
      const t = s.temporalData || {};
      return t.departure && t.departure.scheduleAdvertised && t.displayAs !== "TERMINATES" && t.displayAs !== "PASS";
    })
    .map((s) => rowFrom(s, s.temporalData.departure, names(s.destination)))
    .filter((r) => !r.departed)
    .slice(0, 20);
}

function arrivalsFrom(data) {
  return (data.services || [])
    .filter(isPublic)
    .filter((s) => {
      const t = s.temporalData || {};
      return t.arrival && t.arrival.scheduleAdvertised && t.displayAs !== "STARTS" && t.displayAs !== "PASS";
    })
    .map((s) => rowFrom(s, s.temporalData.arrival, names(s.origin)))
    .filter((r) => !r.departed)
    .slice(0, 20);
}

// ---- News headlines (Sky News RSS) ----------------------------------------
// Browsers can't read Sky's RSS directly (no CORS), so the Worker fetches it,
// keeps only headline and link, and caches for 10 minutes.

const NEWS_FEEDS = {
  home: "https://feeds.skynews.com/feeds/rss/home.xml",
  uk: "https://feeds.skynews.com/feeds/rss/uk.xml",
  world: "https://feeds.skynews.com/feeds/rss/world.xml",
  business: "https://feeds.skynews.com/feeds/rss/business.xml",
  technology: "https://feeds.skynews.com/feeds/rss/technology.xml",
};
const NEWS_CACHE_SECONDS = 600;

async function news(url) {
  const feed = url.searchParams.get("feed") || "home";
  if (!NEWS_FEEDS[feed]) return json({ error: "Unknown feed" }, 400);
  const key = "news|" + feed;
  const hit = memo.get(key);
  if (hit && Date.now() - hit.at < NEWS_CACHE_SECONDS * 1000) {
    return json(hit.body, 200, { "cache-control": `public, max-age=${NEWS_CACHE_SECONDS}` });
  }
  try {
    const res = await fetch(NEWS_FEEDS[feed], { headers: { Accept: "application/rss+xml, application/xml" } });
    if (!res.ok) throw new Error("Sky News replied " + res.status);
    const items = parseRss(await res.text()).slice(0, 15);
    const body = { source: "Sky News", feed, generated: new Date().toISOString(), items };
    memo.set(key, { at: Date.now(), body });
    return json(body, 200, { "cache-control": `public, max-age=${NEWS_CACHE_SECONDS}` });
  } catch (err) {
    if (hit) return json({ ...hit.body, stale: true });
    return json({ error: String(err.message || err) }, 502);
  }
}

function decode(text) {
  return text
    .replace(/^<!\[CDATA\[([\s\S]*)\]\]>$/, "$1")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCodePoint(parseInt(n, 16)))
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .trim();
}

function parseRss(xml) {
  const items = [];
  const itemRe = /<item\b[^>]*>([\s\S]*?)<\/item>/g;
  let m;
  while ((m = itemRe.exec(xml))) {
    const title = (m[1].match(/<title\b[^>]*>([\s\S]*?)<\/title>/) || [])[1];
    const link = (m[1].match(/<link\b[^>]*>([\s\S]*?)<\/link>/) || [])[1];
    if (title) items.push({ title: decode(title), link: link ? decode(link) : "" });
  }
  return items;
}

// ---- Traffic (National Highways road and lane closures) --------------------
// Covers England's motorways and major A roads only. The key is the secret
// NH_KEY. National Highways allows 10 calls a minute, so the whole country's
// closures are fetched at most every 5 minutes and filtered by distance here.

const NH_URL = "https://api.data.nationalhighways.co.uk/roads/v2.0/closures";
const NH_CACHE_MS = 5 * 60 * 1000;
const NH_MAX_PAGES = 6;
let closures = null; // { at, items }

async function traffic(url, env) {
  if (!env.NH_KEY) return json({ error: "No traffic key configured" }, 503);
  const lat = parseFloat(url.searchParams.get("lat"));
  const lon = parseFloat(url.searchParams.get("lon"));
  const radius = Math.min(80, Math.max(2, Number(url.searchParams.get("radius")) || 25));
  if (!Number.isFinite(lat) || !Number.isFinite(lon)) return json({ error: "lat and lon are required" }, 400);

  let stale = false;
  if (!closures || Date.now() - closures.at > NH_CACHE_MS) {
    try {
      closures = { at: Date.now(), items: await fetchClosures(env) };
    } catch (err) {
      if (!closures) return json({ error: String(err.message || err) }, 502);
      stale = true;
    }
  }

  const now = Date.now();
  const items = closures.items
    .filter((c) => c.start <= now + 15 * 60000 && (!c.end || c.end >= now))
    .map((c) => ({ ...c, km: nearest(c.points, lat, lon) }))
    .filter((c) => c.km <= radius)
    .sort((a, b) => (b.unplanned - a.unplanned) || (a.km - b.km))
    .slice(0, 12)
    .map((c) => ({
      description: c.description,
      kind: c.kind,
      unplanned: c.unplanned,
      until: c.end ? new Date(c.end).toISOString() : null,
      km: Math.round(c.km * 10) / 10,
    }));
  return json({ source: "National Highways", radius, generated: new Date(closures.at).toISOString(), stale, items });
}

async function fetchClosures(env) {
  const iso = (ms) => new Date(ms).toISOString().slice(0, 19);
  const now = Date.now();
  const windows = [
    { type: "unplanned", from: now - 24 * 3600000, to: now },
    { type: "planned", from: now - 12 * 3600000, to: now + 3600000 },
  ];
  const out = [];
  for (const w of windows) {
    let next = `${NH_URL}?closureType=${w.type}&startDateTime=${iso(w.from)}&endDateTime=${iso(w.to)}`;
    for (let page = 0; next && page < NH_MAX_PAGES; page++) {
      const res = await fetch(next, {
        headers: {
          "Ocp-Apim-Subscription-Key": env.NH_KEY,
          "X-Response-MediaType": "application/json",
          "X-Data-Format": "DATEXII",
        },
      });
      if (!res.ok) throw new Error("National Highways replied " + res.status);
      const body = await res.json();
      out.push(...closuresFrom(body, w.type === "unplanned"));
      const link = res.headers.get("x-next");
      next = link && link.startsWith("https://api.data.nationalhighways.co.uk/") ? link : null;
    }
  }
  return out;
}

// Look anywhere under obj for keys with this name (DATEX II nests deeply).
function findAll(obj, key, found = [], depth = 0) {
  if (!obj || typeof obj !== "object" || depth > 25) return found;
  for (const [k, v] of Object.entries(obj)) {
    if (k === key) found.push(v);
    if (v && typeof v === "object") findAll(v, key, found, depth + 1);
  }
  return found;
}

function closuresFrom(body, unplanned) {
  const items = [];
  const payload = body.D2Payload || body.d2Payload || body;
  for (const situation of payload.situation || []) {
    for (const rec of situation.situationRecord || []) {
      const key = Object.keys(rec || {}).find((k) => k.startsWith("sit"));
      const r = key ? rec[key] : rec;
      if (!r) continue;
      const validity = r.validity || {};
      if (validity.validityStatus === "suspended") continue;
      const spec = validity.validityTimeSpecification || {};
      const start = Date.parse(spec.overallStartTime) || 0;
      const end = Date.parse(spec.overallEndTime) || 0;
      const mgmt = r.roadOrCarriagewayOrLaneManagementType;
      const type = (mgmt && (mgmt.value || mgmt)) || "";
      const kind = type === "carriagewayClosures" ? "Road closed"
        : type === "laneClosures" ? "Lane closed"
        : unplanned ? "Incident" : "Roadworks";
      const description = findAll(r.locationReference, "locationDescription")
        .map((d) => (typeof d === "string" ? d : d && (d.value || (d.values && d.values[0] && d.values[0].value))))
        .find((d) => typeof d === "string" && d.trim());
      const points = [];
      for (const list of findAll(r.locationReference, "posList")) {
        const text = typeof list === "string" ? list : list && list.value;
        if (typeof text !== "string") continue;
        const nums = text.trim().split(/\s+/).map(Number);
        for (let i = 0; i + 1 < nums.length; i += 2) points.push([nums[i], nums[i + 1]]);
      }
      for (const p of findAll(r.locationReference, "pointCoordinates")) {
        if (p && Number.isFinite(p.latitude) && Number.isFinite(p.longitude)) points.push([p.latitude, p.longitude]);
      }
      if (!points.length) continue;
      items.push({ description: description || "Closure", kind, unplanned, start, end, points });
    }
  }
  return items;
}

function nearest(points, lat, lon) {
  let best = Infinity;
  for (const [plat, plon] of points) {
    const dLat = ((plat - lat) * Math.PI) / 180;
    const dLon = ((plon - lon) * Math.PI) / 180;
    const a = Math.sin(dLat / 2) ** 2 +
      Math.cos((lat * Math.PI) / 180) * Math.cos((plat * Math.PI) / 180) * Math.sin(dLon / 2) ** 2;
    best = Math.min(best, 12742 * Math.asin(Math.sqrt(a)));
  }
  return best;
}
