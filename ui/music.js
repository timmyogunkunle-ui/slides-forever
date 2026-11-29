// Background music and DJ mode: two decks with gain, EQ, pan and volume, a crossfader,
// automatic mixing into the next song, and a master fade-out. Sound comes out of this PC's
// speakers / sound card (e.g. a USB mixer), separate from the slides.
(() => {
  const S = window.Shine;
  const DEFAULT = {
    master: 0.8, cross: -1, xfade: 6, autoNext: true, shuffle: false,
    decks: [{ gain: 1, vol: 0.85, high: 0, low: 0, pan: 0 }, { gain: 1, vol: 0.85, high: 0, low: 0, pan: 0 }],
  };

  window.ShineMusic = function init(api) {
    const { invoke, listen, toast, esc, save } = api;
    const $ = (s, r = document) => r.querySelector(s);
    const $$ = (s, r = document) => [...r.querySelectorAll(s)];
    const cfg = () => {
      const s = api.settings();
      if (!s.dj) s.dj = structuredClone(DEFAULT);
      s.dj = { ...structuredClone(DEFAULT), ...s.dj };
      s.dj.decks = [0, 1].map((i) => ({ ...DEFAULT.decks[i], ...(s.dj.decks?.[i] || {}) }));
      return s.dj;
    };
    const tracks = () => api.tracks();
    const trackById = (id) => tracks().find((t) => t.id === id);
    let saveT = 0;
    const saveCfg = () => { clearTimeout(saveT); saveT = setTimeout(() => save('settings'), 400); };

    // ---------- audio graph ----------
    let ctx = null, master = null, masterAn = null;
    const decks = [0, 1].map((i) => ({ i, el: null, track: null, nodes: null, mixing: false }));
    function ensureAudio() {
      if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
      ctx = new AudioContext();
      master = ctx.createGain();
      masterAn = ctx.createAnalyser();
      masterAn.fftSize = 1024;
      master.connect(masterAn);
      masterAn.connect(ctx.destination);
      for (const d of decks) {
        const el = new Audio();
        el.crossOrigin = 'anonymous'; // the file server allows it, so EQ and meters can read the sound
        el.preload = 'auto';
        const src = ctx.createMediaElementSource(el);
        const low = ctx.createBiquadFilter(); low.type = 'lowshelf'; low.frequency.value = 220;
        const high = ctx.createBiquadFilter(); high.type = 'highshelf'; high.frequency.value = 3500;
        const gain = ctx.createGain(), vol = ctx.createGain(), xf = ctx.createGain();
        const pan = ctx.createStereoPanner();
        const an = ctx.createAnalyser(); an.fftSize = 1024;
        src.connect(low); low.connect(high); high.connect(gain); gain.connect(vol); vol.connect(pan); pan.connect(an); an.connect(xf); xf.connect(master);
        d.el = el;
        d.nodes = { low, high, gain, vol, xf, pan, an };
        el.addEventListener('ended', () => onEnded(d));
        el.addEventListener('play', render);
        el.addEventListener('pause', render);
        el.addEventListener('loadedmetadata', () => {
          const t = d.track && trackById(d.track);
          if (t && !t.duration && isFinite(el.duration)) { t.duration = el.duration; save('music'); renderList(); }
        });
        el.addEventListener('error', () => { if (d.track) toast(`Couldn't play ${trackById(d.track)?.title || 'that song'}. Is the file still there?`, true); });
      }
      applyAll();
    }
    function applyDeck(i) {
      if (!ctx) return;
      const c = cfg().decks[i], n = decks[i].nodes;
      n.gain.gain.value = c.gain;
      n.vol.gain.value = c.vol * c.vol; // feels even across the knob
      n.high.gain.value = c.high;
      n.low.gain.value = c.low;
      n.pan.pan.value = c.pan;
    }
    // equal-power crossfade: the middle is the same loudness as either end
    function applyCross() {
      if (!ctx) return;
      const x = (cfg().cross + 1) / 2;
      decks[0].nodes.xf.gain.value = Math.cos(x * Math.PI / 2);
      decks[1].nodes.xf.gain.value = Math.sin(x * Math.PI / 2);
    }
    function applyMaster() { if (master && !fading) master.gain.value = cfg().master * cfg().master; }
    function applyAll() { applyDeck(0); applyDeck(1); applyCross(); applyMaster(); }

    // ---------- playing ----------
    const liveDeck = () => (cfg().cross <= 0 ? 0 : 1); // the side the crossfader points at
    const playing = (d) => !!d.el && !d.el.paused && !d.el.ended;
    function load(i, id, { play = false } = {}) {
      const t = trackById(id);
      if (!t) return;
      ensureAudio();
      const d = decks[i];
      d.track = id;
      d.el.src = S.src(t.path);
      d.el.currentTime = 0;
      if (play) d.el.play().catch(() => {});
      render();
    }
    function togglePlay(i) {
      ensureAudio();
      const d = decks[i];
      if (!d.track) {
        const id = selected || nextTrack(null);
        if (!id) return toast('Add some music first');
        return load(i, id, { play: true });
      }
      d.el.paused ? d.el.play().catch(() => {}) : d.el.pause();
    }
    /** Play a song now: straight away if nothing is playing, otherwise mix into it on the other deck. */
    function playTrack(id) {
      ensureAudio();
      const live = liveDeck();
      if (!playing(decks[live])) { load(live, id, { play: true }); return; }
      const other = 1 - live;
      load(other, id, { play: true });
      autoMix(other);
    }
    let mixRaf = 0;
    function autoMix(to) {
      ensureAudio();
      const d = decks[to];
      if (!d.track) return toast(`Load a song into deck ${to ? 'B' : 'A'} first`);
      if (d.el.paused) d.el.play().catch(() => {});
      cancelAnimationFrame(mixRaf);
      const from = cfg().cross, end = to ? 1 : -1, ms = cfg().xfade * 1000, t0 = performance.now();
      decks.forEach((x) => { x.mixing = true; });
      const stepMix = (now) => {
        const k = Math.min(1, (now - t0) / ms);
        cfg().cross = from + (end - from) * (k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2);
        applyCross();
        renderCross();
        if (k < 1) { mixRaf = requestAnimationFrame(stepMix); return; }
        decks[1 - to].el.pause();
        decks.forEach((x) => { x.mixing = false; });
        saveCfg();
        render();
      };
      mixRaf = requestAnimationFrame(stepMix);
    }
    let fading = false;
    function fadeOut() {
      if (!ctx || fading) return;
      fading = true;
      const g = master.gain, now = ctx.currentTime;
      g.cancelScheduledValues(now);
      g.setValueAtTime(g.value, now);
      g.linearRampToValueAtTime(0, now + 4);
      $('#djFade').classList.add('on');
      setTimeout(() => {
        decks.forEach((d) => d.el.pause());
        g.cancelScheduledValues(ctx.currentTime);
        fading = false;
        applyMaster();
        $('#djFade').classList.remove('on');
        render();
      }, 4100);
    }
    function nextTrack(afterId) {
      const list = tracks();
      if (!list.length) return null;
      if (cfg().shuffle && list.length > 1) {
        const pool = list.filter((t) => t.id !== afterId && !decks.some((d) => d.track === t.id));
        return (pool.length ? pool : list)[Math.floor(Math.random() * (pool.length || list.length))].id;
      }
      const i = list.findIndex((t) => t.id === afterId);
      return list[(i + 1) % list.length].id;
    }
    function onEnded(d) {
      render();
      // a song ran out without an automatic mix (auto-next off, or a very short song)
      if (cfg().autoNext && d.i === liveDeck() && !decks[1 - d.i].mixing) {
        const id = nextTrack(d.track);
        if (id) load(d.i, id, { play: true });
      }
    }
    // mix into the next song a few seconds before this one ends
    setInterval(() => {
      if (!ctx) return;
      const d = decks[liveDeck()];
      if (!cfg().autoNext || d.mixing || !playing(d) || !isFinite(d.el.duration)) return;
      const left = d.el.duration - d.el.currentTime;
      if (left <= cfg().xfade + 0.3 && d.el.duration > cfg().xfade * 3) {
        const id = nextTrack(d.track);
        if (!id) return;
        load(1 - d.i, id, { play: true });
        autoMix(1 - d.i);
      }
    }, 300);

    // ---------- screen ----------
    const fmt = (s) => {
      if (!isFinite(s) || s < 0) s = 0;
      const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = String(Math.floor(s % 60)).padStart(2, '0');
      return h ? `${h}:${String(m).padStart(2, '0')}:${x}` : `${m}:${x}`;
    };
    const knobHtml = (key, label, big = false) => `<div class="kn${big ? ' big' : ''}" data-k="${key}"><div class="kn-ring"></div><div class="kn-cap"><i></i></div>${label ? `<span class="kn-label">${label}</span>` : ''}<span class="kn-min">MIN</span><span class="kn-max">MAX</span></div>`;
    const faderHtml = (key, label, top, bottom) => `<label class="fd"><span class="fd-top">${label}<small>${top}</small></span><input type="range" data-f="${key}" min="-15" max="15" step="0.5" /><small class="fd-bot">${bottom}</small></label>`;
    const deckHtml = (i) => `
      <div class="dj-deck" data-d="${i}">
        <div class="dj-lcd">
          <div class="lcd-row"><b class="lcd-deck">${i ? 'B' : 'A'}</b><span class="lcd-title">Empty</span></div>
          <div class="lcd-artist">Pick a song from the list</div>
          <div class="lcd-bar" title="Click to jump"><i></i></div>
          <div class="lcd-row lcd-times"><span class="lcd-el">0:00</span><span class="lcd-rem">-0:00</span></div>
        </div>
        <div class="dj-transport">
          <button class="dj-btn" data-act="cue" title="Back to the start">${S.icon('rewind')}</button>
          <button class="dj-btn dj-play" data-act="play" title="Play / pause">${S.icon('play')}</button>
          <button class="dj-btn wide" data-act="load" title="Load the song selected in the list">Load</button>
        </div>
        <div class="dj-gain">${knobHtml(`d${i}.gain`, 'GAIN')}</div>
        <div class="dj-faders">
          ${faderHtml(`d${i}.high`, 'HIGH', '+15', '−15')}
          ${faderHtml(`d${i}.low`, 'LOW', '+15', '−15')}
          <label class="fd"><span class="fd-top">PAN<small>L</small></span><input type="range" data-f="d${i}.pan" min="-1" max="1" step="0.05" /><small class="fd-bot">R</small></label>
          <div class="dj-meter"><i></i></div>
        </div>
        <div class="dj-volrow">${knobHtml(`d${i}.vol`, '')}<span class="led peak" title="Too loud"></span></div>
        <div class="dj-name">DECK ${i ? 'B' : 'A'}</div>
      </div>`;
    function build() {
      const host = $('#djMode');
      host.innerHTML = `
        <div class="dj-console">
          <div class="dj-brand"><span>SLIDES FOREVER</span> DJ MIXING CONSOLE<button class="dj-close" id="djClose" title="Back to slides (D)">${S.icon('x')}<span>Back to slides</span></button></div>
          <div class="dj-strips">
            ${deckHtml(0)}
            ${deckHtml(1)}
            <div class="dj-deck dj-main">
              <div class="dj-leds"><span><span class="led power on"></span>POWER</span><span><span class="led ctx" id="djCtxLed"></span>PLAYING</span></div>
              <div class="dj-mainbtns">
                <button class="dj-btn wide" id="djMixA" title="Fade over to deck A">◀ MIX TO A</button>
                <button class="dj-btn wide" id="djMixB" title="Fade over to deck B">MIX TO B ▶</button>
              </div>
              <div class="dj-opts">
                <label>Mix time <select id="djXfade">${[3, 6, 10, 15].map((s) => `<option value="${s}">${s} s</option>`).join('')}</select></label>
                <button class="dj-toggle" id="djAuto" title="Mix into the next song automatically">AUTO NEXT</button>
                <button class="dj-toggle" id="djShuffle" title="Pick the next song at random">SHUFFLE</button>
              </div>
              <div class="dj-mastermeter"><i></i></div>
              ${knobHtml('master', '', true)}
              <button class="dj-btn fade" id="djFade" title="Fade all music out over 4 seconds">FADE OUT</button>
              <div class="dj-cross"><b>A</b><input type="range" id="djCross" min="-1" max="1" step="0.01" /><b>B</b></div>
              <div class="dj-name">MAIN MIX</div>
            </div>
          </div>
        </div>
        <div class="dj-lib">
          <div class="dj-libhead">
            <h3>Background music</h3>
            <label class="search"><span data-icon="search"></span><input id="djSearch" placeholder="Search music" /></label>
            <button class="btn" id="djAdd">${S.icon('plus')}Add music</button>
          </div>
          <div class="dj-list" id="djList"></div>
          <p class="muted small dj-tip">Double-click a song to play it (it mixes in if something is already playing). Drag a knob up or down, scroll on it, or double-click to reset.</p>
        </div>`;
      host.querySelector('[data-icon="search"]').outerHTML = S.icon('search');
      // knobs
      for (const k of $$('.kn', host)) setupKnob(k);
      for (const f of $$('input[data-f]', host)) {
        const [d, p] = parseKey(f.dataset.f);
        f.value = cfg().decks[d][p];
        f.addEventListener('input', () => { cfg().decks[d][p] = +f.value; applyDeck(d); saveCfg(); });
        f.addEventListener('dblclick', () => { f.value = 0; f.dispatchEvent(new Event('input')); });
      }
      for (const deck of $$('.dj-deck[data-d]', host)) {
        const i = +deck.dataset.d;
        deck.addEventListener('click', (e) => {
          const b = e.target.closest('[data-act]');
          if (!b) return;
          if (b.dataset.act === 'play') togglePlay(i);
          if (b.dataset.act === 'cue') { if (decks[i].el) { decks[i].el.currentTime = 0; render(); } }
          if (b.dataset.act === 'load') { if (selected) load(i, selected); else toast('Click a song in the list first'); }
        });
        $('.lcd-bar', deck).addEventListener('pointerdown', (e) => {
          const el = decks[i].el;
          if (!el || !isFinite(el.duration)) return;
          const r = e.currentTarget.getBoundingClientRect();
          el.currentTime = ((e.clientX - r.left) / r.width) * el.duration;
          render();
        });
      }
      $('#djCross').addEventListener('input', (e) => { cancelAnimationFrame(mixRaf); decks.forEach((x) => { x.mixing = false; }); cfg().cross = +e.target.value; applyCross(); saveCfg(); render(); });
      $('#djCross').addEventListener('dblclick', (e) => { e.target.value = 0; e.target.dispatchEvent(new Event('input')); });
      $('#djMixA').onclick = () => autoMix(0);
      $('#djMixB').onclick = () => autoMix(1);
      $('#djFade').onclick = fadeOut;
      $('#djXfade').onchange = (e) => { cfg().xfade = +e.target.value; saveCfg(); };
      $('#djAuto').onclick = () => { cfg().autoNext = !cfg().autoNext; saveCfg(); render(); };
      $('#djShuffle').onclick = () => { cfg().shuffle = !cfg().shuffle; saveCfg(); render(); };
      $('#djClose').onclick = () => toggleDj(false);
      $('#djAdd').onclick = addMusic;
      $('#djSearch').oninput = renderList;
      const list = $('#djList');
      list.addEventListener('click', (e) => {
        const row = e.target.closest('[data-id]');
        if (!row) return;
        const b = e.target.closest('[data-do]');
        const id = row.dataset.id;
        if (!b) { selected = id; renderList(); return; }
        if (b.dataset.do === 'play') playTrack(id);
        if (b.dataset.do === 'a') load(0, id);
        if (b.dataset.do === 'b') load(1, id);
        if (b.dataset.do === 'rm') removeTrack(id);
      });
      list.addEventListener('dblclick', (e) => { const row = e.target.closest('[data-id]'); if (row && !e.target.closest('[data-do]')) playTrack(row.dataset.id); });
      renderList();
      render();
    }
    const parseKey = (k) => { const m = /^d(\d)\.(\w+)$/.exec(k); return [+m[1], m[2]]; };
    const KNOB = { gain: [0, 2, 1], vol: [0, 1, 0.85], master: [0, 1, 0.8] };
    function knobValue(key, v) {
      if (key === 'master') { if (v !== undefined) { cfg().master = v; applyMaster(); } return cfg().master; }
      const [d, p] = parseKey(key);
      if (v !== undefined) { cfg().decks[d][p] = v; applyDeck(d); }
      return cfg().decks[d][p];
    }
    function setupKnob(k) {
      const key = k.dataset.k, [min, max, def] = KNOB[key.split('.').pop()];
      const draw = () => { k.style.setProperty('--a', (-135 + (270 * (knobValue(key) - min)) / (max - min)) + 'deg'); };
      const set = (v) => { knobValue(key, Math.max(min, Math.min(max, v))); draw(); saveCfg(); };
      let drag = null;
      k.addEventListener('pointerdown', (e) => { k.setPointerCapture(e.pointerId); drag = { y: e.clientY, v: knobValue(key) }; k.classList.add('turning'); });
      k.addEventListener('pointermove', (e) => { if (drag) set(drag.v + ((drag.y - e.clientY) / 160) * (max - min)); });
      const up = () => { drag = null; k.classList.remove('turning'); };
      k.addEventListener('pointerup', up);
      k.addEventListener('pointercancel', up);
      k.addEventListener('wheel', (e) => { e.preventDefault(); set(knobValue(key) + (e.deltaY < 0 ? 1 : -1) * (max - min) / 40); }, { passive: false });
      k.addEventListener('dblclick', () => set(def));
      k.title = 'Drag up or down, or scroll. Double-click to reset.';
      draw();
    }

    let selected = null;
    function renderList() {
      const host = $('#djList');
      if (!host) return;
      const q = ($('#djSearch')?.value || '').trim().toLowerCase();
      const list = tracks().filter((t) => !q || (t.title + ' ' + (t.artist || '')).toLowerCase().includes(q));
      if (!tracks().length) {
        host.innerHTML = `<div class="empty-state">${S.icon('music')}<b>No music yet</b><br>Click <b>Add music</b> to choose MP3 or other music files from this PC.</div>`;
        return;
      }
      host.innerHTML = list.map((t) => {
        const on = decks.filter((d) => d.track === t.id).map((d) => `<em class="${playing(d) ? 'live' : ''}">${d.i ? 'B' : 'A'}</em>`).join('');
        return `<div class="dj-track${selected === t.id ? ' sel' : ''}" data-id="${t.id}">
          <button class="icon-btn" data-do="play" title="Play now">${S.icon('play')}</button>
          <div class="dj-tt"><b>${esc(t.title)}</b><small>${esc(t.artist || '')}</small></div>
          <span class="dj-on">${on}</span>
          <span class="dj-dur">${t.duration ? fmt(t.duration) : ''}</span>
          <button class="dj-mini" data-do="a" title="Load into deck A">A</button>
          <button class="dj-mini" data-do="b" title="Load into deck B">B</button>
          <button class="icon-btn" data-do="rm" title="Remove from the list">${S.icon('x')}</button>
        </div>`;
      }).join('') || '<div class="empty-state">No songs match.</div>';
    }
    function render() {
      renderMini();
      const host = $('#djMode');
      if (!host || host.hidden) return;
      for (const d of decks) {
        const deck = $(`.dj-deck[data-d="${d.i}"]`, host);
        const t = d.track && trackById(d.track);
        $('.lcd-title', deck).textContent = t ? t.title : 'Empty';
        $('.lcd-artist', deck).textContent = t ? (t.artist || ' ') : 'Pick a song from the list';
        $('.dj-play', deck).innerHTML = S.icon(playing(d) ? 'pause' : 'play');
        $('.dj-play', deck).classList.toggle('on', playing(d));
        deck.classList.toggle('is-live', d.i === liveDeck() && playing(d));
      }
      $('#djAuto').classList.toggle('on', cfg().autoNext);
      $('#djShuffle').classList.toggle('on', cfg().shuffle);
      $('#djXfade').value = String(cfg().xfade);
      $('#djCtxLed').classList.toggle('on', decks.some(playing));
      renderCross();
      renderList();
    }
    function renderCross() { const c = $('#djCross'); if (c && document.activeElement !== c) c.value = cfg().cross; }

    // meters and clocks, only while the DJ screen is open
    const buf = new Float32Array(1024);
    const peak = (an) => { an.getFloatTimeDomainData(buf); let m = 0; for (const v of buf) m = Math.max(m, Math.abs(v)); return m; };
    function tick() {
      requestAnimationFrame(tick);
      const host = $('#djMode');
      if (!host || host.hidden || !ctx) return;
      for (const d of decks) {
        const deck = $(`.dj-deck[data-d="${d.i}"]`, host);
        const el = d.el, dur = isFinite(el.duration) ? el.duration : 0;
        $('.lcd-el', deck).textContent = fmt(el.currentTime);
        $('.lcd-rem', deck).textContent = '-' + fmt(dur - el.currentTime);
        $('.lcd-bar i', deck).style.width = (dur ? (el.currentTime / dur) * 100 : 0) + '%';
        const p = playing(d) ? peak(d.nodes.an) : 0;
        $('.dj-meter i', deck).style.height = Math.min(100, p * 100) + '%';
        $('.led.peak', deck).classList.toggle('on', p > 0.97);
      }
      $('.dj-mastermeter i', host).style.width = Math.min(100, peak(masterAn) * 100) + '%';
    }
    requestAnimationFrame(tick);

    // ---------- small player in the top bar ----------
    function renderMini() {
      const d = decks.find((x) => x.i === liveDeck() && x.track) || decks.find((x) => x.track);
      const t = d && trackById(d.track);
      $('#musicTitle').textContent = t ? t.title : 'Background music';
      const on = decks.some(playing);
      $('#btnMusicPlay').innerHTML = S.icon(on ? 'pause' : 'play');
      $('#musicMini').classList.toggle('on', on);
    }
    $('#btnMusicPlay').onclick = () => {
      if (decks.some(playing)) { decks.forEach((d) => d.el?.pause()); return; }
      const d = decks[liveDeck()];
      if (d.track) togglePlay(d.i);
      else { const id = selected || nextTrack(null); if (id) load(d.i, id, { play: true }); else toggleDj(true); }
    };
    $('#btnMusicFade').onclick = fadeOut;
    $('#btnDj').onclick = () => toggleDj();
    $('#musicTitle').onclick = () => toggleDj(true);

    function toggleDj(show) {
      const host = $('#djMode');
      show = show ?? host.hidden;
      if (show && !host.childElementCount) build();
      host.hidden = !show;
      document.body.classList.toggle('dj-open', show);
      $('#btnDj').classList.toggle('on', show);
      if (show) render();
    }

    // ---------- library ----------
    const cleanName = (name) => {
      const parts = name.replace(/[_]+/g, ' ').replace(/\s{2,}/g, ' ').split(' - ');
      return parts.length > 1 ? { title: parts.slice(0, -1).join(' - ').trim(), artist: parts.at(-1).trim() } : { title: name.trim(), artist: '' };
    };
    async function addMusic() {
      try {
        // copying big files takes a while: show progress from the first event
        const un = await listen('media-progress', ({ payload: p }) => {
          api.showBusy(p.count > 1 ? `Copying ${p.name} (${p.index + 1} of ${p.count})` : `Copying ${p.name}`, p.total ? p.done / p.total : null);
        });
        let files;
        try { files = await invoke('pick_music'); } finally { un(); api.hideBusy(); }
        if (!files.length) return;
        const list = tracks();
        for (const f of files) {
          if (list.some((t) => t.path === f.path)) continue;
          list.push({ id: api.uid(), path: f.path, ...cleanName(f.name), duration: 0 });
        }
        api.setTracks(list);
        renderList();
        toast(files.length === 1 ? 'Song added' : `${files.length} songs added`);
      } catch (e) { toast(String(e), true); }
    }
    function removeTrack(id) {
      decks.forEach((d) => { if (d.track === id) { d.el.pause(); d.el.removeAttribute('src'); d.track = null; } });
      api.setTracks(tracks().filter((t) => t.id !== id));
      if (selected === id) selected = null;
      render();
      toast('Removed from the list (the file is still in your library folder)');
    }

    renderMini();
    return { toggleDj, isOpen: () => !$('#djMode').hidden, fadeOut };
  };
})();
