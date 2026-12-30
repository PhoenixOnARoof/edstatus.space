import express from 'express';
import * as db from './db.js';
import { PROBES, probe } from './probe.js';
import { debounced, overall, rawState } from './state.js';
import { renderPage } from './page.js';
import { tracker } from './incidents.js';
import { listen } from './eddn.js';
import { activityMonitor } from './activity.js';
import { hostOnline } from './host.js';

const COMPONENTS = {
  frontier_status: 'game', capi_live: 'companion_live', capi_legacy: 'companion_legacy', edsm: 'edsm_mirror',
};

async function currentStatus() {
  const [rows, open] = await Promise.all([db.recentSamples(), db.openEvents()]);
  const components = {};
  const sources = [];
  for (const [source, name] of Object.entries(COMPONENTS)) {
    const mine = rows.filter((r) => r.source === source);
    const state = debounced(mine);
    components[name] = state;
    const { raw, ...latest } = mine[0] ?? { source, label: source };
    sources.push({ ...latest, component: name, state });
  }
  let summary = overall(components);
  // The status API can answer "Good" while players cannot get in, so a collapse in EDDN traffic overrides it.
  if (components.game === 'operational' && activity?.dropped()) {
    components.game = 'degraded';
    Object.assign(sources.find((s) => s.source === 'frontier_status'), { state: 'degraded', activity_drop: true });
    summary = { state: 'degraded', text: 'Possible server problems' };
  }
  return { generated_at: new Date(), overall: summary, components, sources, open };
}

// Shares one in-flight result between callers, so traffic does not multiply database work.
function cached(ttl, fn) {
  let at = 0;
  let value;
  return () => {
    if (!value || Date.now() - at > ttl) {
      at = Date.now();
      value = fn();
      value.catch(() => { value = undefined; });
    }
    return value;
  };
}

const getStatus = cached(5_000, currentStatus);
const getHistory = cached(300_000, async () => {
  const [uptime, maintenance, messages] = await Promise.all([
    db.dailyHistory(90), db.maintenance(365), db.messages(12)]);
  return { uptime, maintenance, messages };
});
const getIncidents = cached(5_000, () => db.incidents(365));

const clamp = (v, def, max) => {
  const n = Number.parseInt(v, 10);
  return Number.isNaN(n) ? def : Math.min(Math.max(n, 1), max);
};

const app = express();
app.disable('x-powered-by');
app.use((req, res, next) => {
  res.set({
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; style-src 'self'; font-src 'self'; img-src 'self'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  });
  next();
});

app.use(express.static(new URL('../public', import.meta.url).pathname, { index: false, maxAge: '1h' }));

app.get('/', async (req, res) => {
  const [status, history, incidents] = await Promise.all([getStatus(), getHistory(), getIncidents()]);
  res.set('Cache-Control', 'public, max-age=15').send(renderPage(status, { ...history, incidents, eddn: eddn?.points() }));
});
app.get('/healthz', async (req, res) => {
  const { sources } = await getStatus();
  const newest = Math.max(...sources.map((s) => +new Date(s.sampled_at ?? 0)));
  const ok = Date.now() - newest < 180_000;
  res.status(ok ? 200 : 503).json({ ok, newest_sample: new Date(newest) });
});
app.get('/api/status', async (req, res) => res.json(await getStatus()));
app.get('/api/incidents', async (req, res) => res.json(await db.incidents(clamp(req.query.days, 90, 3650))));
app.get('/api/maintenance', async (req, res) => res.json(await db.maintenance(clamp(req.query.days, 180, 3650))));
app.get('/api/messages', async (req, res) => res.json(await db.messages(clamp(req.query.limit, 50, 200))));
app.get('/api/history', async (req, res) => res.json(await db.dailyHistory(clamp(req.query.days, 90, 3650))));
app.get('/api/samples', async (req, res) => {
  const { source } = req.query;
  if (typeof source !== 'string' || !Object.hasOwn(PROBES, source)) {
    return res.status(400).json({ error: `source must be one of ${Object.keys(PROBES).join(', ')}` });
  }
  const to = req.query.to ? new Date(req.query.to) : new Date();
  const from = req.query.from ? new Date(req.query.from) : new Date(to - 86_400_000);
  const span = to - from;
  if (!(span > 0 && span <= 400 * 86_400_000)) {
    return res.status(400).json({ error: 'from and to must be valid dates, in order, at most 400 days apart' });
  }
  // Raw rows up to 24 hours; longer ranges are always bucketed, to at most 2000 points.
  let bucket = req.query.bucket ? clamp(req.query.bucket, 3600, 86_400) : 0;
  if (!bucket && span > 86_400_000) bucket = 3600;
  if (bucket) bucket = Math.max(bucket, Math.ceil(span / 1000 / 2000));
  res.json({ source, from, to, bucket_seconds: bucket || null, samples: await db.samples(source, from, to, bucket) });
});
app.use((err, req, res, next) => {
  console.error(req.method, req.path, err.message);
  if (res.headersSent) return next(err);
  res.status(503).json({ error: 'temporarily unavailable' });
});

