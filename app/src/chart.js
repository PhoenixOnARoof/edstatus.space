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
// drops: the times the activity monitor judged the game servers to be struggling.
export function eddnChart(points, now = Date.now(), drops = []) {
  const shown = points.filter((p) => now - p.at < WINDOW_MS);
  if (!shown.length) return '<p class="meta">No readings yet. The first appears within a minute of the site starting.</p>';
  const top = ceiling(Math.max(...shown.map((p) => p.rate)));
  const x = (at) => (W * (1 - (now - at) / WINDOW_MS)).toFixed(1);
  const y = (rate) => (H - (H * rate) / top).toFixed(1);
  // A new subpath after a missed reading leaves a gap instead of a made-up line.
  const struggling = (p) => drops.some((d) => p.at >= +new Date(d.started_at) && (!d.resolved_at || p.at < +new Date(d.resolved_at)));
  const joined = (i) => i > 0 && shown[i].at - shown[i - 1].at < BUCKET_MS * 2;
  // One path for normal stretches and one for struggling ones. Each segment takes the state of the reading it ends on.
  const at = (p) => `${x(p.at)} ${y(p.rate)}`;
  const trace = (bad) => shown.map((p, i) => {
    if (struggling(p) !== bad) return '';
    if (!joined(i)) return `M${at(p)}`;
    // Carry on the line, or start it from the reading before where the other path left off.
    return struggling(shown[i - 1]) === bad ? `L${at(p)}` : `M${at(shown[i - 1])}L${at(p)}`;
  }).join('');
  const trouble = trace(true);
  const width = (W * BUCKET_MS) / WINDOW_MS;
  // Shading as well as colour and dashes, so the stretch stands out without telling red from orange.
  const bands = shown.filter(struggling).map((p) => `<rect class="band" x="${(x(p.at) - width / 2).toFixed(1)}" y="0" width="${width.toFixed(1)}" height="${H}"/>`).join('');
  const hits = shown.map((p) => `<rect x="${(x(p.at) - width / 2).toFixed(1)}" y="0" width="${width.toFixed(1)}" height="${H}" data-tip="${hhmm(p.at)} UTC: ${p.rate.toFixed(1)} messages per second${struggling(p) ? ', possible server problems' : ''}"/>`).join('');
  const latest = shown.at(-1);
  return `<p class="rate${struggling(latest) ? ' trouble' : ''}"><b>${latest.rate.toFixed(1)}</b> messages per second <span class="meta">at ${hhmm(latest.at)} UTC</span></p>
<div class="chart"><div class="scale meta"><span>${top}</span><span>${top / 2}</span><span>0</span></div>
<svg viewBox="0 0 ${W} ${H}" preserveAspectRatio="none" role="img" aria-label="EDDN messages per second over the last hour, latest ${latest.rate.toFixed(1)}"><path class="gridline" d="M0 0H${W}M0 ${H / 2}H${W}M0 ${H}H${W}"/>${bands}<path class="line" d="${trace(false)}"/><path class="line trouble" d="${trouble}"/>${hits}</svg></div>
<div class="axis meta times"><span>60 minutes ago</span><span>Now</span></div>${bands ? '<p class="meta trouble-key">Red dashed line on a shaded background: possible server problems</p>' : ''}`;
}
