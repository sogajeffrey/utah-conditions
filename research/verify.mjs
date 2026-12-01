// Verification harness for the Utah site.
// Run: node ~/workspace/utah-site/research/verify.mjs
// 1. node --check on src/worker.js (run separately)
// 2. End-to-end: stubs `caches`, imports the real Worker, calls
//    /api/conditions and /api/health against LIVE sources, counts
//    upstream subrequests, and reports per-resort / road / weather status.
// 3. DOM-stub render: runs public/index.html's <script> in a vm with a
//    minimal document stub + canned /api/conditions + canned Open-Meteo,
//    and asserts the resort grid, road cards, weather cards and pass
//    filter chips render (including a simulated chip click).
import fs from 'node:fs';
import vm from 'node:vm';

const ROOT = new URL('..', import.meta.url).pathname;

/* ---------- 2. end-to-end Worker test ---------- */
// Count upstream subrequests.
let subrequests = 0;
const realFetch = globalThis.fetch;
globalThis.fetch = async (...args) => { subrequests++; return realFetch(...args); };

// Minimal Cache API stub (always misses on match, stores on put).
const cacheStore = new Map();
globalThis.caches = {
  default: {
    async match(req) { return cacheStore.get(req.url) || null; },
    async put(req, res) { cacheStore.set(req.url, res); },
  },
};

const worker = (await import(`${ROOT}src/worker.js`)).default;
const env = { ASSETS: null };

const t0 = Date.now();
const res = await worker.fetch(new Request('https://utah.jeffventures.org/api/conditions'), env);
const ms = Date.now() - t0;
console.log(`\n== /api/conditions: HTTP ${res.status} in ${ms}ms, ${subrequests} upstream subrequests ==`);
const data = await res.json();
console.log('updatedAt:', data.updatedAt);
console.log('sources:', JSON.stringify(data.sources));
console.log('\n-- resorts --');
for (const r of data.resorts) {
  const snow = r.snow ? `snow base=${r.snow.baseRangeIn ?? r.snow.baseDepthIn ?? '-'} 24h=${r.snow.last24In ?? '-'} season=${r.snow.seasonIn ?? '-'}` : 'no snow';
  console.log(`  ${r.name.padEnd(16)} ${r.status.padEnd(8)} lifts ${String(r.liftsOpen ?? '-').padStart(2)}/${r.liftsTotal} runs ${String(r.runsOpen ?? '-').padStart(3)}/${r.runsTotal} src=${r.source} passes=[${(r.passes || []).join(',')}] ${snow}`);
}
console.log('\n-- roads --');
for (const rd of data.roads) {
  console.log(`  ${rd.id.padEnd(6)} ${rd.badge.padEnd(8)} ${rd.badgeLabel} :: ${(rd.detail || '').slice(0, 120)}`);
}
console.log('\n-- weather places --');
for (const w of data.weather) {
  const d0 = w.days && w.days[0];
  console.log(`  ${w.name.padEnd(26)} days=${w.days ? w.days.length : 0} today snow=${d0 ? d0.snowIn : '-'}″ hi/lo=${d0 ? d0.hiF + '/' + d0.loF : '-'} snowSrc=${w.snowSrc || (d0 && d0.snowSrc) || '-'}`);
}
console.log('\n-- resortWx locations --', Object.keys(data.resortWx || {}).length);

const health = await worker.fetch(new Request('https://utah.jeffventures.org/api/health'), env);
console.log(`\n== /api/health: HTTP ${health.status} ==`, await health.text());

// NWS snowfall uom check (the mm-vs-meters trap from the Tahoe build).
const nwsProbe = await realFetch('https://api.weather.gov/gridpoints/SLC/108,167', { headers: { 'User-Agent': 'utah-verify', Accept: 'application/geo+json' } });
const nwsJson = await nwsProbe.json();
console.log('\n== NWS SLC snowfallAmount uom:', nwsJson.properties?.snowfallAmount?.uom, '==');

