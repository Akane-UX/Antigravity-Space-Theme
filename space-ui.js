/* SpaceGravity-X01 — Glassmorphism UI Theme & Shadow DOM Controls
 * 100% Local: stores preferences only in localStorage, zero network calls, zero sensitive file access.
 */
(() => {
  'use strict';

  if (typeof window === 'undefined' || window.self !== window.top) return;
  if (window.__sgSpaceInstalled) return;
  if (typeof __sgSpaceEngine === 'undefined') return;
  window.__sgSpaceInstalled = true;

  const PREFS_KEY = 'spaceGravityPrefs.v1';
  const PRESETS = __sgSpaceEngine.PRESETS;
  const PRESET_IDS = Object.keys(PRESETS);
  const reducedMotion = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };
  const windowAPI = typeof electronNativeAPI !== 'undefined' ? electronNativeAPI : window.electronNative || null;

  const DEFAULT_PREFS = {
    enabled: true,
    preset: 'andromeda',
    renderMode: 'smooth',
    intensity: 85,
    speed: 100,
    blur: 12,
    recolor: true,
    paused: Boolean(reducedMotion.matches),
  };

  function validatePrefs(raw) {
    const p = raw && typeof raw === 'object' ? raw : {};
    return {
      enabled: typeof p.enabled === 'boolean' ? p.enabled : DEFAULT_PREFS.enabled,
      preset: PRESET_IDS.includes(p.preset) ? p.preset : DEFAULT_PREFS.preset,
      renderMode: p.renderMode === 'ascii' ? 'ascii' : 'smooth',
      intensity: Number.isFinite(p.intensity) ? Math.min(100, Math.max(20, Math.round(p.intensity))) : DEFAULT_PREFS.intensity,
      speed: Number.isFinite(p.speed) ? Math.min(200, Math.max(25, Math.round(p.speed))) : DEFAULT_PREFS.speed,
      blur: Number.isFinite(p.blur) ? Math.min(24, Math.max(0, Math.round(p.blur))) : DEFAULT_PREFS.blur,
      recolor: typeof p.recolor === 'boolean' ? p.recolor : DEFAULT_PREFS.recolor,
      paused: typeof p.paused === 'boolean' ? p.paused : DEFAULT_PREFS.paused,
    };
  }

  function loadPrefs() {
    try {
      const s = localStorage.getItem(PREFS_KEY);
      return s ? validatePrefs(JSON.parse(s)) : { ...DEFAULT_PREFS };
    } catch {
      return { ...DEFAULT_PREFS };
    }
  }

  function savePrefs() {
    try {
      localStorage.setItem(PREFS_KEY, JSON.stringify(prefs));
    } catch {}
  }

  let prefs = loadPrefs();
  let alive = true;
  let focused = true;
  let panelOpen = false;
  let canvas = null;
  let ctx = null;
  let styleEl = null;
  let hostEl = null;
  let shadow = null;
  let shell = null;
  let calmBox = null;
  let rafId = 0;
  let lastNow = 0;
  let simTime = 0;
  let width = 0;
  let height = 0;
  let layoutTimer = 0;
  let resizeObserver = null;
  let mutationObserver = null;
  let originalChrome = null;
  const cleanups = [];
  const taggedTopBars = new Set();

  function listen(target, evt, fn, opts) {
    if (!target || typeof target.addEventListener !== 'function') return;
    target.addEventListener(evt, fn, opts);
    cleanups.push(() => target.removeEventListener(evt, fn, opts));
  }

  function currentPreset() {
    return PRESETS[prefs.preset] || PRESETS.andromeda;
  }

  function sampleOriginalChrome() {
    if (originalChrome) return;
    const el = document.querySelector('.agy-shell') || document.body;
    if (!el) return;
    const cs = getComputedStyle(el);
    originalChrome = {
      color: cs.getPropertyValue('--background').trim() || '#101010',
      symbolColor: cs.getPropertyValue('--foreground').trim() || '#cccccc',
    };
  }

  function clearTopBarTags() {
    for (const el of taggedTopBars) {
      el.removeAttribute('data-sg-topbar');
    }
    taggedTopBars.clear();
  }

  function syncLayout() {
    const target = document.querySelector('.agy-shell') || document.querySelector('.agy-sheet');
    shell = target;

    // Tag topbar elements cleanly for glass blur
    const nextBars = new Set();
    if (prefs.enabled && target) {
      const vw = window.innerWidth || 1200;
      const isTopBar = (r) => r.height >= 20 && r.height <= 64 && r.top >= -2 && r.top <= 8 && r.width >= vw * 0.45;
      for (const parent of [document.body, target.parentNode, target]) {
        if (!parent || !parent.children) continue;
        for (const child of parent.children) {
          if (
            child === canvas ||
            child === hostEl ||
            child === target ||
            child.contains?.(target) ||
            /^(CANVAS|STYLE|SCRIPT|NAV)$/.test(child.tagName || '')
          ) {
            continue;
          }
          const r = child.getBoundingClientRect?.();
          if (r && isTopBar(r)) nextBars.add(child);
        }
      }
    }
    for (const old of taggedTopBars) {
      if (!nextBars.has(old)) {
        old.removeAttribute('data-sg-topbar');
        taggedTopBars.delete(old);
      }
    }
    for (const bar of nextBars) {
      if (!taggedTopBars.has(bar)) {
        bar.setAttribute('data-sg-topbar', '');
        taggedTopBars.add(bar);
      }
    }

    // Compute calm readability box around composer/chat column
    const composer = document.querySelector('.surface-composer');
    const col = composer?.closest('[style*="--max-conversation-width"]') || composer;
    if (col) {
      const r = col.getBoundingClientRect();
      if (r.width > 0) {
        calmBox = { l: Math.round(r.left), r: Math.round(r.right), t: 42 };
      }
    } else {
      calmBox = null;
    }

    positionTrigger();
  }

  function buildThemeCss(t) {
    if (!prefs.enabled) return '';
    const blurPx = `${prefs.blur}px`;
    const menuBlurPx = `${Math.min(26, prefs.blur + 4)}px`;

    const baseGlass = `
      html[data-sg-theme] { background: ${t.skyTop} !important; background-color: ${t.skyTop} !important; }
      body[data-sg-theme] { background: transparent !important; background-color: transparent !important; }
      body[data-sg-theme] #root { background: transparent !important; background-color: transparent !important; }
      body[data-sg-theme] .agy-shell { position: relative !important; isolation: isolate !important; background: transparent !important; }
      body[data-sg-theme] .agy-inset-shell,
      body[data-sg-theme] .agy-sheet,
      body[data-sg-theme] .bg-sidebar,
      body[data-sg-theme] .agy-sheet[data-sheet-inset] [data-main-content-body] {
        background: transparent !important;
        background-color: transparent !important;
      }
      body[data-sg-theme] [data-sg-topbar],
      body[data-sg-theme] .agy-shell > .shrink-0 {
        background-color: color-mix(in srgb, ${t.chrome} 42%, transparent) !important;
        backdrop-filter: blur(${blurPx}) !important;
        -webkit-backdrop-filter: blur(${blurPx}) !important;
        border-bottom: 1px solid color-mix(in srgb, ${t.border} 35%, transparent) !important;
      }
      body[data-sg-theme] .agy-inset-shell > div:first-child > div:first-child,
      body[data-sg-theme] [aria-label="Sidebar"],
      body[data-sg-theme] nav.bg-sidebar {
        background-color: color-mix(in srgb, ${t.chrome} 46%, transparent) !important;
        backdrop-filter: blur(${blurPx}) !important;
        -webkit-backdrop-filter: blur(${blurPx}) !important;
        border-right: 1px solid color-mix(in srgb, ${t.border} 38%, rgba(255, 255, 255, 0.08)) !important;
      }
      body[data-sg-theme] .agy-sidebar-row { --row-bg: transparent !important; }
      body[data-sg-theme] .agy-sidebar-row:hover:not(.bg-sidebar-secondary) {
        background-color: color-mix(in srgb, ${t.fg} 8%, transparent) !important;
      }
      body[data-sg-theme] .agy-sidebar-row.bg-sidebar-secondary,
      body[data-sg-theme] .agy-sidebar-row[data-active="true"],
      body[data-sg-theme] .agy-sidebar-row[aria-current="page"] {
        background-color: color-mix(in srgb, ${t.accent} 22%, ${t.panel}) !important;
        border: 1px solid color-mix(in srgb, ${t.accent} 40%, transparent) !important;
      }
      body[data-sg-theme] .surface-composer {
        background: color-mix(in srgb, ${t.panel} 56%, transparent) !important;
        border: 1px solid color-mix(in srgb, ${t.border} 60%, rgba(255, 255, 255, 0.1)) !important;
        box-shadow: 0 12px 34px rgba(0, 0, 0, 0.38), 0 0 0 1px color-mix(in srgb, ${t.accent} 20%, transparent) !important;
        backdrop-filter: blur(${menuBlurPx}) !important;
        -webkit-backdrop-filter: blur(${menuBlurPx}) !important;
      }
      body[data-sg-theme] .surface-composer-card {
        background: color-mix(in srgb, ${t.card} 72%, transparent) !important;
        box-shadow: none !important;
      }
      body[data-sg-theme] .surface-opaque,
      body[data-sg-theme] .border-menu-border,
      body[data-sg-theme] [role="menu"],
      body[data-sg-theme] [data-radix-menu-content] {
        background-color: color-mix(in srgb, ${t.panel} 86%, transparent) !important;
        backdrop-filter: blur(${menuBlurPx}) !important;
        -webkit-backdrop-filter: blur(${menuBlurPx}) !important;
        border: 1px solid color-mix(in srgb, ${t.border} 52%, transparent) !important;
        box-shadow: 0 14px 38px rgba(0, 0, 0, 0.5) !important;
      }
      body[data-sg-theme] .agy-inset-shell [data-side-panel-body] {
        background-color: color-mix(in srgb, ${t.panel} 68%, transparent) !important;
        backdrop-filter: blur(${blurPx}) !important;
        -webkit-backdrop-filter: blur(${blurPx}) !important;
        border-left: 1px solid color-mix(in srgb, ${t.border} 38%, rgba(255, 255, 255, 0.08)) !important;
      }
      body[data-sg-theme] .md-sticky-message-bleed,
      body[data-sg-theme] .md-sticky-message-bleed::before,
      body[data-sg-theme] .md-sticky-message-bleed::after {
        background: transparent !important;
      }
      body[data-sg-theme] iframe,
      body[data-sg-theme] .monaco-editor,
      body[data-sg-theme] .markdown-body,
      body[data-sg-theme] .prose,
      body[data-sg-theme] .surface-composer {
        text-shadow: none !important;
      }
    `;

    if (!prefs.recolor) {
      return baseGlass;
    }

    const tokens = {
      background: t.chrome,
      foreground: t.fg,
      'secondary-foreground': t.muted,
      'muted-foreground': t.muted,
      muted: t.card,
      card: t.card,
      'card-border': t.border,
      border: t.border,
      sidebar: t.chrome,
      'sidebar-muted': t.card,
      'sidebar-secondary': t.panel,
      'sidebar-accent': t.card,
      'sidebar-accent-foreground': t.fg,
      'sidebar-border': t.border,
      primary: t.accent,
      'primary-foreground': t.fg,
      popover: t.panel,
      'popover-foreground': t.fg,
      accent: t.card,
      'accent-foreground': t.fg,
      input: t.border,
      ring: t.accent,
      surface: t.chrome,
      'surface-base': t.chrome,
      'surface-elevated': t.panel,
      'surface-1': t.panel,
      'surface-2': t.card,
      'surface-3': t.card,
      'surface-hover': `color-mix(in srgb, ${t.fg} 8%, transparent)`,
      'surface-active': `color-mix(in srgb, ${t.accent} 20%, ${t.panel})`,
    };
    const vars = Object.entries(tokens)
      .flatMap(([k, v]) => [`--${k}:${v}!important`, `--color-${k}:${v}!important`])
      .join(';');

    return `
      body[data-sg-theme],
      body[data-sg-theme] #root,
      body[data-sg-theme] .agy-shell {
        ${vars};
        --editor-code-block-background: color-mix(in srgb, ${t.panel} 88%, transparent) !important;
        --focus-ring-color: ${t.accent} !important;
        --titlebar-background: transparent !important;
        --titlebar-foreground: ${t.fg} !important;
        color-scheme: dark;
        color: ${t.fg};
      }
      ${baseGlass}
      body[data-sg-theme] ::selection { background: color-mix(in srgb, ${t.accent} 34%, transparent); }
      body[data-sg-theme] ::-webkit-scrollbar-thumb { background: color-mix(in srgb, ${t.muted} 42%, transparent); border-radius: 8px; }
    `;
  }

  function applyTheme() {
    const t = currentPreset();
    if (prefs.enabled) {
      document.documentElement.dataset.sgTheme = t.id;
      document.body.dataset.sgTheme = t.id;
    } else {
      delete document.documentElement.dataset.sgTheme;
      delete document.body.dataset.sgTheme;
      clearTopBarTags();
    }

    if (styleEl) styleEl.textContent = buildThemeCss(t);
    if (canvas) canvas.hidden = !prefs.enabled;

    if (hostEl) {
      hostEl.style.setProperty('--sg-panel', t.panel);
      hostEl.style.setProperty('--sg-card', t.card);
      hostEl.style.setProperty('--sg-fg', t.fg);
      hostEl.style.setProperty('--sg-muted', t.muted);
      hostEl.style.setProperty('--sg-border', t.border);
      hostEl.style.setProperty('--sg-accent', t.accent);
    }

    if (windowAPI && typeof windowAPI.setTitleBarOverlay === 'function') {
      const overlay = prefs.enabled && prefs.recolor ? { color: '#00000000', symbolColor: t.fg } : originalChrome;
      if (overlay) {
        try {
          windowAPI.setTitleBarOverlay(overlay)?.catch?.(() => {});
        } catch {}
      }
    }

    syncControlValues();
    syncLayout();
    renderFrame(0);
    scheduleLoop();
  }

  function resizeCanvas() {
    if (!canvas || !ctx) return;
    width = window.innerWidth || document.documentElement.clientWidth || 1280;
    height = window.innerHeight || document.documentElement.clientHeight || 800;
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    canvas.width = Math.max(1, Math.round(width * dpr));
    canvas.height = Math.max(1, Math.round(height * dpr));
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  function renderFrame(dt) {
    if (!canvas || !ctx || !prefs.enabled || canvas.hidden) return;
    __sgSpaceEngine.draw(ctx, width, height, {
      preset: prefs.preset,
      renderMode: prefs.renderMode,
      intensity: prefs.intensity / 100,
      time: simTime,
      dt,
      calmBox,
    });
  }

  function scheduleLoop() {
    cancelAnimationFrame(rafId);
    rafId = 0;
    lastNow = performance.now();
    if (alive && prefs.enabled && !prefs.paused && !document.hidden) {
      rafId = requestAnimationFrame(tick);
    }
  }

  function tick(now) {
    if (!alive || !prefs.enabled || prefs.paused || document.hidden) {
      rafId = 0;
      return;
    }
    const targetGap = focused ? 33 : 100; // 30 fps focused, 10 fps unfocused
    const elapsed = now - lastNow;
    if (elapsed >= targetGap) {
      const dt = Math.min(elapsed / 1000, 0.12) * (prefs.speed / 100);
      lastNow = now;
      simTime += dt;
      renderFrame(dt);
    }
    rafId = requestAnimationFrame(tick);
  }

  function positionTrigger() {
    if (!shadow) return;
    const btn = shadow.querySelector('.sg-trigger');
    const pop = shadow.querySelector('.sg-pop');
    if (!btn || !pop) return;

    const vw = window.innerWidth || 1200;
    const controlsIds = ['window-controls-reserve', 'custom-window-controls', 'toggle-aux-sidebar', 'toggle-maximize-pane'];
    let leftEdge = vw - 14;
    let topPos = 7;

    for (const id of controlsIds) {
      const el = document.querySelector(`[data-testid="${id}"]`);
      if (!el) continue;
      const r = el.getBoundingClientRect();
      if (r.width > 0 && r.height > 0 && r.top >= -2 && r.top < 50 && r.left < leftEdge) {
        leftEdge = r.left - 8;
        topPos = Math.max(4, Math.round(r.top + (r.height - 24) / 2));
      }
    }

    const rightPx = Math.max(12, Math.round(vw - leftEdge));
    btn.style.right = `${rightPx}px`;
    btn.style.top = `${topPos}px`;
    pop.style.right = `${Math.min(rightPx, Math.max(12, vw - 290))}px`;
    pop.style.top = `${topPos + 32}px`;
  }

  function syncControlValues() {
    if (!shadow) return;
    const btn = shadow.querySelector('.sg-trigger');
    if (btn) btn.setAttribute('data-off', String(!prefs.enabled));

    shadow.querySelectorAll('[data-preset]').forEach((el) => {
      el.setAttribute('aria-pressed', String(el.dataset.preset === prefs.preset));
    });
    shadow.querySelectorAll('[data-mode]').forEach((el) => {
      el.setAttribute('aria-pressed', String(el.dataset.mode === prefs.renderMode));
    });

    const toggleBtn = shadow.querySelector('.sg-power');
    if (toggleBtn) {
      toggleBtn.textContent = prefs.enabled ? 'On' : 'Off';
      toggleBtn.setAttribute('aria-pressed', String(prefs.enabled));
    }
    const pauseBtn = shadow.querySelector('.sg-pause');
    if (pauseBtn) {
      pauseBtn.textContent = prefs.paused ? 'Play' : 'Pause';
      pauseBtn.disabled = !prefs.enabled;
    }

    const setRange = (sel, val, suffix) => {
      const input = shadow.querySelector(sel);
      const label = shadow.querySelector(`${sel}-val`);
      if (input) {
        input.value = String(val);
        input.disabled = !prefs.enabled;
      }
      if (label) label.textContent = `${val}${suffix}`;
    };
    setRange('.sg-intensity', prefs.intensity, '%');
    setRange('.sg-speed', prefs.speed, '%');
    setRange('.sg-blur', prefs.blur, 'px');

    const recolorBox = shadow.querySelector('.sg-recolor');
    if (recolorBox) {
      recolorBox.checked = prefs.recolor;
      recolorBox.disabled = !prefs.enabled;
    }
  }

  function togglePanel(force) {
    if (!shadow) return;
    panelOpen = typeof force === 'boolean' ? force : !panelOpen;
    const pop = shadow.querySelector('.sg-pop');
    const btn = shadow.querySelector('.sg-trigger');
    if (pop) pop.hidden = !panelOpen;
    if (btn) btn.setAttribute('aria-expanded', String(panelOpen));
    if (panelOpen) positionTrigger();
  }

  function buildControls() {
    hostEl = document.createElement('div');
    hostEl.id = 'sg-space-controls';
    document.body.appendChild(hostEl);
    shadow = hostEl.attachShadow({ mode: 'open' });

    const swatchHtml = PRESET_IDS.map((id) => {
      const p = PRESETS[id];
      return `<button type="button" class="sg-swatch" data-preset="${id}" aria-pressed="false">
        <span class="sg-dot" style="background:linear-gradient(135deg, ${p.armA}, ${p.armB})"></span>
        <span>${p.name.split(' ')[0]}</span>
      </button>`;
    }).join('');

    shadow.innerHTML = `
      <style>
        :host {
          all: initial;
          position: fixed;
          inset: 0;
          width: 0;
          height: 0;
          z-index: 2147483000;
          pointer-events: none;
          font-family: system-ui, -apple-system, "Segoe UI", sans-serif;
          color: var(--sg-fg, #eef1ff);
        }
        * { box-sizing: border-box; }
        button, input { font: inherit; color: inherit; }
        button { cursor: pointer; }
        button:disabled, input:disabled { opacity: 0.45; cursor: default; }
        [hidden] { display: none !important; }
        .sg-trigger {
          position: fixed;
          top: 7px;
          right: 16px;
          pointer-events: auto;
          -webkit-app-region: no-drag;
          display: inline-flex;
          align-items: center;
          gap: 6px;
          height: 24px;
          padding: 0 9px;
          border-radius: 6px;
          border: 1px solid color-mix(in srgb, var(--sg-border, #2d3363) 55%, transparent);
          background: color-mix(in srgb, var(--sg-panel, #0b0d20) 72%, transparent);
          backdrop-filter: blur(10px);
          font-size: 11px;
          font-weight: 500;
          transition: border-color 140ms ease, background 140ms ease;
        }
        .sg-trigger:hover, .sg-trigger[aria-expanded="true"] {
          border-color: var(--sg-accent, #a78bfa);
          background: color-mix(in srgb, var(--sg-card, #131632) 86%, transparent);
        }
        .sg-trigger[data-off="true"] { opacity: 0.6; }
        .sg-pop {
          position: fixed;
          width: 274px;
          pointer-events: auto;
          -webkit-app-region: no-drag;
          padding: 12px;
          border-radius: 12px;
          border: 1px solid color-mix(in srgb, var(--sg-border, #2d3363) 75%, transparent);
          background: color-mix(in srgb, var(--sg-panel, #0b0d20) 90%, transparent);
          backdrop-filter: blur(18px);
          box-shadow: 0 16px 42px rgba(0, 0, 0, 0.55);
          display: flex;
          flex-direction: column;
          gap: 11px;
          font-size: 12px;
        }
        .sg-head {
          display: flex;
          align-items: center;
          justify-content: space-between;
          gap: 8px;
        }
        .sg-title { font-weight: 600; font-size: 12.5px; letter-spacing: 0.01em; }
        .sg-actions { display: flex; gap: 5px; }
        .sg-pill {
          height: 22px;
          padding: 0 8px;
          border-radius: 6px;
          border: 1px solid color-mix(in srgb, var(--sg-border, #2d3363) 70%, transparent);
          background: var(--sg-card, #131632);
          font-size: 11px;
        }
        .sg-pill[aria-pressed="true"] {
          border-color: var(--sg-accent, #a78bfa);
          background: color-mix(in srgb, var(--sg-accent, #a78bfa) 22%, var(--sg-card, #131632));
        }
        .sg-label {
          font-size: 10.5px;
          text-transform: uppercase;
          letter-spacing: 0.06em;
          color: var(--sg-muted, #9da7cc);
          margin-bottom: 5px;
        }
        .sg-swatches, .sg-seg {
          display: grid;
          grid-template-columns: repeat(3, 1fr);
          gap: 6px;
        }
        .sg-seg { grid-template-columns: repeat(2, 1fr); }
        .sg-swatch, .sg-mode {
          display: flex;
          align-items: center;
          justify-content: center;
          gap: 5px;
          height: 28px;
          border-radius: 7px;
          border: 1px solid color-mix(in srgb, var(--sg-border, #2d3363) 65%, transparent);
          background: var(--sg-card, #131632);
          font-size: 11px;
        }
        .sg-swatch[aria-pressed="true"], .sg-mode[aria-pressed="true"] {
          border-color: var(--sg-accent, #a78bfa);
          box-shadow: 0 0 0 1px color-mix(in srgb, var(--sg-accent, #a78bfa) 40%, transparent);
        }
        .sg-dot { width: 9px; height: 9px; border-radius: 50%; flex: none; }
        .sg-row {
          display: flex;
          flex-direction: column;
          gap: 4px;
        }
        .sg-row-top {
          display: flex;
          justify-content: space-between;
          font-size: 11px;
          color: var(--sg-muted, #9da7cc);
        }
        input[type="range"] {
          width: 100%;
          accent-color: var(--sg-accent, #a78bfa);
          margin: 0;
        }
        .sg-check {
          display: flex;
          align-items: center;
          justify-content: space-between;
          font-size: 11.5px;
          cursor: pointer;
        }
        .sg-foot {
          font-size: 10px;
          color: var(--sg-muted, #9da7cc);
          border-top: 1px solid color-mix(in srgb, var(--sg-border, #2d3363) 45%, transparent);
          padding-top: 7px;
          display: flex;
          justify-content: space-between;
        }
      </style>
      <button type="button" class="sg-trigger" aria-expanded="false" title="SpaceGravity-X01 · Ctrl+Alt+G">
        <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" aria-hidden="true">
          <circle cx="12" cy="12" r="3"/>
          <ellipse cx="12" cy="12" rx="10" ry="4.5" transform="rotate(-24 12 12)"/>
        </svg>
        <span>Space</span>
      </button>
      <div class="sg-pop" hidden role="dialog" aria-label="SpaceGravity-X01 Settings">
        <div class="sg-head">
          <span class="sg-title">SpaceGravity-X01</span>
          <div class="sg-actions">
            <button type="button" class="sg-pill sg-pause">Pause</button>
            <button type="button" class="sg-pill sg-power" aria-pressed="true">On</button>
          </div>
        </div>
        <div>
          <div class="sg-label">Preset Galaksi</div>
          <div class="sg-swatches">${swatchHtml}</div>
        </div>
        <div>
          <div class="sg-label">Mode Render</div>
          <div class="sg-seg">
            <button type="button" class="sg-mode" data-mode="smooth" aria-pressed="true">Smooth</button>
            <button type="button" class="sg-mode" data-mode="ascii" aria-pressed="false">ASCII</button>
          </div>
        </div>
        <div class="sg-row">
          <div class="sg-row-top"><span>Intensitas</span><span class="sg-intensity-val">85%</span></div>
          <input type="range" class="sg-intensity" min="20" max="100" step="5" value="85">
        </div>
        <div class="sg-row">
          <div class="sg-row-top"><span>Kecepatan Rotasi</span><span class="sg-speed-val">100%</span></div>
          <input type="range" class="sg-speed" min="25" max="200" step="5" value="100">
        </div>
        <div class="sg-row">
          <div class="sg-row-top"><span>Glass Blur</span><span class="sg-blur-val">12px</span></div>
          <input type="range" class="sg-blur" min="0" max="24" step="1" value="12">
        </div>
        <label class="sg-check">
          <span>Tema UI & Glassmorphism</span>
          <input type="checkbox" class="sg-recolor" checked>
        </label>
        <div class="sg-foot">
          <span>100% Local · Offline</span>
          <span>Ctrl+Alt+G</span>
        </div>
      </div>
    `;

    shadow.querySelector('.sg-trigger').addEventListener('click', () => togglePanel());
    shadow.querySelector('.sg-power').addEventListener('click', () => {
      prefs.enabled = !prefs.enabled;
      savePrefs();
      applyTheme();
    });
    shadow.querySelector('.sg-pause').addEventListener('click', () => {
      prefs.paused = !prefs.paused;
      savePrefs();
      applyTheme();
    });
    shadow.querySelectorAll('[data-preset]').forEach((b) => {
      b.addEventListener('click', () => {
        prefs.preset = b.dataset.preset;
        prefs.enabled = true;
        savePrefs();
        applyTheme();
      });
    });
    shadow.querySelectorAll('[data-mode]').forEach((b) => {
      b.addEventListener('click', () => {
        prefs.renderMode = b.dataset.mode;
        savePrefs();
        applyTheme();
      });
    });
    shadow.querySelector('.sg-intensity').addEventListener('input', (e) => {
      prefs.intensity = Number(e.target.value) || 85;
      savePrefs();
      syncControlValues();
      renderFrame(0);
    });
    shadow.querySelector('.sg-speed').addEventListener('input', (e) => {
      prefs.speed = Number(e.target.value) || 100;
      savePrefs();
      syncControlValues();
    });
    shadow.querySelector('.sg-blur').addEventListener('input', (e) => {
      prefs.blur = Number(e.target.value) || 0;
      savePrefs();
      applyTheme();
    });
    shadow.querySelector('.sg-recolor').addEventListener('change', (e) => {
      prefs.recolor = Boolean(e.target.checked);
      savePrefs();
      applyTheme();
    });

    listen(document, 'pointerdown', (e) => {
      if (!panelOpen) return;
      const path = typeof e.composedPath === 'function' ? e.composedPath() : [];
      if (!path.includes(hostEl)) togglePanel(false);
    });
  }

  function dispose() {
    alive = false;
    cancelAnimationFrame(rafId);
    rafId = 0;
    clearTimeout(layoutTimer);
    resizeObserver?.disconnect();
    mutationObserver?.disconnect();
    cleanups.forEach((fn) => {
      try {
        fn();
      } catch {}
    });
    clearTopBarTags();
    delete document.documentElement.dataset.sgTheme;
    delete document.body.dataset.sgTheme;
    canvas?.remove();
    styleEl?.remove();
    hostEl?.remove();
    if (originalChrome && windowAPI && typeof windowAPI.setTitleBarOverlay === 'function') {
      try {
        windowAPI.setTitleBarOverlay(originalChrome)?.catch?.(() => {});
      } catch {}
    }
    window.__sgSpaceInstalled = false;
  }

  function start() {
    if (!document.body || !document.head) return;
    sampleOriginalChrome();

    styleEl = document.createElement('style');
    styleEl.id = 'sg-space-style';
    document.head.appendChild(styleEl);

    canvas = document.createElement('canvas');
    canvas.id = 'sg-space-canvas';
    canvas.setAttribute('aria-hidden', 'true');
    Object.assign(canvas.style, {
      position: 'fixed',
      inset: '0',
      width: '100%',
      height: '100%',
      zIndex: '-1',
      pointerEvents: 'none',
      contain: 'strict',
    });
    document.body.prepend(canvas);
    ctx = canvas.getContext('2d', { alpha: false });

    buildControls();
    resizeCanvas();
    applyTheme();

    if (typeof ResizeObserver === 'function') {
      resizeObserver = new ResizeObserver(() => {
        resizeCanvas();
        syncLayout();
        renderFrame(0);
      });
      resizeObserver.observe(document.body);
    }

    if (typeof MutationObserver === 'function') {
      mutationObserver = new MutationObserver(() => {
        if (!layoutTimer) {
          layoutTimer = setTimeout(() => {
            layoutTimer = 0;
            if (alive) syncLayout();
          }, 300);
        }
      });
      mutationObserver.observe(document.getElementById('root') || document.body, {
        childList: true,
        subtree: true,
      });
    }

    listen(window, 'resize', () => {
      resizeCanvas();
      syncLayout();
      renderFrame(0);
    });
    listen(window, 'focus', () => {
      focused = true;
    });
    listen(window, 'blur', () => {
      focused = false;
    });
    listen(document, 'visibilitychange', () => {
      if (!document.hidden) renderFrame(0);
      scheduleLoop();
    });
    listen(window, 'keydown', (e) => {
      if (e.key === 'Escape' && panelOpen) {
        togglePanel(false);
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.altKey && e.code === 'KeyG') {
        e.preventDefault();
        if (e.shiftKey) {
          prefs.enabled = !prefs.enabled;
          savePrefs();
          applyTheme();
        } else {
          togglePanel();
        }
      }
    });
    listen(window, 'pagehide', (e) => {
      if (!e?.persisted) dispose();
    });

    window.__sgSpaceDispose = dispose;
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }
})();
