/* SpaceGravity-X01 — Antigravity IDE (VS Code / Code-OSS) Glassmorphism & Shadow DOM Controls
 * 100% Local, Pure DOM API (Trusted Types CSP compliant), Zero Network Calls.
 */
(() => {
  'use strict';

  if (typeof window === 'undefined' || window.self !== window.top) return;
  if (window.__sgSpaceIdeInstalled) return;
  if (typeof __sgSpaceEngine === 'undefined') return;
  window.__sgSpaceIdeInstalled = true;

  const PREFS_KEY = 'spaceGravityIdePrefs.v1';
  const PRESETS = __sgSpaceEngine.PRESETS;
  const PRESET_IDS = Object.keys(PRESETS);
  const reducedMotion = typeof matchMedia === 'function' ? matchMedia('(prefers-reduced-motion: reduce)') : { matches: false };

  const DEFAULT_PREFS = {
    enabled: true,
    preset: 'andromeda',
    renderMode: 'smooth',
    intensity: 80,
    speed: 100,
    blur: 12,
    editorOpacity: 64,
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
      editorOpacity: Number.isFinite(p.editorOpacity)
        ? Math.min(92, Math.max(25, Math.round(p.editorOpacity)))
        : DEFAULT_PREFS.editorOpacity,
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
  let rafId = 0;
  let lastNow = 0;
  let simTime = 0;
  let width = 0;
  let height = 0;
  let resizeObserver = null;
  const cleanups = [];

  function el(tag, attrs = {}, text = '') {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v !== undefined && v !== null) node.setAttribute(k, String(v));
    }
    if (text) node.textContent = text;
    return node;
  }

  function svgIcon() {
    const ns = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(ns, 'svg');
    svg.setAttribute('width', '13');
    svg.setAttribute('height', '13');
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '1.8');
    svg.setAttribute('aria-hidden', 'true');
    const c = document.createElementNS(ns, 'circle');
    c.setAttribute('cx', '12');
    c.setAttribute('cy', '12');
    c.setAttribute('r', '3');
    const e = document.createElementNS(ns, 'ellipse');
    e.setAttribute('cx', '12');
    e.setAttribute('cy', '12');
    e.setAttribute('rx', '10');
    e.setAttribute('ry', '4.5');
    e.setAttribute('transform', 'rotate(-24 12 12)');
    svg.append(c, e);
    return svg;
  }

  function listen(target, evt, fn, opts) {
    if (!target || typeof target.addEventListener !== 'function') return;
    target.addEventListener(evt, fn, opts);
    cleanups.push(() => target.removeEventListener(evt, fn, opts));
  }

  function currentPreset() {
    return PRESETS[prefs.preset] || PRESETS.andromeda;
  }

  function buildIdeCss(t) {
    if (!prefs.enabled) return '';
    const blurPx = `${prefs.blur}px`;
    const menuBlurPx = `${Math.min(26, prefs.blur + 4)}px`;
    const edOp = `${prefs.editorOpacity}%`;
    const sideOp = `${Math.max(30, prefs.editorOpacity - 14)}%`;
    const barOp = `${Math.max(36, prefs.editorOpacity - 10)}%`;

    const glassRules = `
      html[data-sg-ide-theme] {
        background: ${t.skyTop} !important;
        background-color: ${t.skyTop} !important;
      }
      body[data-sg-ide-theme] {
        background: transparent !important;
        background-color: transparent !important;
      }
      body[data-sg-ide-theme] .monaco-workbench {
        background: transparent !important;
        background-color: transparent !important;
      }
      body[data-sg-ide-theme] .monaco-workbench .part.editor,
      body[data-sg-ide-theme] .monaco-workbench .part.editor > .content,
      body[data-sg-ide-theme] .monaco-workbench .part.editor > .content .editor-group-container,
      body[data-sg-ide-theme] .monaco-workbench .part.editor > .content .editor-group-container > .editor-container {
        background: transparent !important;
        background-color: transparent !important;
      }
      body[data-sg-ide-theme] .monaco-workbench .part.editor > .content .editor-group-container.empty {
        background: color-mix(in srgb, ${t.chrome} 32%, transparent) !important;
      }
      body[data-sg-ide-theme] .monaco-editor,
      body[data-sg-ide-theme] .monaco-editor-background,
      body[data-sg-ide-theme] .monaco-editor .margin,
      body[data-sg-ide-theme] .monaco-editor .inputarea.ime-input {
        background-color: color-mix(in srgb, ${t.chrome} ${edOp}, transparent) !important;
      }
      body[data-sg-ide-theme] .monaco-workbench .part.editor > .content .editor-group-container > .title,
      body[data-sg-ide-theme] .monaco-workbench .part.editor > .content .editor-group-container > .title .tabs-container {
        background-color: color-mix(in srgb, ${t.panel} ${barOp}, transparent) !important;
        backdrop-filter: blur(${blurPx}) !important;
        -webkit-backdrop-filter: blur(${blurPx}) !important;
      }
      body[data-sg-ide-theme] .monaco-workbench .part.sidebar,
      body[data-sg-ide-theme] .monaco-workbench .part.auxiliarybar {
        background-color: color-mix(in srgb, ${t.chrome} ${sideOp}, transparent) !important;
        backdrop-filter: blur(${blurPx}) !important;
        -webkit-backdrop-filter: blur(${blurPx}) !important;
      }
      body[data-sg-ide-theme] .monaco-workbench .part.sidebar .composite.title,
      body[data-sg-ide-theme] .monaco-workbench .part.sidebar .pane-body,
      body[data-sg-ide-theme] .monaco-workbench .part.sidebar .monaco-list-rows,
      body[data-sg-ide-theme] .monaco-workbench .part.auxiliarybar .pane-body,
      body[data-sg-ide-theme] .monaco-workbench .part.auxiliarybar .monaco-list-rows {
        background: transparent !important;
        background-color: transparent !important;
      }
      body[data-sg-ide-theme] .monaco-workbench .part.activitybar {
        background-color: color-mix(in srgb, ${t.chrome} ${barOp}, transparent) !important;
        backdrop-filter: blur(${blurPx}) !important;
        -webkit-backdrop-filter: blur(${blurPx}) !important;
      }
      body[data-sg-ide-theme] .monaco-workbench .part.titlebar {
        background-color: color-mix(in srgb, ${t.chrome} ${barOp}, transparent) !important;
        backdrop-filter: blur(${blurPx}) !important;
        -webkit-backdrop-filter: blur(${blurPx}) !important;
      }
      body[data-sg-ide-theme] .monaco-workbench .part.panel {
        background-color: color-mix(in srgb, ${t.panel} ${edOp}, transparent) !important;
        backdrop-filter: blur(${blurPx}) !important;
        -webkit-backdrop-filter: blur(${blurPx}) !important;
      }
      body[data-sg-ide-theme] .monaco-workbench .part.panel .composite.title,
      body[data-sg-ide-theme] .monaco-workbench .part.panel .terminal-outer-container,
      body[data-sg-ide-theme] .monaco-workbench .part.panel .xterm-viewport {
        background: transparent !important;
        background-color: transparent !important;
      }
      body[data-sg-ide-theme] .monaco-workbench .part.statusbar {
        background-color: color-mix(in srgb, ${t.panel} 72%, transparent) !important;
        backdrop-filter: blur(${blurPx}) !important;
        -webkit-backdrop-filter: blur(${blurPx}) !important;
      }
      body[data-sg-ide-theme] .quick-input-widget,
      body[data-sg-ide-theme] .monaco-menu,
      body[data-sg-ide-theme] .monaco-hover,
      body[data-sg-ide-theme] .suggest-widget,
      body[data-sg-ide-theme] .notifications-toasts .notification-toast {
        background-color: color-mix(in srgb, ${t.panel} 88%, transparent) !important;
        backdrop-filter: blur(${menuBlurPx}) !important;
        -webkit-backdrop-filter: blur(${menuBlurPx}) !important;
        border-color: color-mix(in srgb, ${t.border} 65%, transparent) !important;
      }
    `;

    if (!prefs.recolor) return glassRules;

    return `
      body[data-sg-ide-theme] .monaco-workbench {
        --vscode-focusBorder: ${t.accent} !important;
        --vscode-sideBar-border: color-mix(in srgb, ${t.border} 45%, transparent) !important;
        --vscode-panel-border: color-mix(in srgb, ${t.border} 45%, transparent) !important;
        --vscode-titleBar-border: color-mix(in srgb, ${t.border} 35%, transparent) !important;
        --vscode-tab-activeBorderTop: ${t.accent} !important;
        --vscode-activityBar-activeBorder: ${t.accent} !important;
        --vscode-statusBar-foreground: ${t.fg} !important;
        --vscode-list-activeSelectionBackground: color-mix(in srgb, ${t.accent} 24%, ${t.panel}) !important;
        --vscode-list-hoverBackground: color-mix(in srgb, ${t.fg} 8%, transparent) !important;
      }
      ${glassRules}
    `;
  }

  function applyTheme() {
    const t = currentPreset();
    if (prefs.enabled) {
      document.documentElement.dataset.sgIdeTheme = t.id;
      document.body.dataset.sgIdeTheme = t.id;
    } else {
      delete document.documentElement.dataset.sgIdeTheme;
      delete document.body.dataset.sgIdeTheme;
    }

    if (styleEl) styleEl.textContent = buildIdeCss(t);
    if (canvas) canvas.hidden = !prefs.enabled;

    if (hostEl) {
      hostEl.style.setProperty('--sg-panel', t.panel);
      hostEl.style.setProperty('--sg-card', t.card);
      hostEl.style.setProperty('--sg-fg', t.fg);
      hostEl.style.setProperty('--sg-muted', t.muted);
      hostEl.style.setProperty('--sg-border', t.border);
      hostEl.style.setProperty('--sg-accent', t.accent);
    }

    syncControlValues();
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
      calmBox: null,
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
    const targetGap = focused ? 33 : 100;
    const elapsed = now - lastNow;
    if (elapsed >= targetGap) {
      const dt = Math.min(elapsed / 1000, 0.12) * (prefs.speed / 100);
      lastNow = now;
      simTime += dt;
      renderFrame(dt);
    }
    rafId = requestAnimationFrame(tick);
  }

  let uiRefs = {};

  function syncControlValues() {
    if (!uiRefs.trigger) return;
    uiRefs.trigger.setAttribute('data-off', String(!prefs.enabled));

    for (const [id, btn] of Object.entries(uiRefs.presetBtns)) {
      btn.setAttribute('aria-pressed', String(id === prefs.preset));
    }
    for (const [mode, btn] of Object.entries(uiRefs.modeBtns)) {
      btn.setAttribute('aria-pressed', String(mode === prefs.renderMode));
    }

    uiRefs.powerBtn.textContent = prefs.enabled ? 'On' : 'Off';
    uiRefs.powerBtn.setAttribute('aria-pressed', String(prefs.enabled));
    uiRefs.pauseBtn.textContent = prefs.paused ? 'Play' : 'Pause';
    uiRefs.pauseBtn.disabled = !prefs.enabled;

    const setSlider = (ref, val, suffix) => {
      ref.input.value = String(val);
      ref.input.disabled = !prefs.enabled;
      ref.val.textContent = `${val}${suffix}`;
    };
    setSlider(uiRefs.intensity, prefs.intensity, '%');
    setSlider(uiRefs.speed, prefs.speed, '%');
    setSlider(uiRefs.blur, prefs.blur, 'px');
    setSlider(uiRefs.editorOpacity, prefs.editorOpacity, '%');

    uiRefs.recolor.checked = prefs.recolor;
    uiRefs.recolor.disabled = !prefs.enabled;
  }

  function togglePanel(force) {
    if (!uiRefs.pop) return;
    panelOpen = typeof force === 'boolean' ? force : !panelOpen;
    uiRefs.pop.hidden = !panelOpen;
    uiRefs.trigger.setAttribute('aria-expanded', String(panelOpen));
  }

  function makeSliderRow(title, min, max, step, initial, onInput) {
    const row = el('div', { class: 'sg-row' });
    const top = el('div', { class: 'sg-row-top' });
    const lbl = el('span', {}, title);
    const val = el('span', {}, String(initial));
    top.append(lbl, val);
    const input = el('input', { type: 'range', min, max, step, value: initial });
    input.addEventListener('input', (e) => onInput(Number(e.target.value)));
    row.append(top, input);
    return { row, input, val };
  }

  function buildControls() {
    hostEl = el('div', { id: 'sg-space-controls' });
    document.body.appendChild(hostEl);
    shadow = hostEl.attachShadow({ mode: 'open' });

    const css = el('style');
    css.textContent = `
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
        bottom: 28px;
        right: 14px;
        pointer-events: auto;
        display: inline-flex;
        align-items: center;
        gap: 6px;
        height: 25px;
        padding: 0 9px;
        border-radius: 7px;
        border: 1px solid color-mix(in srgb, var(--sg-border, #2d3363) 65%, transparent);
        background: color-mix(in srgb, var(--sg-panel, #0b0d20) 78%, transparent);
        backdrop-filter: blur(12px);
        font-size: 11px;
        font-weight: 500;
        box-shadow: 0 4px 16px rgba(0, 0, 0, 0.35);
        transition: border-color 140ms ease, background 140ms ease;
      }
      .sg-trigger:hover, .sg-trigger[aria-expanded="true"] {
        border-color: var(--sg-accent, #a78bfa);
        background: color-mix(in srgb, var(--sg-card, #131632) 90%, transparent);
      }
      .sg-trigger[data-off="true"] { opacity: 0.55; }
      .sg-pop {
        position: fixed;
        bottom: 60px;
        right: 14px;
        width: 276px;
        pointer-events: auto;
        padding: 12px;
        border-radius: 12px;
        border: 1px solid color-mix(in srgb, var(--sg-border, #2d3363) 75%, transparent);
        background: color-mix(in srgb, var(--sg-panel, #0b0d20) 92%, transparent);
        backdrop-filter: blur(18px);
        box-shadow: 0 16px 42px rgba(0, 0, 0, 0.6);
        display: flex;
        flex-direction: column;
        gap: 10px;
        font-size: 12px;
      }
      .sg-head { display: flex; align-items: center; justify-content: space-between; gap: 8px; }
      .sg-title { font-weight: 600; font-size: 12.5px; }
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
      .sg-swatches { display: grid; grid-template-columns: repeat(3, 1fr); gap: 6px; }
      .sg-seg { display: grid; grid-template-columns: repeat(2, 1fr); gap: 6px; }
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
      .sg-row { display: flex; flex-direction: column; gap: 4px; }
      .sg-row-top { display: flex; justify-content: space-between; font-size: 11px; color: var(--sg-muted, #9da7cc); }
      input[type="range"] { width: 100%; accent-color: var(--sg-accent, #a78bfa); margin: 0; }
      .sg-check { display: flex; align-items: center; justify-content: space-between; font-size: 11.5px; cursor: pointer; }
      .sg-foot {
        font-size: 10px;
        color: var(--sg-muted, #9da7cc);
        border-top: 1px solid color-mix(in srgb, var(--sg-border, #2d3363) 45%, transparent);
        padding-top: 7px;
        display: flex;
        justify-content: space-between;
      }
    `;

    const trigger = el('button', {
      type: 'button',
      class: 'sg-trigger',
      'aria-expanded': 'false',
      title: 'SpaceGravity-X01 IDE · Ctrl+Alt+G',
    });
    trigger.append(svgIcon(), el('span', {}, 'Space'));
    trigger.addEventListener('click', () => togglePanel());

    const pop = el('div', { class: 'sg-pop', role: 'dialog', 'aria-label': 'SpaceGravity-X01 IDE Settings' });
    pop.hidden = true;

    const head = el('div', { class: 'sg-head' });
    const title = el('span', { class: 'sg-title' }, 'SpaceGravity-X01 IDE');
    const actions = el('div', { class: 'sg-actions' });
    const pauseBtn = el('button', { type: 'button', class: 'sg-pill' }, 'Pause');
    const powerBtn = el('button', { type: 'button', class: 'sg-pill', 'aria-pressed': 'true' }, 'On');
    pauseBtn.addEventListener('click', () => {
      prefs.paused = !prefs.paused;
      savePrefs();
      applyTheme();
    });
    powerBtn.addEventListener('click', () => {
      prefs.enabled = !prefs.enabled;
      savePrefs();
      applyTheme();
    });
    actions.append(pauseBtn, powerBtn);
    head.append(title, actions);

    // Presets
    const presetWrap = el('div');
    presetWrap.append(el('div', { class: 'sg-label' }, 'Preset Galaksi'));
    const swatches = el('div', { class: 'sg-swatches' });
    const presetBtns = {};
    for (const id of PRESET_IDS) {
      const p = PRESETS[id];
      const b = el('button', { type: 'button', class: 'sg-swatch', 'aria-pressed': 'false' });
      const dot = el('span', { class: 'sg-dot' });
      dot.style.background = `linear-gradient(135deg, ${p.armA}, ${p.armB})`;
      b.append(dot, el('span', {}, p.name.split(' ')[0]));
      b.addEventListener('click', () => {
        prefs.preset = id;
        prefs.enabled = true;
        savePrefs();
        applyTheme();
      });
      presetBtns[id] = b;
      swatches.append(b);
    }
    presetWrap.append(swatches);

    // Render mode
    const modeWrap = el('div');
    modeWrap.append(el('div', { class: 'sg-label' }, 'Mode Render'));
    const seg = el('div', { class: 'sg-seg' });
    const modeBtns = {};
    for (const [m, lbl] of [['smooth', 'Smooth'], ['ascii', 'ASCII']]) {
      const b = el('button', { type: 'button', class: 'sg-mode', 'aria-pressed': 'false' }, lbl);
      b.addEventListener('click', () => {
        prefs.renderMode = m;
        savePrefs();
        applyTheme();
      });
      modeBtns[m] = b;
      seg.append(b);
    }
    modeWrap.append(seg);

    // Sliders
    const intensity = makeSliderRow('Intensitas Galaksi', 20, 100, 5, prefs.intensity, (v) => {
      prefs.intensity = v;
      savePrefs();
      syncControlValues();
      renderFrame(0);
    });
    const speed = makeSliderRow('Kecepatan Rotasi', 25, 200, 5, prefs.speed, (v) => {
      prefs.speed = v;
      savePrefs();
      syncControlValues();
    });
    const editorOpacity = makeSliderRow('Tint Editor (Keterbacaan)', 25, 92, 1, prefs.editorOpacity, (v) => {
      prefs.editorOpacity = v;
      savePrefs();
      applyTheme();
    });
    const blur = makeSliderRow('Glass Blur', 0, 24, 1, prefs.blur, (v) => {
      prefs.blur = v;
      savePrefs();
      applyTheme();
    });

    // Recolor checkbox
    const checkLbl = el('label', { class: 'sg-check' });
    const recolor = el('input', { type: 'checkbox' });
    recolor.checked = prefs.recolor;
    recolor.addEventListener('change', (e) => {
      prefs.recolor = Boolean(e.target.checked);
      savePrefs();
      applyTheme();
    });
    checkLbl.append(el('span', {}, 'Aksen & Tema UI Space'), recolor);

    const foot = el('div', { class: 'sg-foot' });
    foot.append(el('span', {}, '100% Local · Offline'), el('span', {}, 'Ctrl+Alt+G'));

    pop.append(head, presetWrap, modeWrap, intensity.row, speed.row, editorOpacity.row, blur.row, checkLbl, foot);
    shadow.append(css, trigger, pop);

    uiRefs = { trigger, pop, pauseBtn, powerBtn, presetBtns, modeBtns, intensity, speed, editorOpacity, blur, recolor };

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
    resizeObserver?.disconnect();
    cleanups.forEach((fn) => {
      try {
        fn();
      } catch {}
    });
    delete document.documentElement.dataset.sgIdeTheme;
    delete document.body.dataset.sgIdeTheme;
    canvas?.remove();
    styleEl?.remove();
    hostEl?.remove();
    window.__sgSpaceIdeInstalled = false;
  }

  function start() {
    if (!document.body || !document.head) return;

    styleEl = el('style', { id: 'sg-space-ide-style' });
    document.head.appendChild(styleEl);

    canvas = el('canvas', { id: 'sg-space-canvas', 'aria-hidden': 'true' });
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
        renderFrame(0);
      });
      resizeObserver.observe(document.body);
    }

    listen(window, 'resize', () => {
      resizeCanvas();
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

    window.__sgSpaceIdeDispose = dispose;
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', start, { once: true });
  } else {
    start();
  }
})();
