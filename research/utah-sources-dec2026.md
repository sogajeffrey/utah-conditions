# Utah site — source verification notes (Dec 1, 2026)

All checks run live from a Node harness on this VM (datacenter IP), unless
marked otherwise. Results marked "verified live" were actually fetched.
Anything marked "not verified" was not confirmed from a live fetch — do
not build on it without a test.

## Resort list (11) and pass membership

Verified against the official rosters Dec 1, 2026:

- **Ikon** — ikonpass.com 26/27 Ikon Pass page lists, for Utah: Alta Ski
  Area, Brighton, Deer Valley Resort, Snowbasin, Snowbird, Solitude
  Mountain Resort. Day counts (full pass): Solitude unlimited; Alta +
  Snowbird 7 days shared; Brighton, Deer Valley, Snowbasin 7 days each.
  Snowbasin moved to Ikon for 2026-27.
- **Epic** — Park City Mountain (Vail-owned, unlimited Epic). Only Epic
  resort in Utah.
- **Indy** — indyskipass.com Our Resorts / Rockies lists, for Utah:
  Beaver Mountain, Cherry Peak, Eagle Point. **Eagle Point is closed
  for the 2026-27 season** — the Cottonwood Fire burned 97,000+ acres
  and destroyed lift infrastructure (confirmed by Ski Utah + bytewire,
  Dec 1, 2026) — so it is NOT listed on the site.
