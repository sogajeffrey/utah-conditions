/**
 * utah.jeffventures.org — Cloudflare Worker
 *
 * Serves the Utah conditions dashboard (static files from ./public via the
 * ASSETS binding) and provides /api/conditions, which aggregates live data:
 *   - UDOT Cottonwood Canyons road feed (WordPress REST API) — live SR-210
 *     (Little Cottonwood) and SR-190 (Big Cottonwood) closure / traction
 *     updates. The other corridors (I-80 Parleys, US-40, SR-224, I-15,
 *     SR-39, US-89 Logan Canyon, SR-92 Provo Canyon) have no keyless feed:
 *     UDOT Traffic's developer API (api/v2/get/roadconditions, alerts,
 *     mountainpasses, ...) requires a free developer key, so those cards
 *     link to UDOT Traffic instead of showing a guess. If Jeff registers a
 *     key and stores it as a Worker secret, those roads can go live too.
 *   - Lift status: direct from the resort where available — Alta (embedded
 *     JSON on its lift-terrain-status page), Snowbird (POWDR JSON API),
 *     Brighton (Boyne ReportPal JSON API), Solitude & Deer Valley
 *     (Alterra mtnpowder feed — also carries resort-reported snow),
 *     Snowbasin, Powder Mountain, Sundance & Cherry Peak (each resort's
 *     own server-rendered status page, parsed as HTML). Park City's Vail
 *     status page is Akamai-blocked from datacenter fetches (the same
 *     1,868-byte error page the Tahoe build sees), so it shows
 *     "unavailable" with a link to the resort site. Beaver Mountain's site
 *     (skithebeav.com) does not resolve from datacenter IPs at all, and
 *     Liftie is bot-blocked — Beaver also shows "unavailable" with a link.
 *     Failures degrade to "status unavailable", never a guess.
 *   - Forecast: NWS (api.weather.gov) snowfall/temps/wind for the 6 places
 *     (human-adjusted, 2.5 km grid, all NWS Salt Lake City office) as the
 *     headline, plus Open-Meteo multi-model (best_match, GFS, ECMWF IFS,
 *     ICON) for the snowfall range, snow level and day/night splits,
 *     7 days, for all 17 locations.
 *   - Season passes per resort (ikon/epic/indy), verified Dec 1, 2026
 *     against the official pass rosters (ikonpass.com 26/27 Ikon Pass page
 *     lists Alta, Brighton, Deer Valley, Snowbasin, Snowbird, Solitude;
 *     indyskipass.com Our Resorts lists Beaver Mountain, Cherry Peak and
 *     Eagle Point; Park City is Vail-owned = Epic). Powder Mountain and
 *     Sundance are on no major pass, so they show as Independent.
 *     Eagle Point is on Indy but is CLOSED for the 2026-27 season after
 *     the Cottonwood Fire destroyed lift infrastructure, so it is not
 *     listed. Brian Head and Nordic Valley (Power Pass) and Snowland are
 *     out of scope for this site.
 *   - Resort-reported snow parsed from each resort's own report where
 *     available (Alta, Solitude, Deer Valley, Snowbasin, Powder Mountain,
 *     Sundance, Cherry Peak, Brighton overnight snow) — zero extra
 *     fetches, it rides on the lift-status call. No verified snow source
 *     exists for Snowbird (POWDR has no snow endpoint) or Park City
 *     (Vail pages are Akamai-blocked), so they get no snow line rather
 *     than a guess.
 *
 * No API keys. Response is cached 5 minutes (Cache API + Cache-Control).
 * Free-tier budget: one /api/conditions call makes ~23 upstream fetches
 * (12 lift/status + 1 Liftie + 1 canyon feed + 7 NWS + 2 Open-Meteo),
 * under the 50 subrequest/request limit. Worst case with the Alterra /
 * POWDR retries (3): 26, still under 50.
 */

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';
const CACHE_TTL_SECONDS = 300;

/* Resort metadata. Lifts/runs totals verified Dec 1, 2026 against the
   resorts' own figures and live status pages: Alta 5/118 (its own JSON
   summary), Snowbird 14/149 (POWDR feed 14 lifts; OnTheSnow 149 runs),
   Brighton 9/67 (resort figure; Boyne feed lists 8 lifts), Solitude 8/82
   (resort figure; mtnpowder lists 10 lifts incl. carpets), Deer Valley
   32/209 (resort 2026/27 figure with Hail Peak Express; mtnpowder lists
   33 lifts), Snowbasin 13/115 (its own mountain-report page),
   Park City 41/349 (resort figure), Powder Mountain 6/167 (its own
   conditions page), Beaver Mountain 6/48 (resort figure), Sundance 10/85
   (its own mountain-report page), Cherry Peak 4/38 (its own ski-report
   page). `parking` is from Ski Utah's 2026-27 parking guide plus each
   resort's official parking page (researched Dec 1, 2026): reservations
   true/false, url = the official parking/reservation page, note = short
   scope detail. `passes` is the resort's 2026-27 multi-resort pass
   affiliation (see header comment). All 11 site URLs were fetched live
   Dec 1, 2026 and return 200 — except Beaver Mountain (skithebeav.com
   does not resolve from datacenter IPs; verified via browser fetch). */
