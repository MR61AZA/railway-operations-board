/*
 * Split flap board: the old mechanical departure board look.
 *
 * Each character is a little drum of flaps. When the text changes, every
 * character flips forward through the drum (space, A to Z, 0 to 9, then
 * punctuation) until it reaches the new character, like the real thing.
 * A flip is two hinged leaves: the top half of the old character falls
 * down, then the bottom half of the new one lands. Only transforms are
 * animated (Web Animations API), so the browser can hand the movement to
 * the graphics chip and it stays smooth on a cafe TV.
 *
 *   const board = DashboardOS.SplitFlap.create(el, [
 *     { label: "Time", width: 5 },
 *     { label: "Destination", width: 18 },
 *     { label: "Plat", width: 3, align: "center" },
 *     { label: "Expected", width: 9, align: "right" },
 *   ], 8);
 * A column can also have digits: true (a clock wheel: digits only, so 9 rolls
 * to 0) and steady: true (no random start delay, for a ticking clock).
 *   board.set([{ cells: ["10:42", "London Marylebone", "3", "On time"], tones: [] }]);
 *
 * One shared clock drives every board on the screen, so all flaps tick
 * together and the optional clack sound plays once per tick, not once per
 * flap.
 */
(function () {
  "use strict";

  const OS = (window.DashboardOS = window.DashboardOS || {});

  // The order of flaps on each drum, as on a real board.
  const DRUM = " ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789:.-'&/()°%";
  // A clock's digit wheels only carry digits, so 9 rolls straight round to 0.
  const DIGITS = "0123456789";
  const STEP_MS = 70; // one flap; about 14 a second, close to a real board
  const reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)");
  const canAnimate = typeof Element !== "undefined" && typeof Element.prototype.animate === "function";

  const TOP_FALL = [
    { transform: "rotateX(0deg)", easing: "cubic-bezier(0.5, 0, 1, 1)" },
    { transform: "rotateX(-90deg)", offset: 0.5 },
    { transform: "rotateX(-90deg)" },
  ];
  const BOTTOM_LAND = [
    { transform: "rotateX(90deg)" },
    { transform: "rotateX(90deg)", offset: 0.5, easing: "cubic-bezier(0, 0, 0.3, 1.4)" },
    { transform: "rotateX(0deg)" },
  ];
  const TIMING = { duration: STEP_MS, fill: "forwards" };
  // Most flaps run at most this many steps: the drum is quietly turned to just short of the
  // new letter first, so a full board settles in under a second instead of three or more.
  const MAX_STEPS = 8;
  // Slow devices (Fire TV sticks, old smart TV browsers) can't run hundreds of 3D flips at
  // once, so the board freezes half-turned. There, or with ?lite=1, each flap turns just once.
  const ua = navigator.userAgent || "";
  let slow = /Silk|AFT[A-Z]|Tizen|Web0S|webOS|CrKey|SMART-TV|SmartTV/i.test(ua) ||
    new URLSearchParams(location.search).get("lite") === "1";
  let lastTick = 0, lagged = 0;

  function normalise(ch) {
    const c = String(ch || " ").toUpperCase();
    return c === "\u2019" ? "'" : c;
  }

  // Next flap on the drum. A character that isn't on the drum (rare) is set
  // in a single flip.
  function nextChar(cur, target, drum) {
    const i = drum.indexOf(cur);
    if (i < 0 || drum.indexOf(target) < 0) return target;
    return drum[(i + 1) % drum.length];
  }

  function half(cls) {
    const outer = document.createElement("span");
    outer.className = "flap-half " + cls;
    const span = document.createElement("span");
    // Keep the text node and change its value: cheaper than replacing it on every flap.
    const inner = document.createTextNode(" ");
    span.appendChild(inner);
    outer.appendChild(span);
    return { outer, inner };
  }

  function Cell(drum) {
    this.drum = drum || DRUM;
    const el = document.createElement("span");
    el.className = "flap";
    this.el = el;
    this.top = half("flap-top");
    this.bottom = half("flap-bottom");
    this.leafTop = half("flap-top flap-leaf");
    this.leafBottom = half("flap-bottom flap-leaf");
    [this.top, this.bottom, this.leafTop, this.leafBottom].forEach((p) => el.appendChild(p.outer));
    this.cur = " ";
    this.target = " ";
    this.delay = 0;
    this.anims = null;
    this.show(" ");
  }

  Cell.prototype.show = function (ch) {
    this.top.inner.nodeValue = ch;
    this.bottom.inner.nodeValue = ch;
  };

  Cell.prototype.stopLeaves = function () {
    if (this.anims) this.anims.forEach((a) => a.cancel());
    this.anims = null;
    this.el.classList.remove("flipping");
  };

  // One flap from a to b.
  Cell.prototype.flip = function (a, b) {
    this.top.inner.nodeValue = b;
    this.bottom.inner.nodeValue = a;
    this.leafTop.inner.nodeValue = a;
    this.leafBottom.inner.nodeValue = b;
    if (this.anims) this.anims.forEach((anim) => anim.cancel());
    this.el.classList.add("flipping");
    this.anims = [
      this.leafTop.outer.animate(TOP_FALL, TIMING),
      this.leafBottom.outer.animate(BOTTOM_LAND, TIMING),
    ];
  };

  Cell.prototype.settle = function () {
    this.stopLeaves();
    this.show(this.cur);
  };

  /* Shared clock */
  const active = new Set();
  let timer = null;

  function animating() {
    return canAnimate && !(reduceMotion && reduceMotion.matches) && !document.hidden;
  }

  // Jump the drum, without animating, to a few flaps before the target.
  function shortcut(cell, steps) {
    const d = cell.drum, i = d.indexOf(cell.cur), j = d.indexOf(cell.target);
    if (i < 0 || j < 0) return;
    const dist = (j - i + d.length) % d.length;
    if (dist > steps) {
      cell.cur = d[(j - steps + d.length) % d.length];
      cell.show(cell.cur);
    }
  }

  function tick() {
    const now = performance.now();
    if (lastTick && now - lastTick > STEP_MS * 3) {
      if (++lagged >= 3 && !slow) {
        slow = true;
        active.forEach((cell) => shortcut(cell, 1));
      }
    } else lagged = 0;
    lastTick = now;
    let flips = 0;
    active.forEach((cell) => {
      if (cell.delay > 0) {
        cell.delay--;
        return;
      }
      if (cell.cur === cell.target) {
        cell.settle();
        active.delete(cell);
        return;
      }
      const next = nextChar(cell.cur, cell.target, cell.drum);
      cell.flip(cell.cur, next);
      cell.cur = next;
      flips++;
    });
    if (flips) Sound.clack(flips);
    if (active.size === 0) {
      clearInterval(timer);
      timer = null;
    }
  }

  function setCell(cell, ch, delay) {
    ch = normalise(ch);
    if (cell.target === ch && (cell.cur === ch || active.has(cell))) return;
    cell.target = ch;
    if (!animating()) {
      cell.cur = ch;
      cell.settle();
      active.delete(cell);
      return;
    }
    shortcut(cell, slow ? 1 : MAX_STEPS);
    if (!active.has(cell)) {
      cell.delay = slow ? 0 : delay;
      active.add(cell);
    }
    if (!timer) { lastTick = 0; timer = setInterval(tick, STEP_MS); }
  }

  // A hidden tab doesn't need to flip through everything it missed.
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) return;
    active.forEach((cell) => {
      cell.cur = cell.target;
      cell.settle();
    });
    active.clear();
  });

  /* Clack sound, made on the fly (no sound file). Off unless switched on in
     settings, and browsers only allow it after a click, tap or key press on
     the page. */
  const Sound = {
    enabled: false,
    ctx: null,
    buffer: null,
    unlock() {
      if (!Sound.enabled) return;
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      if (!Sound.ctx) {
        Sound.ctx = new AC();
        // A short burst of noise that dies away fast: the snap of a flap.
        const rate = Sound.ctx.sampleRate;
        const len = Math.floor(rate * 0.03);
        Sound.buffer = Sound.ctx.createBuffer(1, len, rate);
        const data = Sound.buffer.getChannelData(0);
        for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 6);
      }
      if (Sound.ctx.state === "suspended") Sound.ctx.resume();
    },
    clack(flips) {
      const ctx = Sound.ctx;
      if (!Sound.enabled || !ctx || ctx.state !== "running") return;
      // Many flaps at once sound like a rattle: up to 3 snaps spread over the tick.
      const snaps = Math.min(3, Math.ceil(flips / 12));
      const volume = Math.min(0.5, 0.08 + 0.025 * Math.sqrt(flips));
      for (let i = 0; i < snaps; i++) {
        const src = ctx.createBufferSource();
        src.buffer = Sound.buffer;
        src.playbackRate.value = 0.85 + Math.random() * 0.3;
        const filter = ctx.createBiquadFilter();
        filter.type = "bandpass";
        filter.frequency.value = 1800 + Math.random() * 1600;
        filter.Q.value = 1.2;
        const gain = ctx.createGain();
        gain.gain.value = volume / snaps;
        src.connect(filter).connect(gain).connect(ctx.destination);
        src.start(ctx.currentTime + (i * STEP_MS) / snaps / 1000);
      }
    },
  };
  ["pointerdown", "keydown", "touchend"].forEach((ev) => document.addEventListener(ev, Sound.unlock));

  function fit(text, width, align) {
    let t = String(text == null ? "" : text).toUpperCase();
    if (t.length > width) t = t.slice(0, width);
    const pad = width - t.length;
    if (align === "right") return " ".repeat(pad) + t;
    if (align === "center") return " ".repeat(Math.floor(pad / 2)) + t + " ".repeat(Math.ceil(pad / 2));
    return t + " ".repeat(pad);
  }

  // Builds a board of rowCount rows inside el. Returns { set(rows) }.
  function create(el, columns, rowCount) {
    const wrap = document.createElement("div");
    wrap.className = "flap-wrap";
    const board = document.createElement("div");
    board.className = "flapboard";
    const gaps = columns.length - 1;
    board.style.setProperty("--chars", String(columns.reduce((n, c) => n + c.width, 0) + gaps * 0.6));
    board.style.setProperty("--flap-rows", String(rowCount));
    board.style.gridTemplateColumns = columns.map((c) => "calc(var(--cell) * " + c.width + ")").join(" ");

    // Column labels, unless no column has one (a clock, say).
    if (columns.some((c) => c.label)) columns.forEach((c) => {
      const label = document.createElement("span");
      label.className = "flap-label" + (c.align ? " flap-label-" + c.align : "");
      label.textContent = c.label;
      board.appendChild(label);
    });

    const grid = [];
    const fields = [];
    for (let r = 0; r < rowCount; r++) {
      const row = [];
      const rowFields = [];
      columns.forEach((c) => {
        const field = document.createElement("span");
        field.className = "flap-field";
        const cells = [];
        for (let i = 0; i < c.width; i++) {
          const cell = new Cell(c.digits ? DIGITS : DRUM);
          field.appendChild(cell.el);
          cells.push(cell);
        }
        board.appendChild(field);
        row.push(cells);
        rowFields.push(field);
      });
      grid.push(row);
      fields.push(rowFields);
    }
    wrap.appendChild(board);
    el.appendChild(wrap);

    return {
      // rows: [{ cells: [text per column], tones: [css class per column] }]
      // Missing rows go blank, so a departed train flips away.
      set(rows) {
        for (let r = 0; r < rowCount; r++) {
          const data = rows[r] || { cells: [], tones: [] };
          columns.forEach((c, ci) => {
            fields[r][ci].className = "flap-field" + (data.tones && data.tones[ci] ? " " + data.tones[ci] : "");
            const text = fit(data.cells[ci], c.width, c.align);
            grid[r][ci].forEach((cell, i) => {
              // A small random start delay, so the board ripples rather than
              // moving as one block.
              setCell(cell, text[i], c.steady ? 0 : Math.floor(Math.random() * 4) + Math.floor(i / 6));
            });
          });
        }
      },
    };
  }

  OS.SplitFlap = {
    create,
    setSound(on) {
      Sound.enabled = Boolean(on);
      if (!on && Sound.ctx && Sound.ctx.state === "running") Sound.ctx.suspend();
      if (on && Sound.ctx) Sound.unlock();
    },
  };
})();
