# Utah Conditions — utah.jeffventures.org

A single-page dashboard showing, at a glance:

- **Roads to Utah resorts** — live UDOT Cottonwood Canyons updates for
  SR-210 (Little Cottonwood Canyon, to Alta & Snowbird) and SR-190 (Big
  Cottonwood Canyon, to Solitude & Brighton): closures, avalanche
  mitigation and traction-law postings. The other corridors (I-80 Parleys
  Canyon, US-40, SR-224, I-15, SR-39 Ogden Valley, US-89 Logan Canyon,
  SR-92 Provo Canyon) have no keyless UDOT feed, so their cards link to
  UDOT Traffic instead of showing a guess.
- **Resorts** — lift status (direct from the resort where available) +
  parking reservation flags + resort-reported snow + 3-day snow forecast
  for 11 resorts: Alta, Snowbird, Brighton, Solitude, Deer Valley,
  Snowbasin, Park City, Powder Mountain, Beaver Mountain, Sundance and
  Cherry Peak. A pass filter (All / Ikon / Epic / Indy / Independent)
  with counts filters the resort grid; every card shows its pass badges,
  and every resort name links to its official site.
- **Weather** — today + next 6 days for Little Cottonwood Canyon, Big
  Cottonwood Canyon, Park City, Ogden Valley, Logan and Sundance.
  Headline snowfall from the National Weather Service; model range, snow
  level and day/night split from Open-Meteo. The same pass filter chips
  sit above the weather cards and share one selection with the resort
  grid: a place shows when any resort it serves is on the picked pass
  (Little Cottonwood serves Alta + Snowbird; Big Cottonwood serves
  Brighton + Solitude; Park City serves Park City + Deer Valley; Ogden
  Valley serves Snowbasin + Powder Mountain; Logan serves Beaver Mountain
  + Cherry Peak; Sundance serves Sundance). Counts: All 6, Ikon 4, Epic 1,
  Indy 1, Independent 2. Pure client-side filtering — zero extra fetches.

Hosted entirely on the **Cloudflare Workers free tier** — no server, no keys,
no paid services. The Worker serves the page and fetches all the live data
server-side (which also avoids browser CORS problems).

## How it works

```
Browser ──► Worker (utah.jeffventures.org)
              ├─ /api/conditions ──► UDOT Cottonwood Canyons WP feed (SR-210 + SR-190)
              │                    ├─ Direct lift status: Alta (embedded JSON),
              │                    │  Snowbird (POWDR API), Brighton (Boyne ReportPal),
              │                    │  Solitude + Deer Valley (Alterra mtnpowder feed —
              │                    │  also carries resort-reported snow), Vail status
              │                    │  page (Park City), resort status pages parsed as
              │                    │  HTML (Snowbasin, Powder Mountain, Sundance,
              │                    │  Cherry Peak)
              │                    ├─ Liftie per-resort lift status (only for Beaver
              │                    │  Mountain, which has no direct source)
              │                    ├─ NWS grid forecast (6 places, headline snowfall)
              │                    └─ Open-Meteo multi-model forecast + hourly snow level
              └─ /* ──► static index.html from ./public
```

- `/api/conditions` is cached for **5 minutes** (Cache API + `Cache-Control`),
  so repeat visitors don't hammer the sources.
- One conditions call makes **~23 upstream fetches** (12 lift/status +
  1 Liftie + 1 canyon feed + 7 NWS + 2 Open-Meteo), under the Workers
  free-tier limit of 50 subrequests per request. Worst case with the
  Alterra / POWDR retries: 26 fetches, still under 50.
- Lift status comes direct from the resort where available (see table
  below). **Liftie is attempted only for Beaver Mountain** (no direct
  source): Liftie is bot-blocked from datacenter fetches, so it will
  almost certainly fail and Beaver Mountain will show "Status
  unavailable" — the resort link still works. A resort no source can
  reach shows "Status unavailable" with a link to the resort site — the
  page never guesses open/closed.
- **Season passes:** each resort carries a `passes` array (`ikon` /
  `epic` / `indy`, or `[]` for no major pass), verified Dec 1, 2026
  against the official pass rosters (ikonpass.com, epicpass.com / Vail,
  indyskipass.com). Powder Mountain and Sundance are on no major pass,
  so they show as Independent. Eagle Point is on Indy but is **closed
  for the 2026-27 season** after the Cottonwood Fire destroyed lift
  infrastructure, so it is not listed. Brian Head and Nordic Valley
  (Power Pass) and Snowland are out of scope for this site.