const RESORTS = [
  { name: 'Alta', slug: 'alta', lat: 40.588, lon: -111.638, site: 'https://www.alta.com', lifts: 5, runs: 118, passes: ['ikon'], direct: { kind: 'html', parser: 'alta', pageUrl: 'https://www.alta.com/lift-terrain-status' }, parking: { reservations: true, url: 'https://altaparking.com', note: 'Fri–Sun & holidays 8am–1pm from Dec 11' } },
  { name: 'Snowbird', slug: 'snowbird', lat: 40.580, lon: -111.656, site: 'https://www.snowbird.com', lifts: 14, runs: 149, passes: ['ikon'], direct: { kind: 'powdr', apiUrl: 'https://api.snowbird.com/api/v1/dor/drupal/lifts' }, parking: { reservations: true, url: 'https://www.snowbird.com/the-mountain/parking/parking-overview/', note: 'some lots reservation-only from Dec 11 until 1pm; most lots free first-come' } },
  { name: 'Brighton', slug: 'brighton', lat: 40.598, lon: -111.583, site: 'https://www.brightonresort.com', lifts: 9, runs: 67, passes: ['ikon'], direct: { kind: 'boyne', apiUrl: 'https://www.brightonresort.com/api/reportpal?resortName=br&useReportPal=true' }, parking: { reservations: true, url: 'https://www.brightonresort.com/', note: 'Fri–Sun & holidays until noon from Dec 4' } },
  { name: 'Solitude', slug: 'solitude', lat: 40.619, lon: -111.592, site: 'https://www.solitudemountain.com', lifts: 8, runs: 82, passes: ['ikon'], direct: { kind: 'alterra', feedUrl: 'https://v4.mtnfeed.com/resorts/solitude.json' }, parking: { reservations: true, url: 'https://parksolitude.com', note: 'Sat/Sun & holidays before 11am; free after 11am' } },
  { name: 'Deer Valley', slug: 'deervalley', lat: 40.637, lon: -111.478, site: 'https://www.deervalley.com', lifts: 32, runs: 209, passes: ['ikon'], direct: { kind: 'alterra', feedUrl: 'https://v4.mtnfeed.com/resorts/deer-valley.json' }, parking: { reservations: false, url: 'https://www.deervalley.com', note: null } },
  { name: 'Snowbasin', slug: 'snowbasin', lat: 41.216, lon: -111.857, site: 'https://www.snowbasin.com', lifts: 13, runs: 115, passes: ['ikon'], direct: { kind: 'html', parser: 'snowbasin', pageUrl: 'https://www.snowbasin.com/the-mountain/mountain-report/' }, parking: { reservations: false, url: 'https://www.snowbasin.com', note: null } },
  { name: 'Park City', slug: 'parkcity', lat: 40.646, lon: -111.498, site: 'https://www.parkcitymountain.com', lifts: 41, runs: 349, passes: ['epic'], direct: { kind: 'epic', pageUrl: 'https://www.parkcitymountain.com/the-mountain/mountain-conditions/terrain-and-lift-status.aspx' }, parking: { reservations: true, url: 'https://www.parkatparkcitymountain.com/parkmountainvillage', note: 'Mountain Village daily 8:30am–noon; free after noon' } },
  { name: 'Powder Mountain', slug: 'powdermtn', lat: 41.379, lon: -111.782, site: 'https://powdermountain.com', lifts: 6, runs: 167, passes: [], direct: { kind: 'html', parser: 'powder', pageUrl: 'https://powdermountain.com/conditions' }, parking: { reservations: false, url: 'https://powdermountain.com', note: '$12 parking Sat/Sun & holidays; free after 1pm, 3+ in car, or weekdays' } },
  { name: 'Beaver Mountain', slug: 'beaver-mountain', lat: 41.970, lon: -111.548, site: 'https://www.skithebeav.com', lifts: 6, runs: 48, passes: ['indy'], parking: { reservations: false, url: 'https://www.skithebeav.com', note: null } },
  { name: 'Sundance', slug: 'sundance', lat: 40.393, lon: -111.578, site: 'https://www.sundanceresort.com', lifts: 10, runs: 85, passes: [], direct: { kind: 'html', parser: 'sundance', pageUrl: 'https://www.sundanceresort.com/mountain-report/' }, parking: { reservations: false, url: 'https://www.sundanceresort.com', note: 'Lot A $45–55/day reserved; Mountain Camp lots $10 Fri–Sun & holidays' } },
  { name: 'Cherry Peak', slug: 'cherry-peak', lat: 41.926, lon: -111.756, site: 'https://www.skicpr.com', lifts: 4, runs: 38, passes: ['indy'], direct: { kind: 'html', parser: 'cherrypeak', pageUrl: 'https://www.skicpr.com/ski-report' }, parking: { reservations: false, url: 'https://www.skicpr.com', note: null } },
];

/* Roads. SR-210 / SR-190 are live via the UDOT Cottonwood Canyons
   WordPress feed (see fetchCanyonPosts). The rest have no keyless feed —
   UDOT Traffic's v2 API needs a free developer key — so they render as
   link cards to UDOT Traffic, never a guessed status. */
const ROADS = [
  { id: 'sr210', label: 'SR-210', sub: 'Little Cottonwood Canyon · Salt Lake Valley to Alta & Snowbird', route: 'SR-210', live: true },
  { id: 'sr190', label: 'SR-190', sub: 'Big Cottonwood Canyon · Salt Lake Valley to Solitude & Brighton', route: 'SR-190', live: true },
  { id: 'i80',   label: 'I-80',   sub: 'Parleys Canyon · Salt Lake City to Park City', live: false },
  { id: 'us40',  label: 'US-40',  sub: 'Heber City to Park City & Deer Valley', live: false },
  { id: 'sr224', label: 'SR-224', sub: 'I-80 to Park City', live: false },
  { id: 'i15',   label: 'I-15',   sub: 'Salt Lake City to Ogden', live: false },
  { id: 'sr39',  label: 'SR-39',  sub: 'Ogden Valley · Huntsville to Snowbasin & Powder Mountain', live: false },
  { id: 'us89',  label: 'US-89',  sub: 'Logan Canyon · Logan to Beaver Mountain', live: false },
  { id: 'sr92',  label: 'SR-92',  sub: 'Provo Canyon · Provo to Sundance', live: false },
];

/* NWS grid points resolved once (Dec 1, 2026) via api.weather.gov /points —
   hardcoded so the Worker never does the 2-step lookup per request.
   All six places are NWS Salt Lake City (SLC). */
const PLACES = [
  { name: 'Little Cottonwood Canyon', lat: 40.588, lon: -111.638, nws: { office: 'SLC', x: 108, y: 167 } },
  { name: 'Big Cottonwood Canyon',    lat: 40.598, lon: -111.583, nws: { office: 'SLC', x: 110, y: 167 } },
  { name: 'Park City',                lat: 40.646, lon: -111.498, nws: { office: 'SLC', x: 113, y: 169 } },
  { name: 'Ogden Valley',             lat: 41.216, lon: -111.857, nws: { office: 'SLC', x: 104, y: 196 } },
  { name: 'Logan',                    lat: 41.737, lon: -111.834, nws: { office: 'SLC', x: 108, y: 219 } },
  { name: 'Sundance',                 lat: 40.393, lon: -111.578, nws: { office: 'SLC', x: 109, y: 157 } },
];

