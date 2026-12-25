// A field of randomly placed stars that twinkle behind the page.
const sky = document.createElement('canvas');
sky.className = 'stars';
sky.setAttribute('aria-hidden', 'true');
document.body.prepend(sky);
const pen = sky.getContext('2d');
const still = matchMedia('(prefers-reduced-motion: reduce)');
const COLOURS = ['#fff', '#fff', '#fff', '#ffd9b8', '#bfe3ff'];
let stars = [];
let frame = 0;
let drawn = 0;

function scatter() {
  const { clientWidth: width, clientHeight: height } = sky;
  const ratio = devicePixelRatio || 1;
  sky.width = width * ratio;
  sky.height = height * ratio;
  pen.setTransform(ratio, 0, 0, ratio, 0, 0);
  stars = Array.from({ length: Math.round((width * height) / 5000) }, () => ({
    x: Math.random() * width,
    y: Math.random() * height,
    r: 0.6 + Math.random() ** 3 * 1.2,
    colour: COLOURS[Math.floor(Math.random() * COLOURS.length)],
    phase: Math.random() * Math.PI * 2,
    speed: 0.6 + Math.random() * 2.2, // radians a second
  }));
}

function draw(ms) {
  pen.clearRect(0, 0, sky.clientWidth, sky.clientHeight);
  for (const s of stars) {
    const glow = (Math.sin((ms / 1000) * s.speed + s.phase) + 1) / 2;
    pen.globalAlpha = still.matches ? 0.6 : 0.15 + 0.85 * glow ** 3;
    pen.fillStyle = s.colour;
    pen.beginPath();
    pen.arc(s.x, s.y, s.r, 0, Math.PI * 2);
    pen.fill();
  }
}

// Around 30 frames a second is smooth enough and easier on batteries.
function animate(ms) {
  if (ms - drawn >= 33) {
    drawn = ms;
    draw(ms);
  }
  frame = requestAnimationFrame(animate);
}

function start() {
  cancelAnimationFrame(frame);
  if (still.matches) draw(0);
  else frame = requestAnimationFrame(animate);
}

addEventListener('resize', () => {
  const ratio = devicePixelRatio || 1;
  if (sky.width === Math.floor(sky.clientWidth * ratio) && sky.height === Math.floor(sky.clientHeight * ratio)) return;
  scatter();
  start();
});
still.addEventListener('change', start);
scatter();
start();
