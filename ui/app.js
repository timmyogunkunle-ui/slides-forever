// Slides Forever operator window.
(() => {
  const { invoke } = window.__TAURI__.core;
  const { listen } = window.__TAURI__.event;
  const S = window.Shine;
  const $ = (s, r = document) => r.querySelector(s);
  const $$ = (s, r = document) => [...r.querySelectorAll(s)];
  const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
  const esc = S.esc;

  const DEFAULT_SETTINGS = {
    style: { ...S.DEFAULT_STYLE },
    fade: 0.4,
    songBg: null,
    scriptureBg: null,
    versesPerSlide: 1,
    bible: 0,
    outputDisplays: [],
    currentServiceId: null,
    outputScreens: [],
    video: { volume: 1, muted: false },
    videoEnd: 'hold',
    copyMedia: true,
    filters: { active: [], options: {}, endsAt: null },
    layout: null,
    multi: { mode: 'single', ratio: 50, pip: { x: 76, y: 74, w: 36 } },
    autoUpdateCheck: true,
    seeded: false,
    theme: 'studio',
    uiVersion: 2,
    transition: 'fade',
    standby: { mediaId: null, slide: null, text: '' },
    standbyIdle: true,
    ticker: { text: '', on: false, speed: 110, position: 'bottom', bg: '#2a1d13', color: '#ffffff' },
  };

  const st = {
    songs: [], media: [], groups: [], services: [], settings: structuredClone(DEFAULT_SETTINGS), schedule: [], music: [],
    missing: new Set(),
    bibles: [], books: [], book: null, chapter: null,
    verses: [], verseSel: new Set(), verseAnchor: null, verseMode: 'chapter',
    preview: null, live: null,
    // multi-window: st.live is the window being controlled; wins[] holds the other one
    focus: 0, wins: [null, null],
    black: false, clear: false, standby: false,
    auto: { on: false, timer: null, next: 0 },
    outputOn: false, outputs: [], displays: [], pending: new Set(),
    selSong: null, selMedia: null, schedSel: null, mediaKind: 'all',
    mediaSrc: 'library', folderCache: {}, selFile: null,
    ver: 0,
  };

  // ---------- helpers ----------
  function paintIcons(root = document) {
    root.querySelectorAll('[data-icon]').forEach((el) => {
      if (el.dataset.painted !== el.dataset.icon) {
        el.innerHTML = S.icon(el.dataset.icon);
        el.dataset.painted = el.dataset.icon;
      }
    });
  }
  function setIcon(el, name) { el.dataset.icon = name; paintIcons(el.parentElement); }

  const saveTimers = {};
  function save(name) {
    if (st.unconfigured) return; // first run: nothing is written until a library folder is chosen
    clearTimeout(saveTimers[name]);
    saveTimers[name] = setTimeout(() => {
      invoke('save_doc', { name, value: st[name] }).catch((e) => toast('Could not save ' + name + ': ' + e, true));
    }, 250);
  }

  function toast(msg, err = false) {
    const t = document.createElement('div');
    t.className = 'toast' + (err ? ' err' : '');
    t.innerHTML = S.icon(err ? 'x' : 'check') + `<span>${esc(msg)}</span>`;
    $('#toasts').append(t);
    setTimeout(() => t.remove(), err ? 5000 : 2600);
  }

  function ask(message, okLabel = 'Delete') {
    return new Promise((resolve) => {
      const d = document.createElement('dialog');
      d.className = 'modal';
      d.style.width = '440px';
      d.innerHTML = `<div class="modal-inner"><div class="modal-head"><span class="badge">${S.icon('trash')}</span><h2>Are you sure?</h2></div>
        <p style="margin:16px 18px">${esc(message)}</p>
        <div class="modal-foot"><div class="grow"></div><button class="btn" data-v="0">Cancel</button><button class="btn primary" data-v="1">${esc(okLabel)}</button></div></div>`;
      document.body.append(d);
      d.addEventListener('click', (e) => {
        const b = e.target.closest('[data-v]');
        if (b) { d.close(); resolve(b.dataset.v === '1'); }
      });
      d.addEventListener('close', () => { d.remove(); resolve(false); });
      d.showModal();
    });
  }

  function showMenu(x, y, items) {
    const m = $('#ctxMenu');
    m.innerHTML = '';
    for (const it of items) {
      if (it === '-') { m.append(document.createElement('hr')); continue; }
      const b = document.createElement('button');
      if (it.danger) b.className = 'danger';
      b.innerHTML = S.icon(it.icon || 'right') + `<span>${esc(it.label)}</span>`;
      b.onclick = () => { m.hidden = true; it.action(); };
      m.append(b);
    }
    m.hidden = false;
    const r = m.getBoundingClientRect();
    m.style.left = Math.min(x, innerWidth - r.width - 8) + 'px';
    m.style.top = Math.min(y, innerHeight - r.height - 8) + 'px';
  }
  document.addEventListener('mousedown', (e) => { if (!e.target.closest('#ctxMenu')) $('#ctxMenu').hidden = true; });
  document.addEventListener('contextmenu', (e) => { if (!e.target.closest('input, textarea')) e.preventDefault(); });

  const fmtTime = (t) => { t = Math.max(0, Math.floor(t || 0)); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`; };
  const debounce = (fn, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); }; };

  // ---------- slide building ----------
  const LABEL_RE = /^\s*[\[(]?\s*(verse|chorus|pre[- ]?chorus|bridge|tag|intro|outro|ending|refrain|interlude|vamp|coda|hook|instrumental)\s*\d*\s*[\])]?\s*:?\s*$/i;
  const SHORT_LABEL_RE = /^\s*[\[(]?(v|c|b|pc)\s?\d{0,2}[\])]?\s*:?\s*$/i;

  function songSections(lyrics) {
    const blocks = (lyrics || '').replace(/\r/g, '').split(/\n\s*\n/).map((b) => b.trim()).filter(Boolean);
    const out = [];
    for (const b of blocks) {
      const lines = b.split('\n').map((l) => l.trim());
      let label = '';
      if (LABEL_RE.test(lines[0]) || SHORT_LABEL_RE.test(lines[0])) {
        label = lines.shift().replace(/[\[\]():]/g, '').trim();
        label = label.charAt(0).toUpperCase() + label.slice(1);
      }
      let chunk = [];
      const flush = () => { if (chunk.length) out.push({ label, text: chunk.join('\n') }); chunk = []; };
      for (const l of lines) { if (/^-{3,}$/.test(l)) flush(); else chunk.push(l); }
      flush();
    }
    return out;
  }

  const mediaById = (id) => st.media.find((m) => m.id === id);
  function bgFrom(id) {
    const m = id && mediaById(id);
    return m ? { type: m.kind, path: m.path } : null;
  }
  const songById = (id) => st.songs.find((s) => s.id === id);

  function verseRef(v) { return `${v.bookName} ${v.chapter}:${v.verse}`; }
  function rangeTitle(vs) {
    if (!vs.length) return '';
    const a = vs[0], b = vs[vs.length - 1];
    if (vs.length === 1) return verseRef(a);
    if (a.book === b.book && a.chapter === b.chapter) return `${a.bookName} ${a.chapter}:${a.verse}-${b.verse}`;
    return `${verseRef(a)} – ${verseRef(b)}`;
  }

  function slidesFor(item) {
    if (!item) return [];
    if (item.type === 'song') {
      const song = songById(item.id);
      if (!song) return [];
      const bg = bgFrom(song.bg) || bgFrom(st.settings.songBg);
      return songSections(song.lyrics).map((s) => ({ kind: 'text', text: s.text, label: s.label, bg }));
    }
    if (item.type === 'scripture') {
      const bg = bgFrom(st.settings.scriptureBg);
      const n = Math.max(1, +st.settings.versesPerSlide || 1);
      const out = [];
      for (let i = 0; i < item.verses.length; i += n) {
        const g = item.verses.slice(i, i + n);
        const html = g.length > 1 ? g.map((v) => `<sup>${v.verse}</sup>${esc(v.text)}`).join(' ') : null;
        out.push({
          kind: 'text', text: g[0].text, html, bg,
          caption: `${rangeTitle(g)} (${item.bibleName})`,
          label: rangeTitle(g),
          scale: 0.8,
        });
      }
      return out;
    }
    if (item.type === 'media') {
      const m = mediaById(item.id);
      if (!m) return [];
      return [{ kind: 'media', media: { type: m.kind, path: m.path, loop: m.loop !== false }, label: m.name }];
    }
    if (item.type === 'file') return [{ kind: 'media', media: { type: item.kind, path: item.path, loop: item.kind !== 'video' }, label: item.name }];
    if (item.type === 'group') {
      const g = groupById(item.id);
      if (!g) return [];
      return g.pages.map((p, i) => ({ kind: 'media', media: { type: /\.gif$/i.test(p) ? 'gif' : 'image', path: p }, label: `Slide ${i + 1}` }));
    }
    return [];
  }
  const groupById = (id) => st.groups.find((g) => g.id === id);

  function itemTitle(item) {
    if (item.type === 'song') return songById(item.id)?.title || '(deleted song)';
    if (item.type === 'scripture') return `${item.title} (${item.bibleName})`;
    if (item.type === 'media') return mediaById(item.id)?.name || '(missing media)';
    if (item.type === 'group') return groupById(item.id)?.name || '(deleted slide group)';
    if (item.type === 'file') return item.name;
    return '';
  }
  function itemSub(item) {
    if (item.type === 'song') { const s = songById(item.id); return s ? `${songSections(s.lyrics).length} slides` : ''; }
    if (item.type === 'scripture') return `${item.verses.length} verse${item.verses.length > 1 ? 's' : ''}`;
    if (item.type === 'media') { const m = mediaById(item.id); return m ? { image: 'Image', video: 'Video', gif: 'GIF' }[m.kind] : ''; }
    if (item.type === 'file') return { image: 'Picture from PC', video: 'Video from PC', gif: 'GIF from PC' }[item.kind] || '';
    if (item.type === 'group') { const g = groupById(item.id); return g ? `${g.pages.length} slides${g.interval ? ` · auto ${g.interval}s` : ''}` : ''; }
    return '';
  }
  const kindIcon = (item) => (item.type === 'file' ? (item.kind === 'video' ? 'film' : 'image') : ({ song: 'music', scripture: 'book', media: 'image', group: 'slides' })[item.type]);
  const kindClass = (item) => (item.type === 'group' ? 'slides' : item.type);

  /** What the Standby button (and an idle output) shows. */
  function standbySlide() {
    const sb = st.settings.standby || {};
    if (sb.slide) return sb.slide;
    const m = sb.mediaId && mediaById(sb.mediaId);
    if (m) {
      if (m.kind === 'video' || !sb.text) return sb.text ? { kind: 'text', text: sb.text, bg: { type: m.kind, path: m.path } } : { kind: 'media', media: { type: m.kind, path: m.path, loop: true } };
      return { kind: 'text', text: sb.text, bg: { type: m.kind, path: m.path } };
    }
    return { kind: 'brand', text: sb.text || '' };
  }
  function setStandbySlide(slide) {
    st.settings.standby = { ...(st.settings.standby || {}), slide: structuredClone(slide), mediaId: null };
    save('settings');
    renderSettings();
    pushLive();
    toast('Standby screen updated — press S or Standby to show it');
  }

  // ---------- preview ----------
  function setPreview(item, index = 0) {
    st.preview = item ? { item, slides: slidesFor(item), index } : null;
    renderPreview();
  }

  function renderStage(host, slide, opts = {}) {
    const key = JSON.stringify([slide, !!opts.hideText, !!opts.hideBg, !!opts.hideMedia, st.ver]);
    if (host._key === key) return;
    host._key = key;
    S.renderSlide(host, slide, { style: st.settings.style, muted: true, ...opts });
    host._tk = null;
    host._fx = null;
  }

  /** Each song section gets its own colour so the shape of a song reads at a glance. */
  const SECTION_COLORS = [
    [/^pre[- ]?chorus/i, '#a77bf0'],
    [/^(chorus|refrain|c\d*$)/i, '#e06c9f'],
    [/^(verse|v\d+$)/i, '#5e8ef0'],
    [/^(bridge|b\d*$)/i, '#3fb6a8'],
    [/^(tag|ending|outro|intro|coda|vamp|interlude|instrumental|hook)/i, '#8c9aa8'],
  ];
  function sectionColor(s) {
    if (s.caption) return '#c9a26b'; // scripture
    const label = (s.label || '').trim();
    for (const [re, c] of SECTION_COLORS) if (re.test(label)) return c;
    return '';
  }

  function renderThumbs(host, p, which) {
    if (!p) {
      host.innerHTML = `<div class="slides-empty">${which === 'live' ? 'Nothing live. Pick something and press <b>Go live</b>.' : 'Click a song, verse or media item to preview it here.'}</div>`;
      host._key = null;
      return;
    }
    if (host._key !== p.item || host._ver !== st.ver || host._n !== p.slides.length) {
      host.innerHTML = '';
      p.slides.forEach((s, i) => {
        const b = document.createElement('button');
        b.className = 'thumb';
        b.dataset.i = i;
        const sl = document.createElement('div');
        b.append(sl);
        b.style.setProperty('--sec', sectionColor(s));
        b.insertAdjacentHTML('beforeend', `<span class="num">${i + 1}</span><span class="tlabel"><i></i>${esc(s.label || (s.text || '').split('\n')[0] || '')}</span>`);
        host.append(b);
        S.renderSlide(sl, s, { thumb: true, style: st.settings.style });
      });
      if (!p.slides.length) host.innerHTML = '<div class="slides-empty">This item has no slides yet.</div>';
      host._key = p.item; host._ver = st.ver; host._n = p.slides.length;
    }
    host.querySelectorAll('.thumb').forEach((t) => t.classList.toggle('sel', +t.dataset.i === p.index));
    host.querySelector('.thumb.sel')?.scrollIntoView({ block: 'nearest' });
  }

  function renderPreview() {
    const p = st.preview;
    $('#previewTitle').textContent = p ? itemTitle(p.item) : 'Nothing selected';
    $('#btnEditPreview').hidden = !(p && p.item.type === 'song');
    $('#btnGoLive').disabled = !p || !p.slides.length;
    renderStage($('#previewStage'), p ? p.slides[p.index] : null);
    // Videos in Preview get their own controls so you can find the right moment before going live.
    const pv = $('#previewStage .sl-media video');
    if (pv && !pv.controls) {
      pv.controls = true;
      pv.autoplay = false;
      pv.pause();
      pv.loop = false;
    }
    renderThumbs($('#previewSlides'), p, 'preview');
    $$('#schedule li').forEach((li) => li.classList.toggle('sel', !!p && li.dataset.uid === p.item.uid));
  }

  // ---------- live ----------
  /** True when the output should show the standby screen. */
  const showingStandby = () => st.standby || (!st.live && !(multiOn() && st.wins.some(Boolean)) && st.settings.standbyIdle);

  // ---- multi-window helpers ----
  const multiOn = () => (st.settings.multi?.mode || 'single') !== 'single';
  const multiActive = () => multiOn() && !showingStandby();
  const slideOf = (L) => (L ? L.slides[L.index] || null : null);
  /** Window 1 and window 2's slides, whichever one is being controlled. */
  const winSlides = () => (st.focus === 0 ? [slideOf(st.live), slideOf(st.wins[1])] : [slideOf(st.wins[0]), slideOf(st.live)]);

  function livePayload() {
    const L = st.live;
    return {
      slide: L ? L.slides[L.index] || null : null,
      black: st.black,
      clear: st.clear,
      clearBg: st.hideBg,
      clearMedia: st.hideMedia,
      filters: st.settings.filters,
      hideFilters: st.hideFilters,
      standby: showingStandby() ? standbySlide() : null,
      style: st.settings.style,
      fade: st.settings.fade,
      transition: st.settings.transition,
      ticker: st.settings.ticker,
      video: st.settings.video,
      multi: multiActive() ? { ...st.settings.multi, slides: winSlides() } : null,
    };
  }

  function pushLive() {
    invoke('set_live', { payload: livePayload() });
    renderLive();
  }

  function renderLive() {
    const L = st.live;
    $('#liveTitle').textContent = (multiOn() && !st.standby ? `Window ${st.focus + 1}: ` : '') + (st.standby ? 'Standby screen' : L ? itemTitle(L.item) : multiOn() ? 'empty' : st.settings.standbyIdle ? 'Standby (nothing live)' : 'Nothing live');
    $('#livePanel').classList.toggle('is-live', st.outputOn && !st.black);
    let slide = L ? L.slides[L.index] : null;
    if (showingStandby()) slide = standbySlide();
    if (st.black) slide = null;
    const stage = $('#liveStage');
    const standbyOn = showingStandby();
    const multi = multiActive() && !st.black;
    renderStage(stage, multi ? null : slide, { hideText: st.clear && !standbyOn, hideBg: st.hideBg && !standbyOn, hideMedia: st.hideMedia && !standbyOn });
    S.renderMulti(stage, multi ? { ...st.settings.multi, slides: winSlides() } : null, { style: st.settings.style, hideText: st.clear, hideBg: st.hideBg, hideMedia: st.hideMedia, focus: st.focus, labels: true, ver: st.ver });
    renderMultiControls(stage, multi);
    S.renderTicker(stage, st.black ? null : st.settings.ticker);
    S.renderFilters(stage, st.black || st.hideFilters ? null : st.settings.filters);
    $('#btnLayerFx').classList.toggle('off', !!st.hideFilters);
    $('#btnLayerFx').classList.toggle('lit', !st.hideFilters && !!st.settings.filters.active.length);
    renderThumbs($('#liveSlides'), L, 'live');
    renderNext();
    // Layer buttons: struck through when that layer is hidden, filled when a mode is on.
    $('#btnClearText').classList.toggle('off', st.clear);
    $('#btnLayerBg').classList.toggle('off', !!st.hideBg);
    $('#btnLayerMedia').classList.toggle('off', !!st.hideMedia);
    $('#btnBlack').classList.toggle('on', st.black);
    $('#btnStandby').classList.toggle('on', st.standby);
    const cur = L && L.slides[L.index];
    const isVideo = !!cur && cur.kind === 'media' && cur.media.type === 'video' && !st.black && !st.standby && !multiOn();
    $('#videoBar').hidden = !isVideo;
    if (isVideo) {
      if (st.live._vkey !== cur) { st.live._vkey = cur; Object.assign(vid, { loop: cur.media.loop !== false && !!cur.media.loop, time: +cur.media.start || 0, endedHandled: false }); }
      renderVideoBar();
    }
    const g = L && L.item.type === 'group' && groupById(L.item.id);
    $('#autoBar').hidden = !g;
    if (g) {
      $('#autoInterval').value = String(g.interval || 5);
      $('#autoLoop').checked = g.loop !== false;
      $('#btnAutoPlay').classList.toggle('on', st.auto.on);
      setIcon($('#btnAutoPlay [data-icon]'), st.auto.on ? 'pause' : 'play');
      $('#btnAutoPlay span:last-child').textContent = st.auto.on ? 'Playing' : 'Auto-play';
    }
    $('#btnTicker').classList.toggle('on', !!st.settings.ticker.on);
    $('#liveTransition').value = st.settings.transition;
    $$('#schedule li').forEach((li) => li.classList.toggle('is-live', !!L && li.dataset.uid === L.item.uid));
  }

  /** The slide that will come next: the next slide of what's live, else the first slide of the next service item. */
  function upcoming() {
    const L = st.live;
    if (L && L.index < L.slides.length - 1) return { slide: L.slides[L.index + 1], label: L.slides[L.index + 1].label || `Slide ${L.index + 2}` };
    const i = L ? st.schedule.findIndex((x) => x.uid === L.item.uid) : -1;
    const nextItem = i >= 0 ? st.schedule[i + 1] : null;
    if (nextItem) {
      const s = slidesFor(nextItem)[0];
      if (s) return { slide: s, label: itemTitle(nextItem) };
    }
    return null;
  }
  function renderNext() {
    const n = upcoming();
    $('#nextLabel').textContent = n ? n.label : '';
    renderStage($('#nextStage'), n ? n.slide : null, { thumb: true });
  }

  // ---- slide group auto-play ----
  function stopAuto() {
    clearInterval(st.auto.timer);
    st.auto.on = false;
    st.auto.timer = null;
    $('#autoStatus').textContent = '';
  }
  function startAuto() {
    const L = st.live;
    const g = L && L.item.type === 'group' && groupById(L.item.id);
    if (!g) return;
    clearInterval(st.auto.timer);
    st.auto.on = true;
    const secs = g.interval || 5;
    st.auto.next = Date.now() + secs * 1000;
    st.auto.timer = setInterval(() => {
      if (!st.live || st.live.item.type !== 'group') return stopAuto(), renderLive();
      const left = Math.ceil((st.auto.next - Date.now()) / 1000);
      $('#autoStatus').textContent = `next in ${Math.max(0, left)}s`;
      if (Date.now() < st.auto.next) return;
      const last = st.live.index >= st.live.slides.length - 1;
      if (last && g.loop === false) { stopAuto(); renderLive(); return; }
      st.live.index = last ? 0 : st.live.index + 1;
      st.auto.next = Date.now() + (g.interval || 5) * 1000;
      st.black = st.standby = false;
      pushLive();
    }, 250);
    renderLive();
  }

  async function goLive(index) {
    const p = st.preview;
    if (!p || !p.slides.length) return;
    stopAuto();
    const idx = index ?? p.index;
    // A video scrubbed in Preview goes live from that point.
    const pv = $('#previewStage .sl-media video');
    const slides = p.slides.map((s, i) => (i === idx && s.kind === 'media' && s.media.type === 'video' && pv && pv.currentTime > 0.5
      ? { ...s, media: { ...s.media, start: pv.currentTime } } : s));
    if (pv) pv.pause();
    st.live = { item: p.item, slides, index: idx };
    st.black = st.clear = st.standby = false;
    await ensureOutput(false);
    const g = p.item.type === 'group' && groupById(p.item.id);
    if (g && g.interval) startAuto();
    pushLive();
  }

  function setLiveIndex(i) {
    const L = st.live;
    if (!L) return;
    L.index = Math.max(0, Math.min(L.slides.length - 1, i));
    st.standby = false; st.black = false;
    if (st.auto.on) st.auto.next = Date.now() + ((groupById(L.item.id)?.interval || 5) * 1000);
    pushLive();
  }

  function step(dir) {
    if (st.live) return setLiveIndex(st.live.index + dir);
    if (st.preview) {
      st.preview.index = Math.max(0, Math.min(st.preview.slides.length - 1, st.preview.index + dir));
      renderPreview();
    }
  }

  function toggleMode(mode) {
    st[mode] = !st[mode];
    if (mode === 'black' && st.black) st.standby = false;
    if (mode === 'standby' && st.standby) st.black = false;
    pushLive();
  }

  /** Clear every layer: nothing live, all layers visible again, scrolling message off. */
  function clearAll() {
    stopAuto();
    st.live = null;
    st.wins = [null, null];
    st.black = st.clear = st.standby = st.hideBg = st.hideMedia = st.hideFilters = false;
    if (st.settings.filters.active.length) { st.settings.filters.active = []; save('settings'); renderFilterTab(); }
    if (st.settings.ticker.on) { st.settings.ticker.on = false; save('settings'); }
    pushLive();
  }

  function toggleLayer(key) {
    st[key] = !st[key];
    pushLive();
  }

  // ---------- multi-window ----------
  const LAYOUTS = [
    ['single', 'single', 'One slide (normal)'],
    ['split', 'windows', 'Two side by side'],
    ['stack', 'stack', 'Two, one above the other'],
    ['pip', 'pip', 'Picture in picture'],
  ];
  /** Choose which window Go live, the arrow keys and the slide list control. */
  function focusWin(i) {
    if (i === st.focus || !multiOn()) return;
    stopAuto();
    st.wins[st.focus] = st.live;
    st.live = st.wins[i];
    st.wins[i] = null;
    st.focus = i;
    pushLive();
  }
  function setLayout(mode) {
    const was = multiOn();
    if (mode === 'single') {
      // back to one slide: window 1 carries on, window 2 is cleared
      if (st.focus === 1) { stopAuto(); st.live = st.wins[0]; st.focus = 0; }
      st.wins = [null, null];
    } else if (!was) {
      // window 2 starts with the same slide so nothing jumps; change it from Preview
      st.wins = [null, st.live ? { ...st.live } : null];
    }
    st.settings.multi = { ...S.MULTI_DEFAULT, ...st.settings.multi, mode };
    save('settings');
    pushLive();
    if (mode !== 'single' && !was) toast('Two windows: pick 1 or 2 above the live screen, then Go live sends to that window');
  }
  $('#btnLayout').onclick = (e) => {
    const r = e.currentTarget.getBoundingClientRect();
    const cur = st.settings.multi?.mode || 'single';
    showMenu(r.left - 150, r.bottom + 4, LAYOUTS.map(([mode, icon, label]) => ({ icon, label: (cur === mode ? '✓ ' : '') + label, action: () => setLayout(mode) })));
  };
  $('#winTabs').addEventListener('click', (e) => { const b = e.target.closest('[data-win]'); if (b) focusWin(+b.dataset.win); });

  /** Window tabs, the layout button and the drag handles on the live monitor. */
  function renderMultiControls(stage, active) {
    const m = st.settings.multi || S.MULTI_DEFAULT;
    const on = multiOn();
    $('#winTabs').hidden = !on;
    const has = winSlides();
    $$('#winTabs .win-tab').forEach((b, i) => { b.classList.toggle('active', st.focus === i); b.classList.toggle('filled', !!has[i]); });
    const icon = LAYOUTS.find((l) => l[0] === m.mode)?.[1] || 'single';
    const btn = $('#btnLayout');
    // always says Split so new users can find it; the icon shows the current layout
    if (btn.dataset.ic !== icon) { btn.dataset.ic = icon; btn.innerHTML = S.icon(on ? icon : 'windows') + '<span>Split</span>'; }
    btn.classList.toggle('lit', on);
    let ed = stage.querySelector(':scope > .mw-edit');
    if (!active) { ed?.remove(); return; }
    if (!ed || ed.dataset.mode !== m.mode) { ed?.remove(); ed = buildMultiEditor(stage, m.mode); }
    const rects = S.multiRects(m);
    if (m.mode === 'pip') {
      const [l, t, w, h] = rects[1];
      Object.assign(ed.firstChild.style, { left: l + '%', top: t + '%', width: w + '%', height: h + '%' });
    } else {
      const pos = clamp(+m.ratio || 50, 20, 80) + '%';
      ed.firstChild.style[m.mode === 'split' ? 'left' : 'top'] = pos;
    }
  }
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

  function buildMultiEditor(stage, mode) {
    const ed = document.createElement('div');
    ed.className = 'mw-edit';
    ed.dataset.mode = mode;
    ed.innerHTML = mode === 'pip'
      ? '<div class="mw-pipbox" title="Drag to move. Drag the corner or scroll to resize."><i class="mw-corner"></i></div>'
      : `<div class="mw-div ${mode}" title="Drag to resize the two windows. Double-click to make them equal."></div>`;
    stage.append(ed);
    const h = ed.firstChild;
    let push = 0;
    const update = (patch) => {
      const m = st.settings.multi;
      st.settings.multi = { ...m, ...patch, pip: { ...m.pip, ...(patch.pip || {}) } };
      renderMultiControls(stage, true);
      S.renderMulti(stage, { ...st.settings.multi, slides: winSlides() }, { style: st.settings.style, hideText: st.clear, hideBg: st.hideBg, hideMedia: st.hideMedia, focus: st.focus, labels: true, ver: st.ver });
      if (!push) push = setTimeout(() => { push = 0; invoke('set_live', { payload: livePayload() }); }, 30);
    };
    const pct = (e) => { const r = stage.getBoundingClientRect(); return [((e.clientX - r.left) / r.width) * 100, ((e.clientY - r.top) / r.height) * 100]; };
    let drag = null;
    h.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      h.setPointerCapture(e.pointerId);
      const [x, y] = pct(e);
      const p = S.multiRects(st.settings.multi)[1];
      drag = { corner: e.target.classList.contains('mw-corner'), x, y, cx: p[0] + p[2] / 2, cy: p[1] + p[3] / 2, w: p[2] };
      if (mode === 'pip' && !drag.corner) focusWin(1);
    });
    h.addEventListener('pointermove', (e) => {
      if (!drag) return;
      const [x, y] = pct(e);
      if (mode === 'split') update({ ratio: clamp(x, 20, 80) });
      else if (mode === 'stack') update({ ratio: clamp(y, 20, 80) });
      else if (drag.corner) {
        // like a Windows window: the top-left corner stays put
        const w2 = clamp(drag.w + Math.max(x - drag.x, y - drag.y), 15, 60);
        const left = drag.cx - drag.w / 2, top = drag.cy - drag.w / 2;
        update({ pip: { w: w2, x: left + w2 / 2, y: top + w2 / 2 } });
      }
      else update({ pip: { x: drag.cx + x - drag.x, y: drag.cy + y - drag.y } });
    });
    const end = () => { if (drag) { drag = null; save('settings'); pushLive(); } };
    h.addEventListener('pointerup', end);
    h.addEventListener('pointercancel', end);
    h.addEventListener('dblclick', () => { if (mode !== 'pip') { update({ ratio: 50 }); save('settings'); } });
    h.addEventListener('wheel', (e) => {
      if (mode !== 'pip') return;
      e.preventDefault();
      update({ pip: { w: clamp((+st.settings.multi.pip.w || 36) + (e.deltaY < 0 ? 2 : -2), 15, 60) } });
      clearTimeout(h._sv); h._sv = setTimeout(() => save('settings'), 400);
    }, { passive: false });
    return ed;
  }
  // Click a window on the live monitor to control it.
  $('#liveStage').addEventListener('click', (e) => {
    if (!multiActive() || e.target.closest('.mw-edit > *')) return;
    const r = $('#liveStage').getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * 100, y = ((e.clientY - r.top) / r.height) * 100;
    const [, b] = S.multiRects(st.settings.multi);
    focusWin(x >= b[0] && x <= b[0] + b[2] && y >= b[1] && y <= b[1] + b[3] ? 1 : 0);
  });

  function toggleTicker(force) {
    const t = st.settings.ticker;
    t.text = $('#tickerText').value.trim();
    t.on = force ?? !t.on;
    if (t.on && !t.text) { t.on = false; toast('Type a scrolling message first'); $('#tickerText').focus(); }
    save('settings');
    pushLive();
  }

  /** Re-derive slides after songs/media/settings change. */
  function refreshItems() {
    st.ver++;
    for (const k of ['preview', 'live']) {
      const p = st[k];
      if (!p) continue;
      p.slides = slidesFor(p.item);
      p.index = Math.min(p.index, Math.max(0, p.slides.length - 1));
    }
    renderPreview();
    pushLive();
    renderSchedule();
  }

  // ---------- output / displays (one or more live screens) ----------
  async function refreshDisplays() {
    try { st.displays = await invoke('list_displays'); } catch (e) { st.displays = []; toast('Could not read displays: ' + e, true); }
    renderDisplayLabel();
  }

  /**
   * The screens the user picked, as current display ids. Windows can renumber screens after they
   * are unplugged (DISPLAY2 becomes DISPLAY3), so fall back to matching by monitor name and size.
   */
  const savedScreens = () => {
    const list = st.settings.outputScreens?.length
      ? st.settings.outputScreens
      : (st.settings.outputDisplays || []).map((id) => ({ id }));
    return list.map((s) => {
      if (st.displays.some((d) => d.id === s.id && (!s.name || d.name === s.name))) return s.id;
      const byName = s.name && st.displays.find((d) => d.name === s.name && d.width === s.w && d.height === s.h);
      return byName ? byName.id : s.id;
    });
  };
  const screenName = (d) => `${d.number} · ${d.name}`;

  function renderDisplayLabel() {
    const ids = st.outputs.length ? st.outputs : savedScreens();
    const ds = ids.map((id) => st.displays.find((x) => x.id === id)).filter(Boolean);
    $('#displayLabel').textContent = ds.length === 1 ? screenName(ds[0])
      : ds.length > 1 ? `${ds.length} screens · ${ds.map((d) => d.number).join(' + ')}`
      : !st.displays.length ? 'Checking screens…'
      : ids.length ? `Screen ${ids.map((id) => (id.match(/(\d+)$/) || [])[1] || '').filter(Boolean).join(' + ') || ''} not connected`.replace('Screen  not', 'Screen not')
      : 'Choose display';
  }

  function updateOutputUi() {
    st.outputOn = st.outputs.length > 0;
    $('#btnOutput').classList.toggle('on', st.outputOn);
    $('#outputLabel').textContent = !st.outputOn ? 'Output off' : st.outputs.length > 1 ? `Output on · ${st.outputs.length}` : 'Output on';
    renderDisplayLabel();
    renderLive();
  }

  async function openOutputs(ids) {
    try {
      st.outputs = await invoke('open_outputs', { ids });
      st.settings.outputDisplays = st.outputs.slice();
      st.settings.outputScreens = st.outputs.map((id) => {
        const d = st.displays.find((x) => x.id === id);
        return { id, name: d?.name, w: d?.width, h: d?.height };
      });
      st.wantOutput = true;
      save('settings');
      updateOutputUi();
      setTimeout(pushLive, 300);
      return true;
    } catch (e) {
      toast('Could not open output: ' + e, true);
      return false;
    }
  }

  /** Make sure the live output is showing. `askUser` = open the picker if we can't decide. */
  async function ensureOutput(askUser) {
    if (st.outputOn) return true;
    await refreshDisplays();
    const connected = savedScreens().filter((id) => st.displays.some((d) => d.id === id && !d.hasControl));
    if (connected.length) return openOutputs(connected);
    const other = st.displays.find((d) => !d.hasControl);
    if (other) return openOutputs([other.id]);
    if (askUser) openDisplays();
    else toast('Only one screen found — click “Live screen” to choose where the output goes.');
    return false;
  }

  async function openDisplays() {
    await refreshDisplays();
    const start = (st.outputs.length ? st.outputs : savedScreens()).filter((id) => st.displays.some((d) => d.id === id));
    if (!start.length) { const d = st.displays.find((x) => !x.hasControl) || st.displays[0]; if (d) start.push(d.id); }
    st.pending = new Set(start);
    renderDisplayMap();
    const dlg = $('#displayDialog');
    if (!dlg.open) dlg.showModal();
  }

  function renderDisplayMap() {
    const map = $('#displayMap');
    map.innerHTML = '';
    const ds = st.displays;
    if (!ds.length) { map.innerHTML = '<div class="empty-state">No displays found.</div>'; $('#displayDetail').innerHTML = ''; return; }
    const minX = Math.min(...ds.map((d) => d.x)), minY = Math.min(...ds.map((d) => d.y));
    const maxX = Math.max(...ds.map((d) => d.x + d.width)), maxY = Math.max(...ds.map((d) => d.y + d.height));
    const W = map.clientWidth || 800, H = map.clientHeight || 300, pad = 28;
    const sc = Math.min((W - pad * 2) / (maxX - minX), (H - pad * 2) / (maxY - minY));
    const offX = (W - (maxX - minX) * sc) / 2, offY = (H - (maxY - minY) * sc) / 2;
    for (const d of ds) {
      const on = st.pending.has(d.id);
      const b = document.createElement('button');
      b.className = 'screen' + (on ? ' sel' : '');
      Object.assign(b.style, {
        left: offX + (d.x - minX) * sc + 4 + 'px', top: offY + (d.y - minY) * sc + 4 + 'px',
        width: d.width * sc - 8 + 'px', height: d.height * sc - 8 + 'px',
      });
      const tags = [];
      if (st.outputs.includes(d.id)) tags.push('<i class="live">LIVE</i>');
      if (d.hasControl) tags.push('<i>Controls are here</i>');
      if (d.primary) tags.push('<i>Main</i>');
      b.innerHTML = `<span class="tick">${on ? S.icon('check') : ''}</span><span class="n">${d.number}</span><span class="nm">${esc(d.name)}</span><span class="tags">${tags.join('')}</span>`;
      b.title = on ? 'Click to stop using this screen' : 'Click to also show live on this screen';
      b.onclick = () => { on ? st.pending.delete(d.id) : st.pending.add(d.id); renderDisplayMap(); };
      map.append(b);
    }
    const chosen = ds.filter((d) => st.pending.has(d.id));
    const facts = (d) => `<div class="facts"><span>${d.number}. ${esc(d.name)}</span><span>${d.width} × ${d.height}</span>${d.connection ? `<span>${esc(d.connection)}</span>` : ''}</div>`;
    $('#displayDetail').innerHTML = chosen.length
      ? `<div class="big">${chosen.length === 1 ? 'Live on 1 screen' : `Live on ${chosen.length} screens`}</div>${chosen.map(facts).join('')}
         ${chosen.some((d) => d.hasControl) ? '<div class="warn">The Slides Forever control window is on a chosen screen — the output will cover it. Press Esc on that screen to close it.</div>' : ''}`
      : '<div class="muted">Click one or more screens above. Live will show on every screen you tick.</div>';
    $('#btnUseDisplay').disabled = !chosen.length;
    $('#btnUseDisplay').lastChild.textContent = chosen.length > 1 ? `Send live to ${chosen.length} screens` : 'Send live output here';
  }

  window.addEventListener('resize', debounce(() => { if ($('#displayDialog').open) renderDisplayMap(); }, 100));

  async function useDisplay() {
    // keep the screens in the order they appear (left to right); the first one plays video sound
    const ids = st.displays.filter((d) => st.pending.has(d.id)).map((d) => d.id);
    if (!ids.length) return;
    if (await openOutputs(ids)) {
      $('#displayDialog').close();
      const names = st.displays.filter((d) => ids.includes(d.id)).map(screenName);
      toast(`Live output is on ${names.join(' and ')}`);
    }
  }

  // ---------- schedule ----------
  function addToSchedule(item, at) {
    const entry = { ...structuredClone(item), uid: uid() };
    if (at == null || at > st.schedule.length) st.schedule.push(entry); else st.schedule.splice(at, 0, entry);
    save('schedule');
    renderSchedule();
    toast(`Added “${itemTitle(entry)}” to the service`);
  }

  function renderSchedule() {
    const ol = $('#schedule');
    ol.innerHTML = '';
    st.schedule.forEach((item, i) => {
      const li = document.createElement('li');
      li.dataset.uid = item.uid;
      li.dataset.i = i;
      li.draggable = true;
      li.innerHTML = `<span class="grip">${S.icon('grip')}</span><span class="kind ${kindClass(item)}">${S.icon(kindIcon(item))}</span>
        <span class="txt"><b>${esc(itemTitle(item))}</b><small>${esc(itemSub(item))}</small></span>
        <button class="icon-btn rm" title="Remove">${S.icon('x')}</button>`;
      if (st.preview && st.preview.item.uid === item.uid) li.classList.add('sel');
      if (st.live && st.live.item.uid === item.uid) li.classList.add('is-live');
      ol.append(li);
    });
    $('#scheduleEmpty').hidden = st.schedule.length > 0;
    renderServiceName();
  }

  $('#schedule').addEventListener('click', (e) => {
    const li = e.target.closest('li');
    if (!li) return;
    const i = +li.dataset.i;
    if (e.target.closest('.rm')) {
      st.schedule.splice(i, 1);
      save('schedule');
      renderSchedule();
      return;
    }
    setPreview(st.schedule[i]);
  });
  $('#schedule').addEventListener('dblclick', (e) => {
    const li = e.target.closest('li');
    if (!li || e.target.closest('.rm')) return;
    setPreview(st.schedule[+li.dataset.i]);
    goLive(0);
  });
  $('#schedule').addEventListener('contextmenu', (e) => {
    const li = e.target.closest('li');
    if (!li) return;
    const i = +li.dataset.i;
    const item = st.schedule[i];
    const menu = [
      { icon: 'eye', label: 'Preview', action: () => setPreview(item) },
      { icon: 'arrow', label: 'Go live', action: () => { setPreview(item); goLive(0); } },
      { icon: 'up', label: 'Move up', action: () => moveSched(i, i - 1) },
      { icon: 'down', label: 'Move down', action: () => moveSched(i, i + 1) },
    ];
    if (item.type === 'song') menu.push({ icon: 'edit', label: 'Edit song', action: () => openSongEditor(songById(item.id)) });
    menu.push('-', { icon: 'x', label: 'Remove from service', danger: true, action: () => { st.schedule.splice(i, 1); save('schedule'); renderSchedule(); } });
    showMenu(e.clientX, e.clientY, menu);
  });
  function moveSched(from, to) {
    if (to < 0 || to >= st.schedule.length) return;
    const [it] = st.schedule.splice(from, 1);
    st.schedule.splice(to, 0, it);
    save('schedule');
    renderSchedule();
  }

  // drag & drop into / within the schedule
  const DND = 'application/x-shine';
  function dragItem(e, item) { e.dataTransfer.setData(DND, JSON.stringify(item)); e.dataTransfer.effectAllowed = 'copy'; }
  $('#schedule').addEventListener('dragstart', (e) => {
    const li = e.target.closest('li');
    if (li) { e.dataTransfer.setData('application/x-shine-move', li.dataset.i); e.dataTransfer.effectAllowed = 'move'; }
  });
  const schedPanel = $('.schedule-panel');
  function dropIndex(e) {
    const lis = $$('#schedule li');
    for (const li of lis) {
      const r = li.getBoundingClientRect();
      if (e.clientY < r.top + r.height / 2) return +li.dataset.i;
    }
    return st.schedule.length;
  }
  schedPanel.addEventListener('dragover', (e) => {
    const types = e.dataTransfer.types;
    if (!types.includes(DND) && !types.includes('application/x-shine-move')) return;
    e.preventDefault();
    schedPanel.classList.add('drag-over');
    const idx = dropIndex(e);
    $$('#schedule li').forEach((li) => li.classList.toggle('drop-before', +li.dataset.i === idx));
  });
  schedPanel.addEventListener('dragleave', (e) => {
    if (!schedPanel.contains(e.relatedTarget)) {
      schedPanel.classList.remove('drag-over');
      $$('#schedule li').forEach((li) => li.classList.remove('drop-before'));
    }
  });
  schedPanel.addEventListener('drop', (e) => {
    e.preventDefault();
    schedPanel.classList.remove('drag-over');
    const idx = dropIndex(e);
    const move = e.dataTransfer.getData('application/x-shine-move');
    if (move !== '') {
      const from = +move;
      const [it] = st.schedule.splice(from, 1);
      st.schedule.splice(from < idx ? idx - 1 : idx, 0, it);
      save('schedule');
      renderSchedule();
      return;
    }
    const data = e.dataTransfer.getData(DND);
    if (data) addToSchedule(JSON.parse(data), idx);
  });

  $('#btnClearSchedule').onclick = async () => {
    if (!st.schedule.length) return;
    if (await ask('Remove every item from this service? Your songs and media stay in the library, and saved services are not changed.', 'Clear service')) {
      startNewService();
    }
  };

  // ---------- saved services ----------
  const currentService = () => st.services.find((s) => s.id === st.settings.currentServiceId) || null;
  const itemsKey = (items) => JSON.stringify(items.map(({ uid, ...rest }) => rest));
  const isDirty = () => {
    const cur = currentService();
    return cur ? itemsKey(cur.items) !== itemsKey(st.schedule) : st.schedule.length > 0;
  };

  function renderServiceName() {
    const el = $('#serviceName');
    const cur = currentService();
    el.textContent = cur ? cur.name : st.schedule.length ? 'Not saved yet' : 'New service';
    el.title = cur ? (isDirty() ? 'Unsaved changes — press Save' : 'Saved') : '';
    el.classList.toggle('dirty', isDirty());
  }

  function nextSundayName() {
    const d = new Date();
    d.setDate(d.getDate() + ((7 - d.getDay()) % 7));
    return d.toLocaleDateString(undefined, { weekday: 'long', day: 'numeric', month: 'long' });
  }

  function openSaveService() {
    const cur = currentService();
    $('#svcName').value = cur ? cur.name : nextSundayName();
    $('#svcSaveNote').textContent = cur
      ? 'Keep the name to update this service, or type a new name to save a separate copy.'
      : 'Saved services live in your library folder, so you can open them again any time.';
    $('#saveServiceDialog').showModal();
    setTimeout(() => $('#svcName').select(), 30);
  }

  function saveServiceAs(name) {
    name = name.trim() || nextSundayName();
    let svc = st.services.find((s) => s.name.toLowerCase() === name.toLowerCase());
    if (!svc) {
      svc = { id: uid(), name, created: Date.now() };
      st.services.push(svc);
    }
    Object.assign(svc, { name, items: structuredClone(st.schedule), updated: Date.now() });
    st.settings.currentServiceId = svc.id;
    save('services');
    save('settings');
    renderServiceName();
    toast(`Saved “${name}”`);
  }

  $('#btnSaveService').onclick = openSaveService;
  $('#saveServiceForm').addEventListener('submit', (e) => {
    e.preventDefault();
    $('#saveServiceDialog').close();
    saveServiceAs($('#svcName').value);
  });

  function startNewService() {
    st.schedule = [];
    st.settings.currentServiceId = null;
    save('schedule');
    save('settings');
    renderSchedule();
  }

  async function confirmLeaveCurrent() {
    if (!isDirty()) return true;
    return ask('The current service has changes that aren’t saved. Continue anyway? (Press Save first to keep them.)', 'Continue');
  }

  function renderServices() {
    const q = $('#svcSearch').value.trim().toLowerCase();
    const list = st.services
      .filter((s) => !q || s.name.toLowerCase().includes(q))
      .sort((a, b) => (b.updated || 0) - (a.updated || 0));
    const host = $('#servicesList');
    if (!list.length) {
      host.innerHTML = `<div class="empty-state">${S.icon('folder')}<b>${st.services.length ? 'No services match' : 'No saved services yet'}</b><br />Build a service and press the ${S.icon('save', 'inline')} Save button to keep it.</div>`;
      return;
    }
    host.innerHTML = list.map((s) => {
      const when = new Date(s.updated || s.created).toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
      const titles = s.items.slice(0, 4).map(itemTitle).join(' · ');
      return `<div class="svc-row${s.id === st.settings.currentServiceId ? ' current' : ''}" data-id="${s.id}">
        <span class="badge">${S.icon('list')}</span>
        <span class="txt"><b>${esc(s.name)}</b><small>${s.items.length} item${s.items.length === 1 ? '' : 's'} · saved ${when}${titles ? ' · ' + esc(titles) : ''}</small></span>
        <button class="btn primary" data-act="open">${S.icon('folder')}Open</button>
        <button class="icon-btn" data-act="delete" title="Delete">${S.icon('trash')}</button>
      </div>`;
    }).join('');
  }
  $('#btnServices').onclick = () => { $('#svcSearch').value = ''; renderServices(); $('#servicesDialog').showModal(); };
  $('#svcSearch').addEventListener('input', debounce(renderServices, 120));
  $('#servicesList').addEventListener('click', async (e) => {
    const row = e.target.closest('.svc-row');
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (!row || !act) return;
    const svc = st.services.find((s) => s.id === row.dataset.id);
    if (act === 'open') {
      if (svc.id !== st.settings.currentServiceId && !(await confirmLeaveCurrent())) return;
      st.schedule = structuredClone(svc.items).map((it) => ({ ...it, uid: uid() }));
      st.settings.currentServiceId = svc.id;
      // keep the saved copy's uids in step so the service doesn't look "changed"
      svc.items = structuredClone(st.schedule);
      save('schedule'); save('settings'); save('services');
      renderSchedule();
      $('#servicesDialog').close();
      toast(`Opened “${svc.name}”`);
    } else if (act === 'delete') {
      if (!(await ask(`Delete the saved service “${svc.name}”? Your songs and media are not affected.`))) return;
      st.services = st.services.filter((s) => s.id !== svc.id);
      if (st.settings.currentServiceId === svc.id) st.settings.currentServiceId = null;
      save('services'); save('settings');
      renderServices();
      renderServiceName();
    }
  });
  $('#btnNewService').onclick = async () => {
    if (!(await confirmLeaveCurrent())) return;
    startNewService();
    $('#servicesDialog').close();
    toast('Started a new service');
  };

  // ---------- library tabs ----------
  $$('.lib-tab').forEach((t) => (t.onclick = () => showTab(t.dataset.tab)));
  function showTab(name) {
    $$('.lib-tab').forEach((x) => x.classList.toggle('active', x.dataset.tab === name));
    $$('.lib-page').forEach((x) => x.classList.toggle('active', x.dataset.page === name));
    const input = { songs: '#songSearch', bible: '#bibleSearch', media: '#mediaSearch', slides: '#groupSearch' }[name];
    if (name === 'filters') renderFilterTab();
    setTimeout(() => $(input)?.focus(), 0);
  }

  // ---------- songs ----------
  function firstLine(song) {
    const s = songSections(song.lyrics)[0];
    return s ? s.text.split('\n')[0] : '';
  }
  function highlight(text, q) {
    if (!q) return esc(text);
    const i = text.toLowerCase().indexOf(q);
    if (i < 0) return esc(text);
    return esc(text.slice(0, i)) + '<mark>' + esc(text.slice(i, i + q.length)) + '</mark>' + esc(text.slice(i + q.length));
  }
  function filteredSongs() {
    const q = $('#songSearch').value.trim().toLowerCase();
    let list = st.songs;
    if (q) {
      const t = list.filter((s) => s.title.toLowerCase().includes(q));
      const l = list.filter((s) => !s.title.toLowerCase().includes(q) && ((s.lyrics || '').toLowerCase().includes(q) || (s.author || '').toLowerCase().includes(q)));
      list = [...t, ...l];
    } else {
      list = [...list].sort((a, b) => a.title.localeCompare(b.title));
    }
    return { list, q };
  }
  function renderSongs() {
    const { list, q } = filteredSongs();
    const host = $('#songList');
    $('#songCount').textContent = `${st.songs.length} song${st.songs.length === 1 ? '' : 's'}`;
    if (!list.length) {
      host.innerHTML = st.songs.length
        ? `<div class="empty-state">${S.icon('search')}<b>No songs match “${esc(q)}”</b></div>`
        : `<div class="empty-state">${S.icon('music')}<b>Your song library is empty</b><br />Click <b>New song</b> to type one in, or <b>Import .txt</b> to bring songs in.</div>`;
      return;
    }
    const shown = list.slice(0, 600);
    host.innerHTML = shown.map((s) => {
      let sub = firstLine(s);
      if (q && !s.title.toLowerCase().includes(q)) {
        const line = (s.lyrics || '').split('\n').find((l) => l.toLowerCase().includes(q));
        if (line) sub = line;
      }
      return `<div class="song${st.selSong === s.id ? ' sel' : ''}" draggable="true" data-id="${s.id}">
        <span class="note">${S.icon('music')}</span>
        <span class="txt"><b>${highlight(s.title, q)}</b><small>${highlight(sub, q)}</small></span>
        <span class="acts">
          <button class="icon-btn" data-act="add" title="Add to service">${S.icon('plus')}</button>
          <button class="icon-btn" data-act="edit" title="Edit">${S.icon('edit')}</button>
        </span></div>`;
    }).join('') + (list.length > shown.length ? `<div class="empty-state">…and ${list.length - shown.length} more. Type to search.</div>` : '');
  }
  const songEl = (e) => e.target.closest('.song');
  $('#songList').addEventListener('click', (e) => {
    const el = songEl(e);
    if (!el) return;
    const id = el.dataset.id;
    const act = e.target.closest('[data-act]')?.dataset.act;
    if (act === 'add') return addToSchedule({ type: 'song', id });
    if (act === 'edit') return openSongEditor(songById(id));
    selectSong(id);
  });
  function selectSong(id) {
    st.selSong = id;
    $$('#songList .song').forEach((x) => x.classList.toggle('sel', x.dataset.id === id));
    setPreview({ type: 'song', id });
  }
  $('#songList').addEventListener('dblclick', (e) => {
    const el = songEl(e);
    if (!el || e.target.closest('[data-act]')) return;
    selectSong(el.dataset.id);
    goLive(0);
  });
  $('#songList').addEventListener('dragstart', (e) => { const el = songEl(e); if (el) dragItem(e, { type: 'song', id: el.dataset.id }); });
  $('#songList').addEventListener('contextmenu', (e) => {
    const el = songEl(e);
    if (!el) return;
    const song = songById(el.dataset.id);
    selectSong(song.id);
    showMenu(e.clientX, e.clientY, [
      { icon: 'arrow', label: 'Go live', action: () => goLive(0) },
      { icon: 'plus', label: 'Add to service', action: () => addToSchedule({ type: 'song', id: song.id }) },
      { icon: 'edit', label: 'Edit song', action: () => openSongEditor(song) },
      { icon: 'layers', label: 'Change background…', action: () => openChooser('Background for “' + song.title + '”', song.bg, (id) => { song.bg = id; save('songs'); refreshItems(); }) },
      '-',
      { icon: 'trash', label: 'Delete song', danger: true, action: () => deleteSong(song) },
    ]);
  });
  $('#songSearch').addEventListener('input', debounce(renderSongs, 120));
  $('#songSearch').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      const first = filteredSongs().list[0];
      if (first) { selectSong(first.id); if (e.ctrlKey) goLive(0); }
    }
  });

  async function deleteSong(song) {
    if (!(await ask(`Delete “${song.title}” from your library? This can’t be undone.`))) return;
    st.songs = st.songs.filter((s) => s.id !== song.id);
    st.schedule = st.schedule.filter((i) => !(i.type === 'song' && i.id === song.id));
    save('songs'); save('schedule');
    if (st.preview?.item.type === 'song' && st.preview.item.id === song.id) st.preview = null;
    renderSongs(); renderSchedule(); refreshItems();
    toast('Song deleted');
  }

  $('#btnImportSongs').onclick = async () => {
    try {
      const imported = await invoke('import_songs');
      if (!imported.length) return;
      let added = 0, updated = 0;
      for (const s of imported) {
        const existing = st.songs.find((x) => x.title.toLowerCase() === s.title.toLowerCase());
        if (existing) { Object.assign(existing, { lyrics: s.lyrics, author: s.author || existing.author, copyright: s.copyright || existing.copyright }); updated++; }
        else { st.songs.push({ id: uid(), title: s.title, author: s.author, copyright: s.copyright, lyrics: s.lyrics, bg: null }); added++; }
      }
      save('songs');
      renderSongs();
      refreshItems();
      toast(`Imported ${added} new song${added === 1 ? '' : 's'}${updated ? `, updated ${updated}` : ''}`);
    } catch (e) { toast('Import failed: ' + e, true); }
  };

  // ---------- song editor ----------
  let editing = null;
  const editor = $('#songEditor');
  function openSongEditor(song) {
    editing = song ? { ...song } : { id: null, title: '', author: '', copyright: '', lyrics: '', bg: null };
    $('#songEditorTitle').textContent = song ? 'Edit song' : 'New song';
    $('#edTitle').value = editing.title;
    $('#edAuthor').value = editing.author || '';
    $('#edCopyright').value = editing.copyright || '';
    $('#edLyrics').value = editing.lyrics || '';
    const pick = (id) => {
      editing.bg = id;
      renderEditorPreview();
      renderBgPicker($('#edBgPicker'), id, 'Uses the default song background', pick);
    };
    renderBgPicker($('#edBgPicker'), editing.bg, 'Uses the default song background', pick);
    renderEditorPreview();
    editor.showModal();
    setTimeout(() => $(song ? '#edLyrics' : '#edTitle').focus(), 30);
  }
  function renderEditorPreview() {
    const secs = songSections($('#edLyrics').value);
    const bg = bgFrom(editing.bg) || bgFrom(st.settings.songBg);
    $('#edSlideCount').textContent = `${secs.length} slide${secs.length === 1 ? '' : 's'} — this is how they will look`;
    const host = $('#edSlides');
    host.innerHTML = '';
    secs.forEach((s, i) => {
      const b = document.createElement('div');
      b.className = 'thumb';
      const sl = document.createElement('div');
      b.append(sl);
      b.insertAdjacentHTML('beforeend', `<span class="num">${i + 1}</span><span class="tlabel">${esc(s.label || '')}</span>`);
      host.append(b);
      S.renderSlide(sl, { kind: 'text', text: s.text, bg }, { thumb: true, style: st.settings.style });
    });
  }
  $('#edLyrics').addEventListener('input', debounce(renderEditorPreview, 150));
  $$('#songEditor [value=cancel]').forEach((b) => b.addEventListener('click', (e) => { e.preventDefault(); editor.close(); }));
  $('#songEditor form').addEventListener('submit', (e) => {
    e.preventDefault();
    const v = e.submitter?.value;
    editor.close();
    if (v !== 'save' && v !== 'save-service') return;
    const data = {
      title: $('#edTitle').value.trim() || 'Untitled song',
      author: $('#edAuthor').value.trim(),
      copyright: $('#edCopyright').value.trim(),
      lyrics: $('#edLyrics').value.trim(),
      bg: editing.bg || null,
    };
    let song = editing.id && songById(editing.id);
    if (song) Object.assign(song, data);
    else { song = { id: uid(), ...data }; st.songs.push(song); }
    save('songs');
    renderSongs();
    refreshItems();
    if (v === 'save-service') addToSchedule({ type: 'song', id: song.id });
    selectSong(song.id);
    toast(`Saved “${song.title}”`);
  });
  $('#btnNewSong').onclick = () => openSongEditor(null);
  $('#btnEditPreview').onclick = () => st.preview?.item.type === 'song' && openSongEditor(songById(st.preview.item.id));

  // ---------- background pickers ----------
  function renderBgPicker(host, id, emptyText, onPick, title = 'Choose background') {
    const m = id && mediaById(id);
    host.innerHTML = '';
    const sl = document.createElement('div');
    host.append(sl);
    S.renderSlide(sl, m ? (m.kind === 'video' || m.kind === 'gif' || m.kind === 'image' ? { kind: 'text', text: '', bg: { type: m.kind, path: m.path } } : null) : { kind: 'text', text: '', bg: null }, { thumb: true });
    host.insertAdjacentHTML('beforeend', `<span class="bgname">${m ? esc(m.name) : esc(emptyText)}</span>
      <button type="button" class="btn">${S.icon('layers')}Choose…</button>`);
    host.querySelector('button').onclick = () => openChooser(title, id, onPick);
  }

  let chooserCb = null;
  function openChooser(title, current, cb) {
    chooserCb = cb;
    $('#chooserTitle').textContent = title;
    const grid = $('#chooserGrid');
    grid.innerHTML = '';
    if (!st.media.length) grid.innerHTML = `<div class="empty-state">${S.icon('image')}<b>No media yet</b><br />Add images, videos or GIFs to use as backgrounds.</div>`;
    for (const m of st.media) {
      const t = document.createElement('button');
      t.className = 'tile' + (m.id === current ? ' sel' : '');
      const sl = document.createElement('div');
      t.append(sl);
      t.insertAdjacentHTML('beforeend', `<span class="tname">${S.icon(m.kind === 'video' ? 'film' : m.kind === 'gif' ? 'gif' : 'image')}<span>${esc(m.name)}</span></span>`);
      S.renderSlide(sl, { kind: 'media', media: { type: m.kind, path: m.path } }, { thumb: true });
      t.onclick = () => { $('#mediaChooser').close(); chooserCb?.(m.id); };
      grid.append(t);
    }
    $('#mediaChooser').showModal();
  }
  $('#chooserNone').onclick = () => { $('#mediaChooser').close(); chooserCb?.(null); };
  $('#chooserAdd').onclick = async () => {
    const added = await addMedia();
    if (added.length) { $('#mediaChooser').close(); chooserCb?.(added[0].id); }
  };

  // ---------- bible ----------
  async function loadBibles() {
    try {
      st.bibles = await invoke('bible_list');
    } catch (e) { toast('Could not load Bibles: ' + e, true); return; }
    const sel = $('#bibleSelect');
    sel.innerHTML = st.bibles.map((b, i) => `<option value="${i}">${esc(b.name)}</option>`).join('');
    if (st.settings.bible >= st.bibles.length) st.settings.bible = 0;
    sel.value = st.settings.bible;
    await loadBooks();
  }
  const bibleShort = () => (st.bibles[st.settings.bible]?.name || '').split(/[\s—-]/)[0];

  async function loadBooks() {
    st.books = await invoke('bible_books', { bible: +st.settings.bible });
    const host = $('#bookList');
    let html = '';
    st.books.forEach((b, i) => {
      if (st.books.length === 66 && i === 0) html += '<div class="testament">Old Testament</div>';
      if (st.books.length === 66 && i === 39) html += '<div class="testament">New Testament</div>';
      html += `<button data-b="${i}">${esc(b.name)}</button>`;
    });
    host.innerHTML = html;
    if (st.book != null) await selectBook(st.book, st.chapter || 1, true);
  }

  async function selectBook(b, chapter = 1, keepSel = false) {
    st.book = b;
    $$('#bookList button').forEach((x) => x.classList.toggle('sel', +x.dataset.b === b));
    $('#bookList button.sel')?.scrollIntoView({ block: 'nearest' });
    const n = st.books[b]?.chapters || 0;
    $('#chapterList').innerHTML = Array.from({ length: n }, (_, i) => `<button data-c="${i + 1}">${i + 1}</button>`).join('');
    await selectChapter(chapter, keepSel);
  }

  async function selectChapter(c, keepSel = false) {
    st.chapter = c;
    $$('#chapterList button').forEach((x) => x.classList.toggle('sel', +x.dataset.c === c));
    $('#chapterList button.sel')?.scrollIntoView({ block: 'nearest' });
    const verses = await invoke('bible_chapter', { bible: +st.settings.bible, book: st.book, chapter: c });
    const prevSel = keepSel ? [...st.verseSel].map((k) => st.verses[k]?.verse) : [];
    st.verseMode = 'chapter';
    st.verses = verses;
    st.verseSel = new Set(prevSel.map((v) => verses.findIndex((x) => x.verse === v)).filter((i) => i >= 0));
    $('#versesTitle').textContent = `${st.books[st.book].name} ${c}`;
    renderVerses();
    if (keepSel && st.verseSel.size) previewVerses();
  }

  function renderVerses(words = []) {
    const host = $('#verseList');
    if (!st.verses.length) {
      host.innerHTML = `<div class="empty-state">${S.icon('book')}<b>No verses found</b><br />Try a reference like <b>John 3:16</b> or a few words.</div>`;
      return;
    }
    const mark = (t) => {
      let h = esc(t);
      for (const w of words) if (w.length > 1) h = h.replace(new RegExp(`(${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')})`, 'gi'), '<mark>$1</mark>');
      return h;
    };
    host.innerHTML = st.verses.map((v, i) => `<div class="verse${st.verseSel.has(i) ? ' sel' : ''}" data-i="${i}" draggable="true">
        ${st.verseMode === 'chapter' ? `<span class="vn">${v.verse}</span>` : `<span class="vref">${esc(verseRef(v))}</span>`}
        <span>${mark(v.text)}</span></div>`).join('');
  }

  function selectedVerses() { return [...st.verseSel].sort((a, b) => a - b).map((i) => st.verses[i]); }
  function scriptureItem() {
    const vs = selectedVerses();
    if (!vs.length) return null;
    return { type: 'scripture', bible: +st.settings.bible, bibleName: bibleShort(), title: rangeTitle(vs), verses: vs };
  }
  function previewVerses() {
    const item = scriptureItem();
    if (item) setPreview(item);
    $$('#verseList .verse').forEach((x) => x.classList.toggle('sel', st.verseSel.has(+x.dataset.i)));
  }

  $('#bookList').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { st.verseSel.clear(); selectBook(+b.dataset.b); } });
  $('#chapterList').addEventListener('click', (e) => { const b = e.target.closest('button'); if (b) { st.verseSel.clear(); selectChapter(+b.dataset.c); } });
  $('#verseList').addEventListener('click', (e) => {
    const el = e.target.closest('.verse');
    if (!el) return;
    const i = +el.dataset.i;
    if (e.shiftKey && st.verseAnchor != null) {
      st.verseSel = new Set();
      const [a, b] = [Math.min(st.verseAnchor, i), Math.max(st.verseAnchor, i)];
      for (let k = a; k <= b; k++) st.verseSel.add(k);
    } else if (e.ctrlKey) {
      st.verseSel.has(i) ? st.verseSel.delete(i) : st.verseSel.add(i);
      st.verseAnchor = i;
    } else {
      st.verseSel = new Set([i]);
      st.verseAnchor = i;
    }
    previewVerses();
  });
  $('#verseList').addEventListener('dblclick', (e) => {
    const el = e.target.closest('.verse');
    if (!el) return;
    if (!st.verseSel.has(+el.dataset.i)) { st.verseSel = new Set([+el.dataset.i]); previewVerses(); }
    goLive(0);
  });
  $('#verseList').addEventListener('dragstart', (e) => {
    const el = e.target.closest('.verse');
    if (!el) return;
    if (!st.verseSel.has(+el.dataset.i)) { st.verseSel = new Set([+el.dataset.i]); previewVerses(); }
    dragItem(e, scriptureItem());
  });
  $('#btnBibleAdd').onclick = () => {
    const item = scriptureItem();
    if (item) addToSchedule(item); else toast('Select one or more verses first');
  };
  $('#bibleSelect').onchange = async (e) => {
    st.settings.bible = +e.target.value;
    save('settings');
    await loadBooks();
    if ($('#bibleSearch').value.trim()) runBibleSearch();
  };

  let searchSeq = 0;
  async function runBibleSearch() {
    const q = $('#bibleSearch').value.trim();
    if (!q) return;
    const seq = ++searchSeq;
    const res = await invoke('bible_search', { bible: +st.settings.bible, query: q });
    if (seq !== searchSeq) return;
    if (res.kind === 'reference') {
      const v0 = res.verses[0];
      if (!v0) return;
      if (st.book !== v0.book) {
        st.book = v0.book;
        $$('#bookList button').forEach((x) => x.classList.toggle('sel', +x.dataset.b === v0.book));
        $('#bookList button.sel')?.scrollIntoView({ block: 'nearest' });
        const n = st.books[v0.book]?.chapters || 0;
        $('#chapterList').innerHTML = Array.from({ length: n }, (_, i) => `<button data-c="${i + 1}">${i + 1}</button>`).join('');
      }
      st.chapter = v0.chapter;
      $$('#chapterList button').forEach((x) => x.classList.toggle('sel', +x.dataset.c === v0.chapter));
      $('#chapterList button.sel')?.scrollIntoView({ block: 'nearest' });
      st.verseMode = 'chapter';
      st.verses = res.verses;
      st.verseSel = new Set(res.selected.map((n) => res.verses.findIndex((v) => v.verse === n)).filter((i) => i >= 0));
      st.verseAnchor = [...st.verseSel][0] ?? null;
      $('#versesTitle').textContent = res.title;
      renderVerses();
      if (st.verseSel.size) {
        previewVerses();
        $('#verseList .verse.sel')?.scrollIntoView({ block: 'center' });
      } else $('#verseList').scrollTop = 0;
    } else {
      st.verseMode = 'text';
      st.verses = res.verses;
      st.verseSel = new Set();
      $('#versesTitle').textContent = res.verses.length >= 400 ? '400+ matches' : res.title;
      renderVerses(q.toLowerCase().split(/\s+/));
      $('#verseList').scrollTop = 0;
    }
  }
  $('#bibleSearch').addEventListener('input', debounce(runBibleSearch, 180));
  $('#bibleSearch').addEventListener('keydown', async (e) => {
    if (e.key === 'Enter') {
      await runBibleSearch();
      if (!st.verseSel.size && st.verses.length) { st.verseSel = new Set([0]); previewVerses(); }
      goLive(0);
    }
  });

  // ---------- media ----------
  async function addMedia() {
    try {
      const copy = st.settings.copyMedia !== false;
      // The copy only starts after the file picker closes, so show progress from the first event.
      const un = await listen('media-progress', ({ payload: p }) => {
        const label = p.count > 1 ? `Copying ${p.name} (${p.index + 1} of ${p.count})` : `Copying ${p.name}`;
        showBusy(label, p.total ? p.done / p.total : null);
      });
      let files;
      try { files = await invoke('pick_media', { copy }); } finally { un(); hideBusy(); }
      return addMediaPaths(files.map((f) => ({ path: f.path, name: f.name, kind: f.kind })));
    } catch (e) { hideBusy(); toast('Could not add media: ' + e, true); return []; }
  }
  $('#btnAddMedia').onclick = addMedia;

  // ---------- media: "My media" plus folders on this PC ----------
  const kindIconName = (k) => (k === 'video' ? 'film' : k === 'gif' ? 'gif' : 'image');

  /** Thumbnails load only when scrolled into view, so a folder of 2,000 photos opens instantly. */
  const thumbObserver = new IntersectionObserver((entries) => {
    for (const en of entries) {
      if (!en.isIntersecting) continue;
      const sl = en.target;
      thumbObserver.unobserve(sl);
      S.renderSlide(sl, { kind: 'media', media: { type: sl.dataset.kind, path: sl.dataset.path } }, { thumb: true });
    }
  }, { rootMargin: '300px' });

  function renderMediaSide() {
    const folders = st.settings.mediaFolders || [];
    $('#libCount').textContent = st.media.length || '';
    $('.media-side .side-item[data-src="library"]').classList.toggle('active', st.mediaSrc === 'library');
    $('#folderList').innerHTML = folders.map((f, i) => `
      <button class="side-item${st.mediaSrc !== 'library' && st.mediaSrc.root === f.path ? ' active' : ''}" data-folder="${i}" title="${esc(f.path)}">
        ${S.icon('folder')}<span>${esc(f.name)}</span><span class="icon-btn rm" data-remove="${i}" title="Remove from this list">${S.icon('x')}</span>
      </button>`).join('');
  }

  function renderMedia() {
    renderMediaSide();
    if (st.mediaSrc === 'library') return renderLibraryMedia();
    return renderFolder();
  }

  function renderLibraryMedia() {
    $('#mediaCrumb').textContent = 'My media';
    $('#btnAddMedia').hidden = false;
    const q = $('#mediaSearch').value.trim().toLowerCase();
    const list = st.media.filter((m) => (st.mediaKind === 'all' || m.kind === st.mediaKind) && (!q || m.name.toLowerCase().includes(q)));
    const grid = $('#mediaGrid');
    grid.innerHTML = '';
    for (const m of list) {
      const t = document.createElement('div');
      t.className = 'tile' + (st.selMedia === m.id ? ' sel' : '') + (st.missing.has(m.path) ? ' missing' : '');
      t.dataset.id = m.id;
      t.draggable = true;
      const sl = document.createElement('div');
      sl.className = 'sl';
      sl.dataset.kind = m.kind;
      sl.dataset.path = m.path;
      t.append(sl);
      const tags = [];
      if (st.settings.songBg === m.id) tags.push('<i>Song background</i>');
      if (st.settings.scriptureBg === m.id) tags.push('<i>Scripture background</i>');
      if (st.settings.standby?.mediaId === m.id) tags.push('<i>Standby</i>');
      if (st.missing.has(m.path)) tags.push('<i class="warn">File missing</i>');
      if (m.unplayable) tags.push('<i class="warn">Won’t play</i>');
      if (m.kind === 'video' && m.duration) tags.push(`<i>${fmtTime(m.duration)}</i>`);
      t.insertAdjacentHTML('beforeend', `<span class="tags">${tags.join('')}</span>
        <button class="icon-btn more" title="More">${S.icon('sliders')}</button>
        <span class="tname">${S.icon(kindIconName(m.kind))}<span>${esc(m.name)}</span></span>`);
      grid.append(t);
      thumbObserver.observe(sl);
    }
    if (!list.length && st.media.length) grid.innerHTML = `<div class="empty-state">${S.icon('search')}<b>Nothing matches</b></div>`;
    const add = document.createElement('button');
    add.className = 'add-tile';
    add.innerHTML = `${S.icon('plus')}Add pictures, videos or GIFs<small>Or pick a folder on the left to use files straight from your PC</small>`;
    add.onclick = addMedia;
    grid.append(add);
  }

  async function renderFolder() {
    const src = st.mediaSrc;
    const grid = $('#mediaGrid');
    $('#btnAddMedia').hidden = true;
    // breadcrumb: the linked folder, then each sub-folder you have opened
    const rootName = (st.settings.mediaFolders || []).find((f) => f.path === src.root)?.name || 'Folder';
    const rel = src.path.slice(src.root.length).split(/[\\/]/).filter(Boolean);
    let acc = src.root;
    const parts = [`<button data-crumb="${esc(src.root)}">${esc(rootName)}</button>`];
    for (const r of rel) { acc += '\\' + r; parts.push(`<button data-crumb="${esc(acc)}">${esc(r)}</button>`); }
    $('#mediaCrumb').innerHTML = parts.join(' / ');
    let data;
    try {
      data = st.folderCache[src.path] || (st.folderCache[src.path] = await invoke('list_folder', { path: src.path }));
    } catch (e) {
      grid.innerHTML = `<div class="empty-state">${S.icon('folder')}<b>Can’t open this folder</b><br />${esc(String(e))}</div>`;
      return;
    }
    if (st.mediaSrc !== src) return; // the user moved on while we were reading
    const q = $('#mediaSearch').value.trim().toLowerCase();
    const dirs = data.dirs.filter((d) => !q || d.name.toLowerCase().includes(q));
    const files = data.files.filter((f) => (st.mediaKind === 'all' || f.kind === st.mediaKind) && (!q || f.name.toLowerCase().includes(q)));
    grid.innerHTML = '';
    for (const d of dirs) {
      const t = document.createElement('div');
      t.className = 'tile folder';
      t.dataset.dir = d.path;
      t.innerHTML = `<div class="sl">${S.icon('folder')}</div><span class="tname"><span>${esc(d.name)}</span></span>`;
      grid.append(t);
    }
    for (const f of files) {
      const t = document.createElement('div');
      t.className = 'tile' + (st.selFile === f.path ? ' sel' : '');
      t.dataset.path = f.path;
      t.dataset.kind = f.kind;
      t.dataset.name = f.name;
      t.draggable = true;
      const sl = document.createElement('div');
      sl.className = 'sl';
      sl.dataset.kind = f.kind;
      sl.dataset.path = f.path;
      t.append(sl);
      t.insertAdjacentHTML('beforeend', `<button class="icon-btn more" title="More">${S.icon('sliders')}</button>
        <span class="tname">${S.icon(kindIconName(f.kind))}<span>${esc(f.name)}</span></span>`);
      grid.append(t);
      thumbObserver.observe(sl);
    }
    if (!dirs.length && !files.length) {
      grid.innerHTML = `<div class="empty-state">${S.icon('image')}<b>${q ? 'Nothing matches' : 'No pictures or videos here'}</b>${q ? '' : '<br />Open another folder on the left, or drop files into the window.'}</div>`;
    }
  }

  const fileItem = (t) => ({ type: 'file', path: t.dataset.path, kind: t.dataset.kind, name: t.dataset.name });

  function openFolder(root, path = root) {
    delete st.folderCache[path]; // always show what's in the folder right now
    st.mediaSrc = { root, path };
    st.selFile = null;
    $('#mediaSearch').value = '';
    renderMedia();
  }

  /** Link a PC file into "My media" (no copy) so it can be a background or standby screen. */
  function linkFile(item) {
    let m = st.media.find((x) => x.path === item.path);
    if (!m) {
      m = { id: uid(), name: item.name, path: item.path, kind: item.kind, loop: item.kind !== 'video' };
      st.media.push(m);
      save('media');
    }
    return m;
  }

  function fileMenu(x, y, item) {
    showMenu(x, y, [
      { icon: 'arrow', label: 'Go live', action: () => { setPreview(item); goLive(0); } },
      { icon: 'plus', label: 'Add to service', action: () => addToSchedule(item) },
      { icon: 'layers', label: 'Add to My media', action: () => { linkFile(item); toast(`Added “${item.name}” to My media`); renderMediaSide(); } },
      '-',
      { icon: 'music', label: 'Use as default song background', action: () => setSetting('songBg', linkFile(item).id) },
      { icon: 'book', label: 'Use as default scripture background', action: () => setSetting('scriptureBg', linkFile(item).id) },
      { icon: 'pause', label: 'Use as standby screen', action: () => setStandbyMedia(linkFile(item).id) },
      { icon: 'folder', label: 'Show in File Explorer', action: () => invoke('open_folder', { path: st.mediaSrc.path }) },
    ]);
  }

  $('.media-side').addEventListener('click', async (e) => {
    const rm = e.target.closest('[data-remove]');
    if (rm) {
      e.stopPropagation();
      const f = st.settings.mediaFolders[+rm.dataset.remove];
      st.settings.mediaFolders.splice(+rm.dataset.remove, 1);
      save('settings');
      if (st.mediaSrc !== 'library' && st.mediaSrc.root === f.path) st.mediaSrc = 'library';
      renderMedia();
      return;
    }
    const f = e.target.closest('[data-folder]');
    if (f) return openFolder(st.settings.mediaFolders[+f.dataset.folder].path);
    if (e.target.closest('[data-src="library"]')) { st.mediaSrc = 'library'; renderMedia(); }
  });
  $('#btnAddFolder').onclick = async () => {
    const dir = await invoke('pick_folder', { title: 'Choose a folder of pictures or videos' });
    if (!dir) return;
    st.settings.mediaFolders = st.settings.mediaFolders || [];
    if (!st.settings.mediaFolders.some((f) => f.path === dir)) {
      st.settings.mediaFolders.push({ name: dir.split(/[\\/]/).filter(Boolean).pop() || dir, path: dir });
      save('settings');
    }
    openFolder(dir);
  };
  $('#mediaCrumb').addEventListener('click', (e) => {
    const b = e.target.closest('[data-crumb]');
    if (b && st.mediaSrc !== 'library') openFolder(st.mediaSrc.root, b.dataset.crumb);
  });

  function selectMedia(id) {
    st.selMedia = id;
    $$('#mediaGrid .tile').forEach((x) => x.classList.toggle('sel', x.dataset.id === id));
    setPreview({ type: 'media', id });
  }
  function mediaMenu(x, y, m) {
    const items = [
      { icon: 'arrow', label: 'Go live', action: () => { selectMedia(m.id); goLive(0); } },
      { icon: 'plus', label: 'Add to service', action: () => addToSchedule({ type: 'media', id: m.id }) },
      '-',
      { icon: 'music', label: st.settings.songBg === m.id ? '✓ Default song background' : 'Use as default song background', action: () => setSetting('songBg', st.settings.songBg === m.id ? null : m.id) },
      { icon: 'book', label: st.settings.scriptureBg === m.id ? '✓ Default scripture background' : 'Use as default scripture background', action: () => setSetting('scriptureBg', st.settings.scriptureBg === m.id ? null : m.id) },
      { icon: 'pause', label: st.settings.standby?.mediaId === m.id ? '✓ Standby screen' : 'Use as standby screen', action: () => setStandbyMedia(st.settings.standby?.mediaId === m.id ? null : m.id) },
    ];
    const ps = st.preview?.item.type === 'song' && songById(st.preview.item.id);
    if (ps) items.push({ icon: 'layers', label: `Background for “${ps.title}”`, action: () => { ps.bg = m.id; save('songs'); refreshItems(); toast('Background set'); } });
    if (m.kind === 'video') items.push({ icon: 'loop', label: m.loop !== false ? 'Loop when live: on' : 'Loop when live: off', action: () => { m.loop = m.loop === false; save('media'); refreshItems(); } });
    items.push('-', { icon: 'trash', label: 'Remove from library', danger: true, action: () => removeMedia(m) });
    showMenu(x, y, items);
  }
  async function removeMedia(m) {
    if (!(await ask(`Remove “${m.name}” from the media library? The file on your computer is not deleted.`, 'Remove'))) return;
    st.media = st.media.filter((x) => x.id !== m.id);
    for (const k of ['songBg', 'scriptureBg']) if (st.settings[k] === m.id) st.settings[k] = null;
    if (st.settings.standby?.mediaId === m.id) st.settings.standby.mediaId = null;
    st.songs.forEach((s) => { if (s.bg === m.id) s.bg = null; });
    st.schedule = st.schedule.filter((i) => !(i.type === 'media' && i.id === m.id));
    save('media'); save('settings'); save('songs'); save('schedule');
    renderMedia(); renderSchedule(); refreshItems();
  }
  function setSetting(k, v) {
    st.settings[k] = v;
    save('settings');
    renderMedia();
    refreshItems();
    renderSettings();
  }
  function selectFile(t) {
    st.selFile = t.dataset.path;
    $$('#mediaGrid .tile').forEach((x) => x.classList.toggle('sel', x === t));
    setPreview(fileItem(t));
  }
  $('#mediaGrid').addEventListener('click', (e) => {
    const t = e.target.closest('.tile');
    if (!t) return;
    const more = e.target.closest('.more');
    const r = more && more.getBoundingClientRect();
    if (t.dataset.dir) return; // folders open on double-click
    if (t.dataset.path && !t.dataset.id) return more ? fileMenu(r.left, r.bottom + 4, fileItem(t)) : selectFile(t);
    const m = mediaById(t.dataset.id);
    if (more) return mediaMenu(r.left, r.bottom + 4, m);
    selectMedia(m.id);
  });
  $('#mediaGrid').addEventListener('dblclick', (e) => {
    const t = e.target.closest('.tile');
    if (!t || e.target.closest('.more')) return;
    if (t.dataset.dir) return openFolder(st.mediaSrc.root, t.dataset.dir);
    if (t.dataset.path && !t.dataset.id) selectFile(t);
    else selectMedia(t.dataset.id);
    goLive(0);
  });
  $('#mediaGrid').addEventListener('contextmenu', (e) => {
    const t = e.target.closest('.tile');
    if (!t || t.dataset.dir) return;
    if (t.dataset.path && !t.dataset.id) fileMenu(e.clientX, e.clientY, fileItem(t));
    else mediaMenu(e.clientX, e.clientY, mediaById(t.dataset.id));
  });
  $('#mediaGrid').addEventListener('dragstart', (e) => {
    const t = e.target.closest('.tile');
    if (!t || t.dataset.dir) return;
    dragItem(e, t.dataset.id ? { type: 'media', id: t.dataset.id } : fileItem(t));
  });
  $('#mediaSearch').addEventListener('input', debounce(renderMedia, 120));
  $('#mediaFilter').addEventListener('click', (e) => {
    const c = e.target.closest('.chip');
    if (!c) return;
    st.mediaKind = c.dataset.kind;
    $$('#mediaFilter .chip').forEach((x) => x.classList.toggle('active', x === c));
    renderMedia();
  });

  // ---------- settings ----------
  function renderSettings() {
    const s = st.settings.style;
    $('#stFont').value = s.font;
    $('#stWeight').value = String(s.weight);
    $('#stSize').value = s.size;
    $('#stSizeVal').textContent = s.size;
    $('#stColor').value = s.color;
    $('#stPosition').value = s.position;
    $('#stShadow').checked = !!s.shadow;
    $('#stUpper').checked = !!s.uppercase;
    $('#stFade').value = st.settings.fade;
    $('#stFadeVal').textContent = st.settings.fade + 's';
    $('#setVersesPerSlide').value = String(st.settings.versesPerSlide);
    $('#stTransition').value = st.settings.transition;
    const sb = st.settings.standby;
    $('#setStandbyText').value = sb.text || '';
    $('#setStandbyIdle').checked = !!st.settings.standbyIdle;
    $('#setCopyMedia').checked = st.settings.copyMedia !== false;
    const tk = st.settings.ticker;
    $('#tkSpeed').value = String(tk.speed);
    $('#tkPosition').value = tk.position;
    $('#tkBg').value = tk.bg;
    $('#tkColor').value = tk.color;
    renderBgPicker($('#setSongBg'), st.settings.songBg, 'Built-in gradient', (id) => setSetting('songBg', id), 'Default song background');
    renderBgPicker($('#setScriptureBg'), st.settings.scriptureBg, 'Built-in gradient', (id) => setSetting('scriptureBg', id), 'Default scripture background');
    // standby preview shows the actual standby screen
    const host = $('#setStandby');
    renderBgPicker(host, null, sb.slide ? 'A slide you picked' : sb.mediaId ? mediaById(sb.mediaId)?.name || '' : 'Your logo', setStandbyMedia, 'Choose standby picture or video');
    S.renderSlide(host.querySelector('.sl'), standbySlide(), { thumb: true, style: st.settings.style });
    $('#themePicker').innerHTML = THEMES.map((t) => `<button class="theme-sw${st.settings.theme === t.id ? ' sel' : ''}" data-theme-id="${t.id}"><i style="background:linear-gradient(135deg, ${t.a} 50%, ${t.b} 50%)"></i>${t.name}</button>`).join('');
    $('#stylePreview')._key = null;
    renderStage($('#stylePreview'), { kind: 'text', text: 'Amazing grace how sweet the sound\nThat saved a wretch like me', bg: bgFrom(st.settings.songBg) });
  }
  function setStandbyMedia(id) {
    st.settings.standby = { ...st.settings.standby, mediaId: id, slide: null };
    save('settings');
    renderSettings();
    renderMedia();
    pushLive();
  }

  const THEMES = [
    { id: 'studio', name: 'Walnut studio', a: '#221c18', b: '#e8a33d' },
    { id: 'sand', name: 'Warm sand', a: '#f3ede5', b: '#c85a17' },
    { id: 'blue', name: 'Royal blue', a: '#eaf0fb', b: '#1652f0' },
    { id: 'forest', name: 'Forest', a: '#eef1ea', b: '#2f7d4a' },
    { id: 'plum', name: 'Plum', a: '#f3eef4', b: '#8a3fb0' },
  ];
  function applyTheme() {
    if (st.settings.theme === 'midnight') st.settings.theme = 'studio';
    document.documentElement.dataset.theme = st.settings.theme || 'studio';
  }
  $('#themePicker').addEventListener('click', (e) => {
    const b = e.target.closest('[data-theme-id]');
    if (!b) return;
    st.settings.theme = b.dataset.themeId;
    applyTheme();
    save('settings');
    renderSettings();
  });
  $('#setStandbyText').addEventListener('input', debounce(() => {
    st.settings.standby = { ...st.settings.standby, text: $('#setStandbyText').value.trim() };
    if (st.settings.standby.slide) st.settings.standby.slide = null;
    save('settings'); renderSettings(); pushLive();
  }, 300));
  $('#setStandbyIdle').addEventListener('change', (e) => { st.settings.standbyIdle = e.target.checked; save('settings'); pushLive(); });
  $('#setCopyMedia').addEventListener('change', (e) => { st.settings.copyMedia = e.target.checked; save('settings'); });
  ['#tkSpeed', '#tkPosition', '#tkBg', '#tkColor'].forEach((sel) => $(sel).addEventListener('input', () => {
    Object.assign(st.settings.ticker, { speed: +$('#tkSpeed').value, position: $('#tkPosition').value, bg: $('#tkBg').value, color: $('#tkColor').value });
    save('settings'); pushLive();
  }));
  $('#stTransition').addEventListener('input', (e) => { st.settings.transition = e.target.value; save('settings'); pushLive(); });
  $('#liveTransition').addEventListener('input', (e) => { st.settings.transition = e.target.value; save('settings'); pushLive(); });
  const onStyle = () => {
    const s = st.settings.style;
    s.font = $('#stFont').value;
    s.weight = +$('#stWeight').value;
    s.size = +$('#stSize').value;
    s.color = $('#stColor').value;
    s.position = $('#stPosition').value;
    s.shadow = $('#stShadow').checked;
    s.uppercase = $('#stUpper').checked;
    st.settings.fade = +$('#stFade').value;
    st.settings.versesPerSlide = +$('#setVersesPerSlide').value;
    save('settings');
    renderSettings();
    refreshItems();
  };
  ['#stFont', '#stWeight', '#stSize', '#stColor', '#stPosition', '#stShadow', '#stUpper', '#stFade', '#setVersesPerSlide'].forEach((sel) => $(sel).addEventListener('input', onStyle));
  $('#btnSettings').onclick = async () => {
    renderSettings();
    $('#settingsDialog').showModal();
    const info = await invoke('library_info');
    $('#libPath').textContent = info.dir;
    $('#btnChangeLib').disabled = info.portable;
    $('#libNote').textContent = info.portable
      ? 'Portable mode: everything is kept in the SlidesForeverData folder next to the app.'
      : 'Copy this folder to back up your songs, or point another computer at a shared copy of it.';
  };
  $('#btnOpenLib').onclick = () => invoke('open_folder', { path: $('#libPath').textContent });
  $('#btnChangeLib').onclick = () => { $('#settingsDialog').close(); openLibraryDialog(false); };
  $('#btnImportBible').onclick = async () => {
    try {
      const name = await invoke('import_bible');
      if (name) { await loadBibles(); toast(`Imported Bible “${name}”`); }
    } catch (e) { toast('Bible import failed: ' + e, true); }
  };
  $$('[data-close]').forEach((b) => (b.onclick = () => b.closest('dialog').close()));

  // ---------- top bar & live tools ----------
  $('#btnDisplays').onclick = openDisplays;
  $('#btnIdentify').onclick = () => invoke('identify_displays').catch((e) => toast(String(e), true));
  $('#btnRefreshDisplays').onclick = async () => { await refreshDisplays(); renderDisplayMap(); };
  $('#btnUseDisplay').onclick = useDisplay;
  const outputOff = () => { st.wantOutput = false; invoke('close_output'); };
  $('#btnOutputOff').onclick = () => { outputOff(); $('#displayDialog').close(); };
  $('#btnOutput').onclick = () => (st.outputOn ? outputOff() : ensureOutput(true));

  // Screens plugged in or out while the app is running.
  listen('displays-changed', async ({ payload }) => {
    await refreshDisplays();
    st.outputs = await invoke('output_open');
    const name = (id) => { const s = (st.settings.outputScreens || []).find((x) => x.id === id); return s?.name || 'A screen'; };
    for (const id of payload.lost || []) toast(`${name(id)} was disconnected — its live output was closed`, true);
    // A chosen screen came back (or appeared): put live output back on it.
    if (st.wantOutput) {
      const want = savedScreens().filter((id) => st.displays.some((d) => d.id === id));
      const missing = want.filter((id) => !st.outputs.includes(id));
      if (missing.length) {
        if (await openOutputs(want)) toast(`Live output is back on ${missing.map(name).join(' and ')}`);
      }
    }
    updateOutputUi();
    if ($('#displayDialog').open) renderDisplayMap();
  });
  $('#btnGoLive').onclick = () => goLive();
  $('#btnBlack').onclick = () => toggleMode('black');
  $('#btnClearText').onclick = () => toggleMode('clear');
  $('#btnStandby').onclick = () => toggleMode('standby');
  $('#btnClearAll').onclick = () => clearAll();
  $('#btnLayerBg').onclick = () => toggleLayer('hideBg');
  $('#btnLayerMedia').onclick = () => toggleLayer('hideMedia');
  const tickClock = () => { $('#clock').textContent = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }); };
  tickClock();
  setInterval(tickClock, 5000);
  $('#btnTicker').onclick = () => toggleTicker();
  $('#tickerText').addEventListener('keydown', (e) => { if (e.key === 'Enter') toggleTicker(true); });
  $('#tickerText').addEventListener('input', debounce(() => {
    if (st.settings.ticker.on) { st.settings.ticker.text = $('#tickerText').value.trim(); save('settings'); pushLive(); }
  }, 600));
  $('#btnAutoPlay').onclick = () => (st.auto.on ? (stopAuto(), renderLive()) : startAuto());
  $('#autoInterval').addEventListener('input', (e) => {
    const g = st.live && groupById(st.live.item.id);
    if (!g) return;
    g.interval = +e.target.value;
    save('groups');
    if (st.auto.on) startAuto();
  });
  $('#autoLoop').addEventListener('change', (e) => {
    const g = st.live && groupById(st.live.item.id);
    if (g) { g.loop = e.target.checked; save('groups'); }
  });
  function slideMenu(e, p) {
    const t = e.target.closest('.thumb');
    if (!t || !p) return;
    const slide = p.slides[+t.dataset.i];
    showMenu(e.clientX, e.clientY, [
      { icon: 'pause', label: 'Use this slide as the standby screen', action: () => setStandbySlide(slide) },
    ]);
  }
  $('#previewSlides').addEventListener('contextmenu', (e) => slideMenu(e, st.preview));
  $('#liveSlides').addEventListener('contextmenu', (e) => slideMenu(e, st.live));
  $('#previewSlides').addEventListener('click', (e) => {
    const t = e.target.closest('.thumb');
    if (t && st.preview) { st.preview.index = +t.dataset.i; renderPreview(); }
  });
  $('#previewSlides').addEventListener('dblclick', (e) => { const t = e.target.closest('.thumb'); if (t) goLive(+t.dataset.i); });
  $('#liveSlides').addEventListener('click', (e) => { const t = e.target.closest('.thumb'); if (t) setLiveIndex(+t.dataset.i); });
  $('#previewStage').addEventListener('dblclick', () => goLive());

  // ---------- video controls ----------
  const vctl = (command) => invoke('live_control', { command });
  const vid = { paused: false, time: 0, duration: 0, loop: false, seeking: false, endedHandled: false, lastSync: 0 };

  function renderVideoBar() {
    setIcon($('#btnVidPlay [data-icon]'), vid.paused ? 'play' : 'pause');
    $('#btnVidPlay').title = vid.paused ? 'Play (K)' : 'Pause (K)';
    if (!vid.seeking) $('#vidSeek').value = vid.duration ? Math.round((vid.time / vid.duration) * 1000) : 0;
    $('#vidSeek').style.setProperty('--p', (vid.duration ? (vid.time / vid.duration) * 100 : 0) + '%');
    $('#vidNow').textContent = fmtTime(vid.time);
    $('#vidDur').textContent = fmtTime(vid.duration);
    $('#btnVidLoop').classList.toggle('on', vid.loop);
    const v = st.settings.video;
    setIcon($('#btnVidMute [data-icon]'), v.muted || v.volume === 0 ? 'mute' : 'volume');
    $('#btnVidMute').title = v.muted ? 'Unmute' : 'Mute';
    $('#vidVol').value = Math.round(v.volume * 100);
    $('#vidEnd').value = st.settings.videoEnd;
  }

  $('#btnVidPlay').onclick = () => vctl({ action: 'toggle' });
  $('#btnVidBack').onclick = () => vctl({ action: 'seekBy', d: -10 });
  $('#btnVidFwd').onclick = () => vctl({ action: 'seekBy', d: 10 });
  $('#vidSeek').addEventListener('pointerdown', () => (vid.seeking = true));
  $('#vidSeek').addEventListener('input', (e) => {
    vid.time = (+e.target.value / 1000) * vid.duration;
    $('#vidNow').textContent = fmtTime(vid.time);
    vctl({ action: 'seekFrac', f: +e.target.value / 1000 });
  });
  $('#vidSeek').addEventListener('change', () => (vid.seeking = false));
  $('#btnVidLoop').onclick = () => {
    vid.loop = !vid.loop;
    const cur = st.live && st.live.slides[st.live.index];
    if (cur?.media) cur.media.loop = vid.loop;
    vctl({ action: 'loop', on: vid.loop });
    renderVideoBar();
  };
  $('#btnVidMute').onclick = () => {
    const v = st.settings.video;
    v.muted = !v.muted;
    if (!v.muted && v.volume === 0) v.volume = 0.8;
    save('settings');
    vctl({ action: 'mute', on: v.muted });
    vctl({ action: 'volume', v: v.volume });
    renderVideoBar();
  };
  $('#vidVol').addEventListener('input', (e) => {
    const v = st.settings.video;
    v.volume = +e.target.value / 100;
    v.muted = v.volume === 0;
    vctl({ action: 'volume', v: v.volume });
    vctl({ action: 'mute', on: v.muted });
    renderVideoBar();
  });
  $('#vidVol').addEventListener('change', () => save('settings'));
  $('#vidEnd').addEventListener('input', (e) => { st.settings.videoEnd = e.target.value; save('settings'); });

  listen('media-status', ({ payload: s }) => {
    if (s.error) { toast('This video can’t be played. Convert it to MP4 (H.264) and add it again.', true); return; }
    Object.assign(vid, { paused: s.paused, time: s.time, duration: s.duration, loop: s.loop });
    renderVideoBar();
    // keep the small live monitor showing the same moment as the projector
    const mon = $('#liveStage .sl-media video');
    if (mon) {
      if (Math.abs(mon.currentTime - s.time) > 0.4) mon.currentTime = s.time;
      if (s.paused && !mon.paused) mon.pause();
      if (!s.paused && mon.paused && !s.ended) mon.play().catch(() => {});
    }
    // keep extra screens in step with the first one
    if (st.outputs.length > 1 && Date.now() - vid.lastSync > 1000) {
      vid.lastSync = Date.now();
      vctl({ action: 'sync', t: s.time, paused: s.paused });
    }
    if (s.ended && !s.loop && !vid.endedHandled) {
      vid.endedHandled = true;
      onVideoEnded();
    }
    if (!s.ended) vid.endedHandled = false;
  });

  function onVideoEnded() {
    const what = st.settings.videoEnd;
    if (what === 'black') { st.black = true; pushLive(); }
    else if (what === 'standby') { st.standby = true; pushLive(); }
    else if (what === 'next') goLiveNextInService();
  }

  /** Put the service item after the one that is live straight onto the screen. */
  function goLiveNextInService() {
    const i = st.live ? st.schedule.findIndex((x) => x.uid === st.live.item.uid) : -1;
    const next = i >= 0 ? st.schedule[i + 1] : null;
    if (!next) { toast('That was the last item in the service'); return; }
    setPreview(next);
    goLive(0);
  }
  listen('output-closed', async () => { st.outputs = await invoke('output_open'); updateOutputUi(); });

  // keyboard
  document.addEventListener('keydown', (e) => {
    if (document.querySelector('dialog[open]')) return;
    if (e.target.closest?.('input, textarea, select')) {
      if (e.key === 'Escape') e.target.blur();
      return;
    }
    const k = e.key;
    if (e.ctrlKey && (k === 's' || k === 'S')) openSaveService();
    else if (['ArrowRight', 'ArrowDown', 'PageDown', ' '].includes(k)) step(1);
    else if (['ArrowLeft', 'ArrowUp', 'PageUp'].includes(k)) step(-1);
    else if (k === 'Enter') goLive();
    else if (!$('#videoBar').hidden && (k === 'k' || k === 'K')) vctl({ action: 'toggle' });
    else if (!$('#videoBar').hidden && (k === 'j' || k === 'J')) vctl({ action: 'seekBy', d: -10 });
    else if (!$('#videoBar').hidden && (k === 'l' || k === 'L')) vctl({ action: 'seekBy', d: 10 });
    else if (k === 'b' || k === 'B' || k === '.') toggleMode('black');
    else if (k === 'c' || k === 'C') toggleMode('clear');
    else if (k === 's' || k === 'S') toggleMode('standby');
    else if (k === 't' || k === 'T') toggleTicker();
    else if (!e.ctrlKey && (k === 'f' || k === 'F')) toggleLayer('hideFilters');
    else if (k === 'F1') window.ShineHelp?.open();
    else if ((k === 'd' || k === 'D') && !e.ctrlKey && st.dj) st.dj.toggleDj();
    else if (k === 'Escape' && st.dj?.isOpen()) st.dj.toggleDj(false);
    else if (k === 'Escape') clearAll();
    else if (k === 'Home') st.live && setLiveIndex(0);
    else if (k === 'End') st.live && setLiveIndex(st.live.slides.length - 1);
    else if (e.ctrlKey && (k === '1' || k === '2') && multiOn()) focusWin(+k - 1);
    else if (/^[1-9]$/.test(k) && st.live) setLiveIndex(+k - 1);
    else if (e.ctrlKey && (k === 'f' || k === 'F')) { const id = $('.lib-tab.active').dataset.tab; showTab(id); }
    else if (e.ctrlKey && (k === 'n' || k === 'N')) openSongEditor(null);
    else return;
    e.preventDefault();
  });

  // ---------- filters ----------
  const FILTER_SAMPLE = { kind: 'text', text: 'Amazing grace how sweet the sound\nThat saved a wretch like me', bg: null };
  const filterOn = (id) => st.settings.filters.active.includes(id);

  function renderFilterTab() {
    const host = $('#filterGrid');
    const groups = [...new Set(S.FILTERS.map((f) => f.group))];
    host.innerHTML = groups.map((g) => `<div class="filter-group">${esc(g)}</div><div class="filter-grid" data-group="${esc(g)}"></div>`).join('');
    for (const f of S.FILTERS) {
      const card = document.createElement('div');
      card.className = 'fcard' + (filterOn(f.id) ? ' on' : '');
      card.dataset.id = f.id;
      card.setAttribute('role', 'button');
      card.tabIndex = 0;
      const sl = document.createElement('div');
      card.append(sl);
      card.insertAdjacentHTML('beforeend', `${f.options || f.place ? `<button class="icon-btn fset" data-set="${f.id}" title="${f.place ? 'Move, resize or change it' : 'Change what it shows'}">${S.icon('gear')}</button>` : ''}
        <span class="fname"><span>${esc(f.name)}</span>${filterOn(f.id) ? '<i>On</i>' : ''}</span>${f.hint ? `<small>${esc(f.hint)}</small>` : ''}`);
      host.querySelector(`[data-group="${f.group}"]`).append(card);
      S.renderSlide(sl, FILTER_SAMPLE, { thumb: true, style: st.settings.style });
      S.renderFilters(sl, { active: [f.id], options: st.settings.filters.options });
    }
  }

  function setFilters(active) {
    st.settings.filters.active = active;
    save('settings');
    renderFilterTab();
    pushLive();
  }

  function toggleFilter(id) {
    const f = S.filterById(id);
    if (filterOn(id)) return setFilters(st.settings.filters.active.filter((x) => x !== id));
    // Text filters ask for their words the first time.
    if (f.options && !st.settings.filters.options[id]) return openFilterSettings(id);
    if (id === 'countdown') startCountdown();
    st.hideFilters = false;
    setFilters([...st.settings.filters.active, id]);
  }

  function startCountdown() {
    const mins = +(st.settings.filters.options.countdown?.minutes || 5);
    st.settings.filters.endsAt = Date.now() + mins * 60000;
  }

  let editingFilter = null, filterSaved = false, filterBefore = null;
  const filterDraft = () => {
    const vals = {};
    $$('#filterFields input').forEach((i) => { vals[i.name] = i.value.trim(); });
    return vals;
  };
  function openFilterSettings(id) {
    const f = S.filterById(id);
    editingFilter = id;
    filterSaved = false;
    filterBefore = st.settings.filters.options[id];
    const vals = st.settings.filters.options[id] || {};
    $('#filterDlgTitle').textContent = f.name;
    const p = S.placeOf(st.settings.filters.options, id);
    $('#filterFields').innerHTML = (f.options || []).map(([key, label, example]) =>
      `<label class="field"><span>${esc(label)}</span><input name="${key}" value="${esc(vals[key] ?? example)}" placeholder="${esc(example)}" /></label>`).join('')
      + (f.place ? `<div class="field"><span>Position and size: drag it where you want it</span>
        <div class="place-stage" title="Drag to move. Scroll to resize."></div>
        <div class="place-row">
          <button type="button" class="btn sm" data-pos="top">Top</button>
          <button type="button" class="btn sm" data-pos="middle">Centre</button>
          <button type="button" class="btn sm" data-pos="bottom">Bottom</button>
          <button type="button" class="btn sm ghost" data-pos="reset">Reset</button>
          <label class="place-size">Size <input type="range" name="size" min="0.4" max="3" step="0.05" value="${p.size}" /><output>${Math.round(p.size * 100)}%</output></label>
        </div>
        <input type="hidden" name="x" value="${p.x}" /><input type="hidden" name="y" value="${p.y}" />
      </div>` : '');
    if (f.place) setupPlacer(id);
    $('#filterDialog').showModal();
    setTimeout(() => $('#filterFields input:not([type=hidden]):not([type=range])')?.select(), 30);
  }

  /** The drag-to-place mini screen in the filter dialog. Moves the live item too when it's already on. */
  function setupPlacer(id) {
    const stage = $('#filterFields .place-stage');
    const inp = (n) => $(`#filterFields input[name=${n}]`);
    const slide = st.live?.slides?.[st.live.index] || FILTER_SAMPLE;
    S.renderSlide(stage, slide, { thumb: true, style: st.settings.style });
    stage._fx = null;
    let raf = 0;
    const draw = () => {
      const options = { ...st.settings.filters.options, [id]: filterDraft() };
      S.renderFilters(stage, { active: [id], options, endsAt: st.settings.filters.endsAt || Date.now() + 5 * 60000 });
      $('#filterFields .place-size output').textContent = Math.round(+inp('size').value * 100) + '%';
      if (filterOn(id) && !raf) {
        raf = setTimeout(() => {
          raf = 0;
          if (!$('#filterDialog').open || filterSaved) return; // closed before this frame: don't undo the reset
          const { x, y, size } = filterDraft();
          st.settings.filters.options = { ...st.settings.filters.options, [id]: { ...(st.settings.filters.options[id] || {}), x, y, size } };
          pushLive();
        }, 30);
      }
    };
    const item = () => stage.querySelector('[data-place]');
    // keep the whole item on screen
    const set = (x, y) => {
      const r = stage.getBoundingClientRect(), b = item()?.getBoundingClientRect();
      const ok = b && b.width > 0 && r.width > 0;
      const hw = ok ? Math.min(50, (b.width / 2 / r.width) * 100) : 8, hh = ok ? Math.min(50, (b.height / 2 / r.height) * 100) : 8;
      inp('x').value = Math.round(Math.max(hw, Math.min(100 - hw, x)) * 10) / 10;
      inp('y').value = Math.round(Math.max(hh, Math.min(100 - hh, y)) * 10) / 10;
      draw();
    };
    let grab = null;
    stage.addEventListener('pointerdown', (e) => {
      const r = stage.getBoundingClientRect(), b = item()?.getBoundingClientRect();
      const px = ((e.clientX - r.left) / r.width) * 100, py = ((e.clientY - r.top) / r.height) * 100;
      const onItem = b && e.clientX >= b.left && e.clientX <= b.right && e.clientY >= b.top && e.clientY <= b.bottom;
      // grabbing the item keeps the offset; clicking elsewhere jumps it there
      grab = onItem ? { dx: +inp('x').value - px, dy: +inp('y').value - py } : { dx: 0, dy: 0 };
      stage.setPointerCapture(e.pointerId);
      stage.classList.add('dragging');
      set(px + grab.dx, py + grab.dy);
    });
    stage.addEventListener('pointermove', (e) => {
      if (!grab) return;
      const r = stage.getBoundingClientRect();
      set(((e.clientX - r.left) / r.width) * 100 + grab.dx, ((e.clientY - r.top) / r.height) * 100 + grab.dy);
    });
    const drop = () => { grab = null; stage.classList.remove('dragging'); };
    stage.addEventListener('pointerup', drop);
    stage.addEventListener('pointercancel', drop);
    stage.addEventListener('wheel', (e) => {
      e.preventDefault();
      const s = inp('size');
      s.value = Math.max(0.4, Math.min(3, +s.value + (e.deltaY < 0 ? 0.05 : -0.05)));
      set(+inp('x').value, +inp('y').value);
    }, { passive: false });
    $('#filterFields .place-row').addEventListener('click', (e) => {
      const b = e.target.closest('[data-pos]');
      if (!b) return;
      const d = S.filterById(id).place;
      if (b.dataset.pos === 'reset') { inp('size').value = d.size; inp('x').value = d.x; inp('y').value = d.y; draw(); return; }
      set(50, { top: 0, middle: 50, bottom: 100 }[b.dataset.pos]);
    });
    $('#filterFields').oninput = () => set(+inp('x').value, +inp('y').value);
    requestAnimationFrame(draw);
  }
  // Closing without saving puts a dragged item back where it was.
  const undoFilterDraft = () => {
    $('#filterFields').oninput = null;
    if (filterSaved || !editingFilter) return;
    filterSaved = true; // only once
    const o = { ...st.settings.filters.options };
    if (filterBefore) o[editingFilter] = filterBefore; else delete o[editingFilter];
    st.settings.filters.options = o;
    pushLive();
  };
  $("#filterDialog").addEventListener("close", undoFilterDraft);
  $("#filterDialog").addEventListener("cancel", undoFilterDraft);
  $("#filterDialog").addEventListener("click", (e) => { if (e.target.closest("[data-close]")) undoFilterDraft(); });
  $('#filterForm').addEventListener('submit', (e) => {
    e.preventDefault();
    const id = editingFilter;
    filterSaved = true;
    const vals = filterDraft();
    st.settings.filters.options = { ...st.settings.filters.options, [id]: vals };
    if (id === 'countdown') startCountdown();
    $('#filterDialog').close();
    st.hideFilters = false;
    setFilters(filterOn(id) ? [...st.settings.filters.active] : [...st.settings.filters.active, id]);
    toast(`${S.filterById(id).name} is on`);
  });

  $('#filterGrid').addEventListener('click', (e) => {
    const set = e.target.closest('[data-set]');
    if (set) return openFilterSettings(set.dataset.set);
    const card = e.target.closest('.fcard');
    if (card) toggleFilter(card.dataset.id);
  });
  $('#filterGrid').addEventListener('keydown', (e) => {
    const card = e.target.closest('.fcard');
    if (card && (e.key === 'Enter' || e.key === ' ')) { e.preventDefault(); e.stopPropagation(); toggleFilter(card.dataset.id); }
  });
  $('#btnFiltersOff').onclick = () => setFilters([]);
  $('#btnLayerFx').onclick = () => toggleLayer('hideFilters');

  // ---------- resizable layout ----------
  // Drag the lines between Service | Preview | Live, and above the library. Double-click a line to reset it.
  const LAYOUT = {
    svc: { min: 170, max: 420, def: 250 },
    live: { min: 320, def: null },
    lib: { min: 150, def: null },
  };
  function layoutLimits() {
    const W = innerWidth, H = innerHeight;
    const svc = Math.min(LAYOUT.svc.max, Math.max(LAYOUT.svc.min, W * 0.3));
    return {
      svc: [LAYOUT.svc.min, Math.max(LAYOUT.svc.min, Math.min(LAYOUT.svc.max, W - 2 * 300))],
      live: [LAYOUT.live.min, Math.max(LAYOUT.live.min, W - (st.settings.layout?.svc || svc) - 280)],
      lib: [LAYOUT.lib.min, Math.max(LAYOUT.lib.min, H - 52 - 280)],
    };
  }
  function applyLayout() {
    const L = st.settings.layout || {};
    const lim = layoutLimits();
    const root = document.documentElement.style;
    const clamp = (v, [a, b]) => Math.round(Math.max(a, Math.min(b, v)));
    if (L.svc) root.setProperty('--col-svc', clamp(L.svc, lim.svc) + 'px'); else root.removeProperty('--col-svc');
    if (L.live) root.setProperty('--col-live', clamp(L.live, lim.live) + 'px'); else root.removeProperty('--col-live');
    if (L.lib) root.setProperty('--lib-h', clamp(L.lib, lim.lib) + 'px'); else root.removeProperty('--lib-h');
  }
  function setupSplitters() {
    const make = (parent, cls, key, measure) => {
      const s = document.createElement('div');
      s.className = 'splitter ' + cls;
      s.title = 'Drag to resize. Double-click to reset.';
      parent.append(s);
      s.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        s.setPointerCapture(e.pointerId);
        document.body.classList.add('resizing', cls === 'split-row' ? 'resizing-row' : 'resizing-col');
        s.classList.add('active');
        const move = (ev) => {
          st.settings.layout = { ...(st.settings.layout || {}), [key]: measure(ev) };
          applyLayout();
        };
        const up = () => {
          s.removeEventListener('pointermove', move);
          s.removeEventListener('pointerup', up);
          s.removeEventListener('pointercancel', up);
          document.body.classList.remove('resizing', 'resizing-row', 'resizing-col');
          s.classList.remove('active');
          save('settings');
        };
        s.addEventListener('pointermove', move);
        s.addEventListener('pointerup', up);
        s.addEventListener('pointercancel', up);
      });
      s.addEventListener('dblclick', () => {
        const L = { ...(st.settings.layout || {}) };
        delete L[key];
        st.settings.layout = L;
        applyLayout();
        save('settings');
      });
    };
    make($('.schedule-panel'), 'split-col split-right', 'svc', (e) => e.clientX);
    make($('#livePanel'), 'split-col split-left', 'live', (e) => innerWidth - e.clientX);
    make($('.library'), 'split-row', 'lib', (e) => innerHeight - e.clientY);
    let t = 0;
    addEventListener('resize', () => { cancelAnimationFrame(t); t = requestAnimationFrame(applyLayout); });
  }

  // ---------- quick search (Ctrl+K) ----------
  // One box for everything: songs, verses, media, slide groups, saved services and common actions.
  const quick = { results: [], sel: 0, seq: 0 };
  const COMMANDS = [
    { label: 'Go live with the preview', icon: 'arrow', run: () => goLive() },
    { label: 'Black screen', icon: 'black', run: () => toggleMode('black') },
    { label: 'Standby screen', icon: 'pause', run: () => toggleMode('standby') },
    { label: 'Clear all', icon: 'x', run: () => clearAll() },
    { label: 'Choose live screens', icon: 'monitor', run: () => openDisplays() },
    { label: 'New song', icon: 'plus', run: () => openSongEditor(null) },
    { label: 'Save service', icon: 'save', run: () => openSaveService() },
    { label: 'Open a saved service', icon: 'folder', run: () => $('#btnServices').click() },
    { label: 'Settings', icon: 'sliders', run: () => $('#btnSettings').click() },
  ];
  // A reference (John 3:16) or a book on its own (2 Chronicles): the Bible engine decides which.
  const looksLikeRef = (q) => /^\s*([1-3]|i{1,3})?\s*[a-z][a-z .]*(\s*\d+.*)?$/i.test(q) && q.replace(/\s/g, '').length >= 3;

  function openQuick() {
    const d = $('#quickDialog');
    if (d.open) return;
    $('#quickInput').value = '';
    runQuick();
    d.showModal();
    $('#quickInput').focus();
  }

  async function runQuick() {
    const q = $('#quickInput').value.trim();
    const ql = q.toLowerCase();
    const seq = ++quick.seq;
    const out = [];
    if (!q) {
      out.push(...st.schedule.slice(0, 8).map((it) => ({ group: 'In this service', icon: kindIcon(it), title: itemTitle(it), sub: itemSub(it), item: it })));
      out.push(...COMMANDS.slice(0, 5).map((c) => ({ group: 'Actions', icon: c.icon, title: c.label, cmd: c })));
    } else {
      if (looksLikeRef(q)) {
        try {
          const r = await invoke('bible_search', { bible: +st.settings.bible, query: q });
          if (seq !== quick.seq) return;
          if (r.kind === 'reference' && r.verses.length) {
            const chosen = r.selected.length ? r.verses.filter((v) => r.selected.includes(v.verse)) : r.verses.slice(0, 1);
            const item = { type: 'scripture', bible: +st.settings.bible, bibleName: bibleShort(), title: rangeTitle(chosen), verses: chosen };
            out.push({ group: 'Scripture', icon: 'book', title: `${item.title} (${item.bibleName})`, sub: chosen[0].text, item });
          }
        } catch { /* not a reference after all */ }
      }
      const songs = st.songs
        .map((s) => ({ s, score: s.title.toLowerCase().startsWith(ql) ? 3 : s.title.toLowerCase().includes(ql) ? 2 : (s.lyrics || '').toLowerCase().includes(ql) ? 1 : 0 }))
        .filter((x) => x.score)
        .sort((a, b) => b.score - a.score || a.s.title.localeCompare(b.s.title))
        .slice(0, 8);
      out.push(...songs.map(({ s }) => {
        const line = (s.lyrics || '').split('\n').find((l) => l.toLowerCase().includes(ql)) || firstLine(s);
        return { group: 'Songs', icon: 'music', title: s.title, sub: line, item: { type: 'song', id: s.id } };
      }));
      out.push(...st.media.filter((m) => m.name.toLowerCase().includes(ql)).slice(0, 5)
        .map((m) => ({ group: 'Media', icon: kindIconName(m.kind), title: m.name, sub: { image: 'Picture', video: 'Video', gif: 'GIF' }[m.kind], item: { type: 'media', id: m.id } })));
      out.push(...st.groups.filter((g) => g.name.toLowerCase().includes(ql)).slice(0, 4)
        .map((g) => ({ group: 'Slide groups', icon: 'slides', title: g.name, sub: `${g.pages.length} slides`, item: { type: 'group', id: g.id } })));
      out.push(...st.services.filter((s) => s.name.toLowerCase().includes(ql)).slice(0, 4)
        .map((s) => ({ group: 'Saved services', icon: 'list', title: s.name, sub: `${s.items.length} items`, service: s })));
      out.push(...COMMANDS.filter((c) => c.label.toLowerCase().includes(ql)).map((c) => ({ group: 'Actions', icon: c.icon, title: c.label, cmd: c })));
    }
    if (seq !== quick.seq) return;
    quick.results = out;
    quick.sel = 0;
    renderQuick();
  }

  function renderQuick() {
    const host = $('#quickResults');
    if (!quick.results.length) {
      host.innerHTML = `<div class="omni-empty">Nothing found. Try a song title, a line of lyrics, or a reference like Psalm 23.</div>`;
      return;
    }
    let lastGroup = '';
    host.innerHTML = quick.results.map((r, i) => {
      const head = r.group !== lastGroup ? `<div class="omni-group">${esc(r.group)}</div>` : '';
      lastGroup = r.group;
      const hint = r.cmd ? 'Run' : r.service ? 'Open' : 'Preview';
      return `${head}<button class="omni-item${i === quick.sel ? ' sel' : ''}" data-i="${i}">
        <span class="kind">${S.icon(r.icon)}</span>
        <span class="t"><b>${esc(r.title)}</b>${r.sub ? `<small>${esc(r.sub)}</small>` : ''}</span>
        <span class="hint">${hint}</span></button>`;
    }).join('');
    host.querySelector('.omni-item.sel')?.scrollIntoView({ block: 'nearest' });
  }

  async function chooseQuick(i, live) {
    const r = quick.results[i];
    if (!r) return;
    $('#quickDialog').close();
    if (r.cmd) return r.cmd.run();
    if (r.service) {
      if (r.service.id !== st.settings.currentServiceId && !(await confirmLeaveCurrent())) return;
      st.schedule = structuredClone(r.service.items).map((it) => ({ ...it, uid: uid() }));
      st.settings.currentServiceId = r.service.id;
      r.service.items = structuredClone(st.schedule);
      save('schedule'); save('settings'); save('services');
      renderSchedule();
      return toast(`Opened “${r.service.name}”`);
    }
    setPreview(r.item);
    if (live) goLive(0);
  }

  $('#btnQuick').onclick = openQuick;
  $('#quickInput').addEventListener('input', debounce(runQuick, 90));
  $('#quickInput').addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      quick.sel = Math.max(0, Math.min(quick.results.length - 1, quick.sel + (e.key === 'ArrowDown' ? 1 : -1)));
      renderQuick();
    } else if (e.key === 'Enter') {
      e.preventDefault();
      chooseQuick(quick.sel, e.ctrlKey);
    }
  });
  $('#quickResults').addEventListener('click', (e) => {
    const b = e.target.closest('.omni-item');
    if (b) chooseQuick(+b.dataset.i, e.ctrlKey);
  });
  $('#quickDialog').addEventListener('click', (e) => { if (e.target === $('#quickDialog')) $('#quickDialog').close(); });
  // Ctrl+K works from anywhere, even while typing in another box.
  document.addEventListener('keydown', (e) => {
    if (e.ctrlKey && (e.key === 'k' || e.key === 'K')) {
      e.preventDefault();
      if (!document.querySelector('dialog.modal[open]')) openQuick();
    }
  }, true);

  // ---------- busy overlay ----------
  async function busy(text, fn) {
    showBusy(text, null);
    try { return await fn(); } finally { hideBusy(); }
  }
  /** `frac` = 0..1 shows a progress bar, null shows just the spinner. */
  function showBusy(text, frac) {
    $('#busyText').textContent = text;
    $('#busyProgress').hidden = frac == null;
    if (frac != null) $('#busyBar').style.width = Math.round(frac * 100) + '%';
    $('#busy').hidden = false;
  }
  function hideBusy() { $('#busy').hidden = true; }

  // ---------- slide groups ----------
  const stemOf = (p) => p.split(/[\\/]/).pop().replace(/\.[^.]+$/, '');
  async function createGroup(paths, name) {
    if (!paths.length) return null;
    const id = uid().replace(/[^a-z0-9]/gi, '');
    const isPpt = paths.some((p) => /\.(pptx?|ppsx?|pptm|odp)$/i.test(p));
    const label = isPpt ? 'Converting PowerPoint slides… (PowerPoint may open briefly)' : paths.some((p) => /\.pdf$/i.test(p)) ? 'Turning PDF pages into slides…' : 'Building slide group…';
    try {
      const pages = await busy(label, () => invoke('make_slide_group', { id, paths }));
      const g = { id, name: name || stemOf(paths[0]), pages, interval: 0, loop: true, created: Date.now() };
      await invoke('register_media', { paths: pages });
      st.groups.push(g);
      save('groups');
      renderGroups();
      showTab('slides');
      selectGroup(g.id);
      toast(`Made “${g.name}” with ${pages.length} slide${pages.length === 1 ? '' : 's'}`);
      return g;
    } catch (e) {
      toast(String(e), true);
      return null;
    }
  }
  $('#btnNewGroup').onclick = async () => {
    const paths = await invoke('pick_slide_files');
    if (paths.length) createGroup(paths, paths.length > 1 && !paths.some((p) => /\.(pdf|pptx?|ppsx?|odp)$/i.test(p)) ? 'Picture slides' : undefined);
  };

  function renderGroups() {
    const q = $('#groupSearch').value.trim().toLowerCase();
    const grid = $('#groupGrid');
    grid.innerHTML = '';
    for (const g of st.groups.filter((g) => !q || g.name.toLowerCase().includes(q))) {
      const t = document.createElement('div');
      t.className = 'tile' + (st.selGroup === g.id ? ' sel' : '');
      t.dataset.id = g.id;
      t.draggable = true;
      const sl = document.createElement('div');
      t.append(sl);
      t.insertAdjacentHTML('beforeend', `<span class="tags"><i>${g.pages.length} slides</i>${g.interval ? `<i>Auto ${g.interval}s</i>` : ''}</span>
        <button class="icon-btn more" title="More">${S.icon('sliders')}</button>
        <span class="tname">${S.icon('slides')}<span>${esc(g.name)}</span></span>`);
      S.renderSlide(sl, { kind: 'media', media: { type: 'image', path: g.pages[0] } }, { thumb: true });
      grid.append(t);
    }
    const add = document.createElement('button');
    add.className = 'add-tile';
    add.innerHTML = `${S.icon('plus')}New slide group<small>PDF, PowerPoint or pictures</small>`;
    add.onclick = () => $('#btnNewGroup').click();
    grid.append(add);
  }
  function selectGroup(id) {
    st.selGroup = id;
    $$('#groupGrid .tile').forEach((x) => x.classList.toggle('sel', x.dataset.id === id));
    setPreview({ type: 'group', id });
  }
  function groupMenu(x, y, g) {
    const iv = (s) => ({ icon: 'play', label: (g.interval === s ? '✓ ' : '') + (s ? `Auto-play every ${s} seconds` : 'No auto-play (advance by hand)'), action: () => { g.interval = s; save('groups'); renderGroups(); refreshItems(); } });
    showMenu(x, y, [
      { icon: 'arrow', label: 'Go live', action: () => { selectGroup(g.id); goLive(0); } },
      { icon: 'plus', label: 'Add to service', action: () => addToSchedule({ type: 'group', id: g.id }) },
      { icon: 'edit', label: 'Rename…', action: () => renameGroup(g) },
      '-', iv(0), iv(5), iv(8), iv(15),
      { icon: 'loop', label: g.loop !== false ? '✓ Loop back to the start' : 'Loop back to the start', action: () => { g.loop = g.loop === false; save('groups'); } },
      '-',
      { icon: 'trash', label: 'Delete slide group', danger: true, action: () => deleteGroup(g) },
    ]);
  }
  function renameGroup(g) {
    const t = $(`#groupGrid .tile[data-id="${g.id}"] .tname span`);
    if (!t) return;
    t.contentEditable = 'true';
    t.style.userSelect = 'text';
    t.focus();
    document.getSelection().selectAllChildren(t);
    const done = () => {
      t.contentEditable = 'false';
      const v = t.textContent.trim();
      if (v && v !== g.name) { g.name = v; save('groups'); renderSchedule(); renderPreview(); }
      renderGroups();
    };
    t.addEventListener('blur', done, { once: true });
    t.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); t.blur(); } e.stopPropagation(); });
  }
  async function deleteGroup(g) {
    if (!(await ask(`Delete the slide group “${g.name}”? Its slide pictures are removed from your library folder (your original PDF / PowerPoint is not touched).`))) return;
    st.groups = st.groups.filter((x) => x.id !== g.id);
    st.schedule = st.schedule.filter((i) => !(i.type === 'group' && i.id === g.id));
    invoke('delete_slide_group', { id: g.id });
    save('groups'); save('schedule');
    if (st.preview?.item.id === g.id) st.preview = null;
    renderGroups(); renderSchedule(); refreshItems();
  }
  $('#groupGrid').addEventListener('click', (e) => {
    const t = e.target.closest('.tile');
    if (!t) return;
    const g = groupById(t.dataset.id);
    if (e.target.closest('.more')) { const r = e.target.closest('.more').getBoundingClientRect(); groupMenu(r.left, r.bottom + 4, g); return; }
    if (e.target.isContentEditable) return;
    selectGroup(g.id);
  });
  $('#groupGrid').addEventListener('dblclick', (e) => { const t = e.target.closest('.tile'); if (t && !e.target.closest('.more') && !e.target.isContentEditable) { selectGroup(t.dataset.id); goLive(0); } });
  $('#groupGrid').addEventListener('contextmenu', (e) => { const t = e.target.closest('.tile'); if (t) groupMenu(e.clientX, e.clientY, groupById(t.dataset.id)); });
  $('#groupGrid').addEventListener('dragstart', (e) => { const t = e.target.closest('.tile'); if (t) dragItem(e, { type: 'group', id: t.dataset.id }); });
  $('#groupSearch').addEventListener('input', debounce(renderGroups, 120));

  // ---------- drag files in from Explorer ----------
  let dragDepth = 0;
  const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
  window.addEventListener('dragenter', (e) => { if (hasFiles(e)) { dragDepth++; $('#dropOverlay').hidden = false; } });
  window.addEventListener('dragleave', (e) => { if (hasFiles(e) && --dragDepth <= 0) { dragDepth = 0; $('#dropOverlay').hidden = true; } });
  window.addEventListener('dragover', (e) => { if (hasFiles(e)) e.preventDefault(); });
  window.addEventListener('drop', async (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault();
    dragDepth = 0;
    $('#dropOverlay').hidden = true;
    const files = [...e.dataTransfer.files];
    if (files.length) await handleDroppedFiles(files);
  });

  const CHUNK = 8 * 1024 * 1024;
  /**
   * Copy dropped files into the library in 8 MB pieces (a big video never sits in memory at once),
   * with one progress bar across all of them. Returns the saved paths in order.
   */
  async function uploadFiles(files, verb = 'Adding') {
    const total = files.reduce((n, f) => n + f.size, 0) || 1;
    let sent = 0;
    const paths = [];
    try {
      for (const [i, f] of files.entries()) {
        const label = files.length > 1 ? `${verb} ${f.name} (${i + 1} of ${files.length})` : `${verb} ${f.name}`;
        showBusy(label, sent / total);
        const path = await invoke('begin_upload', { name: f.name });
        for (let off = 0; off < f.size || off === 0; off += CHUNK) {
          const bytes = new Uint8Array(await f.slice(off, off + CHUNK).arrayBuffer());
          const last = off + CHUNK >= f.size;
          const headers = { 'x-path': encodeURIComponent(path) };
          if (last) headers['x-last'] = '1';
          await invoke('append_upload', bytes, { headers });
          sent += bytes.length;
          showBusy(label, sent / total);
          if (last) break;
        }
        paths.push(path);
      }
    } finally {
      hideBusy();
    }
    return paths;
  }

  async function handleDroppedFiles(files) {
    const ext = (f) => (f.name.split('.').pop() || '').toLowerCase();
    const txt = files.filter((f) => ext(f) === 'txt');
    const docs = files.filter((f) => ['pdf', 'ppt', 'pptx', 'pps', 'ppsx', 'pptm', 'odp'].includes(ext(f)));
    const pics = files.filter((f) => ['png', 'jpg', 'jpeg', 'bmp', 'webp', 'avif'].includes(ext(f)));
    const movs = files.filter((f) => ['mp4', 'm4v', 'webm', 'mov', 'ogv', 'gif'].includes(ext(f)));
    const unsupported = files.filter((f) => ![...txt, ...docs, ...pics, ...movs].includes(f));
    try {
      if (txt.length) {
        let n = 0;
        for (const f of txt) {
          const s = await invoke('parse_song', { name: f.name.replace(/\.txt$/i, ''), text: await f.text() });
          if (s.lyrics) { mergeSongs([s], false); n++; }
        }
        toast(`Imported ${n} song${n === 1 ? '' : 's'}`);
      }
      for (const f of docs) {
        const [path] = await uploadFiles([f]);
        await createGroup([path], f.name.replace(/\.[^.]+$/, ''));
      }
      if (pics.length === 1 && !docs.length) {
        const [path] = await uploadFiles(pics);
        await addMediaPaths([{ path, name: stemOf(path), kind: 'image' }]);
      } else if (pics.length) {
        const paths = await uploadFiles(pics);
        await createGroup(paths, 'Picture slides');
      }
      if (movs.length) {
        const saved = await uploadFiles(movs);
        await addMediaPaths(saved.map((p) => ({ path: p, name: stemOf(p), kind: /\.gif$/i.test(p) ? 'gif' : 'video' })));
      }
      if (unsupported.length) {
        const names = unsupported.map((f) => f.name).join(', ');
        const video = unsupported.some((f) => /\.(wmv|avi|mkv|flv|mpg|mpeg|3gp)$/i.test(f.name));
        toast(video ? `Skipped ${names}: convert videos to MP4 (H.264) first.` : `Skipped ${names}: that file type isn’t supported.`, true);
      }
    } catch (err) {
      toast(String(err), true);
    }
  }

  /** Load a video's details. Resolves null when the built-in player can't decode it. */
  function probeVideo(path) {
    return new Promise((resolve) => {
      const v = document.createElement('video');
      v.preload = 'metadata';
      v.muted = true;
      const done = (r) => { clearTimeout(t); v.removeAttribute('src'); v.load(); resolve(r); };
      const t = setTimeout(() => done({ duration: 0 }), 8000);
      v.onloadedmetadata = () => done(v.videoWidth ? { duration: v.duration } : null);
      v.onerror = () => done(null);
      v.src = S.src(path);
    });
  }

  async function addMediaPaths(items) {
    const added = [];
    const bad = [];
    for (const f of items) {
      if (st.media.some((m) => m.path === f.path)) continue;
      const m = { id: uid(), name: f.name, path: f.path, kind: f.kind, loop: f.kind !== 'video' };
      if (f.kind === 'video') {
        const info = await probeVideo(f.path);
        if (!info) { bad.push(f.name); m.unplayable = true; }
        else m.duration = info.duration;
      }
      st.media.push(m);
      added.push(m);
      st.missing.delete(f.path);
    }
    if (added.length) {
      save('media');
      renderMedia();
      showTab('media');
      toast(`Added ${added.length} item${added.length === 1 ? '' : 's'} to media`);
    }
    if (bad.length) toast(`${bad.join(', ')} won’t play here. Convert to MP4 (H.264) and add it again.`, true);
    return added;
  }


  // ---------- song merge (txt + EasyWorship) ----------
  function mergeSongs(list, replace) {
    let added = 0, updated = 0, skipped = 0;
    for (const s of list) {
      const existing = st.songs.find((x) => x.title.toLowerCase() === s.title.toLowerCase());
      if (existing) {
        if (replace) { Object.assign(existing, { lyrics: s.lyrics, author: s.author || existing.author, copyright: s.copyright || existing.copyright }); updated++; }
        else skipped++;
      } else {
        st.songs.push({ id: uid(), title: s.title, author: s.author || '', copyright: s.copyright || '', lyrics: s.lyrics || '', bg: null });
        added++;
      }
    }
    save('songs');
    renderSongs();
    refreshItems();
    return { added, updated, skipped };
  }

  // ---------- EasyWorship import ----------
  $('#btnImportEW').onclick = async () => {
    const host = $('#ewFound');
    host.innerHTML = '<div class="muted">Looking for EasyWorship on this computer…</div>';
    $('#ewDialog').showModal();
    const libs = await invoke('ew_find').catch(() => []);
    host.innerHTML = libs.length
      ? libs.map((l, i) => `<div class="ew-row"><span class="badge">${S.icon('music')}</span><span class="txt"><b>${l.songs} song${l.songs === 1 ? '' : 's'} found on this PC</b><code>${esc(l.path)}</code></span>
          <button class="btn primary" data-ew="${i}" ${l.songs ? '' : 'disabled'}>${S.icon('download')}Import</button></div>`).join('')
      : `<div class="help"><b>EasyWorship isn’t on this computer</b> (or has no songs yet). Use <b>Browse for Songs.db</b> below.</div>`;
    host.querySelectorAll('[data-ew]').forEach((b) => (b.onclick = () => runEwImport(libs[+b.dataset.ew].path)));
  };
  $('#ewBrowse').onclick = () => runEwImport(null);
  async function runEwImport(path) {
    try {
      const songs = await busy('Reading EasyWorship songs…', () => invoke('ew_import', { path }));
      if (!songs.length) return;
      const r = mergeSongs(songs, $('#ewReplace').checked);
      $('#ewDialog').close();
      showTab('songs');
      toast(`EasyWorship: ${r.added} added${r.updated ? `, ${r.updated} updated` : ''}${r.skipped ? `, ${r.skipped} already here` : ''}`);
    } catch (e) { toast(String(e), true); }
  }

  // ---------- library folder ----------
  async function openLibraryDialog(firstRun) {
    const info = await invoke('library_info');
    $('#libDlgTitle').textContent = firstRun ? 'Welcome! Where should we keep your songs?' : 'Move or switch your library folder';
    $('#libDefaultPath').textContent = info.defaultDir;
    $('#libraryDialog').showModal();
  }
  const ALL_DOCS = ['songs', 'media', 'groups', 'services', 'settings', 'schedule'];
  async function useLibrary(dir) {
    const wasUnconfigured = st.unconfigured;
    // flush pending saves to the current folder first
    if (!wasUnconfigured) await Promise.all(ALL_DOCS.map((name) => invoke('save_doc', { name, value: st[name] })));
    try {
      const r = await invoke('set_library', { dir });
      // first run into an empty folder: write the starter library there
      if (wasUnconfigured && !r.existing) await Promise.all(ALL_DOCS.map((name) => invoke('save_doc', { name, value: st[name] })));
      st.unconfigured = false;
      $('#libraryDialog').close();
      toast(r.existing ? 'Opened the library in that folder' : 'Your library is now saved in that folder');
      setTimeout(() => location.reload(), 600);
    } catch (e) { toast(String(e), true); }
  }
  $('#libUseDefault').onclick = async () => useLibrary((await invoke('library_info')).defaultDir);
  $('#libChoose').onclick = async () => {
    const dir = await invoke('pick_folder', { title: 'Choose a folder for your Slides Forever library' });
    if (dir) useLibrary(dir);
  };
  $('#libraryDialog').addEventListener('cancel', (e) => e.preventDefault());


  // ---------- first run ----------
  const SAMPLE_SONGS = [
    {
      title: 'Amazing Grace', author: 'John Newton', copyright: 'Public domain',
      lyrics: 'Verse 1\nAmazing grace how sweet the sound\nThat saved a wretch like me\nI once was lost but now am found\nWas blind but now I see\n\nVerse 2\n’Twas grace that taught my heart to fear\nAnd grace my fears relieved\nHow precious did that grace appear\nThe hour I first believed\n\nVerse 3\nThrough many dangers toils and snares\nI have already come\n’Tis grace hath brought me safe thus far\nAnd grace will lead me home\n\nVerse 4\nWhen we’ve been there ten thousand years\nBright shining as the sun\nWe’ve no less days to sing God’s praise\nThan when we’d first begun',
    },
    {
      title: 'Holy, Holy, Holy', author: 'Reginald Heber', copyright: 'Public domain',
      lyrics: 'Verse 1\nHoly, holy, holy! Lord God Almighty!\nEarly in the morning our song shall rise to Thee\nHoly, holy, holy! Merciful and mighty!\nGod in three Persons, blessed Trinity!\n\nVerse 2\nHoly, holy, holy! All the saints adore Thee\nCasting down their golden crowns around the glassy sea\nCherubim and seraphim falling down before Thee\nWhich wert and art and evermore shalt be\n\nVerse 3\nHoly, holy, holy! Lord God Almighty!\nAll Thy works shall praise Thy name in earth and sky and sea\nHoly, holy, holy! Merciful and mighty!\nGod in three Persons, blessed Trinity!',
    },
    {
      title: 'Come Thou Fount', author: 'Robert Robinson', copyright: 'Public domain',
      lyrics: 'Verse 1\nCome Thou fount of every blessing\nTune my heart to sing Thy grace\nStreams of mercy never ceasing\nCall for songs of loudest praise\n\nVerse 2\nHere I raise my Ebenezer\nHither by Thy help I’m come\nAnd I hope by Thy good pleasure\nSafely to arrive at home\n\nVerse 3\nO to grace how great a debtor\nDaily I’m constrained to be\nLet Thy goodness like a fetter\nBind my wandering heart to Thee',
    },
  ];

  // ---------- updates from GitHub ----------
  const upd = { info: null, busy: false, ready: false };
  async function checkForUpdate({ quiet = false } = {}) {
    if (!quiet) { $('#updateStatus').textContent = 'Checking…'; }
    try {
      const info = await invoke('check_update');
      upd.info = info;
      st.settings.lastUpdateCheck = Date.now();
      save('settings');
      $('#btnUpdatePill').hidden = !info.newer;
      $('#updateStatus').innerHTML = info.newer
        ? `Version <b>${esc(info.latest)}</b> is ready. You have ${esc(info.current)}.`
        : `You have the latest version (<b>${esc(info.current)}</b>).`;
      if (!quiet) info.newer ? openUpdateDialog() : toast('Slides Forever is up to date');
    } catch (e) {
      $('#updateStatus').textContent = String(e);
      if (!quiet) toast(String(e), true);
    }
  }
  function openUpdateDialog() {
    const i = upd.info;
    if (!i) return;
    $('#updTitle').textContent = upd.ready ? 'Update installed' : `Version ${i.latest} is ready`;
    $('#updText').textContent = upd.ready
      ? 'Restart Slides Forever to start using the new version.'
      : `You have version ${i.current}. The update is about ${Math.max(1, Math.round(i.size / 1048576))} MB and keeps all your songs, services and settings.`;
    $('#updNotes').hidden = !i.notes || upd.ready;
    $('#updNotes').textContent = (i.notes || '').slice(0, 2000);
    $('#updSub').textContent = st.outputOn && !upd.ready ? 'The projector will go off for a few seconds while the app restarts.' : '';
    $('#updBar').hidden = !upd.busy;
    $('#updGo').innerHTML = S.icon(upd.ready ? 'restart' : 'download') + (upd.ready ? 'Restart now' : 'Update now');
    $('#updGo').disabled = upd.busy;
    if (!$('#updateDialog').open) $('#updateDialog').showModal();
  }
  $('#btnUpdatePill').onclick = openUpdateDialog;
  $('#btnHelp').onclick = () => window.ShineHelp?.open();
  $('#btnCheckUpdate').onclick = () => checkForUpdate();
  $('#updPage').onclick = () => invoke('open_url', { url: upd.info?.page || 'https://github.com/timmyogunkunle-ui/slides-forever/releases/latest' }).catch(() => {});
  $('#setAutoUpdate').onchange = (e) => { st.settings.autoUpdateCheck = e.target.checked; save('settings'); };
  listen('update-progress', ({ payload: p }) => {
    const pct = p.total ? Math.min(100, (p.done / p.total) * 100) : 0;
    $('#updBar i').style.width = pct + '%';
    $('#updSub').textContent = `Downloading… ${Math.round(pct)}%`;
  });
  $('#updGo').onclick = async () => {
    if (upd.ready) {
      // let pending saves finish before closing
      await new Promise((r) => setTimeout(r, 400));
      return invoke('restart_app').catch((e) => toast(String(e), true));
    }
    if (upd.busy || !upd.info?.url) return;
    upd.busy = true;
    openUpdateDialog();
    try {
      await invoke('install_update', { url: upd.info.url, size: upd.info.size });
      upd.ready = true;
      $('#btnUpdatePill').hidden = false;
      $('#btnUpdatePill span:last-child').textContent = 'Restart to update';
    } catch (e) {
      $('#updSub').textContent = String(e);
      toast(String(e), true);
    } finally {
      upd.busy = false;
      if ($('#updateDialog').open) {
        const err = !upd.ready && $('#updSub').textContent;
        openUpdateDialog();
        if (err) $('#updSub').textContent = err;
      }
    }
  };

  // ---------- init ----------
  async function init() {
    paintIcons();
    const info = await invoke('library_info');
    st.unconfigured = !info.configured;
    const [songs, media, groups, services, settings, schedule, music] = await Promise.all(
      ['songs', 'media', 'groups', 'services', 'settings', 'schedule', 'music'].map((name) => invoke('load_doc', { name }).catch(() => null)),
    );
    st.songs = Array.isArray(songs) ? songs : [];
    st.media = Array.isArray(media) ? media : [];
    st.groups = Array.isArray(groups) ? groups : [];
    st.services = Array.isArray(services) ? services : [];
    st.schedule = Array.isArray(schedule) ? schedule : [];
    st.music = Array.isArray(music) ? music : [];
    if (settings && typeof settings === 'object') {
      const d = structuredClone(DEFAULT_SETTINGS);
      st.settings = {
        ...d, ...settings,
        style: { ...S.DEFAULT_STYLE, ...(settings.style || {}) },
        standby: { ...d.standby, ...(settings.standby || {}) },
        ticker: { ...d.ticker, ...(settings.ticker || {}) },
        video: { ...d.video, ...(settings.video || {}) },
        filters: { ...d.filters, ...(settings.filters || {}) },
        multi: { ...d.multi, ...(settings.multi || {}), mode: 'single' },
      };
      // v1.3 introduced the walnut studio look: switch everyone over once (they can change back in Settings).
      if (!settings.uiVersion) { st.settings.theme = 'studio'; st.settings.uiVersion = 2; save('settings'); }
    }
    applyTheme();
    applyLayout();
    setupSplitters();
    if (st.settings.outputDisplay && !st.settings.outputDisplays.length) st.settings.outputDisplays = [st.settings.outputDisplay];
    delete st.settings.outputDisplay;
    $('#tickerText').value = st.settings.ticker.text || '';
    if (st.unconfigured) openLibraryDialog(true);
    const groupPages = st.groups.flatMap((g) => g.pages);
    if (groupPages.length) invoke('register_media', { paths: groupPages });
    // PC files used in the service or saved services must be loadable again after a restart.
    const filePaths = [st.schedule, ...st.services.map((s) => s.items)].flat().filter((i) => i.type === 'file').map((i) => i.path);
    if (filePaths.length) invoke('register_media', { paths: filePaths });
    // First run of v1.3: offer the PC's Pictures and Videos folders in Media.
    if (!Array.isArray(st.settings.mediaFolders)) {
      st.settings.mediaFolders = await invoke('known_folders').catch(() => []);
      save('settings');
    }
    if (!st.settings.seeded) {
      if (!st.songs.length) st.songs = SAMPLE_SONGS.map((s) => ({ id: uid(), bg: null, ...s }));
      st.settings.seeded = true;
      save('songs'); save('settings');
    }
    if (st.media.length) {
      const missing = await invoke('register_media', { paths: st.media.map((m) => m.path) });
      st.missing = new Set(missing);
    }
    renderSongs();
    renderMedia();
    renderGroups();
    renderSchedule();
    renderPreview();
    renderLive();
    st.outputs = await invoke('output_open');
    updateOutputUi();
    refreshDisplays();
    loadBibles().then(() => { if (st.book == null) selectBook(42, 3); });
    st.dj = window.ShineMusic({
      invoke, listen, toast, esc, save, uid, showBusy, hideBusy,
      settings: () => st.settings,
      tracks: () => st.music,
      setTracks: (list) => { st.music = list; save('music'); },
    });
    window.__TAURI__.app?.getVersion?.().then((v) => { $('#appVersion').textContent = v; }).catch(() => {});
    $('#setAutoUpdate').checked = st.settings.autoUpdateCheck !== false;
    if (st.settings.autoUpdateCheck !== false) setTimeout(() => checkForUpdate({ quiet: true }), 6000);
    $('#songSearch').focus();
    invoke('app_ready');
  }
  init().catch((e) => { toast('Startup error: ' + e, true); invoke('app_ready'); });
})();
