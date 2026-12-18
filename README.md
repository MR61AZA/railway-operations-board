# Dashboard OS (railway-operations-board)

A configurable information display. Railway boards are the first application;
more widgets (weather, news, traffic, calendar) plug into the same framework.

Plain HTML, CSS and JavaScript. No build step: the site files in `public/`
are served as they are by a small Cloudflare Worker (`worker/index.js`), and
every push to `main` redeploys the live site.

## Using it

- Press **Settings** (or the `S` key) to choose a station, a direction, which
  widgets to show, their order and the layout. Press `F` for full screen.
- The toolbar hides itself after a few seconds without mouse movement.
- Settings are saved in the browser and also written into the page address,
  so a link opens the same screen anywhere, for example:

  `?station=HWY&towards=MYB&widgets=departures,clock,ticker&layout=board`

  (High Wycombe, London-bound trains only, with a clock and a message ticker.)

## Board style: dot matrix or split flap

Settings > **Board style** switches the departures and arrivals boards between
the amber dot matrix look and a **split flap** board, like the old mechanical
station boards. With split flap, every letter flips forward through its drum
(space, A to Z, 0 to 9, then punctuation) until it reaches the new one, so a
departed train makes the whole board ripple up a row. Long names are shortened
the way real boards do it (Street to St, Parkway to Pkwy and so on).

An optional **clack sound** can be ticked under the style. It is off by
default, and browsers only play sound after someone has tapped, clicked or
pressed a key on the page once. In a link: `&boardStyle=flap&flapSound=on`.
The code is in `public/js/splitflap.js`.

## Train data

Live times come from the [Realtime Trains API](https://realtimetrains.github.io/api-specification/)
(personal, non-commercial use; the board shows the required credit and link).
The Worker calls it with a token stored as the Cloudflare secret `RTT_TOKEN`
(Worker > Settings > Variables and Secrets), so the token is never in the
browser or this repo. Each board is cached for 2 minutes to stay inside
Realtime Trains' rate limits (about 100 calls an hour).

Without the secret, or if the API is down, the boards fall back to a
**sample timetable** (`public/js/network.js`) and say so on screen.
Platforms that are planned but not yet confirmed are shown dimmer.

## Apple Watch platform alert

`/api/watch?station=MYB&towards=HWY&key=YOUR_KEY` returns the next 3
departures as short plain text for an iPhone Shortcut, which shows it as a
notification on the watch. `(F)` marks the listed train that reaches the `towards` station first. `P3` is a confirmed platform, `P5?` is the booked
platform not yet confirmed, `P?` means none yet. Add `&count=5` for more trains.
It needs the Cloudflare secret `WATCH_KEY` (any long made-up password) and
refuses calls without the matching `key`, because the predicted platforms
planned from the National Rail staff feed must not be shown publicly.

## Stations

Any National Rail station can be chosen (type to search in Settings). The
station list in `public/js/stations-uk.js` comes from
[uk-railway-stations](https://github.com/davwheat/uk-railway-stations) by
David Wheatley, licensed under the
[Open Database License (ODbL) 1.0](https://opendatacommons.org/licenses/odbl/1-0/).

## News

The news widget shows Sky News headlines from their public RSS feeds, fetched
by the Worker (`/api/news`) and credited on screen. Personal, non-commercial
use only.

## Traffic

The traffic widget lists road and lane closures within 25 km of the chosen
station from the [National Highways developer portal](https://developer.data.nationalhighways.co.uk/)
(Road and Lane Closures v2). It only covers England's motorways and major A
roads. The key is the Cloudflare secret `NH_KEY`, and the Worker fetches the
whole country at most every 5 minutes to stay inside their 10-calls-a-minute
limit.

## Hills Cafe bus board

A one-off screen for Hills Cafe, Micklefield: `/hills-cafe` (add `?demo=1` to
see made-up times). It shows the next bus into High Wycombe from Herbert Road
South (stop 040000003214), the next bus coming round the estate loop from town
(stop 040000003213) with when it should be back, and the weather widget.

Live bus positions come from the DfT Bus Open Data Service (Open Government
Licence, credit shown on screen). Add a free key from
https://data.bus-data.dft.gov.uk/ as the Worker secret `BODS_KEY`.
`worker/hills-cafe.js` places each Carousel 32/32A bus on the route
(`worker/hills-cafe-route.js`, stops from NaPTAN) and turns the distance left
into minutes, so times are estimates.

## Files

| File | What it does |
| --- | --- |
| `wrangler.jsonc` | Cloudflare Worker settings |
| `worker/index.js` | Serves the site, live trains (`/api/board`), watch text (`/api/watch`), news (`/api/news`) and traffic (`/api/traffic`) |
| `public/js/live.js` | Fetches live boards from the Worker, falls back to sample |
| `public/index.html` | Page shell, toolbar and settings panel |
| `public/css/board.css` | Amber dot-matrix departure board styling and layouts |
| `public/js/stations-uk.js` | Every UK station with its code and location |
| `public/js/network.js` | Stations, routes and the sample timetable |
| `public/js/os.js` | Widget registry, configuration (saved settings and URL) and layout |
| `public/js/widgets/rail.js` | Departures and arrivals widgets |
| `public/js/widgets/general.js` | Clock and message ticker widgets |
| `public/js/widgets/news.js` | Sky News headlines ticker |
| `public/js/widgets/traffic.js` | Nearby road closures from National Highways |
| `public/js/widgets/weather.js` | Weather at the chosen station, from Open-Meteo (no key needed for non-commercial use) |
| `public/js/app.js` | Settings panel, keyboard shortcuts and start-up |

## Adding a widget

Create a file in `public/js/widgets/`, add a `<script>` tag for it in `public/index.html`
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
