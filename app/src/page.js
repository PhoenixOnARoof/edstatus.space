import { eddnChart } from './chart.js';
import { COMMIT } from './version.js';

const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
const utc = (v) => (v ? `${new Date(v).toISOString().slice(0, 16).replace('T', ' ')} UTC` : 'not known');
const link = (url, text) => (/^https:\/\//.test(url ?? '') ? `<a href="${esc(url)}" rel="noopener">${esc(text)}</a>` : '');
const est = (flag) => (flag ? ' <small>(estimated)</small>' : '');

const NAMES = {
  frontier_status: 'Game servers', capi_live: 'Companion API (Live)',
  capi_legacy: 'Companion API (Legacy)', edsm: 'EDSM community mirror',
};

const duration = (m) => (m < 60 ? `${Math.round(m)} min` : `${Math.floor(m / 60)} h ${Math.round(m % 60)} min`);

// A day with at least this much time degraded or down is shown in red rather than orange.
const MAJOR_MINUTES = 120;

// The bars are one SVG because browsers round narrow boxes to whole pixels, which made some wider than others.
// Each day is 5 units wide with 2 between. These are the [top, height] pieces that make each status's shape.
const SHAPES = { maintenance: [[20, 20]], outage: [[0, 20]], major: [[0, 12], [28, 12]], unknown: [[16, 8]] };

const bar = (i, cls, tip) => `<g class="${cls}" data-tip="${tip}"><rect class="hit" x="${i * 7}" width="5" height="40"/>${(SHAPES[cls.split(' ')[0]] ?? [[0, 40]])
  .map(([y, h]) => `<rect x="${i * 7}" y="${y}" width="5" height="${h}"/>`).join('')}</g>`;

// Minutes of one UTC day covered by player activity drops.
function droppedMinutes(incidents, day) {
  const from = Date.parse(`${day}T00:00:00Z`);
  return incidents.filter((i) => i.id?.startsWith('check-eddn-')).reduce((total, i) => {
    const overlap = Math.min(+new Date(i.resolved_at ?? Date.now()), from + 86_400_000) - Math.max(+new Date(i.started_at), from);
    return total + Math.max(overlap, 0) / 60_000;
  }, 0);
}

function bars(uptime, source, incidents) {
  const days = new Map(uptime.filter((u) => u.source === source).map((u) => [u.day, u]));
  const today = Date.now();
  const drawn = Array.from({ length: 90 }, (_, i) => {
    const day = new Date(today - (89 - i) * 86_400_000).toISOString().slice(0, 10);
    let u = days.get(day);
    // Drops in player activity count against the game servers. The larger figure avoids counting a time twice.
    const dropped = source === 'frontier_status' ? droppedMinutes(incidents, day) : 0;
    if (u && dropped) u = { ...u, degraded_or_down_minutes: Math.max(u.degraded_or_down_minutes, dropped) };
    if (!u) return bar(i, 'none', `${day}: no data`);
    const cls = u.degraded_or_down_minutes >= MAJOR_MINUTES ? 'major'
      : u.degraded_or_down_minutes > 0 ? 'outage' : u.maintenance_minutes > 0 ? 'maintenance'
      : u.up_minutes > u.unknown_minutes ? 'operational' : 'unknown';
    const parts = [[u.maintenance_minutes, 'maintenance'], [u.degraded_or_down_minutes, 'degraded or down'], [u.unknown_minutes, 'no reading']]
      .filter(([m]) => m > 0).map(([m, what]) => `${duration(m)} ${what}`);
    return bar(i, `${cls}${u.inferred ? ' inf' : ''}`, `${day}: ${parts.join(', ') || 'up all day'}${u.inferred ? ' (from player activity)' : ''}`);
  }).join('');
  return `<svg class="bars" viewBox="0 0 628 40" preserveAspectRatio="none">${drawn}</svg>`;
}

// Fixed places on the scanner disc: where the stalk meets the disc, and how tall it stands.
const CONTACTS = {
  frontier_status: { x: 300, y: 190, h: 105, size: 26, label: 'Game servers' },
  capi_live: { x: 150, y: 268, h: 66, size: 18, label: 'Companion Live' },
  capi_legacy: { x: 425, y: 316, h: 56, size: 18, label: 'Companion Legacy' },
  edsm: { x: 535, y: 208, h: 60, size: 14, label: 'EDSM' },
};

const contact = ({ source, state }) => {
  const { x, y, h, size, label } = CONTACTS[source];
  return `<g class="contact ${state}"><title>${label}: ${state}</title><ellipse cx="${x}" cy="${y}" rx="9" ry="4"/><line x1="${x}" y1="${y}" x2="${x}" y2="${y - h}"/><rect x="${x - size / 2}" y="${y - h - size / 2}" width="${size}" height="${size}"/><text x="${x}" y="${y - h - size / 2 - 10}">${label}</text></g>`;
};

const scanner = (sources) => `<svg class="scanner" viewBox="0 0 640 385" role="img" aria-label="${sources.map((s) => `${NAMES[s.source]}: ${s.state}`).join('. ')}">
<g transform="translate(320 250) scale(1 .42)"><circle class="rim" r="300"/><circle class="grid" r="200"/><circle class="grid" r="100"/><path class="grid" d="M-300 0H300M0-300V300M-212-212 212 212M212-212-212 212"/><circle class="ping" r="300"/></g>
<path class="ship" d="M320 236l11 22-11-5-11 5z"/><g id="contacts" data-live>${sources.map(contact).join('')}</g></svg>`;

const row = (s, uptime, incidents) => `<section class="row"><div><h3>${esc(NAMES[s.source])}</h3><div class="state ${s.state}">${s.state}</div>
${s.activity_drop ? '<p class="meta">Frontier reports the servers are up, but player activity has dropped sharply.</p>' : ''}<p class="meta">Checked ${s.sampled_at ? `${new Date(s.sampled_at).toISOString().slice(11, 19)} UTC` : 'never'}${s.latency_ms != null && !s.error_code ? `, replied in ${s.latency_ms} ms` : ''}${s.error_code && s.state !== 'operational' && s.state !== 'maintenance' ? `, ${esc(s.error_code)}` : ''}</p></div>
<div class="history">${bars(uptime, s.source, incidents)}<div class="axis meta"><span>90 days ago</span><span>Today</span></div></div></section>`;

const DETAIL = {
  operational: 'Frontier reports the game servers are up.',
  maintenance: 'Frontier has taken services offline for maintenance.',
  degraded: 'Something is not responding normally. The scanner shows which service.',
  outage: 'The game status service has failed two checks in a row.',
  unknown: 'There is no recent reading, so the game may or may not be up.',
};

// The game calendar runs 1286 years ahead of ours.
const gameDate = (d) => `${d.getUTCDate()} ${d.toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' })} ${d.getUTCFullYear() + 1286}`;

const incident = (i) => `<article><h3>${esc(i.title)}</h3>
<p class="meta">${utc(i.started_at)}${est(i.started_estimated)} to ${i.resolved_at ? utc(i.resolved_at) + est(i.resolved_estimated) : 'ongoing'} · ${esc(i.severity)} · ${esc(i.status)}</p>
<p>${esc(i.summary)}</p>${i.updates.length ? `<details id="updates-${esc(i.id)}"><summary>${i.updates.length} update${i.updates.length === 1 ? '' : 's'}</summary>${i.updates.map((u) => `<p><small>${utc(u.posted_at)} · ${esc(u.author)}</small><br>${esc(u.body)}</p>`).join('')}</details>` : ''}
${link(i.source_url, 'Source')}</article>`;

const window_ = (m) => `<article><h3>${esc(m.title)}</h3>
<p class="meta">${utc(m.actual_start ?? m.planned_start)}${est(m.actual_start_estimated)} to ${utc(m.actual_end ?? m.planned_end)}${est(m.actual_end_estimated)} · ${esc(m.kind.replace('_', ' '))}</p>
<p>${esc(m.summary)}</p>${link(m.announcement_url, 'Announcement')}</article>`;

const message = (m) => `<article><p class="meta">${utc(m.posted_at)} · ${esc(m.author)} · ${esc(m.incident_title ?? m.maintenance_title)}</p>
<p>${esc(m.body)}</p>${link(m.source_url, 'Source')}</article>`;

// The newest few stay in view; the rest sit behind an arrow. The id keeps the list open across live refreshes.
const SHOWN = 3;
const list = (items, render, id, what) => {
  if (!items.length) return '<p>None in the last year.</p>';
  const older = items.slice(SHOWN);
  return items.slice(0, SHOWN).map(render).join('')
    + (older.length ? `<details id="${id}"><summary>${older.length} older ${what}</summary>${older.map(render).join('')}</details>` : '');
};

export function renderPage(status, { uptime, incidents, maintenance, messages, eddn = [] }) {
  const real = maintenance.filter((m) => m.time_confidence !== 'modelled');
  const open = [...status.open.incidents, ...status.open.maintenance];
  const { state, text } = status.overall;
  const recent = incidents.filter((i) => i.resolved_at && new Date(status.generated_at) - new Date(i.resolved_at) < 86_400_000);
  const recentLine = recent.length ? `<p><a href="#incidents">${recent.length} resolved incident${recent.length === 1 ? '' : 's'} in the last 24 hours</a>. Latest: ${esc(recent[0].title)}, ${utc(recent[0].started_at)}.</p>` : '';
  return `<!doctype html><html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(text)} | Elite Dangerous server status</title>
<meta name="description" content="Live Elite Dangerous server and Companion API status, with maintenance and incident history.">
<meta name="theme-color" content="#0b0705"><link rel="icon" href="/icon.svg"><link rel="stylesheet" href="/style.css?v=9">
<noscript><meta http-equiv="refresh" content="60"></noscript><script src="/live.js?v=3" defer></script><script src="/stars.js" defer></script><script src="/tooltip.js" defer></script><script src="/bars.js" defer></script></head><body><div class="wrap">
<header class="top"><span class="brand">edstatus.space</span><span id="clock">${gameDate(new Date(status.generated_at))}, ${new Date(status.generated_at).toISOString().slice(11, 19)} UTC</span></header>
<div id="notice" role="status" hidden>Connection lost. This page is showing its last reading and will keep trying.</div>
<main><div class="hero"><div id="overall" class="${state}" data-live><h1>${esc(text)}</h1><p>${status.sources.some((s) => s.activity_drop) ? 'Far fewer players than usual are getting through, although Frontier reports the game servers are up.' : DETAIL[state]}</p>${open.map((e) => `<p class="now">${esc(e.title)}</p>`).join('')}${recentLine}</div>${scanner(status.sources)}</div>
<h2>Elite Dangerous services</h2><div class="panel" id="services" data-live>${status.sources.map((s) => row(s, uptime, incidents)).join('')}</div>
<div class="key"><span class="operational">Up</span><span class="maintenance">Some maintenance</span><span class="outage">Degraded or down for under 2 hours</span><span class="major">Degraded or down for 2 hours or more</span><span class="unknown">No reading</span><span class="none">No data</span></div>
<p class="note">Days before 24 December 2026 are worked out from real player activity: docking events and Companion API uploads that players' tools shared through <a href="https://eddn.edcd.io/" rel="noopener">EDDN</a>, archived at <a href="https://edgalaxydata.space/" rel="noopener">edgalaxydata.space</a>. Times are accurate to about five minutes. From 24 December this site checks each service directly. The Legacy API and EDSM have no earlier record.</p>
<section class="traffic"><h2>Elite Dangerous Data Network</h2><div class="panel" id="eddn" data-live>${eddnChart(eddn, +new Date(status.generated_at), incidents.filter((i) => i.id?.startsWith('check-eddn-')))}</div>
<p class="note">How many messages players' tools are sending through <a href="https://eddn.edcd.io/" rel="noopener">EDDN</a>, averaged over 30 seconds. A sharp fall that lasts two minutes is treated as a sign of server problems.</p></section>
<div class="logs"><section id="incidents" data-live><h2>Incidents</h2>${list(incidents, incident, 'older-incidents', 'incidents')}</section>
<section><h2>Maintenance</h2>${list(real, window_, 'older-maintenance', 'maintenance entries')}</section>
<section class="wide"><h2>Announcements</h2><details><summary>Show the latest ${messages.length} messages</summary>${messages.map(message).join('')}</details></section></div></main>
<footer class="note">Fan-made and not affiliated with Frontier Developments. Game status comes from Frontier, with EDSM as a community cross-check. Messages may be shortened or paraphrased, so follow the source links for the originals.${COMMIT ? `<p>Running commit <a href="https://github.com/PhoenixOnARoof/edstatus.space/commit/${COMMIT}" rel="noopener">${COMMIT.slice(0, 7)}</a></p>` : ''}</footer>
</div></body></html>`;
}
