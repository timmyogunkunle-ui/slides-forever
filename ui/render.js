// Shared slide rendering for the operator window and the output window.
(function () {
  const S = (window.Shine = window.Shine || {});

  S.src = (path) => (!path ? '' : path.startsWith('app:') ? path.slice(4) : window.__TAURI__.core.convertFileSrc(path));

  S.esc = (s) =>
    String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

  const DEFAULT_STYLE = {
    font: 'Segoe UI', weight: 800, color: '#ffffff', size: 9, shadow: true,
    uppercase: false, align: 'center', position: 'middle',
  };
  S.DEFAULT_STYLE = DEFAULT_STYLE;

  /** Background layer element for a {type, path, color} background. */
  S.bgElement = function (bg, { muted = true, play = true, thumb = false } = {}) {
    bg = bg || { type: 'gradient' };
    let el;
    if (bg.type === 'video') {
      el = document.createElement('video');
      el.src = S.src(bg.path) + (thumb ? '#t=1' : '');
      el.muted = true; // background videos are always silent
      el.loop = true;
      el.playsInline = true;
      el.preload = thumb ? 'metadata' : 'auto';
      if (play && !thumb) el.autoplay = true;
    } else if (bg.type === 'image' || bg.type === 'gif') {
      el = document.createElement('img');
      el.src = S.src(bg.path);
      el.draggable = false;
      el.decoding = 'async';
    } else if (bg.type === 'color') {
      el = document.createElement('div');
      el.style.background = bg.color || '#000';
    } else {
      el = document.createElement('div');
      el.className = 'grad';
    }
    return el;
  };
  S.bgKey = (bg) => (bg ? `${bg.type}|${bg.path || ''}|${bg.color || ''}` : 'gradient');

  /** Foreground media (an image/video/gif shown as the item itself). */
  S.mediaElement = function (media, { muted = true, play = true, thumb = false } = {}) {
    let el;
    if (media.type === 'video') {
      el = document.createElement('video');
      el.src = S.src(media.path) + (thumb ? '#t=1' : '');
      el.muted = muted;
      el.loop = !!media.loop;
      el.playsInline = true;
      el.preload = thumb ? 'metadata' : 'auto';
      if (play && !thumb) el.autoplay = true;
    } else {
      el = document.createElement('img');
      el.src = S.src(media.path);
      el.draggable = false;
    }
    return el;
  };

  /** Build the text layer for a slide. */
  S.textElement = function (slide, style) {
    style = Object.assign({}, DEFAULT_STYLE, style || {});
    const wrap = document.createElement('div');
    wrap.className = 'sl-text' + (style.position === 'top' ? ' pos-top' : style.position === 'bottom' ? ' pos-bottom' : '') +
      (style.align === 'left' ? ' al-left' : '');
    const body = document.createElement('div');
    body.className = 'sl-body' + (style.shadow ? ' shadow' : '');
    body.style.fontFamily = `"${style.font}", "Segoe UI", system-ui, sans-serif`;
    body.style.fontWeight = style.weight;
    body.style.color = style.color;
    if (style.uppercase) body.style.textTransform = 'uppercase';
    if (slide.html) body.innerHTML = slide.html;
    else body.textContent = slide.text || '';
    const cap = document.createElement('div');
    cap.className = 'sl-cap' + (style.shadow ? ' shadow' : '');
    cap.style.color = style.color;
    cap.style.fontFamily = body.style.fontFamily;
    cap.textContent = slide.caption || '';
    wrap.append(body, cap);
    wrap._fit = () => S.fit(body, style.size * (slide.scale || 1));
    return wrap;
  };

  /** Shrink text until it fits its box. Size is in cqh. */
  S.fit = function (body, size) {
    const wrap = body.parentElement;
    let s = size;
    body.style.fontSize = s + 'cqh';
    for (let i = 0; i < 24; i++) {
      // measure against the space the slide actually has, not the text's own (auto) height
      const cap = body.nextElementSibling;
      const gap = parseFloat(getComputedStyle(wrap).rowGap) || 0;
      const avail = wrap.clientHeight - (cap && cap.textContent ? cap.offsetHeight + gap : 0);
      if (body.scrollHeight <= avail + 2 && body.scrollWidth <= body.clientWidth + 2) break;
      s *= 0.92;
      body.style.fontSize = s + 'cqh';
    }
  };

  /**
   * Render a complete slide into `host` (replaces contents).
   * slide = {kind:'text'|'media'|'blank', text|html, caption, label, bg, media}
   */
  S.renderSlide = function (host, slide, opts = {}) {
    host.innerHTML = '';
    host.classList.add('sl');
    if (!slide) return;
    const bgLayer = document.createElement('div');
    bgLayer.className = 'sl-bg';
    if (opts.hideBg && slide.kind !== 'brand') { /* background layer cleared */ }
    else if (slide.kind === 'brand') bgLayer.append(S.brandElement());
    else if (slide.kind !== 'media') bgLayer.append(S.bgElement(slide.bg, opts));
    host.append(bgLayer);
    if (slide.kind === 'media' && slide.media && !opts.hideMedia) {
      const m = document.createElement('div');
      m.className = 'sl-media';
      m.append(S.mediaElement(slide.media, opts));
      host.append(m);
      if (opts.thumb && slide.media.type !== 'image') {
        const b = document.createElement('div');
        b.className = 'sl-badge';
        b.innerHTML = slide.media.type === 'video' ? S.icon('film') : '<b style="font:900 4.5cqh Segoe UI">GIF</b>';
        host.append(b);
      }
    }
    if ((slide.kind === 'text' || (slide.kind === 'brand' && slide.text)) && !opts.hideText) {
      const t = S.textElement(slide, slide.kind === 'brand' ? { ...opts.style, position: 'bottom', shadow: false, color: '#3a2718' } : opts.style);
      host.append(t);
      requestAnimationFrame(t._fit);
    }
    if (opts.label && slide.label) {
      const l = document.createElement('div');
      l.className = 'sl-label';
      l.textContent = slide.label;
      host.append(l);
    }
  };

  // ======================= Filters =======================
  // Filters sit on top of whatever is live and stay until turned off. Three kinds:
  //   colour  – change the look of the background picture/video (never the words)
  //   effect  – animated or textured layers over everything
  //   screen  – on-screen items: lower third, banner, logo, clock, countdown
  S.FILTERS = [
    { id: 'warm', group: 'Colour', name: 'Warm glow', css: 'sepia(.25) saturate(1.25) hue-rotate(-8deg) brightness(1.03)', tint: 'rgba(255, 140, 40, .45)' },
    { id: 'cool', group: 'Colour', name: 'Cool blue', css: 'saturate(.75) brightness(.95)', tint: 'rgba(40, 110, 255, .6)' },
    { id: 'mono', group: 'Colour', name: 'Black and white', css: 'grayscale(1) contrast(1.1)' },
    { id: 'vintage', group: 'Colour', name: 'Vintage', css: 'sepia(.55) contrast(.92) brightness(1.04) saturate(.9)', tint: 'rgba(150, 100, 40, .35)' },
    { id: 'dim', group: 'Colour', name: 'Dim background', css: 'brightness(.5)', hint: 'Makes lyrics easier to read on busy backgrounds' },
    { id: 'soft', group: 'Colour', name: 'Soft focus', css: 'blur(.7cqh) brightness(.9)' },
    { id: 'golden', group: 'Colour', name: 'Golden hour', css: 'sepia(.3) saturate(1.4) brightness(1.05)', tint: 'rgba(255, 170, 60, .45)' },
    { id: 'sepia', group: 'Colour', name: 'Sepia', css: 'sepia(.9) contrast(.95)' },
    { id: 'vivid', group: 'Colour', name: 'Vivid', css: 'saturate(1.6) contrast(1.08)' },
    { id: 'contrast', group: 'Colour', name: 'High contrast', css: 'contrast(1.4) saturate(1.1)' },
    { id: 'matte', group: 'Colour', name: 'Faded matte', css: 'contrast(.78) brightness(1.1) saturate(.8)', tint: 'rgba(130, 115, 100, .3)' },
    { id: 'rose', group: 'Colour', name: 'Rose', css: 'saturate(.9)', tint: 'rgba(255, 90, 140, .45)' },
    { id: 'night', group: 'Colour', name: 'Night', css: 'brightness(.6) saturate(.7)', tint: 'rgba(20, 40, 120, .6)' },
    { id: 'snow', group: 'Effects', name: 'Falling snow' },
    { id: 'rain', group: 'Effects', name: 'Gentle rain' },
    { id: 'bokeh', group: 'Effects', name: 'Golden bokeh' },
    { id: 'confetti', group: 'Effects', name: 'Confetti' },
    { id: 'fireflies', group: 'Effects', name: 'Fireflies' },
    { id: 'stars', group: 'Effects', name: 'Twinkling stars' },
    { id: 'petals', group: 'Effects', name: 'Falling petals' },
    { id: 'embers', group: 'Effects', name: 'Rising embers' },
    { id: 'rays', group: 'Effects', name: 'Light rays' },
    { id: 'leak', group: 'Effects', name: 'Light leak' },
    { id: 'fog', group: 'Effects', name: 'Soft fog' },
    { id: 'spotlight', group: 'Effects', name: 'Spotlight' },
    { id: 'vignette', group: 'Effects', name: 'Vignette' },
    { id: 'letterbox', group: 'Effects', name: 'Cinema bars' },
    { id: 'grain', group: 'Effects', name: 'Film grain' },
    { id: 'lowerThird', group: 'On screen', name: 'Lower third', options: [['name', 'Name', 'Pastor John Smith'], ['role', 'Title or role', 'Senior Pastor']] },
    { id: 'banner', group: 'On screen', name: 'Banner', options: [['text', 'Text', 'Welcome to our service']] },
    // place = where it sits by default: centre point as % of the screen, and size (1 = normal)
    { id: 'countdown', group: 'On screen', name: 'Countdown', options: [['minutes', 'Minutes', '5'], ['label', 'Label', 'Service starts in']], place: { x: 50, y: 13, size: 1 } },
    { id: 'clock', group: 'On screen', name: 'Clock', place: { x: 8, y: 7, size: 1 } },
    { id: 'logo', group: 'On screen', name: 'Logo', place: { x: 91, y: 10, size: 1 } },
    { id: 'note', group: 'On screen', name: 'Text note', options: [['text', 'Text', 'Please silence your phones']], place: { x: 50, y: 90, size: 1 } },
    { id: 'live', group: 'On screen', name: 'LIVE badge', place: { x: 93, y: 92, size: 1 } },
  ];
  S.filterById = (id) => S.FILTERS.find((f) => f.id === id);

  const num = (v, d) => (v === '' || v == null || !isFinite(+v) ? d : +v);
  const CORNERS = { 'top-left': [9, 10], 'top-right': [91, 10], 'bottom-left': [9, 90], 'bottom-right': [91, 90] };
  /** Where a placeable filter sits: { x, y } centre in % of the screen and its size. */
  S.placeOf = (options, id) => {
    const d = S.filterById(id)?.place || { x: 50, y: 50, size: 1 };
    const o = options?.[id] || {};
    const old = CORNERS[o.corner]; // logos saved before positions existed
    return { x: num(o.x, old ? old[0] : d.x), y: num(o.y, old ? old[1] : d.y), size: num(o.size, d.size) };
  };
  function place(node, id, options) {
    const p = S.placeOf(options, id);
    node.style.left = p.x + '%';
    node.style.top = p.y + '%';
    node.style.transform = `translate(-50%, -50%) scale(${p.size})`;
  }
  // Moving or resizing should not restart the animations, so position is left out of the cache key.
  const withoutPlace = (options) => Object.fromEntries(Object.entries(options || {}).map(([k, v]) => {
    const { x, y, size, ...rest } = v || {};
    return [k, rest];
  }));

  /** CSS filter string for the background/media layers from the active colour filters. */
  S.filterCss = (active) => (active || []).map((id) => S.filterById(id)?.css).filter(Boolean).join(' ') || '';

  const opt = (options, id, key) => {
    const f = S.filterById(id);
    const v = options?.[id]?.[key];
    return v != null && v !== '' ? v : (f?.options?.find((o) => o[0] === key)?.[2] ?? '');
  };

  /**
   * Draw the active filters into `host` (a .sl stage). `f` = { active: [ids], options, endsAt }.
   * Re-renders only when the filter set changes, so animations keep running between slides.
   */
  S.renderFilters = function (host, f, { still = false } = {}) {
    const key = f && f.active && f.active.length ? JSON.stringify([f.active, withoutPlace(f.options), f.endsAt]) : '';
    if (host._fx === key) {
      if (key) host.querySelectorAll(':scope > .sl-fx > [data-place]').forEach((n) => place(n, n.dataset.place, f.options));
      return;
    }
    host._fx = key;
    host.querySelectorAll(':scope > .sl-fx, :scope > .sl-fx-under').forEach((x) => { x._stop?.(); x.remove(); });
    // colour filters tint the background and media, not the text
    const css = key ? S.filterCss(f.active) : '';
    host.querySelectorAll(':scope > .sl-bg, :scope > .sl-media, :scope > #bgWrap, :scope > #mediaWrap').forEach((el) => { el.style.filter = css; });
    if (!key) return;
    // Colour tints sit between the picture and the words, so the text keeps its own colour.
    const tints = f.active.map((id) => S.filterById(id)?.tint).filter(Boolean);
    if (tints.length) {
      const under = document.createElement('div');
      under.className = 'sl-fx-under';
      for (const t of tints) under.append(el('div', 'fx-tint', { background: t }));
      host.insertBefore(under, host.querySelector(':scope > .sl-text, :scope > #textWrap'));
    }
    const fx = document.createElement('div');
    fx.className = 'sl-fx';
    for (const id of f.active) {
      const def = S.filterById(id);
      if (!def) continue;
      if (def.place) {
        let n;
        if (id === 'logo') { n = el('div', 'fx-logo'); n.innerHTML = '<img src="logo.png" alt="">'; }
        else if (id === 'note') { n = el('div', 'fx-note'); n.textContent = opt(f.options, id, 'text'); }
        else if (id === 'live') { n = el('div', 'fx-live'); n.innerHTML = '<i></i>LIVE'; }
        else n = ticking(id, f, still);
        n.dataset.place = id;
        place(n, id, f.options);
        fx.append(n);
        continue;
      }
      switch (id) {
        case 'vignette': case 'rays': case 'grain': case 'leak': case 'fog': case 'spotlight': case 'letterbox':
          fx.append(el('div', 'fx-' + id)); break;
        case 'snow': case 'rain': case 'bokeh': case 'confetti': case 'fireflies': case 'stars': case 'petals': case 'embers':
          fx.append(particles(id, still)); break;
        case 'lowerThird': {
          const b = el('div', 'fx-lower');
          b.innerHTML = `<b>${S.esc(opt(f.options, id, 'name'))}</b><span>${S.esc(opt(f.options, id, 'role'))}</span>`;
          fx.append(b);
          break;
        }
        case 'banner': { const b = el('div', 'fx-banner'); b.textContent = opt(f.options, id, 'text'); fx.append(b); break; }
      }
    }
    host.append(fx);
    fx._stop = () => fx.querySelectorAll('*').forEach((x) => x._stop?.());
  };

  function el(tag, cls, style) {
    const d = document.createElement(tag);
    d.className = cls;
    if (style) Object.assign(d.style, style);
    return d;
  }

  function ticking(id, f, still) {
    const d = el('div', id === 'clock' ? 'fx-clock' : 'fx-countdown');
    const label = id === 'countdown' ? S.esc(opt(f.options, id, 'label')) : '';
    const draw = () => {
      if (id === 'clock') {
        d.textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
      } else {
        const ends = f.endsAt || Date.now() + (+opt(f.options, id, 'minutes') || 5) * 60000;
        const left = Math.max(0, Math.round((ends - Date.now()) / 1000));
        const mm = Math.floor(left / 60), ss = String(left % 60).padStart(2, '0');
        d.innerHTML = `${label ? `<small>${label}</small>` : ''}<b>${mm}:${ss}</b>`;
      }
    };
    draw();
    if (!still) {
      const t = setInterval(() => (d.isConnected ? draw() : clearInterval(t)), 500);
      d._stop = () => clearInterval(t);
    }
    return d;
  }

  /** Animated particle effects drawn on a canvas sized to the stage. */
  const CONFETTI = ['#f5c542', '#e8553d', '#4cb5f5', '#6fd17a', '#c77dff', '#ff8fb1'];
  const COUNT = { snow: 140, rain: 180, bokeh: 28, confetti: 120, fireflies: 40, stars: 130, petals: 45, embers: 90 };
  function particles(kind, still) {
    const c = el('canvas', 'fx-canvas');
    const ctx = c.getContext('2d');
    let parts = [], raf = 0, W = 0, H = 0;
    const rnd = (a, b) => a + Math.random() * (b - a);
    const spawn = (q, fresh) => {
      q.x = rnd(0, W); q.y = fresh ? rnd(0, H) : (kind === 'embers' ? H + 5 : -10);
      q.d = rnd(-.5, .5); q.a = rnd(.25, .8); q.p = rnd(0, Math.PI * 2);
      q.rot = rnd(0, Math.PI * 2); q.rs = rnd(-.06, .06); q.c = CONFETTI[(Math.random() * CONFETTI.length) | 0];
      q.r = {
        snow: rnd(.003, .009), rain: rnd(.012, .03), bokeh: rnd(.03, .09), confetti: rnd(.006, .013),
        fireflies: rnd(.006, .014), stars: rnd(.0012, .0035), petals: rnd(.008, .016), embers: rnd(.0015, .004),
      }[kind] * H;
      q.v = {
        snow: rnd(.0006, .0018), rain: rnd(.012, .02), bokeh: rnd(.0002, .0006), confetti: rnd(.0018, .0045),
        fireflies: rnd(.0003, .0008), stars: 0, petals: rnd(.0008, .0018), embers: rnd(.0012, .003),
      }[kind] * H;
      q.tw = rnd(600, 1800);
      return q;
    };
    const make = () => {
      const r = c.getBoundingClientRect();
      W = c.width = Math.max(1, Math.round(r.width * Math.min(devicePixelRatio, 1.5)));
      H = c.height = Math.max(1, Math.round(r.height * Math.min(devicePixelRatio, 1.5)));
      parts = Array.from({ length: COUNT[kind] }, () => spawn({}, true));
    };
    const glow = (x, y, r, inner, outer) => {
      const g = ctx.createRadialGradient(x, y, 0, x, y, r);
      g.addColorStop(0, inner); g.addColorStop(1, outer);
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    };
    const frame = (tm) => {
      if (!c.isConnected) return;
      if (!W) make();
      ctx.clearRect(0, 0, W, H);
      for (const q of parts) {
        ctx.globalAlpha = 1;
        switch (kind) {
          case 'snow':
            q.y += q.v; q.x += Math.sin(tm / 1400 + q.p) * .4 + q.d * .2;
            ctx.globalAlpha = q.a; ctx.fillStyle = '#fff';
            ctx.beginPath(); ctx.arc(q.x, q.y, q.r, 0, Math.PI * 2); ctx.fill();
            break;
          case 'rain':
            q.y += q.v; q.x += q.v * .12;
            ctx.globalAlpha = q.a * .5; ctx.strokeStyle = '#cfe0ff'; ctx.lineWidth = Math.max(1, H / 900);
            ctx.beginPath(); ctx.moveTo(q.x, q.y); ctx.lineTo(q.x - q.r * .12, q.y - q.r); ctx.stroke();
            break;
          case 'bokeh': {
            q.y -= q.v; q.x += Math.sin(tm / 3000 + q.p) * .3;
            const a = q.a * (.35 + .25 * Math.sin(tm / 1600 + q.p));
            glow(q.x, q.y, q.r, `rgba(255, 210, 130, ${a})`, 'rgba(255, 190, 90, 0)');
            break;
          }
          case 'confetti':
            q.y += q.v; q.x += Math.sin(tm / 900 + q.p) * .8; q.rot += q.rs;
            ctx.save(); ctx.translate(q.x, q.y); ctx.rotate(q.rot);
            ctx.scale(1, Math.abs(Math.sin(tm / 400 + q.p)) * .8 + .2);
            ctx.globalAlpha = .9; ctx.fillStyle = q.c; ctx.fillRect(-q.r, -q.r * .45, q.r * 2, q.r * .9);
            ctx.restore();
            break;
          case 'fireflies': {
            q.x += Math.cos(tm / 2300 + q.p) * q.v * 1.6 + q.d * .15;
            q.y += Math.sin(tm / 1900 + q.p * 1.3) * q.v * 1.6;
            const a = Math.max(0, Math.sin(tm / q.tw + q.p)) * .9;
            glow(q.x, q.y, q.r * 2.2, `rgba(220, 255, 140, ${a})`, 'rgba(180, 255, 90, 0)');
            break;
          }
          case 'stars': {
            const a = q.a * (.45 + .55 * Math.sin(tm / q.tw + q.p));
            ctx.globalAlpha = Math.max(0, a); ctx.fillStyle = '#fffbe8';
            ctx.beginPath(); ctx.arc(q.x, q.y, q.r, 0, Math.PI * 2); ctx.fill();
            if (q.r > H * .003) { ctx.globalAlpha = Math.max(0, a) * .5; ctx.fillRect(q.x - q.r * 3, q.y - q.r * .2, q.r * 6, q.r * .4); ctx.fillRect(q.x - q.r * .2, q.y - q.r * 3, q.r * .4, q.r * 6); }
            break;
          }
          case 'petals':
            q.y += q.v; q.x += Math.sin(tm / 1700 + q.p) * .9 + .25; q.rot += q.rs * .5;
            ctx.save(); ctx.translate(q.x, q.y); ctx.rotate(q.rot);
            ctx.globalAlpha = .85; ctx.fillStyle = q.p > Math.PI ? '#ffb3c8' : '#ffd1dc';
            ctx.beginPath(); ctx.ellipse(0, 0, q.r, q.r * .55, 0, 0, Math.PI * 2); ctx.fill();
            ctx.restore();
            break;
          case 'embers': {
            q.y -= q.v; q.x += Math.sin(tm / 700 + q.p) * .5 + q.d * .3;
            const life = Math.min(1, q.y / H + .15);
            const a = q.a * life * (.6 + .4 * Math.sin(tm / 120 + q.p));
            glow(q.x, q.y, q.r * 2.5, `rgba(255, 170, 60, ${Math.max(0, a)})`, 'rgba(255, 80, 20, 0)');
            break;
          }
        }
        if (q.y > H + q.r * 3 && kind !== 'embers' && kind !== 'bokeh') spawn(q, false);
        if (q.y < -q.r * 3) { if (kind === 'embers' || kind === 'bokeh') { spawn(q, false); q.y = H + q.r; } else q.y = H + q.r; }
        if (q.x > W + q.r * 3) q.x = -q.r * 2;
        if (q.x < -q.r * 3) q.x = W + q.r * 2;
      }
      if (!still) raf = requestAnimationFrame(frame);
    };
    requestAnimationFrame((t) => { make(); frame(t); if (still) frame(t + 16); });
    new ResizeObserver(() => { W = 0; }).observe(c);
    c._stop = () => cancelAnimationFrame(raf);
    return c;
  }

  // ======================= Multi-window =======================
  // Two slides on screen at once. m = { mode: 'split'|'stack'|'pip', ratio, pip: {x, y, w}, slides: [a, b] }
  S.MULTI_DEFAULT = { mode: 'single', ratio: 50, pip: { x: 76, y: 74, w: 36 } };
  const clampN = (v, a, b, d) => Math.max(a, Math.min(b, isFinite(+v) && v !== null && v !== '' ? +v : d));
  /** Each window's box as [left, top, width, height] in % of the screen. */
  S.multiRects = (m) => {
    const r = clampN(m.ratio, 20, 80, 50);
    if (m.mode === 'split') return [[0, 0, r, 100], [r, 0, 100 - r, 100]];
    if (m.mode === 'stack') return [[0, 0, 100, r], [0, r, 100, 100 - r]];
    // picture in picture: same % of width and height keeps the small window 16:9
    const p = m.pip || {};
    const w = clampN(p.w, 15, 60, 36);
    const x = clampN(p.x, w / 2, 100 - w / 2, 76), y = clampN(p.y, w / 2, 100 - w / 2, 74);
    return [[0, 0, 100, 100], [x - w / 2, y - w / 2, w, w]];
  };
  /** Draw (or remove, when m is null) the windows inside a stage. Only redraws a window whose slide changed. */
  S.renderMulti = function (host, m, opts = {}) {
    let wrap = host.querySelector(':scope > .sl-multi');
    if (!m) { wrap?.remove(); return; }
    if (!wrap) { wrap = el('div', 'sl-multi'); host.append(wrap); }
    wrap.dataset.mode = m.mode;
    S.multiRects(m).forEach(([l, t, w, h], i) => {
      const cell = wrap.children[i] || wrap.appendChild(el('div', 'mw-cell'));
      Object.assign(cell.style, { left: l + '%', top: t + '%', width: w + '%', height: h + '%' });
      cell.classList.toggle('pip', m.mode === 'pip' && i === 1);
      cell.classList.toggle('focus', opts.focus === i);
      const fit = cell.firstChild || cell.appendChild(el('div', 'mw-fit sl'));
      const slide = m.slides?.[i] || null;
      const key = JSON.stringify([slide, !!opts.hideText, !!opts.hideBg, !!opts.hideMedia, opts.style, opts.ver]);
      if (fit._key === key) return;
      fit._key = key;
      S.renderSlide(fit, slide, { style: opts.style, hideText: opts.hideText, hideBg: opts.hideBg, hideMedia: opts.hideMedia, muted: true, play: true, thumb: opts.thumb });
      if (!slide && opts.labels) fit.insertAdjacentHTML('beforeend', `<div class="mw-empty">Window ${i + 1}</div>`);
      fit.classList.remove('mw-in');
      void fit.offsetWidth;
      fit.classList.add('mw-in');
    });
  };

  /** Default standby / logo screen. */
  S.brandElement = function () {
    const d = document.createElement('div');
    d.className = 'sl-brand';
    d.innerHTML = '<img src="logo.png" alt="" draggable="false">';
    return d;
  };

  /** Scrolling message bar. Re-renders only when the message or its style changes. */
  S.renderTicker = function (host, t) {
    const key = t && t.on && t.text ? JSON.stringify(t) : '';
    if (host._tk === key) return;
    host._tk = key;
    host.querySelectorAll(':scope > .sl-ticker').forEach((x) => x.remove());
    if (!key) return;
    const bar = document.createElement('div');
    bar.className = 'sl-ticker pos-' + (t.position === 'top' ? 'top' : 'bottom');
    bar.style.background = t.bg || '#2a1d13';
    bar.style.color = t.color || '#ffffff';
    const span = document.createElement('span');
    span.textContent = t.text;
    bar.append(span);
    host.append(bar);
    {
      const W = host.clientWidth || 1;
      const H = host.clientHeight || 1;
      const w = span.offsetWidth;
      const pxPerSec = (t.speed || 110) * (H / 1080);
      span.style.setProperty('--from', W + 'px');
      span.style.setProperty('--to', -w + 'px');
      span.style.setProperty('--dur', Math.max(4, (W + w) / pxPerSec) + 's');
    }
  };

  // ---- icons (stroke icons, 24x24) ----
  const P = {
    monitor: '<rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/>',
    play: '<path d="M6 4l14 8-14 8z" fill="currentColor"/>',
    pause: '<rect x="6" y="4" width="4" height="16" rx="1" fill="currentColor"/><rect x="14" y="4" width="4" height="16" rx="1" fill="currentColor"/>',
    music: '<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
    book: '<path d="M4 19.5A2.5 2.5 0 0 1 6.5 17H20"/><path d="M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z"/>',
    image: '<rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-5-5L5 21"/>',
    film: '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="m10 9 5 3-5 3z" fill="currentColor"/>',
    plus: '<path d="M12 5v14M5 12h14"/>',
    upload: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M17 8l-5-5-5 5M12 3v12"/>',
    edit: '<path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/>',
    trash: '<path d="M3 6h18M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6M10 11v6M14 11v6M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2"/>',
    search: '<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>',
    sliders: '<path d="M4 21v-7M4 10V3M12 21v-9M12 8V3M20 21v-5M20 12V3M1 14h6M9 8h6M17 16h6"/>',
    x: '<path d="M18 6 6 18M6 6l12 12"/>',
    left: '<path d="m15 18-6-6 6-6"/>',
    right: '<path d="m9 18 6-6-6-6"/>',
    down: '<path d="m6 9 6 6 6-6"/>',
    up: '<path d="m18 15-6-6-6 6"/>',
    black: '<rect x="4" y="4" width="16" height="16" rx="3" fill="currentColor"/>',
    textoff: '<path d="M4 7V4h16v3M9 20h6M12 4v16"/><path d="M3 3l18 18"/>',
    star: '<path d="M12 2l3 7h7l-5.5 4.5 2 7.5L12 17l-6.5 4 2-7.5L2 9h7z"/>',
    list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
    restart: '<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>',
    power: '<path d="M12 2v10"/><path d="M18.4 6.6a9 9 0 1 1-12.77.04"/>',
    live: '<circle cx="12" cy="12" r="2" fill="currentColor"/><path d="M16.24 7.76a6 6 0 0 1 0 8.49M7.76 16.24a6 6 0 0 1 0-8.49M19.07 4.93a10 10 0 0 1 0 14.14M4.93 19.07a10 10 0 0 1 0-14.14"/>',
    refresh: '<path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/>',
    check: '<path d="M20 6 9 17l-5-5"/>',
    arrow: '<path d="M5 12h14M13 6l6 6-6 6"/>',
    layers: '<path d="M12 2 2 7l10 5 10-5-10-5z"/><path d="M2 17l10 5 10-5M2 12l10 5 10-5"/>',
    folder: '<path d="M4 20h16a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z"/>',
    eye: '<path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/>',
    grip: '<circle cx="9" cy="6" r="1.4" fill="currentColor"/><circle cx="15" cy="6" r="1.4" fill="currentColor"/><circle cx="9" cy="12" r="1.4" fill="currentColor"/><circle cx="15" cy="12" r="1.4" fill="currentColor"/><circle cx="9" cy="18" r="1.4" fill="currentColor"/><circle cx="15" cy="18" r="1.4" fill="currentColor"/>',
    keyboard: '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M6 9h.01M10 9h.01M14 9h.01M18 9h.01M6 13h.01M18 13h.01M8 16h8"/>',
    gif: '<rect x="2" y="5" width="20" height="14" rx="3"/><path d="M8.5 10.5H7a1.5 1.5 0 0 0 0 3h1.5v-1.5M12 10v4M16 14v-4h2M16 12h1.5"/>',
    text: '<path d="M4 7V4h16v3M9 20h6M12 4v16"/>',
    rewind: '<path d="M11 19 2 12l9-7v14z" fill="currentColor"/><path d="M22 19l-9-7 9-7v14z" fill="currentColor"/>',
    forward: '<path d="M13 19l9-7-9-7v14z" fill="currentColor"/><path d="M2 19l9-7-9-7v14z" fill="currentColor"/>',
    volume: '<path d="M11 5 6 9H2v6h4l5 4V5z" fill="currentColor"/><path d="M15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14"/>',
    mute: '<path d="M11 5 6 9H2v6h4l5 4V5z" fill="currentColor"/><path d="m22 9-6 6M16 9l6 6"/>',
    sparkle: '<path d="M12 3l1.9 5.6L19.5 10l-5.6 1.9L12 17.5l-1.9-5.6L4.5 10l5.6-1.4z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8z"/>',
    gear: '<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>',
    save: '<path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><path d="M17 21v-8H7v8M7 3v5h8"/>',
    download: '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/>',
    windows: '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="M12 4v16"/>',
    pip: '<rect x="2" y="4" width="20" height="16" rx="2"/><rect x="12" y="12" width="7" height="5" rx="1"/>',
    stack: '<rect x="2" y="4" width="20" height="16" rx="2"/><path d="M2 12h20"/>',
    single: '<rect x="2" y="4" width="20" height="16" rx="2"/>',
    ticker: '<rect x="2" y="7" width="20" height="10" rx="2"/><path d="M6 12h8M17 10l2 2-2 2"/>',
    slides: '<rect x="3" y="6" width="14" height="10" rx="2"/><path d="M7 3h12a2 2 0 0 1 2 2v9"/><path d="M8 19h8"/>',
    loop: '<path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14M7 22l-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/>',
  };
  S.icon = (name, cls = '') =>
    `<svg class="ic ${cls}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${P[name] || ''}</svg>`;
})();
