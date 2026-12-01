'use strict';

// Pinoyflux Spatial Industrial Motion Graphics & Iconography Controller
// Powered by locally bundled Motion Free (window.Motion) & Lucide Icons (window.lucide).
// Strictly compositor-only animations (transform & opacity), zero continuous decorative loops,
// and full prefers-reduced-motion / prefers-reduced-transparency compliance.

const PinoyMotion = (() => {
  const SIDEBAR_STORAGE_KEY = 'pinoyflux_sidebar_collapsed';

  const prefersReducedMotion = () =>
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const hasMotion = () =>
    typeof window !== 'undefined' &&
    window.Motion &&
    typeof window.Motion.animate === 'function';

  let supportsDisplayTransition;
  function canTransitionDisplay() {
    if (supportsDisplayTransition !== undefined) return supportsDisplayTransition;
    if (
      typeof window === 'undefined' ||
      !window.CSS?.supports?.('transition-behavior', 'allow-discrete') ||
      !document.body
    ) {
      return false;
    }
    const probe = document.createElement('div');
    probe.style.cssText = 'transition: display 1s allow-discrete !important; display: block;';
    document.body.appendChild(probe);
    getComputedStyle(probe).display;
    probe.style.display = 'none';
    supportsDisplayTransition = getComputedStyle(probe).display === 'block';
    probe.remove();
    return supportsDisplayTransition;
  }

  function supportsTopLayerExit() {
    return (
      typeof window !== 'undefined' &&
      Boolean(window.CSS?.supports?.('overlay', 'auto')) &&
      canTransitionDisplay()
    );
  }

  async function closeTopLayerDialog(dialog, returnValue = '') {
    if (!dialog || !dialog.open) return;
    if (!supportsTopLayerExit() && !prefersReducedMotion()) {
      dialog.setAttribute('data-closing', '');
      const animations =
        typeof dialog.getAnimations === 'function'
          ? dialog.getAnimations({ subtree: true })
          : [];
      if (animations.length > 0) {
        await Promise.race([
          Promise.allSettled(animations.map((a) => a.finished)),
          new Promise((r) => setTimeout(r, 320)),
        ]);
      }
      if (!dialog.hasAttribute('data-closing')) return;
      dialog.removeAttribute('data-closing');
    }
    dialog.close(returnValue);
  }

  function refreshIcons() {
    if (
      typeof window !== 'undefined' &&
      window.lucide &&
      typeof window.lucide.createIcons === 'function'
    ) {
      window.lucide.createIcons();
    }
  }

  const placementAnimations = new WeakMap();

  function stopPlacement(element) {
    const animation = placementAnimations.get(element);
    if (!animation) return;
    placementAnimations.delete(element);
    animation.cancel();
    element.style.willChange = '';
  }

  function animatePlacement(element, transform, spring) {
    element.style.willChange = 'transform';
    const animation = window.Motion.animate(element, { transform }, { type: 'spring', ...spring });
    placementAnimations.set(element, animation);
    const cleanup = () => {
      if (placementAnimations.get(element) === animation) {
        placementAnimations.delete(element);
        element.style.willChange = '';
      }
    };
    animation.finished?.then(cleanup, cleanup);
  }

  // Fluid spring-physics sliding glass selection pill in spatial sidebar
  let navPillInitialized = false;
  function moveNavPill(activeLink, immediate = false) {
    const nav = document.querySelector('.side-nav');
    const pill = document.getElementById('nav-active-pill');
    if (!nav || !pill || !activeLink) return;

    const top = activeLink.offsetTop;
    const height = activeLink.offsetHeight;
    if (height <= 0) return;

    nav.classList.add('has-pill');
    pill.classList.add('is-ready');

    if (immediate || !navPillInitialized || prefersReducedMotion() || !hasMotion()) {
      stopPlacement(pill);
      pill.style.transform = `translateY(${top}px)`;
      pill.style.height = `${height}px`;
      navPillInitialized = true;
      return;
    }

    const previousTop = new DOMMatrixReadOnly(getComputedStyle(pill).transform).m42;
    stopPlacement(pill);
    pill.style.height = `${height}px`;
    const transform = `translateY(${top}px)`;
    pill.style.transform = transform;
    animatePlacement(pill, [`translateY(${previousTop}px)`, transform], { stiffness: 490, damping: 36, mass: 0.72 });
  }

  // Fluid spring-physics glass thumb inside segmented controls (.metric-switcher, .mode-dock, .fan-selector-grid)
  function syncSegmentedControl(groupEl, immediate = false) {
    if (!groupEl) return;
    let thumb = groupEl.querySelector('.segment-thumb');
    if (!thumb) {
      thumb = document.createElement('span');
      thumb.className = 'segment-thumb';
      thumb.setAttribute('aria-hidden', 'true');
      groupEl.prepend(thumb);
      groupEl.classList.add('has-thumb');
    }
    const activeBtn = groupEl.querySelector('button[aria-pressed="true"], button.active');
    if (!activeBtn) {
      stopPlacement(thumb);
      thumb.style.opacity = '0';
      return;
    }
    const left = activeBtn.offsetLeft;
    const top = activeBtn.offsetTop;
    const width = activeBtn.offsetWidth;
    const height = activeBtn.offsetHeight;
    if (width <= 0 || height <= 0) return;

    const alreadyPlaced = thumb.dataset.placed === '1';
    const nextTransform = `translate(${left}px, ${top}px)`;
    const samePos =
      thumb.dataset.lastTransform === nextTransform &&
      thumb.dataset.lastW === String(width) &&
      thumb.dataset.lastH === String(height);

    thumb.style.opacity = '1';
    thumb.dataset.placed = '1';
    thumb.dataset.lastTransform = nextTransform;
    thumb.dataset.lastW = String(width);
    thumb.dataset.lastH = String(height);

    if (immediate || !alreadyPlaced || prefersReducedMotion() || !hasMotion()) {
      stopPlacement(thumb);
      thumb.style.transform = nextTransform;
      thumb.style.width = `${width}px`;
      thumb.style.height = `${height}px`;
      return;
    }
    if (samePos) return;

    const previous = thumb.getBoundingClientRect();
    const group = groupEl.getBoundingClientRect();
    const oldLeft = previous.left - group.left - groupEl.clientLeft;
    const oldTop = previous.top - group.top - groupEl.clientTop;
    const from = `translate(${oldLeft}px, ${oldTop}px) scale(${previous.width / width}, ${previous.height / height})`;
    stopPlacement(thumb);
    thumb.style.width = `${width}px`;
    thumb.style.height = `${height}px`;
    thumb.style.transform = nextTransform;
    animatePlacement(thumb, [from, `${nextTransform} scale(1, 1)`], { stiffness: 540, damping: 36, mass: 0.68 });
  }

  function syncAllSegmentedControls(immediate = false) {
    document
      .querySelectorAll('.metric-switcher, .mode-dock, .fan-selector-grid')
      .forEach((el) => {
        syncSegmentedControl(el, immediate);
      });
  }

  // Fluid Liquid Glass Dropdown Menus (body-portaled position:fixed to prevent overflow clipping)
  let openSelectController = null;
  let selectUid = 0;

  function closeOpenSelect(restoreFocus = false) {
    if (openSelectController) {
      openSelectController.close(restoreFocus);
    }
  }

  function enhanceSelects(root = document) {
    if (!root || typeof root.querySelectorAll !== 'function' || !document.body) return;
    const selects = [...root.querySelectorAll('select:not([data-pf-enhanced="1"])')];
    if (!selects.length) return;

    selects.forEach((select) => {
      select.dataset.pfEnhanced = '1';
      const uid = ++selectUid;
      const listboxId = `pf-listbox-${uid}`;

      let labelEl = null;
      if (select.id) {
        labelEl = document.querySelector(`label[for="${CSS.escape(select.id)}"]`);
      }
      const accessibleLabel =
        (labelEl && labelEl.textContent.trim()) ||
        select.getAttribute('aria-label') ||
        select.name ||
        'Select option';

      const wrap = document.createElement('div');
      wrap.className = 'pf-select-wrap';
      select.parentNode.insertBefore(wrap, select);
      wrap.appendChild(select);

      select.classList.add('pf-select-native-sr');
      select.setAttribute('tabindex', '-1');
      select.setAttribute('aria-hidden', 'true');

      const trigger = document.createElement('button');
      trigger.type = 'button';
      trigger.className = 'pf-select-trigger';
      trigger.setAttribute('role', 'combobox');
      trigger.setAttribute('aria-haspopup', 'listbox');
      trigger.setAttribute('aria-expanded', 'false');
      trigger.setAttribute('aria-controls', listboxId);
      trigger.setAttribute('aria-label', accessibleLabel);
      trigger.disabled = select.disabled;

      const valueSpan = document.createElement('span');
      valueSpan.className = 'pf-select-value';

      const chevronSpan = document.createElement('span');
      chevronSpan.className = 'pf-select-chevron';
      chevronSpan.setAttribute('aria-hidden', 'true');
      chevronSpan.innerHTML =
        '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M4 6l4 4 4-4"/></svg>';

      trigger.appendChild(valueSpan);
      trigger.appendChild(chevronSpan);
      wrap.appendChild(trigger);

      const menu = document.createElement('div');
      menu.id = listboxId;
      menu.className = 'pf-select-menu';
      menu.setAttribute('role', 'listbox');
      menu.setAttribute('aria-label', accessibleLabel);
      menu.hidden = true;
      document.body.appendChild(menu);

      let optionNodes = [];
      let activeIndex = -1;
      let isOpen = false;
      let closeAnim = null;

      const buildOptions = () => {
        menu.innerHTML = '';
        optionNodes = [...select.options].map((opt, idx) => {
          const item = document.createElement('div');
          item.className = 'pf-select-option';
          item.id = `pf-opt-${uid}-${idx}`;
          item.setAttribute('role', 'option');
          item.dataset.value = opt.value;
          item.setAttribute('aria-selected', opt.selected ? 'true' : 'false');

          const text = document.createElement('span');
          text.textContent = opt.textContent;

          const check = document.createElement('span');
          check.className = 'pf-select-check';
          check.setAttribute('aria-hidden', 'true');
          check.innerHTML =
            '<svg viewBox="0 0 16 16" width="13" height="13" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 8.5L6.5 11.5L12.5 4.5"/></svg>';

          item.appendChild(text);
          item.appendChild(check);
          item.addEventListener('pointerdown', (e) => {
            e.preventDefault();
          });
          item.addEventListener('click', () => {
            commitSelection(idx);
          });
          menu.appendChild(item);
          return item;
        });
      };

      const syncFromSelect = () => {
        const selectedOpt = select.options[select.selectedIndex] || select.options[0];
        valueSpan.textContent = selectedOpt ? selectedOpt.textContent : '';
        trigger.disabled = select.disabled;
        optionNodes.forEach((node, idx) => {
          const isSel = idx === select.selectedIndex;
          node.setAttribute('aria-selected', isSel ? 'true' : 'false');
        });
      };

      const setActiveIndex = (idx) => {
        if (!optionNodes.length) return;
        const clamped = Math.max(0, Math.min(optionNodes.length - 1, idx));
        activeIndex = clamped;
        optionNodes.forEach((node, i) => {
          node.classList.toggle('is-active', i === clamped);
        });
        const activeNode = optionNodes[clamped];
        if (activeNode) {
          trigger.setAttribute('aria-activedescendant', activeNode.id);
          if (typeof activeNode.scrollIntoView === 'function') {
            activeNode.scrollIntoView({ block: 'nearest' });
          }
        }
      };

      const positionMenu = () => {
        const rect = trigger.getBoundingClientRect();
        const margin = 8;
        const gap = 6;
        const menuWidth = Math.min(
          Math.max(rect.width, 184),
          Math.max(180, window.innerWidth - margin * 2),
        );
        const left = Math.max(
          margin,
          Math.min(rect.left, window.innerWidth - menuWidth - margin),
        );
        menu.style.width = `${menuWidth}px`;
        menu.style.left = `${left}px`;

        const spaceBelow = window.innerHeight - rect.bottom - margin;
        const spaceAbove = rect.top - margin;
        const estimatedHeight = Math.min(260, menu.scrollHeight || 160);
        const placeTop = spaceBelow < estimatedHeight && spaceAbove > spaceBelow;

        menu.dataset.placement = placeTop ? 'top' : 'bottom';
        if (placeTop) {
          const maxH = Math.max(100, Math.min(260, spaceAbove - gap));
          menu.style.maxHeight = `${maxH}px`;
          const actualH = Math.min(menu.scrollHeight || estimatedHeight, maxH);
          menu.style.top = `${Math.max(margin, rect.top - gap - actualH)}px`;
        } else {
          const maxH = Math.max(100, Math.min(260, spaceBelow - gap));
          menu.style.maxHeight = `${maxH}px`;
          menu.style.top = `${rect.bottom + gap}px`;
        }
      };

      const controller = {
        trigger,
        menu,
        open() {
          if (isOpen || select.disabled) return;
          if (openSelectController && openSelectController !== controller) {
            openSelectController.close(false);
          }
          if (closeAnim && typeof closeAnim.cancel === 'function') {
            closeAnim.cancel();
            closeAnim = null;
          }
          isOpen = true;
          openSelectController = controller;
          menu.hidden = false;
          trigger.setAttribute('aria-expanded', 'true');
          positionMenu();
          setActiveIndex(Math.max(0, select.selectedIndex));

          if (!prefersReducedMotion() && hasMotion()) {
            const fromY = menu.dataset.placement === 'top' ? 6 : -6;
            window.Motion.animate(
              menu,
              {
                opacity: [0, 1],
                transform: [`translateY(${fromY}px) scale(0.97)`, 'translateY(0px) scale(1)'],
              },
              { type: 'spring', stiffness: 520, damping: 34, mass: 0.65 },
            );
          } else {
            menu.style.opacity = '1';
            menu.style.transform = 'none';
          }
        },
        close(restoreFocus = false) {
          if (!isOpen) return;
          isOpen = false;
          if (openSelectController === controller) {
            openSelectController = null;
          }
          trigger.setAttribute('aria-expanded', 'false');
          trigger.removeAttribute('aria-activedescendant');
          if (restoreFocus && typeof trigger.focus === 'function') {
            trigger.focus();
          }

          if (!prefersReducedMotion() && hasMotion()) {
            const toY = menu.dataset.placement === 'top' ? 4 : -4;
            closeAnim = window.Motion.animate(
              menu,
              {
                opacity: [1, 0],
                transform: ['translateY(0px) scale(1)', `translateY(${toY}px) scale(0.97)`],
              },
              { duration: 0.11, ease: [0.4, 0, 1, 1] },
            );
            closeAnim.finished
              .then(() => {
                if (!isOpen) menu.hidden = true;
              })
              .catch(() => {
                if (!isOpen) menu.hidden = true;
              });
          } else {
            menu.hidden = true;
          }
        },
        reposition() {
          if (isOpen) positionMenu();
        },
      };

      const commitSelection = (idx) => {
        if (idx < 0 || idx >= select.options.length) return;
        const changed = select.selectedIndex !== idx;
        select.selectedIndex = idx;
        syncFromSelect();
        controller.close(true);
        if (changed) {
          select.dispatchEvent(new Event('change', { bubbles: true }));
        }
      };

      trigger.addEventListener('click', () => {
        if (isOpen) controller.close(false);
        else controller.open();
      });

      trigger.addEventListener('keydown', (e) => {
        if (e.key === 'ArrowDown') {
          e.preventDefault();
          if (!isOpen) controller.open();
          else setActiveIndex(activeIndex + 1);
        } else if (e.key === 'ArrowUp') {
          e.preventDefault();
          if (!isOpen) controller.open();
          else setActiveIndex(activeIndex - 1);
        } else if (e.key === 'Home' && isOpen) {
          e.preventDefault();
          setActiveIndex(0);
        } else if (e.key === 'End' && isOpen) {
          e.preventDefault();
          setActiveIndex(optionNodes.length - 1);
        } else if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          if (!isOpen) controller.open();
          else commitSelection(activeIndex >= 0 ? activeIndex : select.selectedIndex);
        } else if (e.key === 'Escape' && isOpen) {
          e.preventDefault();
          e.stopPropagation();
          controller.close(true);
        } else if (e.key === 'Tab' && isOpen) {
          controller.close(false);
        }
      });

      if (labelEl) {
        labelEl.addEventListener('click', (e) => {
          e.preventDefault();
          if (!select.disabled) {
            trigger.focus();
            controller.open();
          }
        });
      }

      select.addEventListener('change', syncFromSelect);

      buildOptions();
      syncFromSelect();
    });

    if (!window.__pfSelectGlobalBound) {
      window.__pfSelectGlobalBound = true;
      document.addEventListener('pointerdown', (e) => {
        if (!openSelectController) return;
        const { trigger, menu } = openSelectController;
        if (trigger.contains(e.target) || menu.contains(e.target)) return;
        openSelectController.close(false);
      });
      window.addEventListener('resize', () => {
        if (openSelectController) openSelectController.reposition();
      });
      window.addEventListener(
        'scroll',
        (e) => {
          if (!openSelectController) return;
          if (e.target && openSelectController.menu.contains(e.target)) return;
          openSelectController.reposition();
        },
        true,
      );
      window.addEventListener('hashchange', () => closeOpenSelect(false));
    }
  }

  // Collapsible spatial desktop navigation rail
  function initSidebarCollapse() {
    const shell = document.getElementById('dashboard');
    const toggleBtn = document.getElementById('sidebar-collapse-btn');
    if (!shell || !toggleBtn) return;

    const applyCollapsed = (collapsed, persist = false) => {
      shell.classList.toggle('sidebar-collapsed', collapsed);
      toggleBtn.setAttribute('aria-expanded', collapsed ? 'false' : 'true');
      toggleBtn.setAttribute(
        'aria-label',
        collapsed ? 'Expand navigation rail' : 'Collapse navigation rail',
      );
      toggleBtn.title = collapsed ? 'Expand sidebar' : 'Collapse sidebar';
      if (persist) {
        try {
          window.localStorage?.setItem(SIDEBAR_STORAGE_KEY, collapsed ? '1' : '0');
        } catch {
          // ignore storage errors
        }
      }
      // Re-measure spring indicators after the rail reflows.
      setTimeout(() => {
        const activeLink = document.querySelector('.side-nav a[aria-current="page"]');
        if (activeLink) moveNavPill(activeLink, true);
        syncAllSegmentedControls(true);
        if (typeof PinoyCharts !== 'undefined') PinoyCharts.resizeAll();
      }, 260);
    };

    try {
      const saved = window.localStorage?.getItem(SIDEBAR_STORAGE_KEY) === '1';
      if (saved) applyCollapsed(true, false);
    } catch {
      // ignore
    }

    toggleBtn.addEventListener('click', () => {
      applyCollapsed(!shell.classList.contains('sidebar-collapsed'), true);
    });
  }

  function animatePageEnter(pageEl) {
    if (!pageEl || prefersReducedMotion() || !hasMotion()) return;
    window.Motion.animate(
      pageEl,
      { opacity: [0.8, 1], transform: ['translateY(4px)', 'translateY(0px)'] },
      { duration: 0.18, ease: [0.22, 1, 0.36, 1] },
    );
  }

  function animateLoginEntrance() {
    if (prefersReducedMotion() || !hasMotion()) return;
    const card = document.querySelector('.auth-card');
    if (card) {
      window.Motion.animate(
        card,
        { opacity: [0.78, 1], transform: ['translateY(7px)', 'translateY(0px)'] },
        { duration: 0.2, ease: [0.22, 1, 0.36, 1] },
      );
    }
  }

  function animateLoginError(el) {
    if (!el || prefersReducedMotion() || !hasMotion()) return;
    window.Motion.animate(
      el,
      {
        transform: [
          'translateX(0px)',
          'translateX(-6px)',
          'translateX(5px)',
          'translateX(-3px)',
          'translateX(0px)',
        ],
      },
      { duration: 0.32, ease: 'easeOut' },
    );
  }

  async function animateLoginSuccess() {
    const card = document.querySelector('.auth-card');
    if (!card || prefersReducedMotion() || !hasMotion()) return;
    try {
      const anim = window.Motion.animate(
        card,
        { opacity: [1, 0], transform: ['scale(1)', 'scale(0.97) translateY(-8px)'] },
        { duration: 0.13, ease: [0.22, 1, 0.36, 1] },
      );
      await anim.finished;
    } catch {
      // proceed immediately
    }
  }

  // Subtle event-driven numeric update shimmer (never delays reading updates)
  function flashNumericUpdate(el) {
    if (!el || prefersReducedMotion() || !hasMotion()) return;
    window.Motion.animate(
      el,
      { opacity: [0.62, 1], transform: ['translateY(2px)', 'translateY(0px)'] },
      { duration: 0.26, ease: [0.22, 1, 0.36, 1] },
    );
  }

  function animateToast(el) {
    if (!el || !el.textContent || prefersReducedMotion() || !hasMotion()) return;
    window.Motion.animate(
      el,
      { opacity: [0, 1], transform: ['translateY(-4px) scale(0.97)', 'translateY(0px) scale(1)'] },
      { type: 'spring', stiffness: 460, damping: 32, mass: 0.7 },
    );
  }

  // Event-driven brief pulse when a new sensor reading arrives (<= 450ms, satisfies WCAG 2.2.2)
  function pulseTelemetryDot() {
    const dot = document.getElementById('status-dot');
    if (!dot || prefersReducedMotion() || !hasMotion()) return;
    window.Motion.animate(
      dot,
      { transform: ['scale(1)', 'scale(1.5)', 'scale(1)'] },
      { duration: 0.42, ease: [0.22, 1, 0.36, 1] },
    );
  }

  function bindTactileButtons() {
    if (prefersReducedMotion() || !hasMotion()) return;
    if (typeof window.Motion.press === 'function') {
      window.Motion.press('button:not(:disabled):not([role="combobox"])', (element) => {
        if (element.disabled) return;
        window.Motion.animate(
          element,
          { transform: 'scale(0.972)' },
          { type: 'spring', stiffness: 620, damping: 34 },
        );
        return () => {
          window.Motion.animate(
            element,
            { transform: 'scale(1)' },
            { type: 'spring', stiffness: 520, damping: 28 },
          );
        };
      });
    }
  }

  function init() {
    refreshIcons();
    enhanceSelects(document);
    initSidebarCollapse();
    bindTactileButtons();
    requestAnimationFrame(() => syncAllSegmentedControls(true));
  }

  return {
    prefersReducedMotion,
    refreshIcons,
    moveNavPill,
    syncSegmentedControl,
    syncAllSegmentedControls,
    enhanceSelects,
    closeOpenSelect,
    animatePageEnter,
    animateLoginEntrance,
    animateLoginError,
    animateLoginSuccess,
    flashNumericUpdate,
    animateToast,
    pulseTelemetryDot,
    closeTopLayerDialog,
    init,
  };
})();
