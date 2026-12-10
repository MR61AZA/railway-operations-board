/*
 * Dashboard OS Worker.
 *
 * Serves the site from ./public and adds a small API so the browser never
 * sees the train data token:
 *
 *   GET /api/health                       -> { live: true|false }
 *   GET /api/board?station=HWY&towards=MYB -> departures and arrivals
 *
 * The Realtime Trains token is read from the secret RTT_TOKEN, which is set in
 * the Cloudflare dashboard (Worker > Settings > Variables and Secrets).
 * Realtime Trains allows about 10 calls a minute and 100 an hour, so each
 * board is cached for 2 minutes.
 */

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
      return json({ live: Boolean(env.RTT_TOKEN), source: env.RTT_TOKEN ? "Realtime Trains" : null });
    }
    if (url.pathname === "/api/board") {
      return board(url, env);
    }
    if (url.pathname === "/api/news") {
      return news(url);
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

  const key = station + "|" + towards;
  const hit = memo.get(key);
  if (hit && Date.now() - hit.at < CACHE_SECONDS * 1000) {
    return json(hit.body, 200, { "cache-control": `public, max-age=${CACHE_SECONDS}` });
  }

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
    return json(body, 200, { "cache-control": `public, max-age=${CACHE_SECONDS}` });
  } catch (err) {
    // Serve the last good board if we have one, so a blip doesn't blank the screen.
    if (hit) return json({ ...hit.body, stale: true });
    return json({ error: String(err.message || err) }, 502);
  }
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