/* ---------- 3. DOM-stub render check ---------- */
console.log('\n== DOM-stub page render ==');
const html = fs.readFileSync(`${ROOT}public/index.html`, 'utf8');
const script = html.match(/<script>([\s\S]*?)<\/script>/)[1];

function makeEl(id) {
  const el = {
    id, _html: '', _text: '',
    classList: { _s: new Set(), add(c) { this._s.add(c); }, remove(c) { this._s.delete(c); }, contains(c) { return this._s.has(c); } },
    _listeners: {},
    addEventListener(ev, fn) { (this._listeners[ev] ||= []).push(fn); },
    querySelectorAll(sel) {
      if (sel !== '.chip') return [];
      // Parse chip buttons out of the container's innerHTML.
      return [...this._html.matchAll(/data-pass="([^"]+)"/g)].map((m) => ({
        dataset: { pass: m[1] },
        addEventListener: (ev, fn) => { (this._chipHandlers ||= {})[m[1]] = fn; },
      }));
    },
  };
  Object.defineProperty(el, 'innerHTML', { get() { return el._html; }, set(v) { el._html = v; } });
  Object.defineProperty(el, 'textContent', { get() { return el._text; }, set(v) { el._text = v; } });
  return el;
}

const ids = ['live-pill', 'live-text', 'updated', 'refresh', 'roads', 'resorts', 'weather', 'pass-chips', 'wx-pass-chips'];
const els = {};
for (const id of ids) els[id] = makeEl(id);

const cannedConditions = {
  updatedAt: '2026-12-01T20:00:00.000Z',
  roads: [
    { id: 'sr210', badge: 'open', badgeLabel: 'Open — no closures reported', detail: 'SR-210 OPEN test', carRule: 'No traction restriction posted', links: [{ label: 'UDOT Traffic', url: 'https://udottraffic.utah.gov/' }] },
    { id: 'sr190', badge: 'chains', badgeLabel: 'Traction law in effect', detail: 'Traction test', carRule: 'Traction law', links: [{ label: 'UDOT Traffic', url: 'https://udottraffic.utah.gov/' }] },
    { id: 'i80', badge: 'unknown', badgeLabel: 'Status unavailable', detail: 'No feed', carRule: null, links: [{ label: 'UDOT Traffic', url: 'https://udottraffic.utah.gov/' }] },
  ],
  resorts: [
    { name: 'Alta', site: 'https://www.alta.com', liftsTotal: 5, runsTotal: 118, liftsOpen: 5, runsOpen: 94, status: 'open', source: 'direct', passes: ['ikon'], snow: { baseDepthIn: 37, last24In: 1, seasonIn: 77.5 }, parking: { reservations: true, url: 'https://altaparking.com', note: 'Fri–Sun' } },
    { name: 'Park City', site: 'https://www.parkcitymountain.com', liftsTotal: 41, runsTotal: 349, liftsOpen: null, runsOpen: null, status: 'unknown', source: 'unavailable', passes: ['epic'], snow: null, parking: { reservations: true, url: 'https://www.parkatparkcitymountain.com/parkmountainvillage', note: 'daily' } },
    { name: 'Powder Mountain', site: 'https://powdermountain.com', liftsTotal: 6, runsTotal: 167, liftsOpen: 0, runsOpen: 0, status: 'closed', source: 'direct', passes: [], snow: { baseDepthIn: 20, last24In: 2, seasonIn: 37 }, parking: { reservations: false, url: 'https://powdermountain.com', note: '$12 parking' } },
    { name: 'Beaver Mountain', site: 'https://www.skithebeav.com', liftsTotal: 6, runsTotal: 48, liftsOpen: null, runsOpen: null, status: 'unknown', source: 'unavailable', passes: ['indy'], snow: null, parking: { reservations: false, url: 'https://www.skithebeav.com', note: null } },
  ],
  weather: [
    { name: 'Little Cottonwood Canyon', current: { tempF: 30, windMph: 10, snowIn: 0 }, days: [{ date: '2026-12-01', hiF: 32, loF: 20, snowIn: 2.5, snowLo: 1, snowHi: 4, windMph: 12, snowDay: 1.5, snowNight: 1, snowLevelFt: 7500 }] },
    { name: 'Logan', current: { tempF: 35, windMph: 5, snowIn: 0 }, days: [{ date: '2026-12-01', hiF: 38, loF: 25, snowIn: 0.5, snowLo: 0, snowHi: 1, windMph: 6, snowDay: 0.5, snowNight: 0, snowLevelFt: 6000 }] },
  ],
  resortWx: {
    Alta: { name: 'Alta', current: null, days: [{ date: '2026-12-01', hiF: 30, loF: 18, snowIn: 3, snowLo: 2, snowHi: 5, windMph: 15 }] },
  },
};