- **Resort-reported snow:** for the resorts whose own reports carry it
  (Alta, Solitude, Deer Valley, Snowbasin, Powder Mountain, Sundance,
  Cherry Peak, Brighton overnight snow) the Worker parses the snow
  fields from the response it already fetches for lift status — base
  depth/range, 24h new snow, storm total, season total and the resort's
  conditions text. Zero extra fetches. No verified snow source exists
  for Snowbird (POWDR has no snow endpoint) or Park City (the Vail
  pages are Akamai-blocked from datacenter fetches), so they show no
  snow line rather than a guess.
- The page auto-refreshes every 10 minutes. Without the Worker (e.g. the
  preview), it fetches the Open-Meteo forecast directly in the browser and
  shows labeled sample road data from Dec 1, 2026.

## Files

| File | What it is |
|---|---|
| `public/index.html` | The whole dashboard (HTML + CSS + JS, no framework) |
| `src/worker.js` | Worker: serves the page, aggregates `/api/conditions` |
| `wrangler.toml` | Worker name, entrypoint, static-assets config |
| `README.md` | This guide |
| `research/utah-sources-dec2026.md` | Source verification notes (Dec 1, 2026) |
| `research/verify.mjs` | Verification harness (node --check, DOM-stub render, live end-to-end test of the Worker) |

## Deploy (Jeff — on your Cloudflare account)

### 1. Prerequisites

- A Cloudflare account with the **jeffventures.org** zone active on
  Cloudflare (DNS managed there).
