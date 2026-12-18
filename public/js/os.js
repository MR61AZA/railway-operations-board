/*
 * Dashboard OS core: widget registry, configuration and layout.
 *
 * A widget is a plain object:
 *   DashboardOS.register({
 *     id: "clock",                 // unique, used in URLs (?widgets=clock)
 *     name: "Clock",               // shown in the settings panel
 *     refreshMs: 1000,             // how often render() runs again
 *     render(el, ctx) { ... },     // draw into el; ctx = { config, now, network }
 *   });
 *
 * Configuration comes from (later wins): defaults, saved settings in this
 * browser, then the page URL. So a link like
 *   ?station=HWY&towards=MYB&widgets=departures,clock&layout=board
 * always opens the same screen on any device.
 */
(function () {
  "use strict";

  const OS = (window.DashboardOS = window.DashboardOS || {});
  const STORAGE_KEY = "dashboard-os-config";
  const LAYOUTS = {
    tiles: "Cafe TV: tiles that fill a landscape screen",
    board: "Main board with sidebar",
    split: "Two equal columns",
    stack: "Full width, one under another",
  };
  const BOARD_STYLES = {
    led: "Dot matrix (amber lights)",
    flap: "Split flap (flipping letters)",
  };
  const NEWS_FEEDS = {
    home: "Top stories",
    uk: "UK",
    world: "World",
    business: "Business",
    technology: "Technology",
  };
  const DEFAULTS = {
    station: "HWY",
    towards: "",
    widgets: ["departures", "clock", "weather", "arrivals", "ticker"],
    layout: "tiles",
    rows: 8,
    boardStyle: "led",
    flapSound: "off",
    newsFeed: "home",
    message: "Welcome to Dashboard OS.",
  };
  // On displayboard.uk the screen carries displayboard's own name.
  const OLD_MESSAGE = DEFAULTS.message;
  if (/(^|\.)displayboard\.uk$/i.test(location.hostname)) {
    DEFAULTS.message = "displayboard.uk  \u00b7  Live travel times";
    document.title = "displayboard.uk";
    document.addEventListener("DOMContentLoaded", () => {
      const brand = document.querySelector(".brand");
      if (brand) brand.textContent = "displayboard.uk";
    });
  }

  const registry = new Map();
  const timers = [];
  let drawers = [];

  // Redraw every widget now, e.g. when new live data arrives.
  function refresh() {
    drawers.forEach((draw) => draw());
  }

  function register(widget) {
    if (!widget || !widget.id || typeof widget.render !== "function") {
      throw new Error("A widget needs an id and a render function");
    }
    registry.set(widget.id, widget);
  }

  function sanitize(cfg) {
    const out = Object.assign({}, DEFAULTS, cfg);
    const stations = OS.network.stations;
    if (!stations[out.station]) out.station = DEFAULTS.station;
    if (out.towards && (!stations[out.towards] || out.towards === out.station)) out.towards = "";
    if (typeof out.widgets === "string") out.widgets = out.widgets.split(",");
    out.widgets = (out.widgets || []).filter((id) => registry.has(id));
    if (!LAYOUTS[out.layout]) out.layout = DEFAULTS.layout;
    out.rows = Math.min(20, Math.max(3, parseInt(out.rows, 10) || DEFAULTS.rows));
    if (!BOARD_STYLES[out.boardStyle]) out.boardStyle = DEFAULTS.boardStyle;
    out.flapSound = out.flapSound === "on" || out.flapSound === true ? "on" : "off";
    if (!NEWS_FEEDS[out.newsFeed]) out.newsFeed = DEFAULTS.newsFeed;
    out.message = String(out.message || "").slice(0, 300);
    return out;
  }

  function loadConfig() {
    let saved = {};
    try {
      saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || "{}");
    } catch (e) {
      saved = {};
    }
    const fromUrl = {};
    const params = new URLSearchParams(location.search);
    for (const key of Object.keys(DEFAULTS)) {
      if (params.has(key)) fromUrl[key] = params.get(key);
    }
    if (fromUrl.station) fromUrl.station = fromUrl.station.toUpperCase();
    if (fromUrl.towards) fromUrl.towards = fromUrl.towards.toUpperCase();
    // A message still saved as the old default follows the default for this site.
    if (saved.message === OLD_MESSAGE) delete saved.message;
    return sanitize(Object.assign({}, saved, fromUrl));
  }

  function saveConfig(cfg) {
    const clean = sanitize(cfg);
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(clean));
    } catch (e) {
      /* private mode: settings just won't persist */
    }
    history.replaceState(null, "", "?" + toQuery(clean));
    return clean;
  }

  function toQuery(cfg) {
    const p = new URLSearchParams();
    p.set("station", cfg.station);
    if (cfg.towards) p.set("towards", cfg.towards);
    p.set("widgets", cfg.widgets.join(","));
    p.set("layout", cfg.layout);
    p.set("rows", String(cfg.rows));
    if (cfg.boardStyle !== DEFAULTS.boardStyle) p.set("boardStyle", cfg.boardStyle);
    if (cfg.boardStyle === "flap" && cfg.flapSound === "on") p.set("flapSound", "on");
    if (cfg.widgets.includes("news")) p.set("newsFeed", cfg.newsFeed);
    return p.toString();
  }

  // Widgets that run along the bottom as a full width strip, not a tile.
  const STRIPS = ["ticker", "news"];

  // Tiles layout: the first widget is the big board on the left, the rest are
  // tiles two across on the right. An odd one out goes double width, so the
  // screen is always filled with no gaps and no scrolling.
  function arrangeTiles(root) {
    const sections = Array.from(root.querySelectorAll(".widget:not(.widget-strip)"));
    const hasMain = sections.length > 0 && sections[0].classList.contains("widget-main");
    const tiles = hasMain ? sections.slice(1) : sections;
    root.style.setProperty("--tile-rows", String(Math.max(1, Math.ceil(tiles.length / 2))));
    root.classList.toggle("tiles-solo", tiles.length === 0);
    root.classList.toggle("tiles-no-main", !hasMain);
    if (tiles.length % 2 === 1) tiles[tiles.length - 1].classList.add("tile-wide");
  }

  function mount(root) {
    timers.splice(0).forEach(clearInterval);
    drawers = [];
    root.innerHTML = "";
    root.className = "dashboard layout-" + OS.config.layout + " style-" + OS.config.boardStyle;
    if (OS.SplitFlap) OS.SplitFlap.setSound(OS.config.boardStyle === "flap" && OS.config.flapSound === "on");
    root.style.removeProperty("--tile-rows");
    root.style.setProperty("--rows", String(OS.config.rows));

    if (OS.config.widgets.length === 0) {
      const empty = document.createElement("div");
      empty.className = "empty";
      empty.textContent = "No widgets chosen. Open settings to add some.";
      root.appendChild(empty);
      return;
    }

    OS.config.widgets.forEach((id, i) => {
      const widget = registry.get(id);
      const el = document.createElement("section");
      el.className = "widget widget-" + id + (i === 0 ? " widget-main" : "");
      if (STRIPS.includes(id)) el.classList.add("widget-strip");
      root.appendChild(el);
      const draw = () => {
        try {
          widget.render(el, { config: OS.config, now: new Date(), network: OS.network });
        } catch (err) {
          el.textContent = widget.name + " could not load";
          console.error(err);
        }
      };
      draw();
      drawers.push(draw);
      if (widget.refreshMs) timers.push(setInterval(draw, widget.refreshMs));
    });
    if (OS.config.layout === "tiles") arrangeTiles(root);
  }

  Object.assign(OS, {
    register,
    widgets: registry,
    layouts: LAYOUTS,
    boardStyles: BOARD_STYLES,
    newsFeeds: NEWS_FEEDS,
    defaults: DEFAULTS,
    loadConfig,
    saveConfig,
    toQuery,
    mount,
    refresh,
    config: null,
  });
})();
