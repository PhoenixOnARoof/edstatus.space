// Shows an element's data-tip at once, in place of the browser's slow hover text.
// Listening on the document means parts replaced by a live refresh need no rewiring.
const tip = document.createElement('div');
tip.className = 'tip';
tip.setAttribute('role', 'tooltip');
tip.hidden = true;
const head = tip.appendChild(document.createElement('b'));
const body = tip.appendChild(document.createElement('span'));
document.body.append(tip);

let target = null;
let pointer = { x: 0, y: 0 };

function place() {
  const box = target.getBoundingClientRect();
  // Chart strips are as tall as the plot, so their popup follows the pointer instead.
  const inChart = target.tagName === 'rect';
  const above = inChart ? pointer.y - 12 : box.top - 8;
  const below = inChart ? pointer.y + 20 : box.bottom + 8;
  const half = tip.offsetWidth / 2;
  const middle = box.left + box.width / 2;
  const edge = document.documentElement.clientWidth - 6;
  tip.style.left = `${Math.max(6, Math.min(middle - half, edge - tip.offsetWidth))}px`;
  tip.style.top = `${above - tip.offsetHeight >= 6 ? above - tip.offsetHeight : below}px`;
}

function show(el) {
  target = el;
  tip.hidden = !el;
  if (!el) return;
  // "date: detail" becomes a heading with the detail under it.
  const [first, ...rest] = el.dataset.tip.split(': ');
  head.textContent = first;
  body.textContent = rest.join(': ');
  place();
}

const track = (e) => { pointer = { x: e.clientX, y: e.clientY }; };
// pointerover also fires on a tap, so this works on touch screens.
document.addEventListener('pointerover', (e) => { track(e); show(e.target.closest('[data-tip]')); });
document.addEventListener('pointermove', (e) => { track(e); if (target?.tagName === 'rect') place(); });
document.documentElement.addEventListener('pointerleave', (e) => { if (e.pointerType === 'mouse') show(null); });
addEventListener('scroll', () => show(null), { passive: true });
addEventListener('resize', () => show(null));

// A live refresh can swap out the hovered element; pick up its replacement.
new MutationObserver(() => {
  if (target && !target.isConnected) show(document.elementFromPoint(pointer.x, pointer.y)?.closest('[data-tip]') ?? null);
}).observe(document.querySelector('main'), { childList: true, subtree: true });