const sandbox = {
  document: {
    getElementById: (id) => els[id] || makeEl(id),
  },
  fetch: async (url) => {
    if (String(url).startsWith('/api/conditions')) {
      return { ok: true, json: async () => JSON.parse(JSON.stringify(cannedConditions)) };
    }
    throw new Error('unexpected fetch ' + url);
  },
  setInterval: () => 0,
  setTimeout: (fn) => 0,
  clearTimeout: () => {},
  AbortController: globalThis.AbortController,
  console,
  URL: globalThis.URL,
  Date: globalThis.Date,
  Math: globalThis.Math,
  JSON: globalThis.JSON,
};
sandbox.window = sandbox;
vm.createContext(sandbox);
vm.runInContext(script, sandbox);
// load() is async; wait a tick for the fetch + render.
await new Promise((r) => setTimeout(r, 200));

const checks = [];
const has = (label, hay, needle) => checks.push([label, hay.includes(needle)]);
has('live pill', els['live-text']._text, 'Live · via Cloudflare Worker');
has('updated MT', els.updated._text, 'MT');
has('road sr210 open', els.roads._html, 'SR-210');
has('road sr190 traction', els.roads._html, 'Traction law in effect');
has('road i80 unavailable', els.roads._html, 'Status unavailable');
has('resort Alta 5/5', els.resorts._html, '5/5');
has('resort Alta snow base 37', els.resorts._html, 'Base <b>37');
has('resort Park City unavailable', els.resorts._html, 'Park City');
has('resort Powder paid parking note', els.resorts._html, '$12 parking');
has('resort Beaver link note', els.resorts._html, 'check the resort site');
has('chip All (4)', els['pass-chips']._html, 'All (4)');
has('chip Ikon (1)', els['pass-chips']._html, 'Ikon (1)');
has('chip Epic (1)', els['pass-chips']._html, 'Epic (1)');
has('chip Indy (1)', els['pass-chips']._html, 'Indy (1)');
has('chip Independent (1)', els['pass-chips']._html, 'Independent (1)');
has('wx chip All (2)', els['wx-pass-chips']._html, 'All (2)');
has('wx chip Ikon (1)', els['wx-pass-chips']._html, 'Ikon (1)');
has('weather LCC card', els.weather._html, 'Little Cottonwood Canyon');
has('weather snow level', els.weather._html, 'snow level');
// Simulate clicking the Ikon chip: resorts should narrow to Alta only.
const ikonHandler = els['pass-chips']._chipHandlers && els['pass-chips']._chipHandlers.ikon;
if (ikonHandler) {
  ikonHandler();
  has('filter ikon → Alta only', els.resorts._html, 'Alta');
  checks.push(['filter ikon → no Park City', !els.resorts._html.includes('Park City')]);
  checks.push(['filter ikon → wx only LCC', els.weather._html.includes('Little Cottonwood Canyon') && !els.weather._html.includes('Logan')]);
} else {
  checks.push(['ikon chip handler exists', false]);
}
let failed = 0;
for (const [label, ok] of checks) {
  console.log(`  ${ok ? 'PASS' : 'FAIL'} ${label}`);
  if (!ok) failed++;
}
console.log(failed ? `\n${failed} DOM checks FAILED` : '\nAll DOM checks passed');
process.exitCode = failed ? 1 : 0;