const timers = new Map();
let eddn;
let activity;
let stopping = false;

const trackers = new Map();
const unsaved = new Map();

// Replays saved readings, so a restart continues an open incident and fills in any that were missed.
async function startTracker(source) {
  const [rows, open] = await Promise.all([db.replaySamples(source), db.openCheckIds(source)]);
  const track = tracker(source);
  // A bad run already under way at the start of the window has an unknown start, unless it is the open incident.
  const first = open.length ? 0 : Math.max(rows.findIndex((r) => rawState(r) === 'operational'), 0);
  for (const row of rows.slice(first)) for (const i of track(row)) unsaved.set(i.id, i);
  trackers.set(source, track);
}

async function saveIncidents(source) {
  for (const [id, incident] of unsaved) {
    if (!id.startsWith(`check-${source}-`)) continue;
    await db.saveIncident(incident);
    if (unsaved.get(id) === incident) unsaved.delete(id);
    if (incident.status === 'resolved') console.log('incident resolved:', incident.title, incident.started_at);
  }
}

const unsavedDrops = new Map();

async function saveDrops(incident) {
  if (incident) {
    unsavedDrops.set(incident.id, incident);
    console.log(`activity drop ${incident.status}:`, incident.started_at);
  }
  for (const [id, waiting] of unsavedDrops) {
    await db.saveIncident(waiting);
    unsavedDrops.delete(id);
  }
}

async function watchActivity(point) {
  try {
    activity ??= activityMonitor(await db.openActivityIncident());
    const { components } = await getStatus();
    const maintenance = components.game === 'maintenance';
    const incident = activity.add(point, { maintenance });
    await db.saveRate(point, maintenance).catch((err) => console.error('saving EDDN reading:', err.message));
    await saveDrops(incident);
  } catch (err) {
    console.error('activity:', err.message);
  }
}

// Picks up the readings from before a restart, so the graph and the detector carry straight on.
async function startEddn() {
  let saved = [];
  try {
    saved = await db.recentRates();
    activity = activityMonitor(await db.openActivityIncident());
    for (const incident of activity.replay(saved)) await saveDrops(incident);
  } catch (err) {
    console.error('eddn history:', err.message);
  }
  if (!stopping) eddn = listen(watchActivity, saved);
}

async function tick(source) {
  let delay = PROBES[source].every;
  try {
    if (!trackers.has(source)) await startTracker(source);
  } catch (err) {
    console.error(`incident replay ${source}:`, err.message);
  }
  try {
    const row = await probe(source);
    delay = Math.max(delay, row.retry);
    // Any reply proves this host is online, so only a check with no reply needs a second opinion.
    if (!row.reachable && !(await hostOnline())) {
      console.log(`host issue: ignoring failed ${source} check (${row.error_code}), reference services unreachable too`);
    } else {
      for (const i of trackers.get(source)?.(row) ?? []) unsaved.set(i.id, i);
      await db.insertSample(row);
    }
    await saveIncidents(source);
  } catch (err) {
    console.error(`poll ${source}:`, err.message);
  }
  if (!stopping) timers.set(source, setTimeout(tick, delay, source));
}

const server = app.listen(Number(process.env.PORT ?? 8790), process.env.HOST ?? '127.0.0.1', (err) => {
  if (err) { console.error(err.message); process.exit(1); }
  console.log('listening on', server.address());
  if (process.env.POLL !== '0') {
    Object.keys(PROBES).forEach(tick);
    startEddn();
  }
});

for (const signal of ['SIGTERM', 'SIGINT']) {
  process.on(signal, () => {
    stopping = true;
    eddn?.stop();
    timers.forEach(clearTimeout);
    server.close(async () => { await db.pool.end(); process.exit(0); });
    setTimeout(() => process.exit(0), 5000).unref();
  });
}
