# Dashboard OS (railway-operations-board)

A configurable information display. Railway boards are the first application;
more widgets (weather, news, traffic, calendar) plug into the same framework.

Plain HTML, CSS and JavaScript. No build step: Cloudflare serves the files as
they are, and every push to `main` redeploys the live site.

## Using it

- Press **Settings** (or the `S` key) to choose a station, a direction, which
  widgets to show, their order and the layout. Press `F` for full screen.
- The toolbar hides itself after a few seconds without mouse movement.
- Settings are saved in the browser and also written into the page address,
  so a link opens the same screen anywhere, for example:

  `?station=HWY&towards=MYB&widgets=departures,clock,ticker&layout=board`

  (High Wycombe, London-bound trains only, with a clock and a message ticker.)

## Train data

The boards currently use a **sample timetable** generated in
`js/network.js` from a few Chiltern route patterns. It is labelled on screen
as not live. To connect a live feed later (Darwin, Realtime Trains, Open Rail
Data), replace `departures()` and `arrivals()` in that file with functions
that return the same shape of data.

## Files

| File | What it does |
| --- | --- |
| `index.html` | Page shell, toolbar and settings panel |
| `css/board.css` | Amber dot-matrix departure board styling and layouts |
| `js/network.js` | Stations, routes and the sample timetable |
| `js/os.js` | Widget registry, configuration (saved settings and URL) and layout |
| `js/widgets/rail.js` | Departures and arrivals widgets |
| `js/widgets/general.js` | Clock and message ticker widgets |
| `js/widgets/weather.js` | Weather at the chosen station, from Open-Meteo (no key needed for non-commercial use) |
| `js/app.js` | Settings panel, keyboard shortcuts and start-up |

## Adding a widget

Create a file in `js/widgets/`, add a `<script>` tag for it in `index.html`
before `js/app.js`, and register it:

```js
DashboardOS.register({
  id: "weather",          // used in ?widgets=...
  name: "Weather",        // shown in Settings
  refreshMs: 600000,      // redraw every 10 minutes
  render(el, ctx) {       // ctx has config, now and network
    el.textContent = "Sunny";
  },
});
```

It then appears in the Settings widget list automatically.
