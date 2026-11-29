// Help guide: how to use the app and what every button does. Opened from the Help button or F1.
(() => {
  const S = window.Shine;
  const ic = (n) => S.icon(n);
  const item = (chip, title, text) => `<div class="help-item"><span class="chip">${chip}</span><div><b>${title}</b>${text}</div></div>`;

  const PAGES = [
    ['start', 'star', 'Getting started', `
      <h3>Your first service in 5 steps</h3>
      <ol class="help-steps">
        <li><div><b>Pick your screen.</b> Click the display button at the top right (it shows a screen name) and tick the projector or TV. Windows' own display numbers are shown, and <b>Identify</b> flashes a number on each screen.</div></li>
        <li><div><b>Turn the output on.</b> Click <b>Output off</b> so it turns red and says <b>Output on</b>. The projector now shows what's in the <b>Live</b> panel.</div></li>
        <li><div><b>Find something to show.</b> Use the library at the bottom: <b>Songs</b>, <b>Scripture</b>, <b>Media</b> or <b>Slide groups</b>. Or press <kbd>Ctrl K</kbd> and type anything, e.g. <i>Amazing Grace</i> or <i>John 3:16</i>.</div></li>
        <li><div><b>Check it in Preview.</b> Clicking an item shows it in the <b>Preview</b> panel. Nothing is on the projector yet.</div></li>
        <li><div><b>Go live.</b> Press <b>Go live</b> (or <kbd>Enter</kbd>). Move through the slides with the arrow keys or by clicking them in the Live panel.</div></li>
      </ol>
      <div class="help-tip">Building the whole service before church? Drag songs, verses and media into the <b>Service</b> list on the left, then save it with <kbd>Ctrl S</kbd>.</div>`],

    ['screen', 'layers', 'The main screen', `
      <h3>Four areas</h3>
      <div class="help-grid">
        ${item(`${ic('list')}Service`, 'Service (left)', 'The running order for today. Drag items in, drag to reorder, click one to preview it. Save, open and clear it with the buttons at the top.')}
        ${item(`${ic('eye')}Preview`, 'Preview (middle)', "Get the next item ready here. The congregation can't see it. Press <b>Go live</b> to send it to the projector.")}
        ${item(`${ic('live')}Live`, 'Live (right)', 'Exactly what is on the projector right now, plus the next slide, the clock and all the live controls.')}
        ${item(`${ic('music')}Library`, 'Library (bottom)', 'All your songs, Bibles, pictures, videos, slide groups and filters.')}
      </div>
      <h4>Make it fit your screen</h4>
      <p>Drag the thin lines between the panels (or above the library) to make any area bigger or smaller. Double-click a line to put it back. On a small screen the buttons shrink to icons, so hover over one to see its name.</p>`],

    ['songs', 'music', 'Songs', `
      <h3>Songs</h3>
      <div class="help-grid">
        ${item(`${ic('plus')}New song`, 'Type a song', 'Paste or type the words. Leave an empty line between slides, and write <i>Verse 1</i>, <i>Chorus</i> or <i>Bridge</i> on its own line to label a section (each section gets its own colour).')}
        ${item(`${ic('upload')}Import .txt`, 'Import text files', 'Pick one or more .txt files and each becomes a song.')}
        ${item(`${ic('download')}From EasyWorship`, 'Bring your EasyWorship songs', 'Finds your EasyWorship song database and copies every song across in one go.')}
        ${item(`${ic('edit')}Edit`, 'Change a song', 'Hover a song and click the pencil, or click the pencil in Preview. You can also pick a background for that song.')}
      </div>`],

    ['bible', 'book', 'Scripture', `
      <h3>Bible verses</h3>
      <p>Open <b>Scripture</b> in the library, or press <kbd>Ctrl K</kbd>. Type a reference like <i>John 3:16</i>, <i>Rom 8:28-30</i>, or just a book like <i>2 Chronicles</i>. You can also type words to search for, like <i>love one another</i>.</p>
      <ul>
        <li>Click a verse to preview it. Shift-click another to select a range.</li>
        <li>Switch Bible (KJV, BSB or ones you've imported) with the menu above the verses.</li>
        <li>Choose how many verses go on each slide in <b>Settings → Bible</b>.</li>
      </ul>`],

    ['media', 'image', 'Media and slide groups', `
      <h3>Pictures, videos and GIFs</h3>
      <p>In <b>Media</b>, click <b>Add media</b>, or drag files from your PC straight onto the app. Your Pictures and Videos folders are listed on the left so you can use files from the PC without copying them.</p>
      <h4>Video controls</h4>
      <p>When a video is live, a bar appears under the live screen: play/pause (<kbd>K</kbd>), back and forward 10 seconds (<kbd>J</kbd> / <kbd>L</kbd>), a position slider, volume, loop, and what happens when it ends.</p>
      <h3>Slide groups (PowerPoint, PDF, pictures)</h3>
      <p>In <b>Slide groups</b>, add a PDF, a PowerPoint or a set of pictures and they become slides. Turn on <b>Auto-play</b> under the live screen to move through them on a timer, e.g. announcements before the service.</p>`],

    ['live', 'live', 'Live buttons', `
      <h3>Buttons under the live screen</h3>
      <p>A struck-through button means that part is hidden. A filled button means that mode is on.</p>
      <div class="help-grid">
        ${item(`${ic('x')}Clear all`, 'Clear all (Esc)', 'Takes everything off and goes back to the standby screen. Also turns off filters and the scrolling message.')}
        ${item(`${ic('image')}Background`, 'Background', 'Hides or shows the background picture or video behind the words.')}
        ${item(`${ic('text')}Text`, 'Text (C)', 'Hides or shows the words but keeps the background, e.g. during a prayer.')}
        ${item(`${ic('film')}Media`, 'Media', 'Hides or shows a live picture or video.')}
        ${item(`${ic('ticker')}Message`, 'Message (T)', 'Scrolls the message typed in the box below along the bottom of the screen, e.g. <i>Car park full</i>.')}
        ${item(`${ic('sparkle')}Filters`, 'Filters (F)', 'Hides or shows all the filters at once without losing your choices.')}
        ${item(`${ic('black')}Black`, 'Black (B)', 'Turns the projector black. Press again to bring it back.')}
        ${item(`${ic('pause')}Standby`, 'Standby (S)', 'Shows your standby screen (logo, picture or text). Choose it in Settings.')}
        ${item(`${ic('windows')}Split`, 'Split', 'Shows two slides at once. See <b>Split screen</b>.')}
        ${item('Fade ▾', 'Transition', 'How one slide changes into the next: fade, slide, zoom, wipe, blur or cut.')}
      </div>`],

    ['split', 'windows', 'Split screen', `
      <h3>Two slides on the screen at once</h3>
      <p>Click <b>Split</b> above the live screen and choose a layout:</p>
      <div class="help-grid">
        ${item(`${ic('single')}`, 'One slide (normal)', 'The usual full screen. The app always opens in this mode.')}
        ${item(`${ic('windows')}`, 'Side by side', 'Two windows next to each other, e.g. lyrics and a verse.')}
        ${item(`${ic('stack')}`, 'One above the other', 'Two windows stacked top and bottom.')}
        ${item(`${ic('pip')}`, 'Picture in picture', 'A small window over the main one, e.g. a sign-language video or a countdown.')}
      </div>
      <h4>Choosing what each window shows</h4>
      <ol>
        <li>Click <b>1</b> or <b>2</b> next to the Split button (or click that window on the live screen, or press <kbd>Ctrl 1</kbd> / <kbd>Ctrl 2</kbd>). The chosen window has a red outline.</li>
        <li>Preview something and press <b>Go live</b>. It goes into the chosen window. The arrow keys and slide list now control that window.</li>
      </ol>
      <h4>Resizing, like Windows</h4>
      <p>Drag the line between the two windows on the live screen; double-click it to make them equal. In picture in picture, drag the small window to move it and drag its orange corner (or scroll) to resize it.</p>`],

    ['filters', 'sparkle', 'Filters', `
      <h3>Filters</h3>
      <p>Open <b>Filters</b> in the library. Click a filter to turn it on and click again to turn it off. You can stack several, and they stay on while you change slides.</p>
      <ul>
        <li><b>Colour</b>: warm, cool, black and white, golden hour, night… These change the background, never the words.</li>
        <li><b>Effects</b>: snow, rain, confetti, fireflies, stars, petals, light rays, fog, cinema bars…</li>
        <li><b>On screen</b>: lower third, banner, logo, clock, countdown, text note, LIVE badge.</li>
      </ul>
      <div class="help-tip">Click the <b>gear</b> on a filter card to change its words, or to <b>drag and resize</b> the countdown, clock, logo, note or LIVE badge on a small screen. If it's already live, the projector follows as you drag.</div>`],

    ['dj', 'music', 'DJ mode and music', `
      <h3>Background music</h3>
      <p>The small player at the top plays and pauses background music. Click the speaker to fade it out gently. The sound comes out of this PC's speakers or sound card (e.g. a USB mixer), not the projector.</p>
      <h3>DJ mode (D)</h3>
      <p>Click <b>DJ</b> at the top (or press <kbd>D</kbd>) for a full mixing console. Press <kbd>D</kbd> or <b>Back to slides</b> to return. The music keeps playing.</p>
      <div class="help-grid">
        ${item('A / B', 'Two decks', 'Load a song into each deck. Double-click a song in the list to play it; if something is already playing, it mixes over smoothly.')}
        ${item('GAIN', 'Gain', 'Boosts a quiet song or tames a loud one.')}
        ${item('HIGH / LOW', 'Tone', 'Slide up for more treble or bass, down for less. Double-click to reset.')}
        ${item('PAN', 'Pan', 'Moves the sound left or right.')}
        ${item('PEAK', 'Peak light', 'Flashes red when a deck is too loud, so turn its gain down.')}
        ${item('MIN–MAX', 'Volume knobs', 'Each deck has one, and the big MAIN MIX knob controls everything. Drag a knob up or down, or scroll on it.')}
        ${item('A ◀▶ B', 'Crossfader', 'Slide between deck A and deck B, or press MIX TO A / MIX TO B to fade over automatically.')}
        ${item('AUTO NEXT', 'Auto next', 'Mixes into the next song in the list a few seconds before the current one ends. Turn on SHUFFLE for a random order.')}
        ${item('FADE OUT', 'Fade out', 'Fades all music out over 4 seconds, e.g. when the preacher stands up.')}
      </div>
      <p>Add your own music with <b>Add music</b>. MP3, M4A, WAV and FLAC files are copied into your library folder.</p>`],

    ['displays', 'monitor', 'Projector and screens', `
      <h3>Projector and screens</h3>
      <ul>
        <li>Click the display button at the top right to choose screens. You can tick more than one (e.g. projector and a stage TV) and all of them show the same thing.</li>
        <li><b>Output on/off</b> opens or closes the live screens. Press <kbd>Esc</kbd> on a live screen to close it.</li>
        <li>Plugged a screen in after opening the app? It's picked up automatically.</li>
      </ul>`],

    ['services', 'save', 'Services and your library', `
      <h3>Saving services</h3>
      <p>Build the running order in the Service list, then click the save icon (or <kbd>Ctrl S</kbd>) and give it a name. Open a saved service with the folder icon.</p>
      <h3>Where everything is kept</h3>
      <p>Songs, services, media, music and settings live in your <b>library folder</b> (normally <i>Documents\\Slides Forever</i>). Change it in <b>Settings → Your library folder</b>. Put it in OneDrive to share it between computers.</p>`],

    ['keys', 'keyboard', 'Keyboard shortcuts', `
      <h3>Keyboard shortcuts</h3>
      <table class="help-keys">
        <tr><td><kbd>Enter</kbd></td><td>Go live with what's in Preview</td></tr>
        <tr><td><kbd>→</kbd> <kbd>↓</kbd> <kbd>Space</kbd></td><td>Next slide</td></tr>
        <tr><td><kbd>←</kbd> <kbd>↑</kbd></td><td>Previous slide</td></tr>
        <tr><td><kbd>1</kbd>–<kbd>9</kbd></td><td>Jump to that slide</td></tr>
        <tr><td><kbd>B</kbd></td><td>Black screen</td></tr>
        <tr><td><kbd>C</kbd></td><td>Hide or show the words</td></tr>
        <tr><td><kbd>S</kbd></td><td>Standby screen</td></tr>
        <tr><td><kbd>T</kbd></td><td>Scrolling message on or off</td></tr>
        <tr><td><kbd>F</kbd></td><td>Hide or show filters</td></tr>
        <tr><td><kbd>D</kbd></td><td>DJ mode</td></tr>
        <tr><td><kbd>K</kbd> <kbd>J</kbd> <kbd>L</kbd></td><td>Video: play/pause, back 10 s, forward 10 s</td></tr>
        <tr><td><kbd>Esc</kbd></td><td>Clear all</td></tr>
        <tr><td><kbd>Ctrl K</kbd></td><td>Search everything</td></tr>
        <tr><td><kbd>Ctrl S</kbd></td><td>Save the service</td></tr>
        <tr><td><kbd>Ctrl N</kbd></td><td>New song</td></tr>
        <tr><td><kbd>Ctrl 1</kbd> <kbd>Ctrl 2</kbd></td><td>Split screen: control window 1 or 2</td></tr>
        <tr><td><kbd>F1</kbd></td><td>This help</td></tr>
      </table>`],

    ['updates', 'sliders', 'Settings and updates', `
      <h3>Settings</h3>
      <p>The sliders icon at the top right opens Settings: app colours, text style (font, size, colour, shadow, position), standby screen, scrolling message style, default backgrounds and Bible options.</p>
      <h3>Updates</h3>
      <p>When a new version is out, an <b>Update</b> button appears at the top. Click it, then <b>Update now</b>: the new version downloads, replaces the old one and restarts. Your songs and settings are kept. You can also check yourself in <b>Settings → Updates</b>.</p>`],
  ];

  function build() {
    const d = document.createElement('dialog');
    d.className = 'modal help';
    d.id = 'helpDialog';
    d.innerHTML = `<div class="modal-inner">
      <div class="modal-head"><span class="badge">${ic('book')}</span><h2>How to use Slides Forever</h2><div class="grow"></div><button class="icon-btn" data-hclose title="Close">${ic('x')}</button></div>
      <div class="help-body">
        <nav class="help-nav">${PAGES.map(([id, icon, title]) => `<button data-p="${id}">${ic(icon)}<span>${title}</span></button>`).join('')}</nav>
        <div class="help-page" id="helpPage"></div>
      </div></div>`;
    document.body.append(d);
    d.querySelector('[data-hclose]').onclick = () => d.close();
    d.querySelector('.help-nav').addEventListener('click', (e) => { const b = e.target.closest('[data-p]'); if (b) show(b.dataset.p); });
    d.addEventListener('click', (e) => { if (e.target === d) d.close(); });
    return d;
  }
  function show(id) {
    const page = PAGES.find((p) => p[0] === id) || PAGES[0];
    document.querySelectorAll('#helpDialog .help-nav button').forEach((b) => b.classList.toggle('active', b.dataset.p === page[0]));
    const host = document.getElementById('helpPage');
    host.innerHTML = page[3];
    host.scrollTop = 0;
  }
  window.ShineHelp = {
    open(id) {
      const d = document.getElementById('helpDialog') || build();
      show(id || 'start');
      if (!d.open) d.showModal();
    },
  };
})();