- **Independent** — Powder Mountain ("takes no Ikon or Epic passes for
  2026/27", utah-guide.com) and Sundance (on neither pass, nomad-toolkit).
- Out of scope: Brian Head + Nordic Valley (Power Pass), Snowland (tiny
  nonprofit hill, reopened Jan 2026).

## Lift-status sources (all fetched live Dec 1, 2026, ~12:55–1:05pm MT)

| Resort | Source | Result |
|---|---|---|
| Alta | `alta.com/lift-terrain-status` — embedded JSON `liftStatus.lifts[]` (boolean `open`) + runs summary + `conditions` snow object | 200. 5/5 lifts, 94/118 runs, base 37", 24h 1", storm 1", season 77.5" |
| Snowbird | POWDR `api.snowbird.com/api/v1/dor/drupal/lifts` | 200. 14 lifts, 5 open. Same API shape as Tahoe's Boreal/Soda Springs |
| Brighton | Boyne `brightonresort.com/api/reportpal?resortName=br&useReportPal=true` | 200. 8 lifts in feed (resort lists 9), 3 open; 33/76 trails open; 2" overnight |
| Solitude | Alterra `v4.mtnfeed.com/resorts/solitude.json` → mtnpowder, resortId 65 | 200. 5/10 lifts, SnowReport base 28", 24h 2", season 65", "Variable Conditions" |
| Deer Valley | Alterra `v4.mtnfeed.com/resorts/deer-valley.json` → mtnpowder, resortId 49 | 200. 3/33 lifts, SnowReport base 18", 24h 1", season 30" |
| Snowbasin | `snowbasin.com/the-mountain/mountain-report/` — "Lifts Open 3 / 13", "Trails Open 19 / 115", snow block | 200. 3/13 lifts, 19/115 trails, overnight 0", 24h 0", 7d 2", base 21", season 35" |
| Park City | Vail `terrain-and-lift-status.aspx` | 200 but **Akamai-blocked**: 1,868-byte error page (same as Tahoe's Vail 3). Fetcher kept; expect "unavailable" |
| Powder Mountain | `powdermountain.com/conditions` — Next.js, "Lift Status 0 / 6", "Trail Status 0 / 153", snow text | 200. 0/6 lifts (pre-season — opens Dec 4–5), 24h 2", 7d 3", base 20", season 37" |
| Beaver Mountain | `skithebeav.com` | **DNS/connection fails from this harness and from browser fetch.** Site verified to exist via browser crawl (Nov 13). No conditions-page URL could be confirmed. Liftie also blocked (see below). No direct source |
| Sundance | `sundanceresort.com/mountain-report/` — "Lifts 0/10 Trails 0/85", per-lift "Name closed" lines, "8 \" Base" | 200. 0/10 lifts (pre-season), base 8" |
| Cherry Peak | `skicpr.com/ski-report` — "LIFTS OPEN 3 of 4", "TRAILS OPEN 19 of 38", lift list, snow totals | 200. 3/4 lifts, 19/38 trails, 24h 0, 48h 7, storm 12, base 32, YTD 97. **CAVEAT: may be stale** — resort hours page says "Currently Closed", Ski Utah lists opening TBA (projected Dec 12). Re-check after opening |

Dead ends tried: mtnfeed slugs `alta`, `snowbird`, `brighton`,
`snowbasin`, `alta-ski-area`, `snowbird-resort`, `brighton-resort`,
`snowbasin-resort` all return the 804-byte SPA fallback (not on
mtnfeed); POWDR `api.snowbasin.com`, `api.powdermountain.com`,
`api.sundanceresort.com`, `api.brightonresort.com` all fail (DNS/timeout)
— only `api.snowbird.com` works. Liftie `liftie.info/api/resort/<slug>`
403s (Cloudflare "Just a moment") or terminates for every Utah slug
from this harness — same bot block as the Tahoe build.

## Roads

- **UDOT Traffic developer API v2** — documented at
  `udottraffic.utah.gov/developers/doc`:
  `https://udottraffic.utah.gov/api/v2/get/{alerts,event,servicevehicles,
  roadconditions,weatherstations,mountainpasses,messagesigns,cameras,
  restareas}?key=…`. Keyless probes → `400 <Error><Message>Invalid
  Key</Message></Error>` (endpoints alive, key required, free
  registration, 10 calls/60 s throttle). The site runs on the IBI 511
  platform (`prod-ut.ibi511.com`); guessed v1 paths (`/api/incidents`,
  `/api/alerts`, `/api/roadconditions`, …) all 404. **Do not build on
  the v2 API without a key.**
- **UDOT Cottonwood Canyons WordPress feed — VERIFIED LIVE.**
  `https://cottonwoodcanyons.udot.utah.gov/wp-json/wp/v2/posts` returns
  the road-update posts as public JSON (no key). Dec 1 posts show the
  real pattern: 5:00am "SR-210 CLOSED for avalanche mitigation test
  firing", 7:10am "SR-210 CLOSED … test firing underway. ETO 8am",
  7:42am "SR-210 OPEN: avalanche mitigation & test firing complete".
  The site's own rule: no posts = no active alerts/closures, roads open.
  Posts are duplicated across channels (same update 2–3x) — dedupe by
  content. Traction-law posts exist as categories ("Traction stage 1/2/3")
  and in post text ("TRACTION LAW IN EFFECT").
- Other corridors (I-80, US-40, SR-224, I-15, SR-39, US-89, SR-92) have
  no keyless feed → link cards to UDOT Traffic.

## Weather — NWS grid points (resolved Dec 1, 2026 via /points)

All NWS Salt Lake City (SLC):

| Place | Grid |
|---|---|
| Little Cottonwood Canyon (Alta) | SLC 108,167 |
| Big Cottonwood Canyon (Brighton) | SLC 110,167 |
| Park City | SLC 113,169 |
| Ogden Valley (Snowbasin) | SLC 104,196 |
| Logan | SLC 108,219 |
| Sundance | SLC 109,157 |

Open-Meteo: same 4-model setup as Tahoe, timezone America/Denver.
Snowfall uom in the SLC grids is wmoUnit:mm (same as Tahoe's REV/STO
grids) — verified in the end-to-end harness run.

## Parking (Ski Utah 2026-27 parking guide + resort pages, Dec 1, 2026)

- Alta: reservations Fri–Sun + holidays 8am–1pm from Dec 11 (altaparking.com)
- Snowbird: hybrid — most lots free first-come; Upper Gad Valley
  reservation-only; paid reservations from $30 for Lower Gad/Pond/Tower
  Dec 11–Apr 30 until 1pm
- Brighton: reservations Fri–Sun + holidays until noon, Dec 4–Apr 18
- Solitude: reservations Sat/Sun + holidays before 11am (parksolitude.com);
  free after 11am
- Deer Valley: no reservations, free (except Jordanelle day-ticket holders)
- Snowbasin: no reservations, free
- Park City: Mountain Village reservations daily 8:30am–noon (free to
  Dec 4, $29 from Dec 5; garage $50); free after noon
- Powder Mountain: no reservations; $12 Sat/Sun + holidays, free after 1pm
  / 3+ in car / weekdays
- Beaver Mountain: no reservations, free
- Sundance: Lot A $45–55/day reserved; Mountain Camp lots free Mon–Thu,
  $10 Fri–Sun + holidays 7am–2pm
- Cherry Peak: no reservations, free

## Lift/run totals

Alta 5/118 (own JSON), Snowbird 14/149 (POWDR 14; OnTheSnow 149 runs),
Brighton 9/67 (resort figure; Boyne feed lists 8 lifts), Solitude 8/82
(resort figure; mtnpowder lists 10 incl. carpets), Deer Valley 32/209
(resort 2026/27 figure; mtnpowder lists 33), Snowbasin 13/115 (own
page), Park City 41/349 (resort figure), Powder Mountain 6/167 (own
page; "6 lifts and 167 trails"), Beaver Mountain 6/48 (resort figure),
Sundance 10/85 (own page), Cherry Peak 4/38 (own page).