- Node.js 18+ and npm on your Mac (`node -v` to check; install from
  https://nodejs.org if needed).

### 2. Deploy the Worker

```bash
cd ~/utah-site              # wherever you put these files
npx wrangler login         # opens Cloudflare in your browser — approve it
npx wrangler deploy        # uploads the Worker + the page
```

First deploy gives you a `*.workers.dev` URL, e.g.
`https://utah-conditions.<your-subdomain>.workers.dev`. Open it and check
that the page loads and `/api/conditions` returns JSON
(`https://<that-url>/api/conditions`).

### 3. Attach utah.jeffventures.org

In the Cloudflare dashboard:

1. **Workers & Pages** → click **utah-conditions** → **Settings** →
   **Domains** → **Add custom domain** → enter `utah.jeffventures.org` →
   **Add domain**. Cloudflare creates the DNS record for you.
2. (Alternative: add a `CNAME` in **DNS → Records**: name `utah`, target
   `utah-conditions.<your-subdomain>.workers.dev`, proxied/on.)

Wait a minute for DNS, then open https://utah.jeffventures.org. The lock
icon should show a valid certificate — Cloudflare issues it automatically.

### 4. Verify

- Page loads, "Live · via Cloudflare Worker" pill is green.
- SR-210 / SR-190 show live UDOT Cottonwoods status; the other roads
  show "Status unavailable" with a UDOT Traffic link (expected — see
  below).
- Resorts show lift counts; Park City and Beaver Mountain say "Status
  unavailable" instead of guessing (expected — see below).
- `/api/health` returns `{"ok": true, ...}`.

### 5. Updating later

Edit `public/index.html` or `src/worker.js`, then run
`npx wrangler deploy` again. That's it — no server to restart.

## Free-tier limits to know about

- **100,000 requests/day** on the Workers free tier. Each page load is
  ~2 requests (page + API call), and the API response is cached 5 minutes,
  so this site would need ~50k visitors/day to come close. No risk of a bill
  — Cloudflare doesn't charge overages on the free tier; requests past the
  limit just get an error page until the next day.
- **CPU time**: 10 ms per request on free tier (the aggregation is mostly
  waiting on upstream fetches, which don't count against CPU).
- **No Cron Triggers on free tier** — not needed; data is fetched on demand
  and cached.
- **No secrets/keys** — every source here is a free public feed.

## Making the other roads live (optional, needs Jeff)

UDOT Traffic has a documented developer API v2
(`https://udottraffic.utah.gov/api/v2/get/{alerts,event,roadconditions,
mountainpasses,...}?key=…`) that returns statewide road conditions,
events, alerts and mountain passes. It needs a **free developer key**:
register at https://udottraffic.utah.gov/developers/doc (or
https://prod-ut.ibi511.com/developers/doc), get the key, then store it
as a Worker secret (`npx wrangler secret put UDOT_API_KEY`) and add a
`fetchUDOT` step in `src/worker.js` that calls `/api/v2/get/roadconditions`
and `/api/v2/get/event` and maps the results onto the I-80, US-40, SR-224,
I-15, SR-39, US-89 and SR-92 cards. Keyless probes return
`400 <Error><Message>Invalid Key</Message></Error>` — the endpoints are
alive, they just need the key. Throttling is 10 calls / 60 s, so one
call per resource per conditions request fits easily.

## Data sources (verified live Dec 1, 2026)

| Source | URL | What it gives | Notes |
|---|---|---|---|
| UDOT Cottonwood Canyons feed | `https://cottonwoodcanyons.udot.utah.gov/wp-json/wp/v2/posts` | Live SR-210 / SR-190 closure, avalanche-mitigation and traction-law updates as WordPress posts | Public REST API, no key. Latest post mentioning a road wins; no mention in 48h = open (the site's own rule). A "CLOSED … tonight/tomorrow" post is a planned closure, shown amber |
| UDOT Traffic API v2 | `https://udottraffic.utah.gov/api/v2/get/{alerts,event,roadconditions,mountainpasses,...}` | Statewide road conditions, events, alerts, mountain passes | **Key required** (free registration). Keyless probe → 400 "Invalid Key". See "Making the other roads live" above |
| Alterra mtnpowder feed | `https://v4.mtnfeed.com/resorts/solitude.json` and `.../deer-valley.json` → `https://mtnpowder.com/feed/v3.json` | Live lift status + resort-reported snow (base range, 24h, storm, season, conditions) for Solitude and Deer Valley | Two-step: the resort JSON hands out a bearer token + resort IDs (Solitude [65], Deer Valley [49]); the feed returns lifts with `StatusEnglish` and a `SnowReport`. No key. Verified live Dec 1: Solitude 5/10 lifts, base 28″, 24h 2″, season 65″; Deer Valley 3/33 lifts, base 18″, 24h 1″, season 30″ |
| Alta lift-status page | `https://www.alta.com/lift-terrain-status` | Embedded JSON: lifts with boolean `open`, runs summary, snow conditions (last24, base depth, storm, season) | Parsed server-side with balanced-bracket JSON extraction. Verified live Dec 1: 5/5 lifts, 94/118 runs, base 37″, 24h 1″, season 77.5″ |
| POWDR JSON API | `https://api.snowbird.com/api/v1/dor/drupal/lifts` | Live lift status for Snowbird | Plain JSON array of lifts with `status` (`open`/`closed`/…). No key. Verified live Dec 1: 5/14 lifts open. POWDR has **no snow endpoint**, so no resort-reported snow for Snowbird |
| Boyne ReportPal API | `https://www.brightonresort.com/api/reportpal?resortName=br&useReportPal=true` | Live lift status + trails open + overnight snow for Brighton | One JSON document; lifts under `facilities.areas.area[].lifts.lift[]`, `statusIcon` open/closed. Verified live Dec 1: 3/8 lifts open, 33 trails open, 2″ overnight |
| Vail status page | `https://www.parkcitymountain.com/the-mountain/mountain-conditions/terrain-and-lift-status.aspx` | Live lift status for Park City | The lift board is embedded JSON (`FR.TerrainStatusFeed`) in the page HTML; parsed server-side with string matching (no DOM in Workers). **Currently Akamai-blocked from datacenter fetches** (returns a 1,868-byte error page even with browser headers), so Park City shows "unavailable" — the fetcher stays in the code in case the Worker's egress works |
| Resort status pages (HTML) | Snowbasin `…/the-mountain/mountain-report/`, Powder Mountain `…/conditions`, Sundance `…/mountain-report/`, Cherry Peak `…/ski-report` | Live lift status for those 4 resorts (+ snow totals on the same pages) | Server-rendered pages, parsed with per-resort regexes in `src/worker.js` (`parseSnowbasin`, `parsePowder`, `parseSundance`, `parseCherryPeak`). Verified live Dec 1, 2026 (Snowbasin 3/13 lifts, 19/115 trails, base 21″, season 35″; Powder Mountain 0/6 lifts, base 20″, season 37″ — pre-season, opens Dec 4–5; Sundance 0/10 lifts, base 8″ — pre-season; Cherry Peak 3/4 lifts, 19/38 trails — see caveat below). If a page's markup changes, its parser throws and the resort degrades to "unavailable" |
| Liftie | `https://liftie.info/api/resort/beaver-mountain` | Per-resort lift open/closed counts | **Only for Beaver Mountain** (no direct source). **Blocked from datacenter IPs by bot protection (403 / connection terminated)** — the Worker tries it with a 4 s timeout and degrades gracefully. Beaver Mountain's own site (skithebeav.com) does not resolve from datacenter IPs at all, so no direct source could be verified; if its conditions-page URL is ever confirmed, add a parser for it |
| Season-pass rosters | ikonpass.com (26/27 Ikon Pass page), epicpass.com / Vail, indyskipass.com (Our Resorts) | Which of Ikon / Epic / Indy each resort is on, 2026-27 | Verified Dec 1, 2026. Ikon: Alta, Snowbird, Brighton, Solitude, Deer Valley, Snowbasin (Snowbasin moved to Ikon for 2026-27). Epic: Park City Mountain (Vail-owned). Indy: Beaver Mountain, Cherry Peak (Eagle Point is Indy but closed for 2026-27 after the Cottonwood Fire). Powder Mountain and Sundance are on no major pass |
| Resort parking pages | One official parking page per resort (see `parking.url` in `src/worker.js` `RESORTS`) | Whether parking reservations are required (researched Dec 1, 2026 from Ski Utah's 2026-27 parking guide + each resort's official site) | Static data, not fetched live. 5 resorts require reservations (Alta Fri–Sun/holidays 8am–1pm from Dec 11; Brighton Fri–Sun/holidays until noon from Dec 4; Solitude Sat/Sun/holidays before 11am; Snowbird some lots reservation-only from Dec 11 until 1pm; Park City Mountain Village daily 8:30am–noon). Powder Mountain ($12 weekends/holidays) and Sundance (Lot A $45–55) charge for parking without requiring reservations |
| National Weather Service | `https://api.weather.gov/gridpoints/SLC/<x>,<y>` | Headline snowfall, temps, wind for the 6 places — human-adjusted forecasts on a 2.5 km grid | Free, no key; requires a `User-Agent` header. Grid points were resolved once via `/points/{lat},{lon}` and hardcoded in `src/worker.js` (`PLACES[].nws`); all six places are NWS Salt Lake City (SLC) |
| Open-Meteo | `https://api.open-meteo.com/v1/forecast` | 7-day multi-model forecast (best_match, GFS, ECMWF IFS, ICON) for all 17 locations + hourly snowfall/freezing level for the 6 places | Free, no key, CORS-enabled. The model spread gives the snowfall range; hourly data gives the snow level and day/night splits. Timezone America/Denver |

## Caveats

- **Cherry Peak numbers may be stale.** Its ski-report page shows
  3/4 lifts and 19/38 trails open, but the resort's own hours page says
  "Currently Closed" and Ski Utah lists its opening as TBA (projected
  Dec 12). The page's snow totals (base 32″, season 97″) look like a
  real early-season report, but the lift/trail counts may be left over
  from last season. The Worker reports what the page says; re-check
  after Cherry Peak opens and fix or drop the parser if the page was
  stale.
- **Powder Mountain / Sundance 0 lifts open is expected**, not a parse
  error: both open Dec 4–5, 2026, and the Dec 1 check was pre-season.
- **Beaver Mountain** is projected to open Dec 26, 2026 (no snowmaking,
  opens when nature allows). Its lift status will read "unavailable"
  until a direct source is confirmed.
- **Brighton lift total (9) vs feed (8):** the resort lists 9 lifts;
  the Boyne feed lists 8 (one lift, likely a surface lift, is not in
  the feed). The card shows the resort total with the live open count.
  Same pattern for Solitude (8 resort / 10 feed — the feed counts
  carpets) and Deer Valley (32 resort / 33 feed).
- **UDOT v2 API key** would make the 7 link-only road cards live (see
  above). Until then they are honest links, not guesses.

## Troubleshooting

- **Page loads but SR-210/SR-190 say "Status unavailable"**: check
  `/api/conditions` in your browser. If it 502s, an upstream source is
  down (usually the UDOT Cottonwoods feed). The page keeps working off
  the other sources.
- **Resort lift status always unavailable**: the direct source (if the
  resort has one) is likely failing — the page format may have changed.
  Check the resort's own status page first (see the data-sources table),
  then fix the parser in `src/worker.js`. For Park City and Beaver
  Mountain, "unavailable" is expected (see above).
- **Custom domain shows a Cloudflare error**: DNS can take a few minutes.
  Check **DNS → Records** for the `utah` record and that the Worker has the
  custom domain attached under **Settings → Domains**.
- **`wrangler deploy` fails on the assets binding**: make sure your wrangler
  is recent (`npx wrangler --version`, want 3.x+). `npm i -g wrangler` to
  upgrade.

## Support

[🦋 Follow on Bluesky](https://bsky.app/profile/jeffventures.bsky.social) · [☕ Buy me a coffee](https://buymeacoffee.com/jeffventures)
