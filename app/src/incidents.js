import { rawState } from './state.js';

export const WATCHED = {
  frontier_status: { service: 'live', name: 'Game server status' },
  capi_live: { service: 'capi', name: 'Companion API (Live)' },
  capi_legacy: { service: 'capi', name: 'Companion API (Legacy)' },
  edsm: { service: 'edsm', name: 'EDSM community mirror' },
};

const clock = (d) => `${new Date(d).toISOString().slice(0, 19).replace('T', ' ')} UTC`;

function reason(s) {
  if (s.error_code === 'TimeoutError') return 'no answer within 8 seconds';
  if (!s.reachable) return `could not connect (${s.error_code ?? 'unknown error'})`;
  if (s.source === 'edsm' && s.http_status === 200) return 'its reading was out of date or not recognised';
  if (s.source === 'frontier_status' && s.http_status === 200) {
    return s.api_status ? `it reported "${s.api_status}"` : 'its reply could not be read';
  }
  return `unexpected reply, HTTP ${s.http_status}`;
}

function describe(run, resolvedAt, next) {
  const { service, name } = WATCHED[run.source];
  const maintenance = run.type === 'maintenance';
  const checks = `${run.count} check${run.count === 1 ? '' : 's'}`;
  const end = resolvedAt ? ` ${next === 'maintenance' ? 'Maintenance was reported from' : next ? 'Checks began failing at' : 'Checks were normal again at'} ${clock(resolvedAt)}.` : '';
  return {
    id: `check-${run.source}-${new Date(run.start).toISOString()}`,
    service,
    kind: maintenance ? 'planned' : 'unplanned',
    severity: maintenance ? 'minor' : 'major',
    status: resolvedAt ? 'resolved' : 'investigating',
    title: maintenance ? `${name}: maintenance reported` : `${name} failed ${run.count} checks in a row`,
    summary: maintenance
      ? `Maintenance was reported on ${checks}, first at ${clock(run.start)}.${end}`
      : `This site's automatic check failed at ${clock(run.start)}, and ${checks} failed in total. Reason: ${[...run.reasons].join('; ')}.${end}`,
    started_at: run.start,
    resolved_at: resolvedAt,
  };
}

// Turns one source's readings, fed oldest first, into incidents: one per unbroken run of bad checks,
// A failure is reported from its second bad check, dated from the first; maintenance is reported at once.
export function tracker(source) {
  let run = null;
  return (sample) => {
    const state = rawState(sample);
    const type = state === 'operational' ? null : state === 'maintenance' ? 'maintenance' : 'failure';
    const changed = [];
    const reportable = () => run.type === 'maintenance' || run.count > 1;
    if (run && run.type !== type) {
      if (reportable()) changed.push(describe(run, sample.sampled_at, type));
      run = null;
    }
    if (type) {
      run ??= { source, type, start: sample.sampled_at, count: 0, reasons: new Set() };
      run.count += 1;
      if (type === 'failure') run.reasons.add(reason(sample));
      if (reportable()) changed.push(describe(run, null));
    }
    return changed;
  };
}
