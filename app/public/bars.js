// Sizes the uptime bars in whole screen pixels, so every bar and every gap comes out identical.
// Without this script the bars still draw, with edges that can fall between pixels.
const DAYS = 90;

function fit() {
  const ratio = devicePixelRatio || 1;
  for (const svg of document.querySelectorAll('svg.bars')) {
    const box = svg.parentElement;
    box.style.width = '100%';
    const pitch = Math.floor((box.getBoundingClientRect().width * ratio) / DAYS);
    // Under 3 pixels a day there is no room for a whole-pixel bar and gap, so leave the drawing as it is.
    if (pitch < 3) continue;
    const gap = Math.max(1, Math.round((pitch * 2) / 7));
    const width = DAYS * pitch - gap;
    svg.setAttribute('viewBox', `0 0 ${width} 40`);
    svg.setAttribute('shape-rendering', 'crispEdges');
    svg.querySelectorAll(':scope > g').forEach((day, i) => {
      for (const rect of day.children) {
        rect.setAttribute('x', i * pitch);
        rect.setAttribute('width', pitch - gap);
      }
    });
    box.style.width = `${width / ratio}px`;
  }
}

addEventListener('resize', fit);
// A live refresh swaps in freshly drawn bars.
new MutationObserver(fit).observe(document.querySelector('main'), { childList: true, subtree: true });
fit();
