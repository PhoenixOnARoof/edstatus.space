import { BUCKET_MS, WINDOW_MS } from './eddn.js';

const W = 1000;
const H = 160;

const hhmm = (t) => new Date(t).toISOString().slice(11, 16);

// A round number at or above the highest rate, for the top of the scale.
function ceiling(max) {
  const step = 10 ** Math.floor(Math.log10(Math.max(max, 1)));
  return step * [1, 2, 4, 5, 10].find((m) => m * step >= max);
}

// The last hour of EDDN traffic. Everything is drawn here, so it needs no script in the browser.
export function eddnChart(points, now = Date.now()) {
  const shown = points.filter((p) => now - p.at < WINDOW_MS);
  if (!shown.length) return '<p class="meta">No readings yet. The first appears within a minute of the site starting.</p>';
  const top = ceiling(Math.max(...shown.map((p) => p.rate)));
  const x = (at) => (W * (1 - (now - at) / WINDOW_MS)).toFixed(1);
  const y = (rate) => (H - (H * rate) / top).toFixed(1);
  // A new subpath after a missed reading leaves a gap instead of a made-up line.
  const path = shown.map((p, i) => `${i && p.at - shown[i - 1].at < BUCKET_MS * 2 ? 'L' : 'M'}${x(p.at)} ${y(p.rate)}`).join('');
  const width = (W * BUCKET_MS) / WINDOW_MS;
  const hits = shown.map((p) => `<rect x="${(x(p.at) - width / 2).toFixed(1)}" y="0" width="${width.toFixed(1)}" height="${H}"><title>${hhmm(p.at)} UTC: ${p.rate.toFixed(1)} messages per second</title></rect>`).join('');
  const latest = shown.at(-1);
  return `<p class="rate"><b>${latest.rate.toFixed(1)}</b> messages per second <span class="meta">at ${hhmm(latest.at)} UTC</span></p>
<div class="chart"><div class="scale meta"><span>${top}</span><span>${top / 2}</span><span>0</span></div>
<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="EDDN messages per second over the last hour, latest ${latest.rate.toFixed(1)}"><path class="gridline" d="M0 0H${W}M0 ${H / 2}H${W}M0 ${H}H${W}"/><path class="line" d="${path}"/>${hits}</svg></div>
<div class="axis meta times"><span>60 minutes ago</span><span>Now</span></div>`;
}
