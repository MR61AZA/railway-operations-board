/* General widgets: clock and message ticker. */
(function () {
  "use strict";

  const OS = window.DashboardOS;

  OS.register({
    id: "clock",
    name: "Clock",
    refreshMs: 1000,
    render(el, ctx) {
      if (!el.firstChild) {
        el.innerHTML = '<div class="clock-time"></div><div class="clock-date"></div>';
      }
      const now = ctx.now;
      el.querySelector(".clock-time").textContent = now.toLocaleTimeString("en-GB");
      el.querySelector(".clock-date").textContent = now.toLocaleDateString("en-GB", {
        weekday: "long", day: "numeric", month: "long",
      });
    },
  });

  OS.register({
    id: "ticker",
    name: "Message ticker",
    refreshMs: 0,
    render(el, ctx) {
      if (el.dataset.message === ctx.config.message) return; // don't restart the scroll
      el.dataset.message = ctx.config.message;
      el.innerHTML = "";
      const track = document.createElement("div");
      track.className = "ticker-track";
      const text = document.createElement("span");
      text.className = "marquee";
      text.textContent = ctx.config.message || " ";
      text.style.setProperty("--marquee-time", Math.max(15, text.textContent.length * 0.3) + "s");
      track.appendChild(text);
      el.appendChild(track);
    },
  });
})();
