// Refreshes the live parts of the page in place, so open logs and scroll position survive.
const notice = document.getElementById('notice');
async function refresh() {
  if (document.hidden) return;
  try {
    const res = await fetch('/', { cache: 'no-store', signal: AbortSignal.timeout(10000) });
    if (!res.ok) throw new Error(res.status);
    const next = new DOMParser().parseFromString(await res.text(), 'text/html');
    for (const el of document.querySelectorAll('[data-live]')) {
      const fresh = next.getElementById(el.id);
      if (fresh) {
        for (const d of el.querySelectorAll('details[open][id]')) next.getElementById(d.id)?.setAttribute('open', '');
      }
      if (fresh && fresh.outerHTML !== el.outerHTML) el.replaceWith(document.importNode(fresh, true));
    }
    document.title = next.title;
    notice.hidden = true;
  } catch {
    notice.hidden = false;
  }
}
setInterval(refresh, 30000);
document.addEventListener('visibilitychange', refresh);

// The clock ticks from the device's time. The game calendar runs 1286 years ahead of ours.
const clock = document.getElementById('clock');
function tick() {
  const now = new Date();
  const date = `${now.getUTCDate()} ${now.toLocaleString('en-GB', { month: 'short', timeZone: 'UTC' })} ${now.getUTCFullYear() + 1286}`;
  clock.textContent = `${date}, ${now.toISOString().slice(11, 19)} UTC`;
  setTimeout(tick, 1000 - now.getMilliseconds());
}
tick();
