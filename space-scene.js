/* SpaceGravity-X01 — Procedural Galactic Canvas Engine (100% Local, Zero Dependencies)
 * Renders: Rotating Spiral Galaxy, Layered Cosmic Nebula, Twinkling Starfield & Shooting Stars.
 * Supports 'smooth' (high-DPI canvas) and 'ascii' (character-grid) modes.
 */
const __sgSpaceEngine = (() => {
  'use strict';

  const PRESETS = {
    andromeda: {
      id: 'andromeda',
      name: 'Andromeda Violet',
      skyTop: '#04050e',
      skyMid: '#09091c',
      skyBot: '#110b26',
      coreInner: '#fff7e6',
      coreMid: '#d9b8ff',
      coreOuter: '#6b3fa0',
      armA: '#a78bfa',
      armB: '#60a5fa',
      armC: '#f472b6',
      nebulaA: 'rgba(124, 58, 237, 0.24)',
      nebulaB: 'rgba(56, 189, 248, 0.16)',
      nebulaC: 'rgba(236, 72, 153, 0.15)',
      meteor: '#e0f2fe',
      meteorTail: '#a78bfa',
      // UI Theme tokens
      chrome: '#070816',
      panel: '#0b0d20',
      card: '#131632',
      fg: '#eef1ff',
      muted: '#9da7cc',
      border: '#2d3363',
      accent: '#a78bfa',
    },
    nebula: {
      id: 'nebula',
      name: 'Deep Nebula Cyan',
      skyTop: '#030811',
      skyMid: '#061221',
      skyBot: '#091b2e',
      coreInner: '#f0fdff',
      coreMid: '#7dd3fc',
      coreOuter: '#0e7490',
      armA: '#38bdf8',
      armB: '#2dd4bf',
      armC: '#818cf8',
      nebulaA: 'rgba(14, 165, 233, 0.22)',
      nebulaB: 'rgba(45, 212, 191, 0.17)',
      nebulaC: 'rgba(99, 102, 241, 0.16)',
      meteor: '#ecfeff',
      meteorTail: '#38bdf8',
      // UI Theme tokens
      chrome: '#050c17',
      panel: '#081323',
      card: '#0f2036',
      fg: '#eaf8ff',
      muted: '#8eb6cf',
      border: '#1e4363',
      accent: '#38bdf8',
    },
    horizon: {
      id: 'horizon',
      name: 'Cosmic Dusk',
      skyTop: '#09050f',
      skyMid: '#13091c',
      skyBot: '#1f0d24',
      coreInner: '#fff5e0',
      coreMid: '#fdba74',
      coreOuter: '#9d174d',
      armA: '#fb923c',
      armB: '#e879f9',
      armC: '#818cf8',
      nebulaA: 'rgba(219, 39, 119, 0.21)',
      nebulaB: 'rgba(249, 115, 22, 0.15)',
      nebulaC: 'rgba(124, 58, 237, 0.18)',
      meteor: '#fef3c7',
      meteorTail: '#fb7185',
      // UI Theme tokens
      chrome: '#0e0716',
      panel: '#150b21',
      card: '#221333',
      fg: '#fdf2f8',
      muted: '#c8a6be',
      border: '#4e2a54',
      accent: '#f472b6',
    },
  };

  // Deterministic PRNG (Mulberry32) so starfields & galaxy arms look rich and consistent
  function mulberry32(seed) {
    let a = seed >>> 0;
    return function () {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  // Pre-generate background starfield
  const BG_STARS = (() => {
    const rnd = mulberry32(0x5a73c9);
    const list = [];
    const tints = ['#ffffff', '#dbeafe', '#e9d5ff', '#fef3c7', '#bae6fd'];
    for (let i = 0; i < 190; i++) {
      list.push({
        x: rnd(),
        y: rnd(),
        r: 0.45 + Math.pow(rnd(), 2.4) * 1.85,
        alpha: 0.28 + rnd() * 0.65,
        phase: rnd() * Math.PI * 2,
        twinkleSpeed: 0.7 + rnd() * 2.1,
        tint: tints[Math.floor(rnd() * tints.length)],
        drift: 0.0008 + rnd() * 0.0022,
      });
    }
    return list;
  })();

  // Pre-generate logarithmic spiral galaxy stars & dust knots (3 arms)
  const GALAXY_PARTICLES = (() => {
    const rnd = mulberry32(0x9e3779b9);
    const arms = 3;
    const list = [];
    const total = 440;
    for (let i = 0; i < total; i++) {
      const arm = i % arms;
      // Bias slightly toward inner/mid radii for realistic luminosity falloff
      const dist = Math.pow(rnd(), 0.78); // 0..1
      const spiralTwist = dist * 3.85;
      const spread = (rnd() - 0.5) * (0.42 + dist * 0.62);
      const baseAngle = (arm * Math.PI * 2) / arms + spiralTwist + spread;
      const isKnot = rnd() < 0.16;
      const colorSlot = rnd() < 0.45 ? 0 : rnd() < 0.78 ? 1 : 2;
      list.push({
        dist,
        angle: baseAngle,
        // Subtle differential angular speed: inner orbits slightly faster
        omega: 0.085 + (1 - dist) * 0.075,
        size: isKnot ? 3.2 + rnd() * 5.2 : 0.7 + Math.pow(rnd(), 1.9) * 2.0,
        alpha: isKnot ? 0.09 + rnd() * 0.12 : 0.28 + (1 - dist * 0.55) * 0.65,
        isKnot,
        colorSlot,
        twinkle: rnd() * Math.PI * 2,
      });
    }
    return list;
  })();

  // Shooting stars (meteors) state — lightweight pool
  const meteors = [];
  let nextMeteorAt = 1.4;

  function spawnMeteor(w, h, time) {
    const fromTop = Math.random() < 0.68;
    const sx = fromTop ? w * (0.15 + Math.random() * 0.8) : w * (0.75 + Math.random() * 0.25);
    const sy = fromTop ? -20 : h * (0.05 + Math.random() * 0.4);
    const angle = Math.PI * (0.68 + Math.random() * 0.18); // diagonal down-left
    const speed = 520 + Math.random() * 440;
    const length = 95 + Math.random() * 115;
    const life = 0.65 + Math.random() * 0.65;
    meteors.push({
      x: sx,
      y: sy,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed,
      length,
      born: time,
      life,
      width: 1.2 + Math.random() * 1.1,
    });
  }

  // Offscreen cached soft glow sprites per preset so 440+ particles draw in <1ms
  const spriteCache = new Map();
  function getGlowSprite(color, size) {
    const key = `${color}|${size}`;
    let c = spriteCache.get(key);
    if (c) return c;
    c = document.createElement('canvas');
    c.width = size;
    c.height = size;
    const g = c.getContext('2d');
    const half = size / 2;
    const grad = g.createRadialGradient(half, half, 0, half, half, half);
    grad.addColorStop(0, color);
    grad.addColorStop(0.35, color);
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, size, size);
    spriteCache.set(key, c);
    return c;
  }

  // Offscreen nebula cloud sprites (cached per preset)
  const nebulaCache = new Map();
  function getNebulaSprites(preset) {
    let cached = nebulaCache.get(preset.id);
    if (cached) return cached;
    const makeCloud = (rgba) => {
      const c = document.createElement('canvas');
      c.width = 256;
      c.height = 256;
      const g = c.getContext('2d');
      const grad = g.createRadialGradient(128, 128, 4, 128, 128, 128);
      grad.addColorStop(0, rgba);
      grad.addColorStop(0.45, rgba.replace(/[\d.]+\)$/, '0.07)'));
      grad.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = grad;
      g.fillRect(0, 0, 256, 256);
      return c;
    };
    cached = [makeCloud(preset.nebulaA), makeCloud(preset.nebulaB), makeCloud(preset.nebulaC)];
    nebulaCache.set(preset.id, cached);
    return cached;
  }

  function updateMeteors(w, h, time, dt) {
    if (time >= nextMeteorAt && meteors.length < 2) {
      spawnMeteor(w, h, time);
      nextMeteorAt = time + 2.4 + Math.random() * 4.2;
    }
    for (let i = meteors.length - 1; i >= 0; i--) {
      const m = meteors[i];
      const age = time - m.born;
      if (age >= m.life || age < 0) {
        meteors.splice(i, 1);
        continue;
      }
      m.x += m.vx * dt;
      m.y += m.vy * dt;
    }
  }

  function drawSmooth(ctx, w, h, preset, time, dt, intensity, calmBox) {
    // 1. Deep space backdrop gradient
    const sky = ctx.createLinearGradient(0, 0, w * 0.35, h);
    sky.addColorStop(0, preset.skyTop);
    sky.addColorStop(0.55, preset.skyMid);
    sky.addColorStop(1, preset.skyBot);
    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, w, h);

    // 2. Layered breathing cosmic nebulae (screen blend)
    const clouds = getNebulaSprites(preset);
    ctx.save();
    ctx.globalCompositeOperation = 'screen';
    const baseR = Math.max(w, h);
    const nebulaSpecs = [
      { img: clouds[0], x: 0.24 + Math.sin(time * 0.08) * 0.04, y: 0.28 + Math.cos(time * 0.07) * 0.03, rx: baseR * 0.56, ry: baseR * 0.38, a: 0.85 },
      { img: clouds[1], x: 0.74 + Math.cos(time * 0.06) * 0.05, y: 0.66 + Math.sin(time * 0.09) * 0.04, rx: baseR * 0.52, ry: baseR * 0.42, a: 0.8 },
      { img: clouds[2], x: 0.56 + Math.sin(time * 0.05 + 1.4) * 0.04, y: 0.36 + Math.cos(time * 0.06 + 0.7) * 0.04, rx: baseR * 0.44, ry: baseR * 0.32, a: 0.75 },
      { img: clouds[0], x: 0.15 + Math.cos(time * 0.04) * 0.03, y: 0.82 + Math.sin(time * 0.05) * 0.03, rx: baseR * 0.38, ry: baseR * 0.3, a: 0.6 },
    ];
    for (const n of nebulaSpecs) {
      ctx.globalAlpha = n.a * intensity;
      ctx.drawImage(n.img, n.x * w - n.rx, n.y * h - n.ry, n.rx * 2, n.ry * 2);
    }
    ctx.restore();

    // 3. Multi-depth twinkling starfield
    ctx.save();
    for (let i = 0; i < BG_STARS.length; i++) {
      const s = BG_STARS[i];
      const sx = ((s.x + time * s.drift * 0.02) % 1) * w;
      const sy = s.y * h;
      const twinkle = 0.58 + 0.42 * Math.sin(time * s.twinkleSpeed + s.phase);
      ctx.globalAlpha = s.alpha * twinkle * intensity;
      ctx.fillStyle = s.tint;
      ctx.beginPath();
      ctx.arc(sx, sy, s.r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.restore();

    // 4. Rotating tilted spiral galaxy
    const gx = w * 0.58;
    const gy = h * 0.44;
    const maxRadius = Math.min(w, h) * 0.42;
    const tilt = 0.48;
    const axisTilt = -0.32;
    const cosAxis = Math.cos(axisTilt);
    const sinAxis = Math.sin(axisTilt);

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';

    // Outer galactic halo
    const halo = ctx.createRadialGradient(gx, gy, 0, gx, gy, maxRadius * 0.95);
    halo.addColorStop(0, preset.coreMid);
    halo.addColorStop(0.18, preset.coreOuter);
    halo.addColorStop(0.55, 'rgba(30, 20, 60, 0.12)');
    halo.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.save();
    ctx.translate(gx, gy);
    ctx.rotate(axisTilt);
    ctx.scale(1, tilt + 0.14);
    ctx.globalAlpha = 0.42 * intensity;
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(0, 0, maxRadius * 0.95, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // Spiral arms particles & dust knots
    const armSprites = [
      getGlowSprite(preset.armA, 24),
      getGlowSprite(preset.armB, 24),
      getGlowSprite(preset.armC, 24),
    ];
    const coreSprite = getGlowSprite(preset.coreInner, 24);

    for (let i = 0; i < GALAXY_PARTICLES.length; i++) {
      const p = GALAXY_PARTICLES[i];
      const theta = p.angle + time * p.omega;
      const r = p.dist * maxRadius;
      const lx = Math.cos(theta) * r;
      const ly = Math.sin(theta) * r * tilt;
      const px = gx + lx * cosAxis - ly * sinAxis;
      const py = gy + lx * sinAxis + ly * cosAxis;

      const shimmer = 0.78 + 0.22 * Math.sin(time * 1.4 + p.twinkle);
      ctx.globalAlpha = p.alpha * shimmer * intensity;

      const sprite = p.dist < 0.14 ? coreSprite : armSprites[p.colorSlot];
      const drawSize = p.isKnot ? p.size * 5.2 : p.size * 3.1;
      ctx.drawImage(sprite, px - drawSize * 0.5, py - drawSize * 0.5, drawSize, drawSize);
    }

    // Bright galactic core bulge
    const bulgeR = maxRadius * 0.2;
    const bulge = ctx.createRadialGradient(gx, gy, 0, gx, gy, bulgeR);
    bulge.addColorStop(0, preset.coreInner);
    bulge.addColorStop(0.35, preset.coreMid);
    bulge.addColorStop(1, 'rgba(0, 0, 0, 0)');
    ctx.globalAlpha = 0.82 * intensity;
    ctx.fillStyle = bulge;
    ctx.beginPath();
    ctx.arc(gx, gy, bulgeR, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // 5. Shooting stars (bintang jatuh)
    updateMeteors(w, h, time, dt);
    if (meteors.length > 0) {
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      ctx.lineCap = 'round';
      for (let i = 0; i < meteors.length; i++) {
        const m = meteors[i];
        const progress = (time - m.born) / m.life;
        // Smooth fade in & fade out envelope
        const env = progress < 0.18 ? progress / 0.18 : 1 - (progress - 0.18) / 0.82;
        const speedMag = Math.hypot(m.vx, m.vy) || 1;
        const tx = m.x - (m.vx / speedMag) * m.length;
        const ty = m.y - (m.vy / speedMag) * m.length;

        const grad = ctx.createLinearGradient(m.x, m.y, tx, ty);
        grad.addColorStop(0, preset.meteor);
        grad.addColorStop(0.35, preset.meteorTail);
        grad.addColorStop(1, 'rgba(0, 0, 0, 0)');

        ctx.globalAlpha = Math.max(0, env) * 0.95 * intensity;
        ctx.strokeStyle = grad;
        ctx.lineWidth = m.width;
        ctx.beginPath();
        ctx.moveTo(m.x, m.y);
        ctx.lineTo(tx, ty);
        ctx.stroke();

        // Bright meteor head spark
        ctx.fillStyle = '#ffffff';
        ctx.beginPath();
        ctx.arc(m.x, m.y, m.width * 1.15, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }

    // 6. Calm readability veil around chat/composer column
    if (calmBox && calmBox.l >= 0 && calmBox.r > calmBox.l) {
      const cx = (calmBox.l + calmBox.r) * 0.5;
      const cy = Math.max(calmBox.t || 40, h * 0.52);
      const rad = Math.max((calmBox.r - calmBox.l) * 0.72, 260);
      const veil = ctx.createRadialGradient(cx, cy, rad * 0.18, cx, cy, rad * 1.15);
      veil.addColorStop(0, 'rgba(4, 6, 16, 0.42)');
      veil.addColorStop(0.65, 'rgba(4, 6, 16, 0.18)');
      veil.addColorStop(1, 'rgba(4, 6, 16, 0)');
      ctx.save();
      ctx.globalCompositeOperation = 'source-over';
      ctx.globalAlpha = 1;
      ctx.fillStyle = veil;
      ctx.fillRect(0, 0, w, h);
      ctx.restore();
    }
  }

  // Optional ASCII Galactic mode (renders same scene onto a crisp monospace glyph grid)
  let asciiSampleCanvas = null;
  let asciiSampleCtx = null;
  const ASCII_RAMP = ' .,:;+*o#@';

  function drawAscii(ctx, w, h, preset, time, dt, intensity, calmBox) {
    const cellW = 10;
    const cellH = 15;
    const cols = Math.max(12, Math.ceil(w / cellW));
    const rows = Math.max(8, Math.ceil(h / cellH));

    if (!asciiSampleCanvas) {
      asciiSampleCanvas = document.createElement('canvas');
      asciiSampleCtx = asciiSampleCanvas.getContext('2d', { willReadFrequently: true });
    }
    if (asciiSampleCanvas.width !== cols || asciiSampleCanvas.height !== rows) {
      asciiSampleCanvas.width = cols;
      asciiSampleCanvas.height = rows;
    }

    drawSmooth(asciiSampleCtx, cols, rows, preset, time, dt, Math.min(1, intensity * 1.15), null);
    const imgData = asciiSampleCtx.getImageData(0, 0, cols, rows).data;

    ctx.globalCompositeOperation = 'source-over';
    ctx.globalAlpha = 1;
    ctx.fillStyle = preset.skyTop;
    ctx.fillRect(0, 0, w, h);

    ctx.font = '13px "JetBrains Mono", "Fira Code", ui-monospace, monospace';
    ctx.textBaseline = 'top';

    const rampLen = ASCII_RAMP.length - 1;
    for (let y = 0; y < rows; y++) {
      const py = y * cellH;
      for (let x = 0; x < cols; x++) {
        const idx = (y * cols + x) * 4;
        const r = imgData[idx];
        const g = imgData[idx + 1];
        const b = imgData[idx + 2];
        const lum = (0.2126 * r + 0.7152 * g + 0.0722 * b) / 255;
        if (lum < 0.07) continue;
        const ch = ASCII_RAMP[Math.min(rampLen, Math.floor(lum * rampLen * 1.35))];
        if (ch === ' ') continue;
        ctx.fillStyle = `rgb(${Math.min(255, Math.round(r * 1.35))},${Math.min(255, Math.round(g * 1.35))},${Math.min(255, Math.round(b * 1.35))})`;
        ctx.fillText(ch, x * cellW, py);
      }
    }

    if (calmBox && calmBox.l >= 0 && calmBox.r > calmBox.l) {
      const cx = (calmBox.l + calmBox.r) * 0.5;
      const rad = Math.max((calmBox.r - calmBox.l) * 0.72, 260);
      const veil = ctx.createRadialGradient(cx, h * 0.52, rad * 0.15, cx, h * 0.52, rad);
      veil.addColorStop(0, 'rgba(4, 6, 16, 0.5)');
      veil.addColorStop(1, 'rgba(4, 6, 16, 0)');
      ctx.fillStyle = veil;
      ctx.fillRect(0, 0, w, h);
    }
  }

  function draw(ctx, w, h, opts) {
    if (!ctx || w <= 0 || h <= 0) return;
    const preset = PRESETS[opts.preset] || PRESETS.andromeda;
    const intensity = Math.max(0.15, Math.min(1, opts.intensity ?? 0.85));
    const time = opts.time || 0;
    const dt = Math.min(0.1, Math.max(0, opts.dt || 0.033));
    if (opts.renderMode === 'ascii') {
      drawAscii(ctx, w, h, preset, time, dt, intensity, opts.calmBox || null);
    } else {
      drawSmooth(ctx, w, h, preset, time, dt, intensity, opts.calmBox || null);
    }
  }

  return {
    PRESETS,
    draw,
  };
})();
