const year = document.getElementById('year');
const reduceMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
const tabLinks = Array.from(document.querySelectorAll('.tab-link[data-tab]'));
const sections = tabLinks
  .map((link) => document.getElementById(link.dataset.tab))
  .filter(Boolean);

if (year) {
  year.textContent = String(new Date().getFullYear());
}

function setActiveTab(id) {
  tabLinks.forEach((link) => {
    const active = link.dataset.tab === id;
    link.classList.toggle('is-active', active);
    if (active) {
      link.setAttribute('aria-current', 'page');
    } else {
      link.removeAttribute('aria-current');
    }
  });
}

if (sections.length && 'IntersectionObserver' in window) {
  const sectionObserver = new IntersectionObserver((entries) => {
    const visible = entries
      .filter((entry) => entry.isIntersecting)
      .sort((a, b) => b.intersectionRatio - a.intersectionRatio)[0];
    if (visible) setActiveTab(visible.target.id);
  }, { rootMargin: '-38% 0px -52% 0px', threshold: [0, 0.2, 0.5] });

  sections.forEach((section) => sectionObserver.observe(section));
}

const revealItems = document.querySelectorAll('.reveal');

if (!('IntersectionObserver' in window) || reduceMotion.matches) {
  revealItems.forEach((item) => item.classList.add('is-visible'));
} else {
  const revealObserver = new IntersectionObserver((entries) => {
    entries.forEach((entry) => {
      if (entry.isIntersecting) {
        entry.target.classList.add('is-visible');
        revealObserver.unobserve(entry.target);
      }
    });
  }, { threshold: 0.15, rootMargin: '0px 0px -40px 0px' });

  revealItems.forEach((item) => {
    if (item.getBoundingClientRect().top < window.innerHeight * 0.92) {
      item.classList.add('is-visible');
    } else {
      revealObserver.observe(item);
    }
  });
}

const parallaxItems = Array.from(document.querySelectorAll('[data-parallax]'));
let parallaxFrame = 0;

function updateParallax() {
  const scrollY = window.scrollY;
  parallaxItems.forEach((item) => {
    const speed = Number(item.dataset.speed || 0);
    item.style.transform = `translate3d(0, ${scrollY * speed}px, 0)`;
  });
  parallaxFrame = 0;
}

if (parallaxItems.length && !reduceMotion.matches) {
  updateParallax();
  window.addEventListener('scroll', () => {
    if (!parallaxFrame) {
      parallaxFrame = requestAnimationFrame(updateParallax);
    }
  }, { passive: true });
  window.addEventListener('resize', updateParallax, { passive: true });
}
