'use strict';

// Hash-based multi-view navigation preserving live polling across views,
// enhanced with a Motion Free sliding active rail selection,
// responsive rail, segmented control sync, and focus routing.
const PAGE_TITLES = {
  overview: 'Overview',
  auto: 'AUTO Mode',
  maintenance: 'Maintenance',
  sleep: 'Sleep & Wake',
  logs: 'Data Logs',
  analytics: 'Analytics',
  alerts: 'Incidents',
  testing: 'Testing Sessions',
  reports: 'Reports',
  settings: 'Settings',
};

const pageLinks = document.querySelectorAll('[data-page-link]');
const pageViews = document.querySelectorAll('[data-page]');
const pageNames = new Set([...pageViews].map((page) => page.dataset.page));
let currentActivePage = null;

function setMobileNavOpen(open) {
  const sidebar = document.getElementById('sidebar');
  const scrim = document.getElementById('sidebar-scrim');
  const toggle = document.getElementById('mobile-nav-toggle');
  if (sidebar) {
    sidebar.classList.toggle('open', open);
    if (open) sidebar.querySelector('[aria-current="page"]')?.focus();
  }
  if (scrim) scrim.hidden = !open;
  if (toggle) toggle.setAttribute('aria-expanded', open ? 'true' : 'false');
  const workspace = document.querySelector('.workspace');
  if (workspace) workspace.inert = open;
}

function getActiveLink(name) {
  return [...pageLinks].find((link) => link.dataset.pageLink === name) || null;
}

function syncVisualWidgetsForRoute() {
  if (typeof PinoyCharts !== 'undefined') {
    requestAnimationFrame(() => PinoyCharts.resizeAll());
  }
  if (typeof PinoyMotion !== 'undefined') {
    requestAnimationFrame(() => PinoyMotion.syncAllSegmentedControls(true));
  }

}

function showPage(moveFocus = false) {
  const dash = document.getElementById('dashboard');
  if (!dash || dash.hidden) return;
  const requested = window.location.hash.slice(1);
  const name = pageNames.has(requested) ? requested : 'overview';
  if (name !== requested) window.history.replaceState(null, '', '#' + name);

  const isRouteSwitch = currentActivePage !== null && currentActivePage !== name;
  currentActivePage = name;

  const applyDomUpdate = () => {
    if (typeof PinoyMotion !== 'undefined' && typeof PinoyMotion.closeOpenSelect === 'function') {
      PinoyMotion.closeOpenSelect(false);
    }
    let activeViewEl = null;
    pageViews.forEach((page) => {
      const match = page.dataset.page === name;
      page.hidden = !match;
      if (match) activeViewEl = page;
    });
    pageLinks.forEach((link) => {
      if (link.dataset.pageLink === name) link.setAttribute('aria-current', 'page');
      else link.removeAttribute('aria-current');
    });

    setMobileNavOpen(false);

    const label = PAGE_TITLES[name] || 'Overview';
    document.title = `${label} | Pinoyflux`;
    const titleEl = document.getElementById('page-title');
    if (titleEl) {
      titleEl.textContent = label;
    }
    return activeViewEl;
  };

  const activeViewEl = applyDomUpdate();
  const activeLink = getActiveLink(name);
  if (typeof PinoyMotion !== 'undefined' && activeLink) {
    PinoyMotion.moveNavPill(activeLink);
  }
  if (moveFocus) {
    const titleEl = document.getElementById('page-title');
    if (titleEl && typeof titleEl.focus === 'function') {
      titleEl.focus({ preventScroll: true });
    }
    if (typeof window.scrollTo === 'function') {
      window.scrollTo({ top: 0, behavior: 'instant' });
    }
  }
  if (typeof onPageActivated === 'function') {
    onPageActivated(name);
  }
  syncVisualWidgetsForRoute();
  if (activeViewEl && typeof PinoyMotion !== 'undefined' && isRouteSwitch) {
    PinoyMotion.animatePageEnter(activeViewEl);
  }
}

document.querySelector('.skip-link')?.addEventListener('click', (event) => {
  event.preventDefault();
  document.getElementById('workspace-main')?.focus();
});

window.addEventListener('hashchange', () => showPage(true));

window.addEventListener('resize', () => {
  if (!window.matchMedia('(max-width: 1024px)').matches &&
      document.getElementById('mobile-nav-toggle')?.getAttribute('aria-expanded') === 'true') {
    setMobileNavOpen(false);
  }
  if (currentActivePage && typeof PinoyMotion !== 'undefined') {
    const activeLink = getActiveLink(currentActivePage);
    if (activeLink) PinoyMotion.moveNavPill(activeLink, true);
    PinoyMotion.syncAllSegmentedControls(true);
  }
  if (typeof PinoyCharts !== 'undefined') {
    PinoyCharts.resizeAll();
  }
});

const mobileToggle = document.getElementById('mobile-nav-toggle');
if (mobileToggle) {
  mobileToggle.addEventListener('click', () => {
    const sb = document.getElementById('sidebar');
    setMobileNavOpen(!(sb && sb.classList.contains('open')));
  });
}

const scrimEl = document.getElementById('sidebar-scrim');
if (scrimEl) {
  scrimEl.addEventListener('click', () => {
    setMobileNavOpen(false);
    mobileToggle?.focus();
  });
}

document.querySelector('.side-nav')?.addEventListener('click', (event) => {
  const current = event.target.closest('a[aria-current="page"]');
  if (current && mobileToggle?.getAttribute('aria-expanded') === 'true') {
    event.preventDefault();
    setMobileNavOpen(false);
    document.getElementById('page-title')?.focus();
  }
});

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    const sb = document.getElementById('sidebar');
    if (sb && sb.classList.contains('open')) {
      setMobileNavOpen(false);
      mobileToggle?.focus();
    }
  }
});

if (typeof PinoyMotion !== 'undefined') {
  PinoyMotion.init();
}

// Authenticated page entry: start monitoring immediately on the Overview (or requested hash)
if (typeof startMonitoring === 'function') {
  startMonitoring();
}
showPage(false);
