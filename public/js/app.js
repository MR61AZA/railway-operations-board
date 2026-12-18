/* Starts Dashboard OS and runs the settings panel. */
(function () {
  "use strict";

  const OS = window.DashboardOS;
  const root = document.getElementById("dashboard");
  const panel = document.getElementById("settings");
  const form = document.getElementById("settings-form");

  function option(value, label, selected) {
    const o = document.createElement("option");
    o.value = value;
    o.textContent = label;
    o.selected = selected;
    return o;
  }

  function stationLabel(crs) {
    return crs ? OS.network.stations[crs] + " (" + crs + ")" : "";
  }

  // Accepts "High Wycombe (HWY)", "HWY" or "high wycombe". Returns a CRS code or "".
  function parseStation(text) {
    const stations = OS.network.stations;
    const t = String(text || "").trim();
    if (!t) return "";
    const m = t.match(/\(([A-Za-z]{3})\)\s*$/);
    if (m && stations[m[1].toUpperCase()]) return m[1].toUpperCase();
    if (/^[A-Za-z]{3}$/.test(t) && stations[t.toUpperCase()]) return t.toUpperCase();
    const lower = t.toLowerCase();
    return Object.keys(stations).find((c) => stations[c].toLowerCase() === lower) || "";
  }

  function fillStationList() {
    const list = document.getElementById("station-list");
    if (list.childElementCount) return;
    const frag = document.createDocumentFragment();
    Object.keys(OS.network.stations)
      .sort((a, b) => OS.network.stations[a].localeCompare(OS.network.stations[b]))
      .forEach((crs) => {
        const o = document.createElement("option");
        o.value = stationLabel(crs);
        frag.appendChild(o);
      });
    list.appendChild(frag);
  }

  function checkStations() {
    const ok = Boolean(parseStation(form.station.value));
    form.station.setCustomValidity(ok ? "" : "Pick a station from the list");
    const t = form.towards.value.trim();
    form.towards.setCustomValidity(!t || parseStation(t) ? "" : "Pick a station from the list, or leave blank");
  }

  // Widget list: a checkbox per widget plus up/down buttons to set the order.
  // The first ticked widget is the big one in "board" layout.
  function fillWidgets(chosen) {
    const list = document.getElementById("widget-list");
    list.innerHTML = "";
    const order = chosen.concat(Array.from(OS.widgets.keys()).filter((id) => !chosen.includes(id)));
    order.forEach((id) => {
      const li = document.createElement("li");
      li.dataset.id = id;
      const label = document.createElement("label");
      const box = document.createElement("input");
      box.type = "checkbox";
      box.checked = chosen.includes(id);
      label.appendChild(box);
      label.appendChild(document.createTextNode(" " + OS.widgets.get(id).name));
      li.appendChild(label);
      [["↑", -1, "Move up"], ["↓", 1, "Move down"]].forEach(([sym, dir, aria]) => {
        const b = document.createElement("button");
        b.type = "button";
        b.className = "move";
        b.textContent = sym;
        b.setAttribute("aria-label", aria + " " + OS.widgets.get(id).name);
        b.addEventListener("click", () => {
          const sib = dir < 0 ? li.previousElementSibling : li.nextElementSibling;
          if (!sib) return;
          if (dir < 0) list.insertBefore(li, sib);
          else list.insertBefore(sib, li);
        });
        li.appendChild(b);
      });
      list.appendChild(li);
    });
  }

  function readForm() {
    const widgets = Array.from(document.querySelectorAll("#widget-list li"))
      .filter((li) => li.querySelector("input").checked)
      .map((li) => li.dataset.id);
    return {
      station: parseStation(form.station.value) || OS.config.station,
      towards: parseStation(form.towards.value),
      layout: form.layout.value,
      rows: form.rows.value,
      boardStyle: form.boardStyle.value,
      flapSound: form.flapSound.checked ? "on" : "off",
      newsFeed: form.newsFeed.value,
      message: form.message.value,
      widgets,
    };
  }

  function fillForm(cfg) {
    fillStationList();
    form.station.value = stationLabel(cfg.station);
    form.towards.value = stationLabel(cfg.towards);
    checkStations();
    form.layout.innerHTML = "";
    Object.entries(OS.layouts).forEach(([k, v]) => form.layout.appendChild(option(k, v, k === cfg.layout)));
    form.rows.value = cfg.rows;
    form.boardStyle.innerHTML = "";
    Object.entries(OS.boardStyles).forEach(([k, v]) => form.boardStyle.appendChild(option(k, v, k === cfg.boardStyle)));
    form.flapSound.checked = cfg.flapSound === "on";
    syncSoundField();
    form.newsFeed.innerHTML = "";
    Object.entries(OS.newsFeeds).forEach(([k, v]) => form.newsFeed.appendChild(option(k, v, k === cfg.newsFeed)));
    form.message.value = cfg.message;
    fillWidgets(cfg.widgets);
    updateLink();
  }

  // The clack sound only makes sense with the split flap style.
  function syncSoundField() {
    document.getElementById("flap-sound-field").hidden = form.boardStyle.value !== "flap";
  }

  function updateLink() {
    const link = document.getElementById("share-link");
    link.value = location.origin + location.pathname + "?" + OS.toQuery(Object.assign({}, OS.config, readForm()));
  }

  function openPanel() {
    fillForm(OS.config);
    panel.hidden = false;
    form.station.focus();
  }

  function closePanel() {
    panel.hidden = true;
  }

  form.station.addEventListener("input", checkStations);
  form.towards.addEventListener("input", checkStations);
  form.addEventListener("input", updateLink);
  form.boardStyle.addEventListener("change", syncSoundField);
  form.addEventListener("click", updateLink);
  form.addEventListener("submit", (e) => {
    e.preventDefault();
    OS.config = OS.saveConfig(readForm());
    OS.mount(root);
    closePanel();
  });
  document.getElementById("settings-cancel").addEventListener("click", closePanel);
  document.getElementById("settings-reset").addEventListener("click", () => fillForm(OS.defaults));
  document.getElementById("open-settings").addEventListener("click", openPanel);
  document.getElementById("fullscreen").addEventListener("click", () => {
    if (document.fullscreenElement) document.exitFullscreen();
    else if (document.documentElement.requestFullscreen) document.documentElement.requestFullscreen();
  });
  document.addEventListener("keydown", (e) => {
    if (e.target.closest && e.target.closest("form")) {
      if (e.key === "Escape") closePanel();
      return;
    }
    if (e.key === "s" || e.key === "S") openPanel();
    if (e.key === "f" || e.key === "F") document.getElementById("fullscreen").click();
    if (e.key === "Escape") closePanel();
  });

  // Hide the toolbar when the mouse is still, so a wall display looks clean.
  let idle;
  function wake() {
    document.body.classList.remove("idle");
    clearTimeout(idle);
    idle = setTimeout(() => document.body.classList.add("idle"), 4000);
  }
  ["mousemove", "touchstart", "keydown"].forEach((ev) => document.addEventListener(ev, wake));
  wake();

  // Keep the screen awake while the board is showing (where the browser allows it).
  let wakeLock = null;
  async function keepAwake() {
    if (!("wakeLock" in navigator) || document.visibilityState !== "visible" || wakeLock) return;
    try {
      wakeLock = await navigator.wakeLock.request("screen");
      wakeLock.addEventListener("release", () => { wakeLock = null; });
    } catch (e) {
      /* not allowed yet (e.g. needs a tap first); try again on the next tap */
    }
  }
  document.addEventListener("visibilitychange", keepAwake);
  ["click", "touchend"].forEach((ev) => document.addEventListener(ev, keepAwake));
  keepAwake();

  OS.config = OS.loadConfig();
  OS.mount(root);
})();
