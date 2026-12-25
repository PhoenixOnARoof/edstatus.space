const EDSM_STALE_MS = 15 * 60_000;
// A source with no sample this recent is unknown: the poller has stopped, not the game.
const SAMPLE_STALE_MS = 15 * 60_000;

export function rawState(s) {
  if (s.source === 'edsm') {
    if (!s.reachable || s.http_status !== 200) return 'unknown';
    const last = s.raw?.lastUpdate;
    if (last) {
      const at = Date.parse(`${last.replace(' ', 'T')}Z`);
      if (!(new Date(s.sampled_at) - at <= EDSM_STALE_MS)) return 'unknown';
    }
    return s.api_code === 1 ? 'operational' : s.api_code === 0 ? 'maintenance' : 'unknown';
  }
  if (!s.reachable) return 'outage';
  if (s.source === 'frontier_status') {
    if (s.http_status !== 200 || !s.api_status) return 'outage';
    if (s.api_status === 'Good') return 'operational';
    return s.api_status === 'Maintenance' ? 'maintenance' : 'degraded';
  }
  if (s.http_status === 418) return 'maintenance';
  if (s.http_status === 401) {
    return /OAuth Authentication Required/i.test(s.message ?? '') ? 'operational' : 'unknown';
  }
  return s.http_status >= 500 ? 'degraded' : 'unknown';
}

const failing = (state) => state !== 'operational' && state !== 'maintenance';

// samples: newest first. A lone failure is ignored and the previous reading stands; it takes two in a row to show.
export function debounced(samples, now = Date.now()) {
  if (!samples.length || now - new Date(samples[0].sampled_at) > SAMPLE_STALE_MS) return 'unknown';
  const [latest, previous] = samples.map(rawState);
  if (!failing(latest)) return latest;
  if (!previous) return 'unknown';
  if (!failing(previous)) return previous;
  return latest === 'outage' && previous !== 'outage' ? 'degraded' : latest;
}

export function overall(c) {
  const capi = [c.companion_live, c.companion_legacy];
  if (c.game === 'outage') return { state: 'outage', text: 'Game servers down' };
  if (c.game === 'maintenance') return { state: 'maintenance', text: 'Maintenance' };
  if (c.game === 'unknown') return { state: 'unknown', text: 'Game server status unknown' };
  if (c.game === 'degraded') return { state: 'degraded', text: 'Game servers not responding normally' };
  if (capi.includes('maintenance')) return { state: 'maintenance', text: 'Maintenance: game online, Companion API offline' };
  if (capi.includes('outage')) return { state: 'degraded', text: 'Game online, Companion API unavailable' };
  if (capi.includes('degraded')) return { state: 'degraded', text: 'Game online, Companion API degraded' };
  if (capi.includes('unknown')) return { state: 'operational', text: 'Game online, Companion API status unknown' };
  return { state: 'operational', text: 'All systems operational' };
}