async function fetchTimeout(url, ms, opts = {}) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { ...opts, signal: ctrl.signal, headers: { 'User-Agent': UA, ...(opts.headers || {}) } });
  } finally { clearTimeout(t); }
}

async function fetchJSON(url, ms, opts = {}) {
  const r = await fetchTimeout(url, ms, opts);
  if (!r.ok) throw new Error(`HTTP ${r.status} for ${url}`);
  return r.json();
}

async function fetchText(url, ms) {
  const r = await fetchTimeout(url, ms);
  if (!r.ok) throw new Error(`HTTP ${r.status} for ${url}`);
  return r.text();
}

/* Strip HTML tags + decode the entities these pages actually use. */
function stripTags(html) {
  return html
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"')
    .replace(/&#8221;/g, '"').replace(/&#8220;/g, '"').replace(/&#8217;/g, "'")
    .replace(/&#8211;/g, '–').replace(/&#176;/g, '°').replace(/&#x27;/g, "'")
    .replace(/\s+/g, ' ').trim();
}

function numOrNull(v) {
  if (v == null) return null;
  const s = String(v).trim();
  if (s === '' || s === '--' || s.toLowerCase() === 'n/a') return null;
  const n = parseFloat(s);
  return Number.isFinite(n) ? n : null;
}

/* ---- UDOT Cottonwood Canyons feed (WordPress REST API) ---- */
/* The UDOT Cottonwoods site posts every road update as a WP post
   ("SR-210 CLOSED for avalanche mitigation test firing", "SR-210 OPEN",
   "TRACTION LAW IN EFFECT" ...). Its own road page says: if no posts
   appear, there are currently no active alerts or closures and the roads
   are open. So: latest post mentioning the road wins; no mention in the
   last 48h = open. A "CLOSED ... tonight/tomorrow" post announces a
   planned closure — amber, not red, with the post text as the detail. */
const CANYON_FEED_URL = 'https://cottonwoodcanyons.udot.utah.gov/wp-json/wp/v2/posts?per_page=12&_fields=date,date_gmt,title,content';

async function fetchCanyonPosts() {
  try {
    const posts = await fetchJSON(CANYON_FEED_URL, 8000);
    if (!Array.isArray(posts)) return null;
    return posts.map((p) => ({
      dateGmt: p.date_gmt ? `${p.date_gmt}Z` : null,
      text: stripTags(`${(p.title && p.title.rendered) || ''} ${(p.content && p.content.rendered) || ''}`),
    })).filter((p) => p.text);
  } catch (e) {
    return null;
  }
}

function classifyCanyon(posts, route) {
  const now = Date.now();
  const re = route === 'SR-210' ? /\bSR-?210\b|Little Cottonwood/i : /\bSR-?190\b|Big Cottonwood/i;
  const both = /\bSR-?190\b.{0,20}\bSR-?210\b|\bSR-?210\b.{0,20}\bSR-?190\b/i;
  for (const p of posts) {
    if (!re.test(p.text) && !both.test(p.text)) continue;
    const ageH = p.dateGmt ? (now - new Date(p.dateGmt).getTime()) / 3600000 : 999;
    if (ageH > 48) break; // stale — treat as no recent updates
    const text = p.text.length > 320 ? p.text.slice(0, 320) + '…' : p.text;
    const closed = /CLOSED/i.test(p.text);
    const planned = closed && /(tonight|tomorrow|at \d{1,2}:\d{2}\s*(am|pm)?\s*tonight)/i.test(p.text);
    const traction = /TRACTION LAW|traction law/i.test(p.text);
    if (closed && !planned) {
      return { badge: 'closed', badgeLabel: 'Closed', detail: text, carRule: 'Road closed — no travel' };
    }
    if (closed && planned) {
      return { badge: 'chains', badgeLabel: 'Open — closure planned', detail: text, carRule: 'Open now — closure planned, see the UDOT update for timing' };
    }
    if (traction) {
      return { badge: 'chains', badgeLabel: 'Traction law in effect', detail: text, carRule: 'Traction law: 4WD/AWD with M+S tires (5/32" tread) or chains — Cottonwood Canyons are Class 3' };
    }
    if (/OPEN/i.test(p.text)) {
      return { badge: 'open', badgeLabel: 'Open — no closures reported', detail: text, carRule: 'No traction restriction posted' };
    }
    // Post mentions the road but with no clear status — keep looking at older posts.
  }
  return { badge: 'open', badgeLabel: 'Open — no active alerts', detail: 'No active alerts in the last 48 hours — UDOT Cottonwoods reports the road open with no planned closures or traction restrictions.', carRule: 'No traction restriction posted' };
}

/* ---- Liftie (best effort; bot-blocked from datacenters) ---- */
/* Only attempted for Beaver Mountain, the one resort with no direct
   source. If it 403s (expected), the resort degrades to "unavailable". */
function parseLiftie(json) {
  if (!json || typeof json !== 'object') return null;
  let liftsOpen = null, liftsTotal = null, status = null;
  const st = json.lifts && json.lifts.status;
  if (st && typeof st === 'object') {
    const open = Number(st.open || 0);
    const closed = Number(st.closed || 0);
    const hold = Number(st.hold || 0);
    const sched = Number(st.scheduled || 0);
    liftsTotal = open + closed + hold + sched;
    liftsOpen = open;
    status = liftsTotal > 0 ? (open > 0 ? 'open' : 'closed') : null;
  } else if (json.lifts && typeof json.lifts === 'object') {
    const vals = Object.values(json.lifts).filter((v) => typeof v === 'string');
    if (vals.length) {
      liftsTotal = vals.length;
      liftsOpen = vals.filter((v) => v === 'open').length;
      status = liftsOpen > 0 ? 'open' : 'closed';
    }
  }
  if (!status && typeof json.status === 'string') {
    status = json.status === 'open' ? 'open' : json.status === 'closed' ? 'closed' : null;
  }
  if (status == null && liftsOpen == null) return null;
  return { liftsOpen, liftsTotal, status: status || 'unknown' };
}

async function fetchLiftie(resort) {
  try {
    const json = await fetchJSON(`https://liftie.info/api/resort/${resort.slug}`, 4000);
    const p = parseLiftie(json);
    if (!p) return { ...resort, status: 'unknown', liftsOpen: null, runsOpen: null };
    return { ...resort, status: p.status, liftsOpen: p.liftsOpen, runsOpen: null };
  } catch (e) {
    return { ...resort, status: 'unknown', liftsOpen: null, runsOpen: null };
  }
}

/* ---- Direct lift status (no Liftie) ---- */
async function retryOnce(fn, delayMs = 500) {
  try { return await fn(); }
  catch (e) {
    await new Promise((r) => setTimeout(r, delayMs));
    return fn();
  }
}

/* Extract a balanced JSON array starting at `start` (index of '['). */
function extractJsonArray(text, start) {
  let depth = 0, j = start;
  while (j < text.length) {
    if (text[j] === '[') depth++;
    else if (text[j] === ']') { depth--; if (depth === 0) break; }
    j++;
  }
  if (depth !== 0) throw new Error('unbalanced JSON array');
  return JSON.parse(text.slice(start, j + 1));
}

/* Alterra (Solitude, Deer Valley): two-step, same as the Tahoe build.
   The resort's public mtnfeed JSON hands out a bearer token + resort
   IDs; the mtnpowder feed then returns live lifts AND a resort-reported
   SnowReport. Status field is StatusEnglish. Snow fields verified live
   Dec 1, 2026 for both resorts. */
function parseAlterraSnow(sr) {
  if (!sr) return null;
  const baseRangeRaw = sr.SnowBaseRangeIn != null ? String(sr.SnowBaseRangeIn).trim() : '';
  const baseRange = baseRangeRaw !== '' && baseRangeRaw !== '--' ? baseRangeRaw : null;
  const last24 = numOrNull(sr.AllMountain && sr.AllMountain.Last24HoursIn)
    ?? numOrNull(sr.MidMountainArea && sr.MidMountainArea.Last24HoursIn)
    ?? numOrNull(sr.BaseArea && sr.BaseArea.Last24HoursIn);
  const storm = numOrNull(sr.StormTotalIn);
  const season = numOrNull(sr.SeasonTotalIn);
  const condRaw = sr.BaseConditions != null ? String(sr.BaseConditions).trim() : '';
  const conditions = condRaw !== '' && condRaw !== '--' && condRaw.toLowerCase() !== 'n/a' ? condRaw : null;
  const updated = sr.LastUpdate || null;
  if (baseRange == null && last24 == null && storm == null && season == null && conditions == null) return null;
  return { baseRangeIn: baseRange, last24In: last24, stormIn: storm, seasonIn: season, conditions, updated };
}

async function fetchAlterra(resort) {
  const feed = await fetchJSON(resort.direct.feedUrl, 5000);
  const token = feed.bearerToken;
  const ids = feed.resortIds;
  if (!token || !Array.isArray(ids) || !ids.length) throw new Error('mtnfeed: no bearer token / resort IDs');
  const q = ids.map((id) => `resortId[]=${encodeURIComponent(id)}`).join('&');
  const data = await fetchJSON(`https://mtnpowder.com/feed/v3.json?bearer_token=${encodeURIComponent(token)}&${q}`, 6000);
  if (!data || !Array.isArray(data.Resorts) || !data.Resorts.length) throw new Error('mtnpowder: no Resorts');
  let open = 0, total = 0;
  for (const rz of data.Resorts) {
    for (const area of rz.MountainAreas || []) {
      for (const lift of area.Lifts || []) {
        total++;
        const s = String(lift.StatusEnglish || '').toLowerCase();
        const icon = String(lift.StatusIcon || '').toLowerCase();
        if (s === 'open' || (!s && (icon === 'open' || icon === 'ouvert'))) open++;
      }
    }
  }
  if (!total) throw new Error('mtnpowder: no lifts listed');
  const sr = (data.Resorts.find((rz) => rz.SnowReport) || {}).SnowReport || null;
  return { liftsOpen: open, liftsTotal: total, status: open > 0 ? 'open' : 'closed', snow: parseAlterraSnow(sr) };
}

/* Vail/Epic (Park City): the resort's own terrain-and-lift-status.aspx
   page embeds the lift board as JSON (`FR.TerrainStatusFeed = {...};`).
   Same parser as the Tahoe build. Currently Akamai-blocked from
   datacenter fetches (1,868-byte error page), so this throws and the
   resort shows "unavailable" — the fetcher stays in case the Worker's
   egress works. */
async function fetchEpic(resort) {
  const html = await fetchText(resort.direct.pageUrl, 8000);
  const candidates = [];
  for (const line of html.split('\n')) {
    const i = line.indexOf('FR.TerrainStatusFeed');
    if (i < 0) continue;
    const eq = line.indexOf(' = ', i);
    if (eq < 0) continue;
    let jsonText = line.slice(eq + 3).trim();
    if (jsonText.endsWith(';')) jsonText = jsonText.slice(0, -1);
    try { candidates.push(JSON.parse(jsonText)); } catch (e) { /* not JSON, keep looking */ }
  }
  let feed = null;
  for (const c of candidates) {
    if (c && Array.isArray(c.Lifts) && typeof c.Date === 'string' && !c.Date.includes('Date(')) { feed = c; break; }
  }
  if (!feed) feed = candidates.find((c) => c && Array.isArray(c.Lifts)) || null;
  if (!feed) throw new Error('epic: no TerrainStatusFeed JSON found in page');
  const lifts = feed.Lifts;
  if (!lifts.length) return { liftsOpen: 0, liftsTotal: 0, status: 'closed' };
  const open = lifts.filter((l) => l.Status === 'Open').length;
  return { liftsOpen: open, liftsTotal: lifts.length, status: open > 0 ? 'open' : 'closed' };
}

/* POWDR (Snowbird): plain JSON array of lifts. Same as the Tahoe build. */
async function fetchPowdr(resort) {
  const lifts = await fetchJSON(resort.direct.apiUrl, 6000);
  if (!Array.isArray(lifts) || !lifts.length) throw new Error('powdr: no lift list');
  const open = lifts.filter((l) => l.status === 'open').length;
  return { liftsOpen: open, liftsTotal: lifts.length, status: open > 0 ? 'open' : 'closed' };
}

/* Boyne ReportPal (Brighton): one JSON document. Lifts live under
   facilities.areas.area[].lifts.lift[], statusIcon 'open'/'closed'/
   'scheduled'/'on-hold'. Resortwide block also gives trails open and
   overnight snow. Verified live Dec 1, 2026: 3/8 lifts open, 33 trails
   open, 2" overnight. */
async function fetchBoyne(resort) {
  const j = await fetchJSON(resort.direct.apiUrl, 6000);
  const areas = (j.facilities && j.facilities.areas && j.facilities.areas.area) || [];
  let open = 0, total = 0;
  for (const a of areas) {
    const lifts = (a.lifts && a.lifts.lift) || [];
    for (const l of lifts) {
      total++;
      if (l.statusIcon === 'open' || l.statusIcon === 'scenic-only') open++;
    }
  }
  if (!total) throw new Error('boyne: no lifts listed');
  const rw = (j.currentConditions && j.currentConditions.resortwide) || {};
  const loc = (j.currentConditions && j.currentConditions.resortLocations && j.currentConditions.resortLocations.location && j.currentConditions.resortLocations.location[0]) || {};
  const runsOpen = numOrNull(rw.numTrailsOpen);
  const snow = {
    last24In: numOrNull(loc.snowOverNight && loc.snowOverNight.inches),
    conditions: loc.primarySurface || null,
  };
  const snowOut = (snow.last24In != null || snow.conditions) ? snow : null;
  return { liftsOpen: open, liftsTotal: total, runsOpen, status: open > 0 ? 'open' : 'closed', snow: snowOut };
}

/* ---- Direct lift status from resort HTML pages (verified live Dec 1, 2026) ----
   Each parser returns { liftsOpen, liftsTotal, runsOpen?, snow? } or throws
   if the page shape changed; any parse failure degrades to "status
   unavailable", never a guess. */
function parseAlta(html) {
  // Embedded JSON: "liftStatus":{"lifts":[{...,"open":true,...}]} plus a
  // summary "lifts":{"open":5,"total":5},"runs":{"open":94,"total":118}
  // and a "conditions" object with last24/base_depth/storm_total/
  // year_to_date. Live Dec 1, 2026: 5/5 lifts, 94/118 runs, base 37",
  // 24h 1", storm 1", season 77.5".
  const i = html.indexOf('"liftStatus":{"lifts":[');
  if (i < 0) throw new Error('alta: no liftStatus JSON');
  const arrStart = html.indexOf('[', i);
  const lifts = extractJsonArray(html, arrStart);
  if (!lifts.length) throw new Error('alta: no lifts listed');
  const open = lifts.filter((l) => l.open === true).length;
  const sum = html.match(/"lifts":\{"open":(\d+),"total":(\d+)\},"runs":\{"open":(\d+),"total":(\d+)\}/);
  const runsOpen = sum ? Number(sum[3]) : null;
  const snowM = html.match(/"last24":"([\d.]+)","base_depth":"([\d.]+)","storm_total":"([\d.]+)","year_to_date":"([\d.]+)"/);
  const snow = snowM ? {
    last24In: numOrNull(snowM[1]), baseDepthIn: numOrNull(snowM[2]),
    stormIn: numOrNull(snowM[3]), seasonIn: numOrNull(snowM[4]),
  } : null;
  return { liftsOpen: open, liftsTotal: lifts.length, runsOpen, status: open > 0 ? 'open' : 'closed', snow };
}

function parseSnowbasin(html) {
  // Mountain-report page: summary lines "Lifts Open 3 / 13" and
  // "Trails Open 19 / 115", plus a snow block "Snowfall 0″ Overnight
  // 0″ 24 hours 2″ 7 days 21″ Base 35″ Season". Live Dec 1, 2026.
  const text = stripTags(html);
  const lifts = text.match(/Lifts Open\s*(\d+)\s*\/\s*(\d+)/);
  if (!lifts) throw new Error('snowbasin: no lifts summary');
  const trails = text.match(/Trails Open\s*(\d+)\s*\/\s*(\d+)/);
  const snowM = text.match(/(\d+)\s*"\s*Overnight\s*(\d+)\s*"\s*24 hours\s*(\d+)\s*"\s*7 days\s*(\d+)\s*"\s*Base\s*(\d+)\s*"\s*Season/);
  const snow = snowM ? {
    last24In: numOrNull(snowM[2]), baseDepthIn: numOrNull(snowM[4]),
    seasonIn: numOrNull(snowM[5]),
  } : null;
  return {
    liftsOpen: Number(lifts[1]), liftsTotal: Number(lifts[2]),
    runsOpen: trails ? Number(trails[1]) : null,
    status: Number(lifts[1]) > 0 ? 'open' : 'closed', snow,
  };
}

function parsePowder(html) {
  // Next.js conditions page: summary widgets "Lift Status 0 / 6" and
  // "Trail Status 0 / 153", plus snow text "24h Snowfall 2 \" 7d
  // Snowfall 3 \" Base Depth 20 \" Season Total 37 \"". Live Dec 1, 2026
  // (pre-season: opens Dec 4–5, so 0/6 is expected, not a parse error).
  const text = stripTags(html);
  const lifts = text.match(/Lift Status\s*(\d+)\s*\/\s*(\d+)/);
  if (!lifts) throw new Error('powder: no lift status summary');
  const trails = text.match(/Trail Status\s*(\d+)\s*\/\s*(\d+)/);
  const snowM = text.match(/24h Snowfall\s*(\d+)\s*"\s*7d Snowfall\s*(\d+)\s*"\s*Base Depth\s*(\d+)\s*"\s*Season Total\s*(\d+)/);
  const snow = snowM ? {
    last24In: numOrNull(snowM[1]), baseDepthIn: numOrNull(snowM[3]),
    seasonIn: numOrNull(snowM[4]),
  } : null;
  return {
    liftsOpen: Number(lifts[1]), liftsTotal: Number(lifts[2]),
    runsOpen: trails ? Number(trails[1]) : null,
    status: Number(lifts[1]) > 0 ? 'open' : 'closed', snow,
  };
}

function parseSundance(html) {
  // Mountain-report page: summary "Lifts 0/10 Trails 0/85" and a
  // "Lifts Status" list with "Name open|closed" lines, plus "8 \" Base".
  // Live Dec 1, 2026 (pre-season, 0/10 expected).
  const text = stripTags(html);
  const sum = text.match(/Lifts\s*(\d+)\s*\/\s*(\d+)\s*Trails\s*(\d+)\s*\/\s*(\d+)/);
  if (!sum) throw new Error('sundance: no lift summary');
  const baseM = text.match(/(\d+)\s*"\s*Base/);
  const snow = baseM ? { baseDepthIn: numOrNull(baseM[1]) } : null;
  return {
    liftsOpen: Number(sum[1]), liftsTotal: Number(sum[2]),
    runsOpen: Number(sum[3]),
    status: Number(sum[1]) > 0 ? 'open' : 'closed', snow,
  };
}

function parseCherryPeak(html) {
  // Ski-report page: "TRAILS OPEN 19 of 38", "LIFTS OPEN 3 of 4", a lift
  // list ("Little Bit Open Groomed, Gateway Open, Vista Open, Summit
  // Closed"), and snow totals "24 HOUR 0, 48 HOUR 7, STORM TOTAL 12,
  // BASE DEPTH 32, YEAR TO DATE 97". NOTE Dec 1, 2026: the resort's own
  // hours page says "Currently Closed" and Ski Utah lists opening TBA,
  // so these numbers may be stale/pre-season — the parser reports what
  // the page says; verify against opening before trusting them.
  const text = stripTags(html);
  const lifts = text.match(/LIFTS OPEN\s*(\d+)\s*of\s*(\d+)/i);
  if (!lifts) throw new Error('cherrypeak: no lifts summary');
  const trails = text.match(/TRAILS OPEN\s*(\d+)\s*of\s*(\d+)/i);
  const snowM = text.match(/24 HOUR\s*(\d+)[,\s]+48 HOUR\s*(\d+)[,\s]+STORM TOTAL\s*(\d+)[,\s]+BASE DEPTH\s*(\d+)[,\s]+YEAR TO DATE\s*(\d+)/i);
  const snow = snowM ? {
    last24In: numOrNull(snowM[1]), stormIn: numOrNull(snowM[3]),
    baseDepthIn: numOrNull(snowM[4]), seasonIn: numOrNull(snowM[5]),
  } : null;
  return {
    liftsOpen: Number(lifts[1]), liftsTotal: Number(lifts[2]),
    runsOpen: trails ? Number(trails[1]) : null,
    status: Number(lifts[1]) > 0 ? 'open' : 'closed', snow,
  };
}

async function fetchHtmlLift(resort) {
  const html = await fetchText(resort.direct.pageUrl, 8000);
  const parsers = {
    alta: parseAlta, snowbasin: parseSnowbasin, powder: parsePowder,
    sundance: parseSundance, cherrypeak: parseCherryPeak,
  };
  const parse = parsers[resort.direct.parser];
  if (!parse) throw new Error('html: unknown parser ' + resort.direct.parser);
  const r = parse(html);
  return { liftsOpen: r.liftsOpen, liftsTotal: r.liftsTotal, runsOpen: r.runsOpen ?? null, status: r.status, snow: r.snow || null };
}

/* Try the resort's direct source; returns null on any failure so the caller
   can fall back to Liftie. Never guesses. */
async function fetchDirectLift(resort) {
  try {
    let r;
    if (resort.direct.kind === 'alterra') r = await retryOnce(() => fetchAlterra(resort));
    else if (resort.direct.kind === 'epic') r = await fetchEpic(resort);
    else if (resort.direct.kind === 'powdr') r = await retryOnce(() => fetchPowdr(resort));
    else if (resort.direct.kind === 'boyne') r = await fetchBoyne(resort);
    else if (resort.direct.kind === 'html') r = await fetchHtmlLift(resort);
    else return null;
    return { ...resort, liftsOpen: r.liftsOpen, runsOpen: r.runsOpen ?? null, status: r.status, source: 'direct', snow: r.snow || null };
  } catch (e) {
    return null;
  }
}

/* Direct source first for the 10 resorts that have one. Liftie is attempted
   ONLY for Beaver Mountain (no direct source): Liftie is bot-blocked from
   datacenter fetches, so falling back to it after a failed direct fetch
   would only burn subrequests. If Liftie ever unblocks, re-enable the
   fallback here. `source` is 'direct', 'liftie', or 'unavailable'. */
async function fetchResortLift(resort) {
  if (resort.direct) {
    const d = await fetchDirectLift(resort);
    if (d) return d;
    return { ...resort, status: 'unknown', liftsOpen: null, runsOpen: null, source: 'unavailable' };
  }
  const l = await fetchLiftie(resort);
  if (l.status !== 'unknown') return { ...l, source: 'liftie' };
  return { ...l, source: 'unavailable' };
}

/* ---- Open-Meteo (one multi-location call, 4 models, 7 days) ---- */
const OM_MODELS = ['best_match', 'gfs_seamless', 'ecmwf_ifs025', 'icon_seamless'];
function meteoURL(locs) {
  const lat = locs.map((l) => l.lat).join(',');
  const lon = locs.map((l) => l.lon).join(',');
  return `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
    `&daily=temperature_2m_max,temperature_2m_min,snowfall_sum,wind_speed_10m_max` +
    `&current=temperature_2m,wind_speed_10m,snowfall` +
    `&timezone=America%2FDenver&forecast_days=7` +
    `&temperature_unit=fahrenheit&wind_speed_unit=mph&precipitation_unit=inch` +
    `&models=${OM_MODELS.join(',')}`;
}

function modelVal(d, base, model, j) {
  const v = d[`${base}_${model}`] && d[`${base}_${model}`][j];
  return v == null ? null : v;
}

function normalizeMeteo(raw, locs) {
  const arr = Array.isArray(raw) ? raw : [raw];
  return arr.map((r, i) => {
    const d = r.daily || {};
    const days = (d.time || []).map((t, j) => {
      const snows = OM_MODELS.map((m) => modelVal(d, 'snowfall_sum', m, j)).filter((v) => v != null);
      const hi = modelVal(d, 'temperature_2m_max', 'best_match', j) ?? modelVal(d, 'temperature_2m_max', 'gfs_seamless', j);
      const lo = modelVal(d, 'temperature_2m_min', 'best_match', j) ?? modelVal(d, 'temperature_2m_min', 'gfs_seamless', j);
      const wind = modelVal(d, 'wind_speed_10m_max', 'best_match', j) ?? modelVal(d, 'wind_speed_10m_max', 'gfs_seamless', j);
      const snowIn = modelVal(d, 'snowfall_sum', 'best_match', j) ?? (snows.length ? snows[0] : 0);
      return {
        date: t,
        hiF: hi == null ? null : Math.round(hi),
        loF: lo == null ? null : Math.round(lo),
        snowIn: Math.round((snowIn || 0) * 10) / 10,
        snowLo: snows.length ? Math.round(Math.min(...snows) * 10) / 10 : null,
        snowHi: snows.length ? Math.round(Math.max(...snows) * 10) / 10 : null,
        windMph: wind == null ? null : Math.round(wind),
      };
    });
    const c = r.current || {};
    const temp = c.temperature_2m ?? c.temperature_2m_best_match ?? null;
    const wind = c.wind_speed_10m ?? c.wind_speed_10m_best_match ?? null;
    const snow = c.snowfall ?? c.snowfall_best_match ?? null;
    return {
      name: locs[i].name,
      current: temp != null
        ? { tempF: Math.round(temp), windMph: wind == null ? null : Math.round(wind), snowIn: snow || 0 }
        : null,
      days,
    };
  });
}

/* ---- Open-Meteo hourly (6 places only): snowfall + freezing level ---- */
function meteoHourlyURL(locs) {
  const lat = locs.map((l) => l.lat).join(',');
  const lon = locs.map((l) => l.lon).join(',');
  return `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lon}` +
    `&hourly=snowfall,freezing_level_height` +
    `&timezone=America%2FDenver&forecast_days=7` +
    `&precipitation_unit=inch`;
}

/* Per location: { [date]: { snowDay, snowNight, snowLevelFt } }.
   Day = 06:00–17:59 local, night = 18:00–05:59. Snow level = median
   freezing level (m → ft) during hours with snow, else median all day. */
function normalizeHourly(raw, locs) {
  const arr = Array.isArray(raw) ? raw : [raw];
  const out = {};
  arr.forEach((r, i) => {
    const h = r.hourly || {};
    const times = h.time || [];
    const snow = h.snowfall || [];
    const flh = h.freezing_level_height || [];
    const byDate = {};
    times.forEach((t, k) => {
      const date = t.slice(0, 10);
      const hour = Number(t.slice(11, 13));
      const s = snow[k] || 0;
      const b = byDate[date] || (byDate[date] = { day: 0, night: 0, flhSnow: [], flhAll: [] });
      if (hour >= 6 && hour < 18) b.day += s; else b.night += s;
      if (flh[k] != null) {
        b.flhAll.push(flh[k]);
        if (s > 0.05) b.flhSnow.push(flh[k]);
      }
    });
    const days = {};
    for (const [date, b] of Object.entries(byDate)) {
      const flhList = b.flhSnow.length ? b.flhSnow : b.flhAll;
      const levelFt = flhList.length ? Math.round(median(flhList) * 3.28084 / 100) * 100 : null;
      days[date] = {
        snowDay: Math.round(b.day * 10) / 10,
        snowNight: Math.round(b.night * 10) / 10,
        snowLevelFt: levelFt,
      };
    }
    out[locs[i].name] = days;
  });
  return out;
}

function median(nums) {
  const s = [...nums].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
}

/* ---- NWS (api.weather.gov): human-adjusted grid forecast ---- */
const NWS_UA = 'utah-conditions-site (utah.jeffventures.org)';
const MM_PER_IN = 25.4;   // snowfallAmount uom is wmoUnit:mm (same as Tahoe, verified live)
const M_PER_IN = 39.3701; // fallback if a grid ever reports meters

async function fetchNWS(place) {
  const { office, x, y } = place.nws;
  const j = await fetchJSON(`https://api.weather.gov/gridpoints/${office}/${x},${y}`, 8000, {
    headers: { 'User-Agent': NWS_UA, Accept: 'application/geo+json' },
  });
  return parseNWSGrid(j);
}

/* Grid data: snowfallAmount (uom read from the response), temperature
   (°C), windSpeed (km/h), each a list of { validTime: "<ISO start>/
   <duration>", value }. Bucket into America/Denver calendar days.
   Null snowfall = 0. */
function parseNWSGrid(j) {
  const props = (j && j.properties) || {};
  const snowUom = (props.snowfallAmount && props.snowfallAmount.uom) || '';
  const snowFactor = snowUom.indexOf('mm') !== -1 ? 1 / MM_PER_IN : M_PER_IN;
  const fmtDay = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Denver', year: 'numeric', month: '2-digit', day: '2-digit' });
  const byDate = {};
  const bucket = (values, fn) => {
    for (const v of values || []) {
      if (!v || !v.validTime || v.value == null) continue;
      const start = new Date(v.validTime.split('/')[0]);
      if (Number.isNaN(start.getTime())) continue;
      const date = fmtDay.format(start);
      const b = byDate[date] || (byDate[date] = { snowRaw: 0, hiC: -Infinity, loC: Infinity, windKmh: 0 });
      fn(b, v.value);
    }
  };
  bucket(props.snowfallAmount && props.snowfallAmount.values, (b, v) => { b.snowRaw += v; });
  bucket(props.temperature && props.temperature.values, (b, v) => { b.hiC = Math.max(b.hiC, v); b.loC = Math.min(b.loC, v); });
  bucket(props.windSpeed && props.windSpeed.values, (b, v) => { b.windKmh = Math.max(b.windKmh, v); });
  const c2f = (c) => Math.round(c * 9 / 5 + 32);
  return Object.keys(byDate).sort().slice(0, 7).map((date) => {
    const b = byDate[date];
    return {
      date,
      snowIn: Math.round(b.snowRaw * snowFactor * 10) / 10,
      hiF: b.hiC === -Infinity ? null : c2f(b.hiC),
      loF: b.loC === Infinity ? null : c2f(b.loC),
      windMph: Math.round(b.windKmh * 0.621371),
    };
  });
}

/* ---- /api/conditions ---- */
async function buildConditions() {
  const meteoLocs = PLACES.concat(RESORTS.map((r) => ({ name: r.name, lat: r.lat, lon: r.lon })));

  const [canyonPosts, meteo, meteoHourly, nwsList, resortLifts] = await Promise.all([
    fetchCanyonPosts(),
    fetchJSON(meteoURL(meteoLocs), 12000).catch(() => null),
    fetchJSON(meteoHourlyURL(PLACES), 12000).catch(() => null),
    Promise.all(PLACES.map((p) => fetchNWS(p).catch(() => null))),
    Promise.all(RESORTS.map(fetchResortLift)),
  ]);

  const roads = ROADS.map((h) => {
    if (h.live) {
      const c = canyonPosts ? classifyCanyon(canyonPosts, h.route) : null;
      return {
        id: h.id, badge: c ? c.badge : 'unknown',
        badgeLabel: c ? c.badgeLabel : 'Status unavailable',
        detail: c ? c.detail : 'UDOT Cottonwoods feed is unreachable right now — check the link below.',
        carRule: c ? c.carRule : null,
        closures: [], notes: null,
        links: [
          { label: 'UDOT Traffic', url: 'https://udottraffic.utah.gov/' },
          { label: 'UDOT Cottonwoods', url: 'https://cottonwoodcanyons.udot.utah.gov/' },
        ],
      };
    }
    return {
      id: h.id, badge: 'unknown', badgeLabel: 'Status unavailable',
      detail: 'No keyless UDOT feed covers this road — live status needs a UDOT Traffic developer key (free registration). Check UDOT Traffic for current conditions.',
      carRule: null, closures: [], notes: null,
      links: [{ label: 'UDOT Traffic', url: 'https://udottraffic.utah.gov/' }],
    };
  });

  // Weather: Open-Meteo multi-model base; NWS headline snow for the 6 places;
  // hourly snow level + day/night splits for the 6 places.
  const wxAll = meteo ? normalizeMeteo(meteo, meteoLocs) : [];
  const wxByName = {};
  wxAll.forEach((w) => { wxByName[w.name] = w; });
  const hourlyByName = meteoHourly ? normalizeHourly(meteoHourly, PLACES) : {};
  const nwsByName = {};
  nwsList.forEach((n, i) => { if (n) nwsByName[PLACES[i].name] = n; });

  for (const p of PLACES) {
    let w = wxByName[p.name];
    const nwsDays = nwsByName[p.name];
    if (!w && nwsDays) {
      // Open-Meteo down but NWS up: build the place card from NWS alone.
      w = { name: p.name, current: null, days: nwsDays.map((d) => ({ ...d, snowLo: null, snowHi: null, snowSrc: 'nws' })) };
      wxByName[p.name] = w;
    }
    if (!w) continue;
    const nwsMap = {};
    (nwsDays || []).forEach((d) => { nwsMap[d.date] = d; });
    const hourlyMap = hourlyByName[p.name] || {};
    w.days = w.days.map((d) => {
      const n = nwsMap[d.date];
      const h = hourlyMap[d.date];
      return {
        ...d,
        snowIn: n ? n.snowIn : d.snowIn,
        snowSrc: n ? 'nws' : 'open-meteo',
        // NWS temps/wind fill gaps only; Open-Meteo stays the temp source.
        hiF: d.hiF ?? (n ? n.hiF : null),
        loF: d.loF ?? (n ? n.loF : null),
        windMph: d.windMph ?? (n ? n.windMph : null),
        snowDay: h ? h.snowDay : null,
        snowNight: h ? h.snowNight : null,
        snowLevelFt: h ? h.snowLevelFt : null,
      };
    });
    w.snowSrc = w.days.some((d) => d.snowSrc === 'nws') ? 'nws' : 'open-meteo';
  }

  const resorts = resortLifts.map((r) => ({
    name: r.name, site: r.site,
    liftsTotal: r.lifts, runsTotal: r.runs,
    liftsOpen: r.liftsOpen, runsOpen: r.runsOpen,
    status: r.status,
    source: r.source,
    passes: r.passes || [],
    snow: r.snow || null,
    parking: r.parking || { reservations: null, url: null, note: null },
    statusNote: r.status === 'unknown' ? 'Live lift status unavailable — check the resort site.' : null,
  }));

  const directCount = resortLifts.filter((r) => r.source === 'direct').length;
  const nwsCount = Object.keys(nwsByName).length;

  return {
    updatedAt: new Date().toISOString(),
    roads,
    resorts,
    weather: PLACES.map((p) => wxByName[p.name]).filter(Boolean),
    resortWx: wxByName,
    sources: {
      canyonFeed: canyonPosts ? 'live' : 'unavailable',
      liftie: resortLifts.some((r) => r.source === 'liftie') ? 'live' : 'unavailable',
      directLifts: directCount,
      nws: nwsCount ? 'live' : 'unavailable',
      nwsPlaces: nwsCount,
      openMeteo: meteo ? 'live' : 'unavailable',
    },
  };
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);

    if (url.pathname === '/api/conditions') {
      const cache = caches.default;
      const cacheKey = new Request(url.toString(), request);
      let res = await cache.match(cacheKey);
      if (!res) {
        try {
          const data = await buildConditions();
          res = new Response(JSON.stringify(data), {
            headers: {
              'Content-Type': 'application/json',
              'Cache-Control': `public, max-age=${CACHE_TTL_SECONDS}`,
              'Access-Control-Allow-Origin': '*',
            },
          });
          // Cache a clone; serve the original.
          await cache.put(cacheKey, res.clone());
        } catch (e) {
          return new Response(JSON.stringify({ error: 'conditions unavailable', detail: String(e) }), {
            status: 502, headers: { 'Content-Type': 'application/json' },
          });
        }
      }
      return res;
    }

    if (url.pathname === '/api/health') {
      return new Response(JSON.stringify({ ok: true, time: new Date().toISOString() }), {
        headers: { 'Content-Type': 'application/json' },
      });
    }

    // Everything else: static files from ./public (index.html).
    if (env.ASSETS) return env.ASSETS.fetch(request);
    return new Response('Static assets binding (ASSETS) is not configured.', { status: 500 });
  },
};
