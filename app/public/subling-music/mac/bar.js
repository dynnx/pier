/*
 * The controls of the lyrics view where another app shows it (Spotify, Windows): one bar at the bottom of
 * overlay.html, in place of the Mac's. Used by mpv-glue.js, which knows the song and the layouts.
 *
 *  - the whole player: where in the song, previous, play, next, and the view's own buttons beside them;
 *  - under it the player's own bar already shows (Spotify): only the view's buttons, no second player;
 *  - it fades when the mouse rests, and comes back at once. Its room stays, so the lines never jump.
 *
 * Its menu is a popover: over everything in the page, the lyrics' own layer included.
 */
(function (g) {
  'use strict';
  const SL = g.SL;
  if (!SL) return;
  const REST_MS = 3000;
  const line = (d) => `<svg class="ln" viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
  const solid = (d, c = '') => `<svg${c && ` class="${c}"`} viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
  const LAYS = {
    flow: ['All lyrics', '<rect x="3" y="3.5" width="11" height="2.6" rx="1.3" opacity=".5"/><rect x="3" y="8.6" width="18" height="4.4" rx="2"/><rect x="3" y="15.5" width="14" height="2.6" rx="1.3" opacity=".5"/><rect x="3" y="20" width="9" height="2.2" rx="1.1" opacity=".5"/>'],
    below: ['One line, below the cover', '<rect x="7" y="3" width="10" height="10" rx="1.5"/><rect x="3" y="17" width="18" height="3" rx="1.5"/>'],
    above: ['One line, above the cover', '<rect x="3" y="4" width="18" height="3" rx="1.5"/><rect x="7" y="11" width="10" height="10" rx="1.5"/>'],
    beside: ['One line, beside the cover', '<rect x="2" y="7" width="10" height="10" rx="1.5"/><rect x="14.5" y="8.5" width="7.5" height="2.6" rx="1.3"/><rect x="14.5" y="13" width="7.5" height="2.6" rx="1.3"/>'],
    big: ['One big line, no cover', '<rect x="2" y="6.500" width="20" height="4.500" rx="2"/><rect x="5" y="13.500" width="14" height="4.500" rx="2"/>'],
  };
  const TR = '<path d="M3 5h7V3h2v2h6v2h-2.6c-.7 2.2-1.8 4.2-3.2 5.9l2.3 2.2-.8 1.9-2.9-2.7c-1.5 1.5-3.3 2.6-5.200 3.500L4.700 16c1.800-.8 3.400-1.800 4.700-3.100-1-1.100-1.800-2.400-2.400-3.700h2.200c.4.800.9 1.500 1.600 2.200 1-1.300 1.800-2.800 2.300-4.400H3zM17.300 11h2l3.700 10h-2.100l-.8-2.300h-3.600l-.8 2.300h-2.100zm-.2 6h2.400l-1.200-3.500z"/>';
  const button = (key, name, inner, more = '') => `<button type="button" data-${key} title="${name}" aria-label="${name}"${more}>${inner}</button>`;
  const HTML = `
<div class="pos"><span class="now">0:00</span><input type="range" min="0" max="1000" step="1" value="0" aria-label="Position in the song"><span class="len">0:00</span></div>
<div class="row">
  <div class="side">
    <div class="seg" role="group" aria-label="Lines on show">${button('bar="all"', 'All lyrics, moving with the song', solid(LAYS.flow[1]) + '<span>All lyrics</span>')}${button('bar="one"', 'Only the line being sung', solid(LAYS.big[1]) + '<span>One line</span>')}</div>
    ${button('bar="layout"', 'Layout and text size', line('<path d="M6 9.500l6 6 6-6"/>'), ' class="slim" aria-haspopup="menu" aria-expanded="false"')}
    ${button('bar="less"', 'Smaller text', '<b class="a1">A</b>', ' class="slim"')}${button('bar="more"', 'Bigger text', '<b class="a2">A</b>', ' class="slim"')}
  </div>
  <div class="play3">
    ${button('song="prev"', 'Previous song', solid('<path d="M7 5v14H5V5zM20 5.500v13L8.500 12z"/>'))}
    ${button('song="play"', 'Play or pause', solid('<path d="M7 4.500v15l12.500-7.500z"/>', 'pl') + solid('<path d="M6.500 5h4v14h-4zM13.500 5h4v14h-4z"/>', 'pa'), ' class="play"')}
    ${button('song="next"', 'Next song', solid('<path d="M17 5v14h2V5zM4 5.500v13L15.500 12z"/>'))}
  </div>
  <div class="side end">
    ${button('song="tr"', 'Translations under the lines', solid(TR), ' aria-pressed="true"')}
    ${button('bar="lang"', 'The language you learn', '<span class="fl"></span>', ' aria-haspopup="dialog"')}
    ${button('bar="settings"', 'Settings for the lyrics', line('<path d="M4 7h9M19 7h1M4 17h1M11 17h9"/><circle cx="16" cy="7" r="2.600"/><circle cx="8" cy="17" r="2.600"/>'))}
    ${button('song="home"', 'Open Subling: words, cards and settings', line('<path d="M3.500 10.500 12 4l8.500 6.500"/><path d="M5.500 9v10.500h13V9"/><path d="M10 19.500v-5h4v5"/>'))}
    ${button('bar="full"', 'Full screen (F)', line('<path class="out" d="M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5"/><path class="in" d="M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5"/>'))}
    ${button('bar="close"', 'Close the lyrics (Esc)', line('<path d="M6 6l12 12M18 6 6 18"/>'))}
  </div>
</div>`;
  const CSS = `
#ctl.bar{position:fixed;right:var(--dock,0px);height:var(--ctl);padding:4px 16px 0;color:#f4f4f6;font:500 13px/1 var(--sl-font,"Segoe UI",sans-serif);container-type:normal;transition:opacity .25s ease-out,visibility 0s;z-index:3;user-select:none;-webkit-user-select:none}
body.idle #ctl.bar{opacity:0;visibility:hidden;transition:opacity .5s ease-out,visibility 0s linear .5s}
body.idle.full{cursor:none}
#ctl.bar .pos{height:22px}
#ctl.bar .row{display:grid;grid-template-columns:minmax(0,1fr) auto minmax(0,1fr);gap:8px;height:48px}
#ctl.bar .side{display:flex;align-items:center;gap:2px;min-width:0}
#ctl.bar .side.end{justify-content:flex-end}
#ctl.bar .play3{display:flex;align-items:center;gap:6px}
#ctl.bar button{position:static;width:36px;height:36px;flex:none;color:rgba(244,244,246,.8);cursor:pointer;pointer-events:auto}
#ctl.bar button:hover,#ctl.bar button[aria-expanded=true]{color:#fff}
#ctl.bar button.slim{width:32px}
#ctl.bar svg{width:20px;height:20px;pointer-events:none}
#ctl.bar .ln,.bar-menu .ln{fill:none;stroke:currentColor;stroke-width:1.9;stroke-linecap:round;stroke-linejoin:round}
#ctl.bar .play3 svg{width:24px;height:24px}
#ctl.bar .play3 button.play{width:44px;height:44px;border-radius:50%;background:#f4f4f6;color:#121214}
#ctl.bar .play3 button.play:hover{background:#fff;color:#000}
#ctl.bar [data-song=tr][aria-pressed=false]{color:rgba(244,244,246,.42)}
#ctl.bar .seg{display:flex;flex:none;padding:2px;margin-right:2px;border-radius:9px;background:rgba(255,255,255,.1)}
#ctl.bar .seg button{display:flex;align-items:center;justify-content:center;gap:7px;width:auto;height:32px;padding:0 10px;border-radius:7px;font:inherit;white-space:nowrap}
#ctl.bar .seg button[aria-pressed=true]{background:rgba(255,255,255,.2);color:#fff}
#ctl.bar .seg svg{width:17px;height:17px}
#ctl.bar b{font-weight:600;pointer-events:none}
#ctl.bar .a1{font-size:13px}#ctl.bar .a2{font-size:19px}
#ctl.bar .in,body.full #ctl.bar .out{display:none}
body.full #ctl.bar .in{display:inline}
#ctl.bar .fl{pointer-events:none;display:grid}
#ctl.bar .flag{--s:21px;position:relative;display:inline-flex;align-items:center;justify-content:center;width:var(--s);height:var(--s);border-radius:50%;overflow:hidden;background:#3a3a3c}
#ctl.bar .flag svg{width:100%;height:100%}
#ctl.bar .flag .fe{font-size:calc(var(--s)*2.05);line-height:1}
#ctl.bar .flag.code{font-size:calc(var(--s)*.36);font-weight:700;color:#e5e5ea}
#ctl.bar.one-bar{padding-top:0}
#ctl.bar.one-bar .pos,#ctl.bar.one-bar .play3{display:none}
#ctl.bar.one-bar .row{grid-template-columns:auto minmax(0,1fr)}
#ctl.bar.w2 .seg span,#ctl.bar.w1 .seg span,#ctl.bar.w0 .seg span{display:none}
#ctl.bar:is(.w1,.w0) :is([data-bar=less],[data-bar=more],[data-song=home]){display:none}
#ctl.bar.w0 :is(.seg,[data-bar=settings]){display:none}
#ctl.bar:is(.w1,.w0){padding-left:8px;padding-right:8px}
#ctl.bar.two .row{grid-template-columns:auto minmax(0,1fr);grid-template-rows:46px 40px;height:auto;row-gap:0}
#ctl.bar.two .play3{grid-area:1/1/2/3;justify-content:center;gap:16px}
body:not(.music) #ctl.bar :is(.pos,.side:not(.end),.play3,[data-song=tr],[data-bar=lang],[data-bar=settings]){display:none}
#art:is([data-lay=below],[data-lay=beside],[data-lay=flow]) .mid{top:max(7%,56px)}
#art.head .mid{top:60px;bottom:auto;left:4%;right:4%;height:60px}
#art.head .in{flex-direction:row;justify-content:flex-start;gap:14px;padding:0}
#art.head .cover:not([hidden]){display:block;width:60px;border-radius:6px;box-shadow:none}
#art.head .meta{text-align:left;min-width:0}
#art.head .g{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#art[data-lay=flow]:not(.head) .cover{width:min(100cqw - 48px,100cqh - 90px,46vh)}
body:not(.music) #ctl.bar .row{display:flex;justify-content:flex-end}
.bar-menu{position:fixed;inset:auto;margin:0;width:264px;max-width:calc(100vw - 16px);box-sizing:border-box;padding:6px;overflow:auto;color-scheme:dark;scrollbar-width:thin;border:1px solid rgba(255,255,255,.08);border-radius:10px;background:#282828;color:#f4f4f6;box-shadow:0 16px 32px rgba(0,0,0,.45);font:500 13px/1.2 var(--sl-font,"Segoe UI",sans-serif)}
.bar-menu button{display:flex;align-items:center;gap:10px;height:36px;padding:0 8px;border:0;border-radius:6px;background:none;color:#e4e4e7;font:inherit;text-align:left;cursor:pointer}
.bar-menu [data-lay]{width:100%}
.bar-menu button:hover{background:rgba(255,255,255,.1);color:#fff}
.bar-menu button:focus-visible{outline:2px solid #fff;outline-offset:-2px}
.bar-menu svg{width:18px;height:18px;fill:currentColor;flex:none;pointer-events:none}
.bar-menu .ck{margin-left:auto;visibility:hidden}
.bar-menu [aria-checked=true]{color:#fff}
.bar-menu [aria-checked=true] .ck{visibility:visible}
.bar-menu .size{display:flex;align-items:center;gap:2px;margin-top:6px;padding:6px 0 0 8px;border-top:1px solid rgba(255,255,255,.1)}
.bar-menu .size span{flex:1}
.bar-menu .size button{justify-content:center;width:36px;padding:0}
.bar-menu .more{margin-top:6px;padding-top:6px;border-top:1px solid rgba(255,255,255,.1)}
.bar-menu .more [data-bar]{width:100%}
.bar-menu .gl-h{padding:8px 8px 6px}
.bar-menu .gl{display:flex;gap:2px;margin:0 8px 6px;padding:2px;border-radius:8px;background:rgba(255,255,255,.08)}
.bar-menu .gl button{flex:auto;justify-content:center;height:30px;padding:0 6px;white-space:nowrap}
.bar-menu .gl [aria-checked=true]{background:rgba(255,255,255,.2)}
.bar-menu .size output{width:44px;text-align:center;font-variant-numeric:tabular-nums}
`;
  // The list of lines never lies over the bar.
  SL.CSS = (SL.CSS || '') + `
.sl-panel.over,.sl-pback{bottom:var(--sl-bar,0px)}
.sl-sheet{bottom:calc(var(--sl-bar,0px) + 8px)}
.bare :is(.sl-primary,.sl-secondary,.sl-roman){background:none;text-shadow:0 1px 4px rgba(0,0,0,.5)}
.bare.no-sec .sl-secondary{display:none}
.bare:not(.marks) :is(.fl-p,.sl-primary) .w:is(.st-new,.st-learning):not(:hover),.bare:not(.marks) :is(.fl-p,.sl-primary) .w:is(.st-new,.st-learning):not(:hover) .wt{text-decoration-line:none!important}
.bare.hl-text:not(.marks) :is(.fl-p,.sl-primary) .w:is(.st-new,.st-learning):not(:hover){color:inherit!important}
.bare.hl-background:not(.marks) :is(.fl-p,.sl-primary) .w:is(.st-new,.st-learning):not(:hover){background:none!important}
.bare.gender.hl-text:not(.marks) :is(.fl-p,.sl-primary) .w.g-m:not(:hover){color:#9ccbff!important}
.bare.gender.hl-text:not(.marks) :is(.fl-p,.sl-primary) .w.g-f:not(:hover){color:#ffa3c2!important}
.bare.gender.hl-text:not(.marks) :is(.fl-p,.sl-primary) .w.g-n:not(:hover){color:#d8d8de!important}
.sl-sheet .lyr[hidden]{display:none}
.lyr .lyr-g{padding:6px 0}
.lyr .lyr-g .lb{display:block;margin-bottom:8px}
.bare .sl-note{top:auto;bottom:12px}
.noted .sl-hint{display:none}
`;

  const TICK = line('<path d="M5 12.500l4.500 4.500L19 7.500"/>').replace('"ln"', '"ln ck"');
  const MARKS = 'Mark new words';
  const GLIDE = 'Lyrics glide with the song';
  const GLIDES = [['system', /Win/.test(navigator.platform) ? 'Follow Windows' : /Mac/.test(navigator.platform) ? 'Follow Mac' : 'Follow system'], ['on', 'On'], ['off', 'Off']];

  /** h: { post(op, data), pref(), marks(), choose({ marks, glide }), setLayout(lay), relayout(), pressed(event, box), framed, oneBar } */
  SL.MusicBar = function (h) {
    const box = document.getElementById('ctl');
    const css = document.createElement('style');
    css.textContent = CSS;
    document.head.append(css);
    box.className = 'bar';
    box.setAttribute('role', 'toolbar');
    box.setAttribute('aria-label', 'Subling');
    box.innerHTML = HTML;
    document.body.append(box); // (out of the song's part, which goes when nothing plays)
    const $ = (sel) => box.querySelector(sel);
    if (!h.framed) $('[data-bar=close]').remove();
    let one = !!h.oneBar;
    let full = false;
    let width = 0;
    let two = false;

    // ------------------------------------------------------------ its size
    const L = SL.look || {}; // inside Spotify it has more in it (spicetify/player.js)
    const height = () => (one || !document.body.classList.contains('music') ? 48 : L.barHeight ? L.barHeight(two) : two ? 116 : 80);
    /** The room it has now: which buttons fit. */
    function fit(w) {
      width = w;
      two = !one && w < (L.twoRows || 700);
      const c = box.classList;
      if (L.fit) L.fit(w, one, h.pref().lay);
      const k = w >= ((!one && L.named) || 800) || (one && w >= 660) ? 3 : w >= 520 ? 2 : w >= 380 ? 1 : 0;
      for (let i = 0; i < 4; i++) c.toggle('w' + i, i === k);
      c.toggle('two', two);
      c.toggle('one-bar', one);
      document.body.style.setProperty('--ctl', height() + 'px');
      document.documentElement.style.setProperty('--sl-bar', height() + 'px');
    }

    // ------------------------------------------------------------ the menu
    const menu = document.createElement('div');
    menu.className = 'bar-menu';
    menu.popover = 'manual';
    menu.setAttribute('role', 'menu');
    menu.setAttribute('aria-label', 'Layout and text size');
    menu.innerHTML =
      Object.entries(LAYS).map(([lay, [name, icon]]) => `<button type="button" role="menuitemradio" data-lay="${lay}" tabindex="-1">${solid(icon)}<span>${name}</span>${TICK}</button>`).join('') +
      `<div class="size"><span>Text size</span>${button('bar="less"', 'Smaller text', '<b>A−</b>', ' role="menuitem" tabindex="-1"')}<output></output>${button('bar="more"', 'Bigger text', '<b>A+</b>', ' role="menuitem" tabindex="-1"')}</div>` +
      `<div class="more"><button type="button" role="menuitemcheckbox" data-bar="marks" tabindex="-1"><span>${MARKS}</span>${TICK}</button>` +
      `<div class="gl-h" id="gl-h">${GLIDE}</div><div class="gl" role="group" aria-labelledby="gl-h">${GLIDES.map(([v, name]) => `<button type="button" role="menuitemradio" data-glide="${v}" tabindex="-1">${name}</button>`).join('')}</div></div>`;
    document.body.append(menu);
    const opener = $('[data-bar=layout]');
    let open = false;
    function toggleMenu(on, keys) {
      if (on === open) return;
      open = on;
      opener.setAttribute('aria-expanded', String(on));
      if (!on) {
        menu.hidePopover();
        if (keys) opener.focus({ preventScroll: true });
        return;
      }
      closeTop();
      sync();
      menu.showPopover();
      const r = opener.getBoundingClientRect();
      menu.style.left = Math.max(8, Math.min(g.innerWidth - menu.offsetWidth - 8, r.left - 120)) + 'px';
      menu.style.bottom = Math.max(0, g.innerHeight - r.top + 6) + 'px';
      menu.style.maxHeight = Math.max(80, r.top - 14) + 'px';
      const now = menu.querySelector('[aria-checked=true]');
      if (keys && now) now.focus();
    }
    /** Its keys, ahead of the player's own (↑ hides the line, Space pauses the song). */
    function menuKey(e) {
      if (!open || e.ctrlKey || e.metaKey || e.altKey) return false;
      const all = [...menu.querySelectorAll('button')];
      const at = all.indexOf(document.activeElement);
      const to = { ArrowDown: at + 1, ArrowUp: (at < 0 ? all.length : at) - 1 + all.length, Home: 0, End: all.length - 1 }[e.key];
      if (to != null) all[to % all.length].focus();
      else if (e.key === 'Escape') toggleMenu(false, true);
      else if (at >= 0 && (e.key === 'Enter' || e.key === ' ')) {
        if (!e.repeat || /^(?:less|more)$/.test(all[at].dataset.bar)) all[at].click();
      } else {
        if (e.key === 'Tab') toggleMenu(false, true);
        return false;
      }
      return true;
    }

    // ------------------------------------------------------------ the player's own menus
    // They hang from its top bar; opened from here they stand on this one.
    let from = null; // the button here that opened the one on show
    SL.popAnchor = (el) => {
      if (!from) return (el.style.position = el.style.bottom = el.style.top = el.style.maxWidth = ''), false;
      const r = from.getBoundingClientRect();
      Object.assign(el.style, { position: 'fixed', top: 'auto', bottom: g.innerHeight - r.top + 8 + 'px', maxHeight: Math.max(120, Math.min(520, r.top - 20)) + 'px', maxWidth: 'calc(100vw - 16px)' });
      const w = el.offsetWidth || 340;
      el.style.left = Math.max(8, Math.min(g.innerWidth - (parseFloat(box.style.getPropertyValue('--dock')) || 0) - w - 8, r.left + r.width / 2 - w / 2)) + 'px';
      return true;
    };
    let was = null; // what was open when the mouse went down (that press closes it)
    function closeTop() {
      const p = SL.player;
      if (p && p.pop) p.closePop();
      if (p && p.sheetOpen) p.toggleSheet(false);
    }
    function language(b) {
      const p = SL.player;
      if (was === 'lang') return void (p.pop === 'lang' && p.closePop());
      if (!p || !p.bar || (SL.S && SL.S.toolbar === 'hidden')) return settings();
      from = b;
      p.togglePop('lang');
    }
    function settings() {
      const p = SL.player;
      if (was === 'sheet') return void (p.sheetOpen && p.toggleSheet(false));
      if (!p) return h.post('home');
      p.toggleSheet(true);
      sync();
    }

    // ------------------------------------------------------------ presses
    const LEAST = 0.5;
    const MOST = 2.5;
    function size(by) {
      const now = (SL.S && SL.S.subtitleScale) || 1;
      const next = Math.round(Math.max(LEAST, Math.min(MOST, now + by)) * 10) / 10;
      if (next === now || !SL.setSettings) return;
      Promise.resolve(SL.setSettings({ subtitleScale: next })).then(() => (h.relayout(), sync()));
    }
    function act(b, keys) {
      switch (b.dataset.bar) {
        case 'all':
          return h.setLayout('flow');
        case 'one':
          return h.pref().lay === 'flow' && h.setLayout(h.pref().one !== 'flow' && Object.hasOwn(LAYS, h.pref().one || '') ? h.pref().one : 'below');
        case 'layout':
          return toggleMenu(!open, keys);
        case 'marks':
          return h.choose({ marks: !h.marks() });
        case 'less':
          return size(-0.1);
        case 'more':
          return size(0.1);
        case 'lang':
          return language(b);
        case 'settings':
          return settings();
        case 'full':
          return setFull(!full);
        case 'close':
          return h.post('close');
      }
    }
    for (const el of [box, menu]) {
      el.addEventListener('mousedown', (e) => e.target.closest('button') && e.preventDefault()); // no focus left on it (Space would press it again)
      el.addEventListener('dblclick', (e) => e.stopPropagation());
    }
    box.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (open && b !== opener) toggleMenu(false);
      if (b.dataset.bar) act(b, e.detail === 0);
      else h.pressed(e, box);
      was = null;
    });
    menu.addEventListener('click', (e) => {
      const b = e.target.closest('button');
      if (!b) return;
      if (b.dataset.bar) return act(b);
      if (b.dataset.glide) return h.choose({ glide: b.dataset.glide });
      toggleMenu(false, e.detail === 0);
      h.setLayout(b.dataset.lay);
    });
    // A press anywhere else closes the menu, and is not also a jump in the song.
    let spent = 0;
    g.addEventListener(
      'pointerdown',
      (e) => {
        wake();
        spent = 0;
        const p = SL.player;
        was = p && p.pop ? p.pop : p && p.sheetOpen ? 'sheet' : null;
        const path = SL.evPath ? SL.evPath(e) : e.composedPath();
        if (!path.some((x) => x.classList && x.classList.contains('tpop'))) from = null;
        if (!open || path.some((x) => x === menu || x === box)) return;
        toggleMenu(false);
        // (on a button of the top row it is that button's press as well)
        if (e.button === 0 && !path.some((x) => x.matches && x.matches('.tb button'))) spent = performance.now();
      },
      true
    );
    g.addEventListener(
      'click',
      (e) => {
        if (!spent || performance.now() - spent > 1500) return;
        spent = 0;
        e.stopImmediatePropagation();
        e.preventDefault();
      },
      true
    );

    // Pressed with the mouse, a button of the top row does not keep the focus: Space is for the song.
    g.addEventListener(
      'click',
      (e) =>
        e.detail > 0 &&
        setTimeout(() => {
          const f = SL.root && SL.root().activeElement;
          if (f && f.matches('.tb button') && !f.closest('.tpop')) f.blur();
        }, 0),
      true
    );

    // ------------------------------------------------------------ full screen
    let changed = 0;
    function setFull(on) {
      toggleMenu(false);
      h.post('full', { on });
    }
    // A double click on an empty spot: not on a line, a word, a button or a list.
    document.addEventListener('dblclick', (e) => {
      const t = (SL.evPath ? SL.evPath(e) : e.composedPath())[0];
      const bare = !t || !SL.isOurs || !SL.isOurs(t) || t === SL.hostEl() || (t.classList && /^(?:sl-stage|fl-box|fl-in)\b/.test(t.className));
      if (bare && !(t && t.closest && t.closest('button,input,a,#ctl,.bar-menu,#sl-drag'))) setFull(!full);
    });
    /** Closes what is open over the lyrics. Was there anything? */
    function shut() {
      const p = SL.player;
      if (SL.Card && SL.Card.isOpen && SL.Card.isOpen()) SL.Card.close();
      else if (open) toggleMenu(false);
      else if (p && p.dict) p.stopDictation();
      else if (p && p.shadow) p.stopShadow();
      else if (p && p.recapEl && !p.recapEl.hidden) p.recapClose();
      else if (p && p.pop) p.closePop();
      else if (p && p.sheetOpen) p.toggleSheet(false);
      else if (p && p.panelOpen) p.togglePanel(false);
      else if (L.shut && L.shut()) return true;
      else return false;
      return true;
    }
    function keys(e) {
      if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return false;
      if (e.key === 'f' || e.key === 'F' || (e.key === 'F11' && h.framed)) {
        if (!e.repeat) setFull(!full);
        return true;
      }
      if (e.key !== 'Escape' || e.repeat) return false;
      if (shut()) return true;
      if (full) return setFull(false), true;
      // (the press that ended the full screen is not also the one that closes the lyrics)
      if (h.framed && performance.now() - changed > 500) return h.post('close'), true;
      return false;
    }
    if (SL.keys) {
      SL.keys.add(menuKey, 96);
      SL.keys.add(keys, 30);
    }

    // ------------------------------------------------------------ coming and going
    let timer = null;
    let over = false;
    let last = '';
    const held = () => {
      const p = SL.player;
      const f = document.activeElement;
      return open || over || h.paused() || (p && (p.pop || p.sheetOpen)) || (SL.Card && SL.Card.isOpen && SL.Card.isOpen()) || (f && box.contains(f) && f.matches(':focus-visible'));
    };
    function rest() {
      if (held()) return (timer = setTimeout(rest, 1000));
      timer = null;
      document.body.classList.add('idle');
    }
    function wake(ms = REST_MS) {
      document.body.classList.remove('idle');
      clearTimeout(timer);
      timer = setTimeout(rest, ms);
    }
    document.addEventListener('mousemove', (e) => {
      const at = e.screenX + ',' + e.screenY;
      if (at === last) return; // (the lines moved, not the mouse)
      last = at;
      over = !!(e.target.closest && e.target.closest('#ctl'));
      wake();
    }, true);
    document.documentElement.addEventListener('mouseleave', () => ((over = false), wake(1000)));
    for (const t of ['keydown', 'wheel', 'focusin']) document.addEventListener(t, () => wake(), { capture: true, passive: true });
    wake();

    // ------------------------------------------------------------ what it shows
    let sig = '';
    const glide = () => h.pref().glide;
    /** The same two choices in the settings of the lyrics (tab Look). Was it put there now? */
    function inSheet() {
      const sheet = SL.player && SL.player.sheet;
      const pane = sheet && sheet.querySelector('[data-pane=look]');
      const there = sheet && sheet.querySelector('.lyr');
      if (there) there.hidden = !document.body.classList.contains('music');
      if (!pane || there) return false;
      const sec = document.createElement('section');
      sec.className = 'lyr';
      sec.innerHTML = `<h3>Lyrics</h3><label class="sw"><span class="sl"><span class="lb">${MARKS}</span></span><input type="checkbox"><span class="tg" aria-hidden="true"></span></label>
        <div class="lyr-g"><span class="lb">${GLIDE}</span><div class="seg" role="radiogroup" aria-label="${GLIDE}">${GLIDES.map(([v, name]) => `<button role="radio" data-glide="${v}" aria-checked="false">${name}</button>`).join('')}</div></div>`;
      for (const t of ['click', 'change', 'input']) sec.addEventListener(t, (e) => e.stopPropagation());
      sec.addEventListener('change', (e) => h.choose({ marks: e.target.checked }));
      sec.addEventListener('click', (e) => {
        const b = e.target.closest('[data-glide]');
        if (b) h.choose({ glide: b.dataset.glide });
      });
      if (L.inSheet) L.inSheet(sec);
      pane.prepend(sec);
      return true;
    }
    function sync() {
      const p = h.pref();
      const S = SL.S || {};
      const lang = SL.normLang ? SL.normLang(S.targetLang || '') : '';
      const now = [p.lay, p.tr !== false, S.subtitleScale, lang, full, h.marks(), glide()].join();
      const head = SL.player && SL.player.sheet && SL.player.sheet.querySelector('.sh-t strong');
      if (head && head.textContent !== 'Lyrics settings') head.textContent = 'Lyrics settings';
      const mine = inSheet();
      if (now === sig && !mine) return;
      sig = now;
      for (const b of menu.querySelectorAll('[data-glide]')) b.setAttribute('aria-checked', String(b.dataset.glide === glide()));
      menu.querySelector('[data-bar=marks]').setAttribute('aria-checked', String(h.marks()));
      const sec = SL.player && SL.player.sheet && SL.player.sheet.querySelector('.lyr');
      if (sec) {
        sec.querySelector('input').checked = h.marks();
        for (const b of sec.querySelectorAll('[data-glide]')) b.setAttribute('aria-checked', String(b.dataset.glide === glide()));
      }
      $('[data-bar=all]').setAttribute('aria-pressed', String(p.lay === 'flow'));
      $('[data-bar=one]').setAttribute('aria-pressed', String(p.lay !== 'flow'));
      $('[data-song=tr]').setAttribute('aria-pressed', String(p.tr !== false));
      $('.fl').innerHTML = SL.flagHTML && lang ? SL.flagHTML(lang) : '';
      const name = (SL.langName && SL.langName(lang)) || '';
      if (name) for (const a of ['title', 'aria-label']) $('[data-bar=lang]').setAttribute(a, `Learning ${name}. Change language`);
      for (const a of ['title', 'aria-label']) $('[data-bar=full]').setAttribute(a, full ? 'Leave full screen (Esc)' : 'Full screen (F)');
      for (const b of menu.querySelectorAll('[data-lay]')) b.setAttribute('aria-checked', String(b.dataset.lay === p.lay));
      menu.querySelector('output').textContent = Math.round((S.subtitleScale || 1) * 100) + ' %';
    }
    return {
      box,
      height,
      fit,
      sync,
      wake,
      closeMenu: () => toggleMenu(false),
      /** A press elsewhere in the app around this page. */
      away() {
        toggleMenu(false);
        if (SL.player && SL.player.pop) SL.player.closePop();
      },
      setOne(on) {
        one = !!on;
        fit(width);
      },
      setFull(on) {
        if (full === !!on) return;
        full = !!on;
        changed = performance.now();
        document.body.classList.toggle('full', full);
        toggleMenu(false);
        if (SL.player && SL.player.pop) SL.player.closePop(); // (it hangs from where its button was)
        sync();
        wake();
      },
      dock: (d) => box.style.setProperty('--dock', d + 'px'),
      /** Escape or F, pressed while the app around this page had the keyboard. */
      key: (k) => (k === 'Escape' && shut()) || keys({ key: k }),
    };
  };
})(typeof globalThis !== 'undefined' ? globalThis : self);
