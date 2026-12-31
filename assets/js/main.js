import { initShowroom } from './showroom.js';
import { initTestDriveForm } from './test-drive.js';

const EASE_OUT = 'cubic-bezier(0.19, 1, 0.22, 1)';

// Header state on scroll
function initHeader() {
  const header = document.getElementById('site-header');
  if (!header) return;
  const update = () => header.classList.toggle('is-scrolled', window.scrollY > 24);
  update();
  window.addEventListener('scroll', update, { passive: true });
}

// Scroll progress bar under the header
function initScrollProgress() {
  const bar = document.getElementById('scroll-progress');
  if (!bar) return;

  const update = () => {
    const doc = document.documentElement;
    const max = doc.scrollHeight - window.innerHeight;
    const progress = max > 0 ? Math.min(1, Math.max(0, window.scrollY / max)) : 0;
    bar.style.transform = `scaleX(${progress})`;
  };

  update();
  window.addEventListener('scroll', update, { passive: true });
  window.addEventListener('resize', update);
}

// Stagger groups: children fade up in order when the group enters view
function initStaggerGroups() {
  const groups = Array.from(document.querySelectorAll('[data-stagger]'));
  if (!groups.length) return;

  const reveal = (el) => el.classList.add('is-visible');

  if (!('IntersectionObserver' in window)) {
    groups.forEach(reveal);
    return;
  }

  const observer = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          reveal(entry.target);
          observer.unobserve(entry.target);
        }
      });
    },
    { rootMargin: '0px 0px -6% 0px', threshold: 0.15 }
  );

  groups.forEach((el) => observer.observe(el));
}

// Reveal on scroll
function initReveal() {
  const items = Array.from(document.querySelectorAll('[data-reveal]'));
  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  document.body.classList.add('reveal-ready');

  if (!('IntersectionObserver' in window) || reduceMotion) {
    items.forEach((el) => el.classList.add('is-visible'));
    return;
  }

  const observer = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add('is-visible');
          observer.unobserve(entry.target);
        }
      });
    },
    { rootMargin: '0px 0px -8% 0px', threshold: 0.08 }
  );

  items.forEach((el) => observer.observe(el));
}

// Count-up numbers in the stats
function initCounters() {
  const counters = Array.from(document.querySelectorAll('[data-count]'));
  if (!counters.length) return;

  const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  if (reduceMotion) return;

  const animate = (el) => {
    const target = parseFloat(el.dataset.count);
    const decimals = parseInt(el.dataset.decimals || '0', 10);
    if (!Number.isFinite(target)) return;
    const duration = 1300;
    const start = performance.now();

    const tick = (now) => {
      const progress = Math.min(1, (now - start) / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      el.textContent = (target * eased).toFixed(decimals);
      if (progress < 1) requestAnimationFrame(tick);
      else el.textContent = target.toFixed(decimals);
    };

    el.textContent = (0).toFixed(decimals);
    requestAnimationFrame(tick);
  };

  if (!('IntersectionObserver' in window)) {
    counters.forEach(animate);
    return;
  }

  const observer = new IntersectionObserver(
    (entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          animate(entry.target);
          observer.unobserve(entry.target);
        }
      });
    },
    { threshold: 0.5 }
  );

  counters.forEach((el) => observer.observe(el));
}

const HOTSPOT_TEXT = {
  'curved-display': 'BMW Curved Display: instrument cluster and control display behind one continuous glass surface, angled toward the driver.',
  'carbon-seats': 'M Carbon bucket seats: deep bolsters, illuminated M logos, low driving position.',
  'carbon-roof': 'M Carbon roof: carbon-fibre-reinforced plastic lowers the centre of gravity.'
};

function initHotspots() {
  const info = document.getElementById('hotspot-info');
  document.querySelectorAll('.hotspot').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (info) info.textContent = HOTSPOT_TEXT[btn.dataset.hotspot] || 'BMW M4 component.';
      document.querySelectorAll('.hotspot').forEach((b) => b.classList.remove('is-active'));
      btn.classList.add('is-active');
    });
  });
}

function initCustomCursor() {
  const cursor = document.getElementById('custom-cursor');
  if (!cursor) return;
  if (window.matchMedia('(pointer: coarse)').matches) {
    cursor.style.display = 'none';
    return;
  }
  let x = window.innerWidth / 2, y = window.innerHeight / 2;
  let tx = x, ty = y;
  window.addEventListener('mousemove', (e) => { tx = e.clientX; ty = e.clientY; cursor.classList.add('is-visible'); });
  window.addEventListener('mouseleave', () => cursor.classList.remove('is-visible'));
  const loop = () => {
    x += (tx - x) * 0.18;
    y += (ty - y) * 0.18;
    cursor.style.transform = `translate(${x}px, ${y}px)`;
    requestAnimationFrame(loop);
  };
  requestAnimationFrame(loop);
  document.querySelectorAll('a, button, input, select, [role="button"]').forEach((el) => {
    el.addEventListener('mouseenter', () => cursor.classList.add('is-hover'));
    el.addEventListener('mouseleave', () => cursor.classList.remove('is-hover'));
  });
}

// Cover the page with the intro curtain until the 3D car is ready, or fall back
function initIntro() {
  const veil = document.getElementById('intro-veil');
  if (!veil) return;

  const checkReady = () => {
    const showroom = window.__showroom;
    return !!(showroom && showroom.getState().ready);
  };

  if (checkReady()) {
    // Car is ready: remove the curtain after a short delay so the page proceeds.
    window.setTimeout(() => veil.remove(), 400);
    return;
  }

  const poll = window.setInterval(() => {
    if (checkReady()) {
      window.clearInterval(poll);
      window.setTimeout(() => veil.remove(), 400);
    }
  }, 250);

  // Never leave the reader stuck on a blank screen.
  window.setTimeout(() => {
    window.clearInterval(poll);
    veil.remove();
  }, 5000);
}

initHeader();
initScrollProgress();
initReveal();
initStaggerGroups();
initCounters();
initHotspots();
initCustomCursor();
initTestDriveForm();
initIntro();

try {
  initShowroom();
} catch (error) {
  console.error('Showroom failed to start:', error);
  const fallback = document.getElementById('webgl-fallback');
  const loader = document.getElementById('stage-loader');
  const panel = document.getElementById('paint-panel');
  const hint = document.getElementById('drag-hint');
  const veil = document.getElementById('intro-veil');
  if (loader) loader.hidden = true;
  if (panel) panel.hidden = true;
  if (hint) hint.hidden = true;
  if (veil) veil.classList.add('is-leaving');
  if (fallback) fallback.hidden = false;
  const hero = document.querySelector('.hero');
  if (hero) hero.classList.add('is-playing');
}