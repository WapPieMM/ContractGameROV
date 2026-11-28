/* =============================================================================
   BunnyFX — cute pink bunny effects layer
   - Floating hearts / sparkles / paws background (canvas)
   - Heart burst + confetti celebration (canvas)
   - Subtle 3D tilt on cards
   - Scroll reveal for form sections
   - Interactive bunny mascot with speech bubble
   Safe in sandboxed iframes (AI Studio) and respects prefers-reduced-motion.
   ============================================================================= */
(function () {
  'use strict';

  const reduceMotion = (() => {
    try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches; } catch { return false; }
  })();
  const finePointer = (() => {
    try { return window.matchMedia('(pointer: fine)').matches; } catch { return false; }
  })();

  const PALETTE = ['#d9a2b4', '#c989a0', '#edabc2', '#e7b4c8', '#dca4ba', '#f2dce3', '#fffaf4'];
  const rand = (a, b) => a + Math.random() * (b - a);
  const pick = (arr) => arr[Math.floor(Math.random() * arr.length)];

  function makeCanvas(id) {
    let c = document.getElementById(id);
    if (!c) {
      c = document.createElement('canvas');
      c.id = id;
      c.setAttribute('aria-hidden', 'true');
      document.body.appendChild(c);
    }
    return c;
  }

  function fitCanvas(c) {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    c.width = Math.floor(window.innerWidth * dpr);
    c.height = Math.floor(window.innerHeight * dpr);
    c.style.width = window.innerWidth + 'px';
    c.style.height = window.innerHeight + 'px';
    const ctx = c.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return ctx;
  }

  /* ---------- shape drawers ---------- */
  function drawHeart(ctx, x, y, s, color) {
    ctx.save();
    ctx.translate(x, y);
    ctx.scale(s / 16, s / 16);
    ctx.beginPath();
    ctx.moveTo(0, 5);
    ctx.bezierCurveTo(-1, 3, -8, -1, -8, -5);
    ctx.bezierCurveTo(-8, -9, -3, -10, 0, -6);
    ctx.bezierCurveTo(3, -10, 8, -9, 8, -5);
    ctx.bezierCurveTo(8, -1, 1, 3, 0, 5);
    ctx.closePath();
    ctx.fillStyle = color;
    ctx.fill();
    ctx.restore();
  }

  function drawSparkle(ctx, x, y, s, color) {
    ctx.save();
    ctx.translate(x, y);
    ctx.fillStyle = color;
    ctx.beginPath();
    const r = s / 2, k = s / 9;
    ctx.moveTo(0, -r);
    ctx.quadraticCurveTo(k, -k, r, 0);
    ctx.quadraticCurveTo(k, k, 0, r);
    ctx.quadraticCurveTo(-k, k, -r, 0);
    ctx.quadraticCurveTo(-k, -k, 0, -r);
    ctx.fill();
    ctx.restore();
  }

  function drawFlower(ctx, x, y, s, color) {
    ctx.save();
    ctx.translate(x, y);
    ctx.fillStyle = color;
    const r = s * 0.28;
    const dist = s * 0.28;
    for (let i = 0; i < 5; i++) {
      const a = (Math.PI * 2 * i) / 5 - Math.PI / 2;
      ctx.beginPath();
      ctx.arc(Math.cos(a) * dist, Math.sin(a) * dist, r, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = '#fffaf4';
    ctx.beginPath();
    ctx.arc(0, 0, r * 0.58, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawShape(ctx, p) {
    ctx.globalAlpha = Math.max(0, Math.min(1, p.alpha));
    ctx.save();
    ctx.translate(p.x, p.y);
    ctx.rotate(p.rot || 0);
    if (p.kind === 'heart') drawHeart(ctx, 0, 0, p.size, p.color);
    else if (p.kind === 'sparkle') drawSparkle(ctx, 0, 0, p.size, p.color);
    else if (p.kind === 'flower') drawFlower(ctx, 0, 0, p.size, p.color);
    else if (p.kind === 'confetti') {
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.size / 2, -p.size / 4, p.size, p.size / 2);
    }
    ctx.restore();
    ctx.globalAlpha = 1;
  }

  /* ---------- background drifting particles ---------- */
  function initBackground() {
    if (reduceMotion) return;
    const c = makeCanvas('bunny-bg-canvas');
    let ctx = fitCanvas(c);
    const count = window.innerWidth < 680 ? 11 : 20;
    const parts = [];
    const spawn = (initial) => ({
      kind: pick(['flower', 'flower', 'heart', 'sparkle']),
      x: rand(0, window.innerWidth),
      y: initial ? rand(0, window.innerHeight) : window.innerHeight + 20,
      size: rand(9, 17),
      vy: rand(0.14, 0.38),
      sway: rand(0.35, 1.05),
      phase: rand(0, Math.PI * 2),
      rot: rand(-0.4, 0.4),
      alpha: rand(0.18, 0.38),
      color: pick(PALETTE.slice(0, 6))
    });
    for (let i = 0; i < count; i++) parts.push(spawn(true));

    let running = true;
    let t = 0;
    function frame() {
      if (!running) return;
      t += 0.016;
      ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
      for (let i = 0; i < parts.length; i++) {
        const p = parts[i];
        p.y -= p.vy;
        const x = p.x + Math.sin(t * p.sway + p.phase) * 14;
        drawShape(ctx, { ...p, x });
        if (p.y < -30) parts[i] = spawn(false);
      }
      requestAnimationFrame(frame);
    }
    requestAnimationFrame(frame);

    document.addEventListener('visibilitychange', () => {
      const vis = document.visibilityState === 'visible';
      if (vis && !running) { running = true; requestAnimationFrame(frame); }
      else if (!vis) running = false;
    });
    window.addEventListener('resize', () => { ctx = fitCanvas(c); });
  }

  /* ---------- FX burst canvas ---------- */
  const fx = { c: null, ctx: null, parts: [], running: false };

  function ensureFx() {
    if (fx.c) return;
    fx.c = makeCanvas('bunny-fx-canvas');
    fx.ctx = fitCanvas(fx.c);
    window.addEventListener('resize', () => { fx.ctx = fitCanvas(fx.c); });
  }

  function fxLoop() {
    const ctx = fx.ctx;
    ctx.clearRect(0, 0, window.innerWidth, window.innerHeight);
    fx.parts = fx.parts.filter((p) => p.life > 0);
    for (const p of fx.parts) {
      p.vy += p.g;
      p.vx *= 0.985;
      p.x += p.vx;
      p.y += p.vy;
      p.rot += p.vr;
      p.life -= 1;
      p.alpha = Math.min(1, p.life / 30);
      drawShape(ctx, p);
    }
    if (fx.parts.length) requestAnimationFrame(fxLoop);
    else { fx.running = false; ctx.clearRect(0, 0, window.innerWidth, window.innerHeight); }
  }

  function addParticles(list) {
    if (reduceMotion) return;
    ensureFx();
    fx.parts.push(...list);
    if (!fx.running) { fx.running = true; requestAnimationFrame(fxLoop); }
  }

  function burst(x, y, n) {
    const list = [];
    const total = n || 10;
    for (let i = 0; i < total; i++) {
      const a = (Math.PI * 2 * i) / total + rand(-0.3, 0.3);
      const sp = rand(1.6, 3.6);
      list.push({
        kind: pick(['flower', 'heart', 'sparkle']),
        x, y,
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp - 1.2,
        g: 0.06,
        size: rand(8, 15),
        rot: rand(-0.5, 0.5),
        vr: rand(-0.05, 0.05),
        life: rand(40, 60),
        alpha: 1,
        color: pick(PALETTE)
      });
    }
    addParticles(list);
  }

  function celebrate() {
    const w = window.innerWidth, h = window.innerHeight;
    const list = [];
    [[0, h * 0.75, -1], [w, h * 0.75, 1]].forEach(([sx, sy, dir]) => {
      for (let i = 0; i < 70; i++) {
        const a = (-Math.PI / 2) + dir * -rand(0.15, 0.85);
        const sp = rand(7, 14);
        list.push({
          kind: pick(['flower', 'heart', 'confetti', 'confetti', 'sparkle']),
          x: sx, y: sy,
          vx: Math.cos(a) * sp,
          vy: Math.sin(a) * sp,
          g: 0.22,
          size: rand(9, 18),
          rot: rand(0, Math.PI),
          vr: rand(-0.2, 0.2),
          life: rand(90, 140),
          alpha: 1,
          color: pick(PALETTE)
        });
      }
    });
    addParticles(list);
    setTimeout(() => burst(w / 2, h * 0.35, 24), 250);
  }

  /* ---------- 3D tilt ---------- */
  const TILT_TARGETS = [
    ['.deal-summary-card', 5],
    ['.stat-box', 5],
    ['.export-action-bar', 2.5],
    ['#admin-login-view', 4],
    ['#signed-document-container .contract-doc-sheet', 2]
  ];

  function bindTilt(el, max) {
    if (el.__bunnyTilt) return;
    el.__bunnyTilt = true;
    el.style.transformStyle = 'preserve-3d';
    el.style.transition = 'transform 0.25s ease-out';
    el.addEventListener('pointermove', (e) => {
      const r = el.getBoundingClientRect();
      const px = (e.clientX - r.left) / r.width - 0.5;
      const py = (e.clientY - r.top) / r.height - 0.5;
      el.style.transform = `perspective(900px) rotateX(${(-py * max).toFixed(2)}deg) rotateY(${(px * max).toFixed(2)}deg)`;
    });
    el.addEventListener('pointerleave', () => { el.style.transform = ''; });
  }

  function scanTilt() {
    if (reduceMotion || !finePointer) return;
    TILT_TARGETS.forEach(([sel, max]) => {
      document.querySelectorAll(sel).forEach((el) => bindTilt(el, max));
    });
  }

  /* ---------- scroll reveal ---------- */
  let revealObserver = null;
  function scanReveal() {
    if (reduceMotion || !('IntersectionObserver' in window)) return;
    if (!revealObserver) {
      revealObserver = new IntersectionObserver((entries) => {
        entries.forEach((en) => {
          if (en.isIntersecting) {
            en.target.classList.add('is-visible');
            revealObserver.unobserve(en.target);
          }
        });
      }, { threshold: 0.08, rootMargin: '0px 0px -40px 0px' });
    }
    document.querySelectorAll('.form-section:not(.reveal-up), .stat-box:not(.reveal-up)').forEach((el) => {
      const r = el.getBoundingClientRect();
      el.classList.add('reveal-up');
      if (r.top < window.innerHeight) {
        requestAnimationFrame(() => el.classList.add('is-visible'));
      } else {
        revealObserver.observe(el);
      }
    });
  }

  /* ---------- mascot ---------- */
  const TIPS = {
    form: [
      'สวัสดีค่า~ กรอกข้อมูลให้ครบทุกช่องนะ 🐰🎀',
      'อย่าลืมปิดบังเลขหลังบัตรประชาชนน้า ♡',
      'ชื่อบัญชีโอนเงินต้องตรงกับบัตรประชาชนนะคะ ✿',
      'ถ้ายังไม่บรรลุนิติภาวะ ให้ผู้ปกครองรับทราบด้วยนะ',
      'ระบบบันทึกเลข IP เพื่อความปลอดภัยของทั้งสองฝ่ายค่ะ'
    ],
    signed: [
      'เย้! เซ็นสัญญาเรียบร้อยแล้ว ୨୧',
      'ดาวน์โหลด PNG หรือ PDF เก็บไว้เป็นหลักฐานได้เลย',
      'ขอบคุณที่ไว้ใจร้านเรานะคะ ♡'
    ],
    admin: [
      'สวัสดีแอดมิน~ วันนี้มีสัญญาใหม่ไหมน้า 🐰🎀',
      'กด "ออกลิงก์ใหม่" แล้วส่งให้ลูกค้าได้เลย ♡',
      'เช็กสถานะและหลักฐานได้ครบในที่เดียวค่ะ ✿'
    ]
  };

  const MASCOT_SVG = `
  <svg viewBox="0 0 120 136" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
    <g class="m-ear-l">
      <ellipse cx="40" cy="34" rx="13" ry="32" fill="#fffaf3" stroke="#dcc3cd" stroke-width="2.2"/>
      <ellipse cx="40" cy="36" rx="6.5" ry="23" fill="#ebd0da"/>
      <g transform="translate(30, 56) rotate(-14)">
        <ellipse cx="-7" cy="0" rx="7.5" ry="5" fill="#d9a2b4" stroke="#b97b91" stroke-width="1.3"/>
        <ellipse cx="7" cy="0" rx="7.5" ry="5" fill="#d9a2b4" stroke="#b97b91" stroke-width="1.3"/>
        <circle cx="0" cy="0" r="3.2" fill="#c989a0" stroke="#b97b91" stroke-width="1.2"/>
      </g>
    </g>
    <g class="m-ear-r">
      <ellipse cx="80" cy="34" rx="13" ry="32" fill="#fffaf3" stroke="#dcc3cd" stroke-width="2.2"/>
      <ellipse cx="80" cy="36" rx="6.5" ry="23" fill="#ebd0da"/>
    </g>
    <ellipse cx="60" cy="120" rx="30" ry="14" fill="#fffaf3" stroke="#dcc3cd" stroke-width="2.2"/>
    <ellipse cx="60" cy="86" rx="40" ry="34" fill="#fffaf3" stroke="#dcc3cd" stroke-width="2.2"/>
    <ellipse cx="34" cy="96" rx="8" ry="5" fill="#e4b3c4" opacity="0.55"/>
    <ellipse cx="86" cy="96" rx="8" ry="5" fill="#e4b3c4" opacity="0.55"/>
    <g>
      <ellipse cx="44" cy="84" rx="6.2" ry="7.2" fill="#59434b"/>
      <ellipse cx="76" cy="84" rx="6.2" ry="7.2" fill="#59434b"/>
      <g class="m-eye">
        <circle cx="46" cy="81" r="2.3" fill="#fffdfb"/>
        <circle cx="78" cy="81" r="2.3" fill="#fffdfb"/>
      </g>
      <g class="m-lids">
        <rect x="36" y="76" width="16" height="16" rx="7" fill="#fffaf3"/>
        <rect x="68" y="76" width="16" height="16" rx="7" fill="#fffaf3"/>
      </g>
    </g>
    <path d="M56 94 Q60 98 64 94 Q60 92 56 94 Z" fill="#c989a0"/>
    <path d="M60 97 Q57 103 52 101 M60 97 Q63 103 68 101" stroke="#59434b" stroke-width="1.9" fill="none" stroke-linecap="round"/>
    <ellipse cx="44" cy="118" rx="9" ry="6" fill="#fffaf3" stroke="#dcc3cd" stroke-width="1.9"/>
    <ellipse cx="76" cy="118" rx="9" ry="6" fill="#fffaf3" stroke="#dcc3cd" stroke-width="1.9"/>
  </svg>`;

  const mascot = { el: null, body: null, bubble: null, eyes: null, timer: null, page: 'form' };

  function detectPage() {
    if (document.getElementById('admin-login-view') || /admin/.test(location.pathname)) return 'admin';
    const sv = document.getElementById('signed-view');
    if (sv && !sv.classList.contains('hidden')) return 'signed';
    return 'form';
  }

  function say(msg, ms) {
    if (!mascot.bubble || (mascot.el && mascot.el.classList.contains('is-minimized'))) return;
    mascot.bubble.textContent = msg;
    mascot.bubble.classList.add('show');
    clearTimeout(mascot.timer);
    mascot.timer = setTimeout(() => mascot.bubble.classList.remove('show'), ms || 4200);
  }

  function hop() {
    if (!mascot.el || mascot.el.classList.contains('is-minimized')) return;
    mascot.el.classList.remove('is-happy');
    void mascot.el.offsetWidth;
    mascot.el.classList.add('is-happy');
    setTimeout(() => mascot.el && mascot.el.classList.remove('is-happy'), 650);
  }

  function initMascot() {
    if (document.querySelector('.bunny-mascot')) return;
    const el = document.createElement('div');
    el.className = 'bunny-mascot no-print';
    el.setAttribute('role', 'button');
    el.setAttribute('tabindex', '0');
    el.setAttribute('aria-label', 'น้องกระต่ายผู้ช่วย');
    el.innerHTML = `
      <button type="button" class="bunny-min-btn" title="ย่อ/ขยายน้องกระต่าย" aria-label="ย่อหรือขยายน้องกระต่าย">−</button>
      <div class="bunny-mini-pill" aria-hidden="true">🐰</div>
      <div class="bunny-bubble" role="status" aria-live="polite"></div>
      <div class="bunny-mascot-body">${MASCOT_SVG}</div>
    `;
    document.body.appendChild(el);
    mascot.el = el;
    mascot.body = el.querySelector('.bunny-mascot-body');
    mascot.bubble = el.querySelector('.bunny-bubble');
    mascot.eyes = el.querySelector('.m-eye');
    const minBtn = el.querySelector('.bunny-min-btn');

    function setMinimized(min) {
      el.classList.toggle('is-minimized', min);
      if (min) mascot.bubble.classList.remove('show');
      minBtn.textContent = min ? '+' : '−';
      try { sessionStorage.setItem('rov_bunny_min', min ? '1' : '0'); } catch {}
    }

    try {
      if (sessionStorage.getItem('rov_bunny_min') === '1') setMinimized(true);
    } catch {}

    minBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      setMinimized(!el.classList.contains('is-minimized'));
    });

    const onActivate = () => {
      if (el.classList.contains('is-minimized')) {
        setMinimized(false);
      }
      const page = detectPage();
      say(pick(TIPS[page] || TIPS.form));
      hop();
      const r = el.getBoundingClientRect();
      burst(r.left + r.width / 2, r.top + r.height * 0.3, 12);
    };
    el.addEventListener('click', onActivate);
    el.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onActivate(); } });

    if (!reduceMotion && finePointer) {
      window.addEventListener('pointermove', (e) => {
        if (el.classList.contains('is-minimized')) return;
        const r = el.getBoundingClientRect();
        const cx = r.left + r.width / 2, cy = r.top + r.height * 0.6;
        const dx = e.clientX - cx, dy = e.clientY - cy;
        const d = Math.hypot(dx, dy) || 1;
        const ex = (dx / d) * 2.2, ey = (dy / d) * 2.2;
        if (mascot.eyes) mascot.eyes.setAttribute('transform', `translate(${ex.toFixed(2)} ${ey.toFixed(2)})`);
        const ry = Math.max(-18, Math.min(18, dx / 25));
        const rx = Math.max(-12, Math.min(12, -dy / 30));
        mascot.body.style.transform = `rotateY(${ry.toFixed(1)}deg) rotateX(${rx.toFixed(1)}deg)`;
      }, { passive: true });
    }

    // Auto-duck on small viewports when typing or drawing on canvases so it never blocks controls
    const isSmallScreen = () => window.innerWidth <= 820;
    document.addEventListener('focusin', (e) => {
      if (!isSmallScreen()) return;
      if (e.target && e.target.matches && e.target.matches('input, textarea, select')) {
        el.classList.add('is-hidden-low');
        mascot.bubble.classList.remove('show');
      }
    });
    document.addEventListener('focusout', () => {
      setTimeout(() => {
        const active = document.activeElement;
        if (!active || !active.matches || !active.matches('input, textarea, select')) {
          el.classList.remove('is-hidden-low');
        }
      }, 150);
    });
    document.addEventListener('pointerdown', (e) => {
      if (e.target && (e.target.id === 'signature-canvas' || e.target.id === 'id-editor-canvas')) {
        el.classList.add('is-hidden-low');
        mascot.bubble.classList.remove('show');
      }
    });

    // greet once
    setTimeout(() => say(TIPS[detectPage()][0], 4500), 1200);

    // cheer when the customer finishes a signature stroke
    let lastCheer = 0;
    document.addEventListener('pointerup', (e) => {
      el.classList.remove('is-hidden-low');
      if (!e.target || e.target.id !== 'signature-canvas') return;
      const now = Date.now();
      if (now - lastCheer < 6000) return;
      lastCheer = now;
      say(pick(['ลายเซ็นสวยมากเลย! ✨', 'ว้าว เซ็นเก่งจัง 💕', 'เรียบร้อย~ ตรวจข้อมูลอีกนิดแล้วกดยืนยันได้เลย']));
      hop();
    });
  }

  /* ---------- click hearts on buttons ---------- */
  function initButtonBursts() {
    document.addEventListener('click', (e) => {
      const btn = e.target.closest && e.target.closest('.btn');
      if (!btn || btn.disabled) return;
      burst(e.clientX, e.clientY, 8);
    });
  }

  /* ---------- boot ---------- */
  function boot() {
    initBackground();
    initMascot();
    initButtonBursts();
    scanTilt();
    scanReveal();
    // re-scan when views switch / new content renders
    try {
      let pending = false;
      new MutationObserver(() => {
        if (pending) return;
        pending = true;
        setTimeout(() => { pending = false; scanTilt(); scanReveal(); }, 120);
      }).observe(document.body, { childList: true, subtree: true });
    } catch {}
  }

  window.BunnyFX = {
    celebrate,
    burst: (x, y, n) => burst(x, y, n),
    say: (m, ms) => say(m, ms),
    hop
  };

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
  else boot();
})();
