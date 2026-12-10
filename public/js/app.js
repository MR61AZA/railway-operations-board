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

  function stationOptions(select, codes, selected, blankLabel) {
    select.innerHTML = "";
    if (blankLabel) select.appendChild(option("", blankLabel, !selected));
    codes.forEach((crs) => select.appendChild(option(crs, OS.network.stations[crs] + " (" + crs + ")", crs === selected)));
  }

  function fillTowards(station, selected) {
    stationOptions(form.towards, OS.network.destinationsFrom(station), selected, "All directions");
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
      station: form.station.value,
      towards: form.towards.value,
      layout: form.layout.value,
      rows: form.rows.value,
      message: form.message.value,
      widgets,
    };
  }

  function fillForm(cfg) {
    const all = Object.keys(OS.network.stations).sort((a, b) =>
      OS.network.stations[a].localeCompare(OS.network.stations[b]));
    stationOptions(form.station, all, cfg.station);
    fillTowards(cfg.station, cfg.towards);
    form.layout.innerHTML = "";
    Object.entries(OS.layouts).forEach(([k, v]) => form.layout.appendChild(option(k, v, k === cfg.layout)));
    form.rows.value = cfg.rows;
    form.message.value = cfg.message;
    fillWidgets(cfg.widgets);
    updateLink();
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

  form.station.addEventListener("change", () => fillTowards(form.station.value, ""));
  form.addEventListener("input", updateLink);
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

  OS.config = OS.loadConfig();
  OS.mount(root);
})();
