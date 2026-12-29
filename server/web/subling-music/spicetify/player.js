/*
 * The rest of the player inside Spotify (only there): what bar.js has not got, in the same bar, and the
 * panel at the left with the library, a search and the queue. What it shows and does comes from the page
 * around it (spicetify/main.js, host/music.js): webkit.messageHandlers.spot, answered { v } or { error }.
 *
 *  - in a wide window the song's controls stand under the cover (“deck”); Subling's own buttons keep their row;
 *  - otherwise all of it is one bar at the bottom;
 *  - where Spotify's own bar shows (the middle panel), none of it: one player is enough.
 */
(function (g) {
  'use strict';
  const SL = g.SL;
  const L = SL && SL.look;
  const ctl = document.getElementById('ctl');
  const art = document.getElementById('art');
  if (!L || !ctl || !art || !ctl.classList.contains('bar')) return;
  const ask = (op, data) =>
    g.__slHandlers.spot.postMessage({ op, data }).then((r) => {
      if (r.error) throw new Error(r.error);
      return r.v;
    });
  const esc = (s) => String(s == null ? '' : s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[c]);
  const line = (d, c = '') => `<svg class="ln ${c}" viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
  const solid = (d, c = '') => `<svg class="${c}" viewBox="0 0 24 24" aria-hidden="true">${d}</svg>`;
  const I = {
    shuffle: line('<path d="M3 7h3.200c1.300 0 2.500.6 3.200 1.700l5.200 6.600c.7 1.100 1.900 1.700 3.200 1.700H21M3 17h3.200c1.300 0 2.500-.6 3.200-1.700M14.600 8.700C15.300 7.600 16.500 7 17.800 7H21M18.500 4.500 21 7l-2.500 2.500M18.500 14.500 21 17l-2.500 2.500"/>'),
    repeat: line('<path d="M4 12v-1.500A3.500 3.500 0 0 1 7.500 7H20M17 4l3 3-3 3M20 12v1.500a3.500 3.500 0 0 1-3.500 3.500H4M7 20l-3-3 3-3"/>') + '<i>1</i>',
    heart: line('<path d="M12 20S3.500 15.200 3.500 9.200A4.700 4.700 0 0 1 12 6.500a4.700 4.700 0 0 1 8.500 2.700C20.500 15.200 12 20 12 20z"/>'),
    vol: line('<path class="body" d="M4 9.500v5h3.500L12 18.500v-13L7.500 9.500z"/><path class="w1" d="M15.500 9.300a4 4 0 0 1 0 5.400"/><path class="w2" d="M18.300 6.500a8 8 0 0 1 0 11"/><path class="no" d="M16 9.500l5 5M21 9.500l-5 5"/>'),
    queue: line('<path d="M4 6.500h16M4 12h16M4 17.500h9"/>'),
    library: line('<path d="M4.500 4.500v15M9.500 4.500v15M14 5l5.200 14.300"/>'),
    pin: line('<path d="M9 4h6l-.8 6 3.300 3.500H6.500L9.800 10zM12 13.500V20"/>'),
    x: line('<path d="M6 6l12 12M18 6 6 18"/>'),
    back: line('<path d="M14.500 5.500 8 12l6.500 6.500"/>'),
    go: line('<path d="M9.500 6.500 15 12l-5.500 5.500"/>'),
    find: line('<circle cx="10.500" cy="10.500" r="6"/><path d="M15 15l5 5"/>'),
    add: line('<path d="M4 7h16M4 12h9M4 17h9M17.500 11.500v7M14 15h7"/>'),
    grip: line('<path d="M5 9.500h14M5 14.500h14"/>'),
    clock: line('<circle cx="12" cy="12" r="8"/><path d="M12 7.500V12l3 2"/>'),
    disc: line('<circle cx="12" cy="12" r="8"/><circle cx="12" cy="12" r="2"/>'),
    folder: line('<path d="M3.500 6.500h6l2 2.500h9v10h-17z"/>'),
    person: line('<circle cx="12" cy="8.500" r="3.500"/><path d="M5 19.500c.8-3.500 3.500-5 7-5s6.200 1.500 7 5"/>'),
    note: line('<path d="M9.500 17.500V6l9-1.500V16"/><circle cx="7" cy="17.500" r="2.500"/><circle cx="16" cy="16" r="2.500"/>'),
    play: solid('<path d="M7 4.500v15l12.500-7.500z"/>'),
    on: '<span class="eq" aria-hidden="true"><b></b><b></b><b></b></span>',
  };
  const btn = (key, title, inner, more = '') => `<button type="button" data-spot="${key}" title="${title}" aria-label="${title}"${more}>${inner}</button>`;

  const css = document.createElement('style');
  css.textContent = `
#ctl.bar{left:var(--left,0px)}
#art .room{left:var(--left,0px)}
#ctl.bar [data-spot]{color:rgba(244,244,246,.72)}
#ctl.bar [data-spot]:hover{color:#fff}
#ctl.bar :is([data-spot],[data-song]):disabled{color:rgba(244,244,246,.28);background:none;cursor:default}
#ctl.bar:not(.deck) .play3 button.play:disabled{background:rgba(244,244,246,.3);color:#121214}
#ctl.bar .play3 [data-spot]{position:relative}
#ctl.bar .play3 [data-spot] svg{width:20px;height:20px}
#ctl.bar .play3 [data-spot][aria-pressed]:not([aria-pressed=false]){color:#fff}
#ctl.bar .play3 [data-spot][aria-pressed]:not([aria-pressed=false])::after{content:"";position:absolute;left:50%;bottom:1px;width:4px;height:4px;margin-left:-2px;border-radius:50%;background:currentColor}
#ctl.bar .play3 [data-spot][aria-pressed=false]{color:rgba(244,244,246,.5)}
#ctl.bar [data-spot=repeat] i{display:none;position:absolute;right:5px;top:3px;font:700 10px/1 var(--sl-font,sans-serif);pointer-events:none}
#ctl.bar [data-spot=repeat].one i{display:block}
#ctl.bar [data-spot=like][aria-pressed=true]{color:#fff}
#ctl.bar [data-spot=like][aria-pressed=true] path{fill:currentColor}
#ctl.bar .xtra{display:flex;align-items:center;gap:2px}
#ctl.bar .vol{display:flex;align-items:center;gap:4px}
#ctl.bar .vol input{flex:none;width:92px}
#ctl.bar .vol .no,#ctl.bar .vol.off :is(.w1,.w2),#ctl.bar .vol.low .w2{display:none}
#ctl.bar .vol.off .no{display:inline}
#ctl.bar.one-bar .xtra,#ctl.bar.one-bar [data-spot]{display:none}
#ctl.bar .pos{position:relative}
#ctl.bar:not(.one-bar):not(.deck) .pos{height:32px;margin-right:var(--xw,250px)}
#ctl.bar:not(.one-bar):not(.deck) .xtra{position:absolute;right:16px;top:4px;height:32px}
#ctl.bar:not(.one-bar):not(.deck) .xtra button{width:34px;height:32px}
#ctl.bar.two .play3{gap:10px}
#ctl.bar.two.tiny .play3{gap:4px}
#ctl.bar.two.all{padding-left:8px;padding-right:8px}
#ctl.bar.two.all .xtra{right:8px}
#ctl.bar.two.all :is([data-bar=less],[data-bar=more],[data-song=home],[data-bar=settings]){display:grid}
#ctl.bar.two.all .seg{display:flex}
#ctl.bar.small{--xw:156px}
#ctl.bar.small .vol input{display:none}
#ctl.bar.small .vol.open input{display:block;position:absolute;right:0;bottom:42px;width:168px;height:36px;padding:0 14px;box-sizing:border-box;border-radius:8px;background:#282828;box-shadow:0 8px 24px rgba(0,0,0,.45)}
#ctl.bar .now,#ctl.bar .len{min-width:32px}
body:not(.music) #ctl.bar .xtra{display:none}
/* Under the cover. --cx: its left, --cv: its size, --cy: its top, --k: how much larger than usual. */
#ctl.bar.deck{padding-top:0}
#ctl.bar.deck .row{grid-template-columns:auto minmax(0,1fr);height:52px}
body.deck #art .mid{inset:0!important;height:auto!important;container-type:normal}
body.deck #art .in{display:block;padding:0;position:static}
body.deck #art .cover{position:absolute;left:var(--cx);top:var(--cy);width:var(--cv)!important;border-radius:8px;box-shadow:0 18px 48px rgba(0,0,0,.42)}
body.deck #art .cover[hidden]{display:block;background:rgba(255,255,255,.07);box-shadow:none}
body.deck #art .meta{position:absolute;left:var(--cx);top:calc(var(--cy) + var(--cv) + 18px*var(--k));width:calc(var(--cv) - 48px);max-width:none;text-align:left}
body.deck #art .t{font-size:calc(20px*var(--k));line-height:1.25;font-weight:700;letter-spacing:-.01em}
body.deck #art .a{font-size:calc(15px*var(--k));line-height:1.3;margin-top:2px;color:rgba(244,244,246,.7)}
body.deck #art .g{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#art .d{display:block;margin-top:3px;font-size:12.500px;color:rgba(244,244,246,.7);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#art .d:empty{display:none}
#ctl.bar.deck .pos,#ctl.bar.deck .play3,#ctl.bar.deck .xtra{position:fixed;left:calc(var(--left,0px) + var(--cx));width:var(--cv);box-sizing:border-box}
#ctl.bar.deck .pos{top:calc(var(--y0) + 66px*var(--k));height:32px;display:grid;grid-template:18px 14px/1fr 1fr;gap:0;font-size:12px}
#ctl.bar.deck .pos input{grid-area:1/1/2/3;width:100%}
#ctl.bar.deck .pos .len{text-align:right}
#ctl.bar.deck .play3{top:calc(var(--y0) + 66px*var(--k) + 38px);height:calc(52px*var(--k));justify-content:space-between;gap:0}
#ctl.bar.deck .play3 button{width:calc(42px*var(--k));height:calc(42px*var(--k))}
#ctl.bar.deck .play3 button svg{width:calc(27px*var(--k));height:calc(27px*var(--k))}
#ctl.bar.deck .play3 [data-spot] svg{width:calc(21px*var(--k));height:calc(21px*var(--k))}
#ctl.bar.deck .play3 button.play{width:calc(52px*var(--k));height:calc(52px*var(--k))}
#ctl.bar.deck .xtra{top:calc(var(--y0) + 66px*var(--k) + 46px + 52px*var(--k));height:36px}
#ctl.bar.deck .xtra [data-spot=like]{position:fixed;left:calc(var(--left,0px) + var(--cx) + var(--cv) - 38px);top:calc(var(--y0) + 6px)}
#ctl.bar.deck .xtra [data-spot=like] svg{width:24px;height:24px}
#ctl.bar.deck .vol{flex:1;margin:0 14px 0 -8px}
#ctl.bar.deck .vol input{flex:1;width:0;max-width:200px}
#ctl.bar.deck .xtra [data-spot=queue]{margin-right:-8px}
#ctl.bar .xtra button{position:relative}
#ctl.bar .xtra button[aria-pressed=true]:is([data-spot=library],[data-spot=queue]){color:#fff}
#ctl.bar .xtra button[aria-pressed=true]:is([data-spot=library],[data-spot=queue])::after{content:"";position:absolute;left:50%;bottom:1px;width:4px;height:4px;margin-left:-2px;border-radius:50%;background:currentColor}
#ctl.bar button:hover{background:none}
#ctl.bar .seg{background:none;padding:0;margin-left:-6px}
#ctl.bar .seg button{padding:0 8px;color:rgba(244,244,246,.55)}
#ctl.bar .seg button[aria-pressed=true]{background:none;color:#fff}
#ctl.bar .seg button:hover{color:#fff}
#ctl.bar.deck .play3 button.play,#ctl.bar.deck .play3 button.play:hover{background:none;color:#fff}
#ctl.bar.deck .play3 button.play svg{width:calc(44px*var(--k));height:calc(44px*var(--k))}
body.idle #ctl.bar.deck{opacity:1;visibility:visible}
#ctl.bar.deck .side{transition:opacity .25s ease-out}
body.idle #ctl.bar.deck .side{opacity:0;visibility:hidden;transition:opacity .5s ease-out,visibility 0s linear .5s}
body.panel.idle.full{cursor:auto}
/* The panel. */
#spot{position:fixed;left:0;top:0;bottom:0;width:var(--pw,340px);z-index:4;display:flex;flex-direction:column;box-sizing:border-box;padding-top:var(--spot-top,0px);background:rgba(8,8,10,.28);color:#f4f4f6;font:500 14px/1.3 var(--sl-font,"Segoe UI",sans-serif);user-select:none;-webkit-user-select:none;color-scheme:dark}
#spot[hidden],#spot-shade[hidden],#spot [hidden]{display:none!important}
#spot.over{background:#19191b;box-shadow:0 0 48px rgba(0,0,0,.5)}
#spot-shade{position:fixed;inset:0;z-index:4;background:rgba(0,0,0,.4)}
@media (prefers-reduced-motion:no-preference){#spot{animation:spot-in .2s cubic-bezier(.2,.8,.3,1)}@keyframes spot-in{from{transform:translateX(-24px);opacity:0}}}
#spot button{border:0;background:none;color:inherit;font:inherit;padding:0;cursor:pointer;text-align:left}
#spot button:focus-visible{outline:2px solid rgba(255,255,255,.9);outline-offset:-2px}
#spot .find input:focus{outline:none;background:rgba(255,255,255,.18)}
#spot svg{width:20px;height:20px;fill:currentColor;flex:none;pointer-events:none}
#spot .ln{fill:none;stroke:currentColor;stroke-width:1.8;stroke-linecap:round;stroke-linejoin:round}
#spot .top{display:flex;align-items:center;gap:4px;height:44px;padding:0 10px 0 16px;flex:none}
#spot .top [role=tab]{height:44px;margin-right:14px;font-size:17px;font-weight:700;color:rgba(244,244,246,.55)}
#spot .top [role=tab]:hover,#spot .top [aria-selected=true]{color:#fff}
#spot .ic{display:grid;place-items:center;width:32px;height:32px;border-radius:6px;color:rgba(244,244,246,.66)}
#spot .ic:hover{color:#fff}
#spot .top .ic:first-of-type{margin-left:auto}
#spot .top .gap{flex:1}
#spot .pin[aria-pressed=true]{color:#fff}
#spot .pin[aria-pressed=true] path:first-child{fill:currentColor}
#spot .find{position:relative;margin:4px 16px 8px;flex:none}
#spot .find svg{position:absolute;left:10px;top:9px;width:18px;height:18px;color:rgba(244,244,246,.6)}
#spot .find input{box-sizing:border-box;width:100%;height:36px;padding:0 34px;border:0;border-radius:8px;background:rgba(255,255,255,.1);color:#fff;font:inherit;user-select:text;-webkit-user-select:text}
#spot .find input::placeholder{color:rgba(244,244,246,.6)}
#spot .find input::-webkit-search-cancel-button{display:none}
#spot .find .ic{position:absolute;right:2px;top:2px}
#spot .find .ic svg{position:static;width:16px;height:16px}
#spot .hd{flex:none;padding:0 16px 10px}
#spot .hd .up{display:flex;align-items:center;gap:4px;height:32px;margin:0 0 6px -6px;padding-right:8px;color:rgba(244,244,246,.72);max-width:100%}
#spot .hd .up span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#spot .hd .up:hover{color:#fff}
#spot .hd .who{display:flex;gap:14px;align-items:center;min-width:0}
#spot .hd .who>div{min-width:0;flex:1}
#spot .hd .pic{width:88px;height:88px}
#spot .hd h2{margin:0;font-size:18px;line-height:1.25;font-weight:700;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere}
#spot .hd p{margin:3px 0 0;color:rgba(244,244,246,.66);font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#spot .hd .do{display:flex;gap:8px;margin-top:12px}
#spot .hd .do button{flex:1;display:flex;align-items:center;justify-content:center;gap:8px;height:36px;border-radius:8px;background:rgba(255,255,255,.12);font-weight:600}
#spot .hd .do button:hover{background:rgba(255,255,255,.2)}
#spot .hd .do .main{background:#f4f4f6;color:#121214}
#spot .hd .do .main:hover{background:#fff}
#spot .hd .do svg{width:17px;height:17px}
#spot .ls{position:relative;flex:1;min-height:0;overflow-y:auto;overflow-x:hidden;scrollbar-width:thin;scrollbar-color:rgba(255,255,255,.25) transparent;overscroll-behavior:contain}
#spot .ls:focus{outline:none}
#spot .in2{position:relative}
#spot .r{position:absolute;left:8px;right:8px;height:56px;display:flex;align-items:center;border-radius:6px}
#spot .r:hover,#spot .r:focus-within{background:rgba(255,255,255,.07)}
#spot .r>.rw{flex:1;min-width:0;height:100%;display:flex;align-items:center;gap:12px;padding:0 8px;border-radius:6px}
#spot .r .tx{min-width:0;flex:1}
#spot .r .tx b,#spot .r .tx span{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
#spot .r .tx b{font-weight:600}
#spot .r .tx span{color:rgba(244,244,246,.62);font-size:13px;font-weight:400}
#spot .r.on .tx b{font-weight:800;color:#fff}
#spot .r.no{opacity:.42}
#spot .r .end{color:rgba(244,244,246,.55);font-size:12.500px;font-variant-numeric:tabular-nums;font-weight:400}
#spot .r .ac{display:none;padding-right:4px}
#spot .r:is(:hover,:focus-within) .ac{display:flex}
#spot .r:is(:hover,:focus-within):has(.ac) .end{display:none}
#spot .r .grip{cursor:grab;touch-action:none}
#spot .r.held{background:#3a3a3e;z-index:2;opacity:.95;pointer-events:none}
#spot .drop{position:absolute;left:16px;right:16px;height:2px;margin-top:-1px;background:#fff;border-radius:1px;z-index:3;pointer-events:none}
#spot .pic{width:40px;height:40px;flex:none;display:grid;place-items:center;border-radius:4px;overflow:hidden;background:rgba(255,255,255,.07);color:rgba(244,244,246,.6)}
#spot .pic.bare{background:none;color:#f4f4f6}
#spot .pic.bare svg{width:24px;height:24px}
#spot .pic.round{border-radius:50%}
#spot .pic img{width:100%;height:100%;object-fit:cover;display:block;pointer-events:none}
#spot .h{position:absolute;left:16px;right:12px;height:44px;display:flex;align-items:flex-end;justify-content:space-between;padding-bottom:8px;box-sizing:border-box;font-size:13px;font-weight:700;color:rgba(244,244,246,.72)}
#spot .h span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#spot .h button{padding:0 4px;color:rgba(244,244,246,.72);font-weight:600;flex:none}
#spot .h button:hover{color:#fff}
#spot .wt{position:absolute;left:16px;right:16px;height:40px;margin-top:8px;border-radius:4px;background:linear-gradient(rgba(255,255,255,.1),rgba(255,255,255,.1)) 52px 6px/46% 10px no-repeat,linear-gradient(rgba(255,255,255,.07),rgba(255,255,255,.07)) 52px 24px/30% 9px no-repeat,linear-gradient(rgba(255,255,255,.07),rgba(255,255,255,.07)) 0 0/40px 40px no-repeat}
#spot .say{padding:24px 24px;color:rgba(244,244,246,.72);font-weight:400;line-height:1.45}
#spot .say button{display:block;margin-top:10px;font-weight:600;color:#fff;text-decoration:underline;text-underline-offset:3px}
.eq{display:inline-flex;align-items:flex-end;gap:2px;width:14px;height:12px;flex:none}
.eq b{width:3px;height:40%;background:currentColor;border-radius:1px}.eq b:nth-child(2){height:100%}.eq b:nth-child(3){height:65%}
@media (prefers-reduced-motion:no-preference){body:not(.held) .eq b{animation:eq 1s ease-in-out infinite alternate}.eq b:nth-child(2){animation-delay:-.6s!important}.eq b:nth-child(3){animation-delay:-.3s!important}@keyframes eq{to{height:85%}}}
#spot-say{position:fixed;left:calc(var(--left,0px) + (100vw - var(--left,0px))/2);bottom:calc(var(--ctl,80px) + 16px);transform:translateX(-50%);max-width:min(440px,calc(100vw - var(--left,0px) - 32px));box-sizing:border-box;z-index:6;padding:10px 16px;border-radius:8px;background:#2c2c2e;color:#fff;font:500 14px/1.4 var(--sl-font,"Segoe UI",sans-serif);box-shadow:0 8px 28px rgba(0,0,0,.4);text-align:center;width:max-content}
#spot-say[hidden]{display:none}
`;
  document.head.append(css);

  // ------------------------------------------------------------------ the bar's new parts
  const $ = (s) => ctl.querySelector(s);
  $('.play3').insertAdjacentHTML('afterbegin', btn('shuffle', 'Shuffle', I.shuffle, ' aria-pressed="false"'));
  $('.play3').insertAdjacentHTML('beforeend', btn('repeat', 'Repeat', I.repeat, ' aria-pressed="false"'));
  $('.row').insertAdjacentHTML(
    'beforebegin',
    `<div class="xtra">${btn('like', 'Add to Liked Songs', I.heart, ' aria-pressed="false"')}<div class="vol">${btn('mute', 'Mute', I.vol)}<input type="range" class="v" min="0" max="100" step="1" value="50" aria-label="Volume"></div>${btn('library', 'Library and search (Ctrl K)', I.library, ' aria-pressed="false"')}${btn('queue', 'Queue', I.queue, ' aria-pressed="false"')}</div>`
  );
  const dev = document.createElement('span');
  dev.className = 'd';
  art.querySelector('.meta').append(dev);
  const vol = $('.vol');
  const volIn = $('.vol input');

  // ------------------------------------------------------------------ where everything goes
  const root = document.documentElement.style;
  const relayout = () => g.dispatchEvent(new g.Event('resize'));
  let deck = false;
  const HEADROOM = 50; // (the language and the words known stand above the cover)
  let top = 0;
  L.twoRows = 760;
  L.barHeight = (two) => (deck ? 52 : two ? 126 : 88);
  L.left = 0;
  L.fit = (w, one, lay = 'flow') => {
    const c = ctl.classList;
    const h = g.innerHeight - top - 52;
    // The picture and all that stands under it, in the left four tenths.
    const col = w * 0.4;
    const less = (k) => 136 * k + 82; // name, line, buttons, volume
    let s = Math.min(col - Math.max(48, w * 0.05), 900, h - less(1) - HEADROOM - 8);
    const k = Math.max(1, Math.min(1.7, s / 420));
    s = Math.floor(Math.min(s, h - less(k) - HEADROOM - 8));
    deck = !one && w >= 900 && /^(?:flow|beside)$/.test(lay) && s >= 208;
    c.toggle('deck', deck);
    c.toggle('all', w >= 430);
    c.toggle('tiny', w < 340);
    c.toggle('small', !deck && w < 640);
    document.body.classList.toggle('deck', deck);
    L.named = deck ? 660 : 940;
    if (!deck) return;
    const all = s + less(k);
    const y = Math.max(HEADROOM, (h - all) / 2);
    for (const [n, v] of [['--cx', Math.max(24, (col - s) / 2 + w * 0.012) + 'px'], ['--cv', s + 'px'], ['--cy', y + 'px'], ['--y0', top + y + s + 18 * k + 'px'], ['--k', k.toFixed(3)]]) root.setProperty(n, v);
  };

  // ------------------------------------------------------------------ what plays
  let now = { kind: 'none', can: {} };
  let shown = null; // the note we wrote
  const NOTE = {
    ad: 'An ad is playing. The lyrics come back with the next song.',
    episode: 'No lyrics here: Subling reads along with songs, not podcasts.',
    dj: 'The DJ is talking. The lyrics come back with the next song.',
    other: 'No lyrics for what is playing.',
    none: 'Nothing is playing.',
  };
  const clock = (t) => Math.floor(t / 60) + ':' + String(Math.floor(t % 60)).padStart(2, '0');
  const put = (b, name) => name !== b.title && ((b.title = name), b.setAttribute('aria-label', name));
  let volHeld = 0;
  let volSoon = null;
  function paint() {
    const can = now.can;
    const none = now.kind === 'none';
    const sh = $('[data-spot=shuffle]');
    sh.setAttribute('aria-pressed', String(!!now.shuffle));
    sh.disabled = none || !can.shuffle;
    put(sh, sh.disabled && !none ? 'Shuffle can’t be changed here' : now.smart ? 'Smart shuffle is on' : now.shuffle ? 'Shuffle is on' : 'Shuffle');
    const re = $('[data-spot=repeat]');
    re.setAttribute('aria-pressed', now.repeat ? (now.repeat === 2 ? 'mixed' : 'true') : 'false');
    re.classList.toggle('one', now.repeat === 2);
    re.disabled = none || !can.repeat;
    put(re, re.disabled && !none ? 'Repeat can’t be changed here' : ['Repeat', 'Repeats all', 'Repeats this song'][now.repeat] || 'Repeat');
    const like = $('[data-spot=like]');
    like.disabled = now.liked == null;
    like.setAttribute('aria-pressed', String(!!now.liked));
    put(like, now.liked == null ? 'Can’t be added to Liked Songs' : now.liked ? 'In Liked Songs. Remove it' : 'Add to Liked Songs');
    const next = $('[data-song=next]');
    next.disabled = none || !can.next;
    put(next, now.skips ? 'No more skips for now' : next.disabled && now.kind === 'ad' ? 'An ad can’t be skipped' : next.disabled && !none ? 'This song can’t be skipped' : 'Next song');
    const prev = $('[data-song=prev]');
    prev.disabled = none || !can.prev;
    $('[data-song=play]').disabled = none;
    $('.pos input').disabled = none || !can.seek;
    vol.hidden = now.volume == null;
    const v = now.volume || 0;
    const held = 750 - (Date.now() - volHeld);
    if (held <= 0) volIn.value = Math.round(v * 100);
    else clearTimeout(volSoon), (volSoon = setTimeout(paint, held)); // (then what Spotify really has)
    volIn.style.setProperty('--p', volIn.value + '%');
    vol.classList.toggle('off', +volIn.value === 0);
    vol.classList.toggle('low', +volIn.value < 50);
    put($('[data-spot=mute]'), v ? 'Mute' : 'Sound on');
    const where = now.device ? `Playing on ${now.device}` : '';
    if (dev.textContent !== where) dev.textContent = where;
    document.body.classList.toggle('held', !now.playing);
    if (now.kind !== 'track') {
      // The lyrics' own clock is for songs: here it is told.
      const len = now.duration || 0;
      const r = $('.pos input');
      $('.play').classList.toggle('on', now.playing);
      if (!r.matches(':active')) {
        r.value = len ? Math.round((now.position / len) * 1000) : 0;
        r.style.setProperty('--p', r.value / 10 + '%');
        $('.now').textContent = clock(now.position);
        $('.len').textContent = clock(len);
      }
      const n = art.querySelector('.note');
      const text = NOTE[now.kind];
      if (n.textContent !== text) n.textContent = text;
      shown = text;
    } else if (shown) {
      const n = art.querySelector('.note');
      if (n.textContent === shown) n.textContent = '';
      shown = null;
    }
  }

  // ------------------------------------------------------------------ a word at the bottom
  const said = document.createElement('div');
  said.id = 'spot-say';
  said.hidden = true;
  said.setAttribute('role', 'status');
  document.body.append(said);
  let sayTimer = null;
  function say(text, ms = 5000) {
    said.textContent = text;
    said.hidden = false;
    clearTimeout(sayTimer);
    sayTimer = setTimeout(() => (said.hidden = true), ms);
  }
  const NO = {
    play: () => (now.offline ? 'You’re offline. Only downloaded music can play.' : 'That didn’t start. It may not be available here.'),
    other: () => (now.offline ? 'You’re offline, so that can’t be done now.' : 'That didn’t work. Try it again.'),
  };

  // ------------------------------------------------------------------ presses in the bar
  function act(op, value) {
    return ask(op, { value }).catch(() => say(NO.other()));
  }
  ctl.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const op = b.dataset.spot;
    if (op !== 'mute') vol.classList.remove('open');
    if (op) {
      e.stopPropagation();
      if (op === 'library' || op === 'queue') return toggle(op, e.detail === 0);
      if (op === 'mute' && ctl.classList.contains('small') && !vol.classList.contains('open')) return vol.classList.add('open'), volIn.focus({ preventScroll: true });
      return void act(op);
    }
    // Not a song: the lyrics' own player knows nothing of it.
    const song = b.dataset.song;
    if (now.kind !== 'track' && /^(?:play|prev|next)$/.test(song || '')) {
      e.stopPropagation();
      act(song === 'play' ? 'toggle' : song);
    }
  }, true);
  volIn.addEventListener('input', () => {
    volHeld = Date.now();
    volIn.style.setProperty('--p', volIn.value + '%');
    vol.classList.toggle('off', +volIn.value === 0);
    vol.classList.toggle('low', +volIn.value < 50);
    act('volume', volIn.value / 100);
  });
  volIn.addEventListener('change', () => volIn.matches(':focus-visible') || volIn.blur());
  for (const t of ['input', 'change'])
    $('.pos input').addEventListener(t, (e) => {
      if (now.kind === 'track') return;
      e.stopImmediatePropagation();
      if (t === 'change' && now.duration) act('seek', (e.target.value / 1000) * now.duration), e.target.blur();
    }, true);
  // (on a slider the lyrics' keys are off, as in every field: Escape and full screen are not a slider's)
  ctl.addEventListener('keydown', (e) => {
    if (!e.target.matches('input') || e.ctrlKey || e.metaKey || e.altKey || !/^(?:Escape|F11|f)$/i.test(e.key)) return;
    e.preventDefault();
    e.stopPropagation();
    if (!e.repeat) g.__slMpv.recv({ t: 'hostkey', key: e.key });
  });
  g.addEventListener('pointerdown', (e) => !vol.contains(e.target) && vol.classList.remove('open'), true);

  // ------------------------------------------------------------------ the panel
  const PIN = 'sl-spot-pin';
  const keep = (k, v) => {
    try {
      if (v === undefined) return localStorage.getItem(k);
      localStorage.setItem(k, v);
    } catch {}
  };
  const box = document.createElement('div');
  box.id = 'spot';
  box.hidden = true;
  box.setAttribute('role', 'region');
  box.setAttribute('aria-label', 'Library, search and queue');
  box.innerHTML = `<div class="top" role="tablist"><button type="button" role="tab" data-go="library">Library</button><button type="button" role="tab" data-go="queue">Queue</button><span class="gap"></span><button type="button" class="ic pin" data-go="pin">${I.pin}</button><button type="button" class="ic" data-go="shut" title="Close the panel" aria-label="Close the panel">${I.x}</button></div>
<div class="find">${I.find}<input type="search" placeholder="Search songs, artists, playlists" aria-label="Search music" autocomplete="off" spellcheck="false" maxlength="200"><button type="button" class="ic" data-go="clear" title="Clear the search" aria-label="Clear the search" hidden>${I.x}</button></div>
<div class="hd" hidden></div><div class="ls" tabindex="-1"></div>`;
  const shade = document.createElement('div');
  shade.id = 'spot-shade';
  shade.hidden = true;
  document.body.append(shade, box);
  const q = (s) => box.querySelector(s);
  const ls = q('.ls');
  const hd = q('.hd');
  const input = q('.find input');
  let open = false;
  let pinned = keep(PIN) === '1';
  let tab = 'library';
  let trail = []; // what was opened in the library, the one on show last
  let queueNow = null;

  function size() {
    // Beside the lyrics where they keep room to be read; else over them.
    const w = g.innerWidth;
    const pw = Math.min(w, w < 1000 ? 320 : Math.min(420, Math.max(340, Math.round(w * 0.22))));
    const over = w - pw < 440;
    root.setProperty('--pw', pw + 'px');
    box.classList.toggle('over', over);
    shade.hidden = !(open && over);
    const left = open && !over ? pw : 0;
    root.setProperty('--left', left + 'px');
    if (left === L.left) return false;
    L.left = left;
    return true;
  }
  g.addEventListener('resize', () => {
    size();
    if (open) draw();
  }, true);
  function toggle(to, keys) {
    if (open && tab === to) return shut(keys);
    tab = to;
    if (!open) {
      open = true;
      box.hidden = false;
      document.body.classList.add('panel');
      if (size()) relayout();
    }
    go();
    if (keys) (to === 'library' ? input : ls.querySelector('.rw') || ls).focus();
  }
  function shut(keys) {
    if (!open) return false;
    const had = box.contains(document.activeElement);
    open = false;
    box.hidden = true;
    document.body.classList.remove('panel');
    if (size()) relayout();
    buttons();
    if (keys || had) keys === true ? $(`[data-spot=${tab}]`).focus({ preventScroll: true }) : g.focus();
    if (document.activeElement && box.contains(document.activeElement)) document.activeElement.blur();
    return true;
  }
  L.shut = () => {
    if (vol.classList.contains('open')) return vol.classList.remove('open'), true;
    if (!open) return false;
    if (tab === 'library' && input.value) return (input.value = ''), find(), true;
    return shut();
  };
  function buttons() {
    for (const t of ['library', 'queue']) {
      $(`[data-spot=${t}]`).setAttribute('aria-pressed', String(open && tab === t));
      const b = q(`[data-go=${t}]`);
      b.setAttribute('aria-selected', String(tab === t));
      b.tabIndex = tab === t ? 0 : -1;
    }
    const p = q('.pin');
    p.setAttribute('aria-pressed', String(pinned));
    put(p, pinned ? 'The panel stays open. Unpin it' : 'Keep the panel open');
    q('.find').hidden = tab !== 'library';
    q('.find').style.display = tab !== 'library' ? 'none' : '';
    q('[data-go=clear]').hidden = !input.value;
  }

  // ---- a list: only the rows on show are there. items: rows, or empty places that are asked for on the way.
  const ROW = 56;
  const HEAD = 44;
  let list = { items: [], total: 0 };
  let tops = null; // where each row begins, when they are not all the same
  let drawn = new Map();
  let inner = null;
  const topOf = (i) => (tops ? tops[i] : i * ROW);
  function show(l, keepAt) {
    const at = keepAt ? ls.scrollTop : l.at || 0;
    list = l;
    ls.replaceChildren();
    drawn = new Map();
    inner = null;
    if (l.say) {
      const d = document.createElement('div');
      d.className = 'say';
      d.textContent = l.say;
      if (l.again) {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = 'Try again';
        b.onclick = l.again;
        d.append(b);
      }
      ls.append(d);
      return;
    }
    const n = l.total;
    tops = null;
    if (l.items.some((x) => x && x.head)) {
      tops = [0];
      for (let i = 0; i < n; i++) tops.push(tops[i] + (l.items[i] && l.items[i].head ? HEAD : ROW));
    }
    inner = document.createElement('div');
    inner.className = 'in2';
    inner.style.height = topOf(n) + 12 + 'px';
    ls.append(inner);
    ls.scrollTop = at;
    draw();
  }
  const waiting = (n = 8) => ({ items: [], total: n });
  function draw() {
    if (!inner) return;
    const y = ls.scrollTop;
    const h = ls.clientHeight;
    list.at = y;
    let a = 0;
    if (tops) while (a < list.total && tops[a + 1] < y - 200) a++;
    else a = Math.max(0, Math.floor((y - 200) / ROW));
    let b = a;
    while (b < list.total && topOf(b) < y + h + 300) b++;
    for (const [i, el] of drawn) if ((i < a || i >= b) && !el.contains(document.activeElement)) el.remove(), drawn.delete(i);
    for (let i = a; i < b; i++) {
      const x = list.items[i];
      const was = drawn.get(i);
      if (was && was.x === x) continue;
      const focus = was && was.contains(document.activeElement);
      const el = row(x, i);
      el.x = x;
      el.style.top = topOf(i) + 'px';
      if (was) was.replaceWith(el);
      else inner.append(el);
      drawn.set(i, el);
      if (focus && el.querySelector('.rw')) el.querySelector('.rw').focus({ preventScroll: true });
    }
    if (list.more) for (let p = Math.floor(a / PAGE); p <= Math.floor(Math.max(a, b - 1) / PAGE); p++) list.more(p);
  }
  function focusRow(i) {
    const y = topOf(i);
    if (y < ls.scrollTop) ls.scrollTop = y;
    else if (y + ROW > ls.scrollTop + ls.clientHeight) ls.scrollTop = y + ROW - ls.clientHeight;
    draw();
    const el = drawn.get(i) && drawn.get(i).querySelector('.rw');
    (el || ls).focus({ preventScroll: true });
  }
  let frame = 0;
  ls.addEventListener('scroll', () => frame || (frame = requestAnimationFrame(() => ((frame = 0), draw()))), { passive: true });

  const pic = (x, c = '') => `<span class="pic ${c}">${x.image ? `<img alt="" loading="lazy" decoding="async" draggable="false" src="${esc(x.image)}">` : x.icon || (x.kind === 'folder' ? I.folder : x.kind === 'artist' ? I.person : x.kind === 'album' ? I.disc : I.note)}</span>`;
  const KIND = { playlist: 'Playlist', album: 'Album', artist: 'Artist', folder: 'Folder' };
  const same = (uri) => !!uri && uri === now.uri;
  const playingList = (uri) => !!uri && !!now.context && (uri === now.context || (/:collection(:tracks)?$/.test(uri) && /:collection(:tracks)?$/.test(now.context)) || uri.split(':').slice(-2).join() === now.context.split(':').slice(-2).join());
  function row(x, i) {
    const el = document.createElement('div');
    if (!x) return (el.className = 'wt'), el;
    if (x.head) {
      el.className = 'h';
      el.innerHTML = `<span role="heading" aria-level="3">${esc(x.head)}</span>${x.act ? `<button type="button" data-do="${x.act}">${esc(x.label)}</button>` : ''}`;
      return el;
    }
    el.dataset.i = i;
    const t = x.kind === 'track' || x.kind === 'episode' || !x.kind;
    const on = t ? same(x.uri) && !(x.sec && x.sec !== 'now') : playingList(x.uri);
    el.className = 'r' + (on ? ' on' : '') + (x.off ? ' no' : '');
    const sub = t ? x.artist : x.sub != null ? x.sub : [KIND[x.kind], x.kind === 'folder' ? x.count && plural(x.count, 'item') : x.by].filter(Boolean).join(' · ');
    const title = x.title || x.name || (x.off ? 'Not available' : 'Song');
    el.innerHTML = `<button type="button" class="rw"${x.off ? ' aria-disabled="true"' : ''}${on ? ' aria-current="true"' : ''} tabindex="${i === 0 || (list.items[0] && list.items[0].head && i === 1) ? 0 : -1}">${pic(x, x.bare || (x.kind === 'folder' && !x.image) ? 'bare' : x.kind === 'artist' ? 'round' : '')}<span class="tx"><b>${esc(title)}</b>${sub ? `<span>${esc(sub)}</span>` : ''}</span>${on ? I.on : t ? (x.ms ? `<span class="end">${clock(Math.round(x.ms / 1000))}</span>` : '') : ''}</button>${actions(x, t)}`;
    const im = el.querySelector('img');
    if (im) im.onerror = () => im.replaceWith(document.createRange().createContextualFragment(x.kind === 'artist' ? I.person : I.note));
    else if (x.kind === 'playlist' && !x.asked) {
      x.asked = true;
      ask('cover', { uri: x.uri }).then((u) => {
        if (!u) return;
        x.image = u;
        const p = el.querySelector('.pic');
        if (p) p.innerHTML = `<img alt="" draggable="false" src="${esc(u)}">`;
      }, () => {});
    }
    return el;
  }
  const ic = (act, name, svg, more = '') => `<button type="button" class="ic${more}" data-do="${act}" title="${name}" aria-label="${name}" tabindex="-1">${svg}</button>`;
  function actions(x, t) {
    if (!t || x.off || x.sec === 'now') return '';
    if (x.sec) {
      const s = (now.can.move ? ic('grip', 'Move: drag, or Alt with the arrow keys', I.grip, ' grip') : '') + (now.can.remove ? ic('remove', 'Take out of the queue', I.x) : '');
      return s && `<span class="ac">${s}</span>`;
    }
    return now.can.add ? `<span class="ac">${ic('add', 'Add to the queue', I.add)}</span>` : '';
  }
  const plural = (n, s) => `${n.toLocaleString('en')} ${s}${n === 1 ? '' : 's'}`;

  // ---- its pages
  const PAGE = 100;
  const HOME = { name: 'Library', home: true };
  const here = () => trail[trail.length - 1] || HOME;
  /** A page's rows, kept while the panel stays: going back is at once, at the same place. */
  async function load(p) {
    if (p.list && !p.list.say) return p.list;
    if (p.home) {
      const lists = await ask('playlists', {});
      const items = [
        { kind: 'liked', uri: 'spotify:collection:tracks', name: 'Liked Songs', sub: '', icon: I.heart, bare: true },
        { kind: 'recent', name: 'Recently played', sub: '', icon: I.clock, bare: true },
        { kind: 'albums', name: 'Albums', sub: '', icon: I.disc, bare: true },
        ...(lists.length ? [{ head: 'Playlists' }] : []),
        ...lists,
      ];
      return { items, total: items.length };
    }
    if (p.kind === 'folder' || p.kind === 'albums' || p.kind === 'recent') {
      const items = await ask(p.kind === 'folder' ? 'playlists' : p.kind, { uri: p.uri });
      return items.length ? { items, total: items.length } : { say: { folder: 'This folder is empty.', albums: 'No saved albums yet.', recent: 'Nothing played yet.' }[p.kind] };
    }
    // Songs: a hundred at a time, where they are looked at.
    const l = { items: [], total: 0 };
    const pages = new Map();
    l.more = (n) => {
      if (pages.has(n) || n * PAGE >= l.total) return pages.get(n);
      const job = ask('songs', { uri: p.uri, offset: n * PAGE, limit: PAGE })
        .then((r) => {
          r.items.forEach((t, i) => (l.items[n * PAGE + i] = t));
          if (r.items.length < Math.min(PAGE, l.total - n * PAGE)) for (let i = n * PAGE + r.items.length, end = Math.min(l.total, (n + 1) * PAGE); r.items.length && i < end && r.items.length === 50; i += 50) half(n, i);
          if (list === l) draw();
        })
        .catch(() => setTimeout(() => (pages.delete(n), list === l && draw()), 3000));
      pages.set(n, job);
      return job;
    };
    // (some of Spotify's older ways never give more than fifty)
    const half = (n, at) => ask('songs', { uri: p.uri, offset: at, limit: 50 }).then((r) => (r.items.forEach((t, i) => (l.items[at + i] = t)), list === l && draw()), () => {});
    const r = await ask('songs', { uri: p.uri, offset: 0, limit: PAGE });
    r.items.forEach((t, i) => (l.items[i] = t));
    l.total = Math.max(r.total || 0, r.items.length);
    pages.set(0, 1);
    if (r.items.length === 50 && l.total > 50) half(0, 50);
    if (!l.total) return { say: 'No songs in here.' };
    return l;
  }
  let turn = 0;
  function go(keepAt) {
    buttons();
    const mine = ++turn;
    if (tab === 'queue') return loadQueue(mine, keepAt);
    if (input.value.trim()) return search(mine);
    const p = here();
    header(p);
    if (p.list) show(p.list, keepAt);
    else show(waiting());
    load(p).then(
      (l) => {
        p.list = l;
        if (mine !== turn) return;
        header(p);
        if (list !== l) show(l);
      },
      () => {
        if (mine === turn) show({ items: [], total: 0, say: now.offline ? 'You’re offline. This comes back with the connection.' : 'This list didn’t load.', again: () => go() });
      }
    );
  }
  function header(p) {
    const had = hd.contains(document.activeElement) && document.activeElement.dataset.go;
    hd.hidden = !!p.home;
    if (p.home) return;
    const up = trail[trail.length - 2] || HOME;
    const songs = /^(?:playlist|album|liked|artist)$/.test(p.kind);
    const n = p.list && p.list.total;
    hd.innerHTML = `<button type="button" class="up" data-go="back" aria-label="Back to ${esc(p.found ? 'the search' : up.name)}">${I.back}<span>${esc(p.found ? 'Search' : up.name)}</span></button><div class="who">${songs && p.kind !== 'liked' ? pic(p, p.kind === 'artist' ? 'round' : '') : ''}<div><h2>${esc(p.name)}</h2><p>${esc([p.by, n && songs ? plural(n, 'song') : ''].filter(Boolean).join(' · '))}</p></div></div>${songs && !(p.list && p.list.say) ? `<div class="do"><button type="button" class="main" data-go="all">${I.play}Play</button><button type="button" data-go="mix">${I.shuffle}Shuffle</button></div>` : ''}`;
    if (!hd.querySelector('p').textContent) hd.querySelector('p').remove();
    if (had) (hd.querySelector(`[data-go=${had}]`) || hd.querySelector('.up')).focus({ preventScroll: true });
  }

  // ---- search
  let findTimer = null;
  let sought = '';
  let result = null;
  function find() {
    clearTimeout(findTimer);
    buttons();
    if (trail.length && trail[0].found) trail = [];
    const v = input.value.trim();
    if (!v) return (sought = ''), go();
    findTimer = setTimeout(() => go(), 250);
  }
  function search(mine) {
    if (trail.length && trail[0].found) {
      const p = here();
      header(p);
      show(p.list || waiting());
      return load(p).then((l) => ((p.list = l), mine === turn && (header(p), show(l))), () => mine === turn && show({ items: [], total: 0, say: 'This list didn’t load.', again: () => go() }));
    }
    hd.hidden = true;
    const v = input.value.trim();
    if (v === sought && result) return show(result);
    show(waiting());
    ask('search', { q: v }).then(
      (r) => {
        if (mine !== turn) return;
        const items = [];
        const add = (name, xs, n) => xs.length && items.push({ head: name }, ...xs.slice(0, n));
        add('Songs', r.tracks, 8);
        add('Artists', r.artists, 4);
        add('Albums', r.albums, 5);
        add('Playlists', r.playlists, 8);
        sought = v;
        result = items.length ? { items, total: items.length } : { items: [], total: 0, say: `Nothing found for “${v}”.` };
        show(result);
      },
      () => mine === turn && show({ items: [], total: 0, say: now.offline ? 'You’re offline, so nothing can be searched.' : 'The search didn’t answer.', again: () => go() })
    );
  }
  input.addEventListener('input', find);

  // ---- the queue
  function loadQueue(mine, keepAt) {
    hd.hidden = true;
    if (!keepAt) show(queueNow || waiting());
    ask('queue', {}).then(
      (r) => {
        if (mine !== turn || drag) return;
        if (changing) return; // (looked at again after the last one)
        const items = [];
        if (now.uri && now.title) items.push({ head: 'Playing now' }, { kind: now.kind === 'track' ? 'track' : 'episode', uri: now.uri, title: now.title, artist: now.artist, image: now.image, sec: 'now' });
        const put = (name, xs, sec, more) => xs.length && items.push(Object.assign({ head: name }, more), ...xs.map((t) => Object.assign({ sec }, t)));
        put('Next in the queue', r.queued, 'queued', now.can.remove && { act: 'clear', label: 'Clear' });
        put('Next up', r.next, 'next');
        const l = items.length > 2 ? { items, total: items.length } : items.length ? { items: [...items], total: items.length } : { items: [], total: 0, say: 'Nothing comes next.' };
        // (what had the keyboard keeps it)
        const f = document.activeElement && ls.contains(document.activeElement) && document.activeElement.closest('.r');
        const was = f && list.items[+f.dataset.i];
        show(l, !!keepAt || !!queueNow);
        queueNow = l;
        if (f) {
          let i = l.items.findIndex((x) => was && x.sec === was.sec && x.uri === was.uri && (x.uid || '') === (was.uid || ''));
          if (l.items.length) focusRow(i < 0 ? near(l.items, +f.dataset.i) : i); // (gone: the one that stands there now)
        }
      },
      () => mine === turn && show({ items: [], total: 0, say: 'The queue didn’t load.', again: () => go() })
    );
  }
  let queueSoon = null;
  function queueChanged() {
    clearTimeout(queueSoon);
    if (open && tab === 'queue') queueSoon = setTimeout(() => !drag && go(true), 120);
    else queueNow = null;
  }
  let changing = 0; // changes on their way: what is read between them would show the queue as it was
  const change = (p) => {
    changing++;
    const done = () => (changing--, queueChanged());
    return p.then(done, () => (say(NO.other()), done()));
  };
  /** The list as it will be, at once: the next key goes on from there. */
  function already(items) {
    const f = ls.contains(document.activeElement) && document.activeElement.closest('.r');
    const x = f && list.items[+f.dataset.i];
    const i = f ? +f.dataset.i : 0;
    show({ items, total: items.length }, true);
    queueNow = list;
    if (!f) return;
    const at = items.indexOf(x);
    focusRow(at >= 0 ? at : near(items, i));
  }
  const near = (items, i) => {
    i = Math.min(i, items.length - 1);
    if (i > 0 && items[i].head) i = items[i + 1] && items[i - 1].sec === 'now' ? i + 1 : i - 1;
    return i;
  };
  function takeOut(x) {
    change(ask('remove', { t: [x] }));
    already(list.items.filter((y, i, a) => y !== x && !(y.head && a[i + 1] === x && !(a[i + 2] && a[i + 2].sec === x.sec))));
  }

  // ---- presses in it
  let used = 0; // when the panel was last pressed or typed in
  for (const t of ['mousedown', 'keydown', 'input', 'wheel']) box.addEventListener(t, (e) => (t === 'mousedown' && e.detail > 1) || (used = performance.now()), { capture: true, passive: true });
  function started(p) {
    const at = performance.now();
    const go = () => !pinned && used <= at && shut(); // (used again since: it is still wanted)
    p.then(
      () => {
        setTimeout(go, 500); // (chosen: the lyrics are what is wanted now. After the second half of a double click)
      },
      () => say(NO.play())
    );
  }
  let turned = -1e4; // when a row was opened last, and where it was pressed
  let from = [0, 0];
  function openRow(x) {
    if (!x || x.off) return x && say('This one can’t be played here.');
    if (x.sec === 'now') return;
    if (x.sec === 'queued' && !now.can.next) return say($('[data-song=next]').title + '.');
    if (x.sec) return change(ask('jump', { t: x, queued: x.sec === 'queued' }).then(() => {}, () => { throw new Error(); }));
    if (x.kind === 'track' || x.kind === 'episode' || !x.kind) {
      const p = here();
      const ctx = tab === 'library' && (!input.value.trim() || p.found) && /^(?:playlist|album|liked|artist)$/.test(p.kind || '') ? p.uri : '';
      return started(ask('play', { uri: ctx, t: { uri: x.uri, uid: x.uid, title: x.title } }));
    }
    turned = performance.now();
    const found = !!input.value.trim() && !(trail[0] && trail[0].found);
    if (found) trail = [];
    trail.push({ kind: x.kind, uri: x.uri, name: x.name, by: x.by, image: x.image, found });
    go();
    if (document.activeElement === document.body || box.contains(document.activeElement)) (hd.querySelector('.up') || ls).focus({ preventScroll: true });
  }
  function back() {
    trail.pop();
    go();
    const r = ls.querySelector('.rw');
    if (r) r.focus({ preventScroll: true });
  }
  for (const t of ['mousedown', 'dblclick', 'click', 'mouseup', 'wheel']) for (const el of [box, shade]) el.addEventListener(t, (e) => e.stopPropagation(), { passive: true });
  shade.addEventListener('click', () => shut());
  box.addEventListener('mousedown', (e) => e.target.closest('button') && e.preventDefault());
  box.addEventListener('click', (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    const to = b.dataset.go;
    if (to === 'library' || to === 'queue') {
      if (tab === to && to === 'library' && (trail.length || input.value)) (trail = []), (input.value = '');
      tab = to;
      return go();
    }
    if (to === 'pin') {
      pinned = !pinned;
      keep(PIN, pinned ? '1' : '0');
      return buttons();
    }
    if (to === 'shut') return shut(e.detail === 0);
    if (to === 'clear') return (input.value = ''), find(), input.focus();
    if (to === 'back') return back();
    if (to === 'all' || to === 'mix') return started(ask('playAll', { uri: here().uri, shuffle: to === 'mix' }));
    const el = b.closest('.r');
    const x = el && list.items[+el.dataset.i];
    const op = b.dataset.do;
    if (op === 'clear') return change(ask('clear', {}));
    if (op === 'remove') return takeOut(x);
    if (op === 'add') return void ask('add', { t: x }).then(() => (say('Added to the queue.'), queueChanged()), () => say(NO.other()));
    if (op === 'grip') return;
    // A double click is one press: its second half must not play what the first one brought under the pointer.
    if (!b.classList.contains('rw') || e.detail > 1) return;
    if (e.detail && performance.now() - turned < 500 && Math.hypot(e.clientX - from[0], e.clientY - from[1]) < 12) return;
    from = [e.clientX, e.clientY];
    openRow(x);
  });

  // ---- moving a song in the queue
  let drag = null;
  const inSec = (x) => list.items.map((y, i) => (y && y.sec === x.sec ? i : -1)).filter((i) => i >= 0);
  function moveTo(x, from, to) {
    // to: the row it goes before (one past the last: after that one)
    if (to === from || to === from + 1) return queueChanged();
    const all = inSec(x);
    const last = all[all.length - 1];
    change(ask('move', { t: x, by: to > last ? { after: list.items[last] } : { before: list.items[to] } }));
    const items = list.items.filter((y) => y !== x);
    items.splice(to > from ? to - 1 : to, 0, x);
    already(items);
  }
  box.addEventListener('pointerdown', (e) => {
    const b = e.target.closest('.grip');
    if (!b || e.button !== 0) return;
    const el = b.closest('.r');
    const i = +el.dataset.i;
    const line = document.createElement('div');
    line.className = 'drop';
    drag = { el, i, x: list.items[i], y: e.clientY, at: topOf(i), line, to: i, id: e.pointerId };
    el.classList.add('held');
    box.setPointerCapture(e.pointerId);
    e.preventDefault();
  });
  box.addEventListener('pointermove', (e) => {
    if (!drag) return;
    const r = ls.getBoundingClientRect();
    if (e.clientY < r.top + 32) ls.scrollTop -= 12;
    else if (e.clientY > r.bottom - 32) ls.scrollTop += 12;
    const y = e.clientY - r.top + ls.scrollTop;
    drag.el.style.top = y - ROW / 2 + 'px';
    const all = inSec(drag.x);
    let to = all.find((i) => y < topOf(i) + ROW / 2);
    if (to == null) to = all[all.length - 1] + 1;
    drag.to = to;
    drag.line.style.top = topOf(to) + 'px';
    if (!drag.line.isConnected) inner.append(drag.line);
  });
  const drop = (e) => {
    if (!drag) return;
    const d = drag;
    drag = null;
    d.line.remove();
    d.el.classList.remove('held');
    d.el.style.top = d.at + 'px';
    if (e.type === 'pointerup') moveTo(d.x, d.i, d.to);
  };
  box.addEventListener('pointerup', drop);
  box.addEventListener('pointercancel', drop);

  // ---- keys in it (ahead of the lyrics' own)
  function keys(e) {
    const f = document.activeElement;
    // Space plays and pauses what is no song too.
    if (e.key === ' ' && now.kind !== 'track' && !e.ctrlKey && !e.metaKey && !e.altKey && !(SL.isTyping && SL.isTyping(e)) && !(f && f.matches && f.matches('button:focus-visible'))) return e.repeat || act('toggle'), true;
    if (f === volIn && /^(?:Arrow|Home|End|Page)/.test(e.key)) return e.stopPropagation(), false;
    if (!open || !box.contains(f)) return false;
    if (e.key === 'Escape') {
      if (e.repeat) return true;
      if (f === input && input.value) return (input.value = ''), find(), true;
      if (tab === 'library' && trail.length) return back(), true;
      return shut(true), true;
    }
    if (e.ctrlKey || e.metaKey) return false;
    const r = f.closest('.r');
    if (r && e.altKey && /^Arrow(?:Up|Down)$/.test(e.key)) {
      const i = +r.dataset.i;
      const x = list.items[i];
      if (x && x.sec && x.sec !== 'now' && now.can.move && !e.repeat) {
        const all = inSec(x);
        const to = e.key === 'ArrowUp' ? i - 1 : i + 2;
        if (to >= all[0] && to <= all[all.length - 1] + 1) moveTo(x, i, to);
      }
      return true;
    }
    if (e.altKey) return false;
    if (r && e.key === 'Delete' && now.can.remove) {
      const x = list.items[+r.dataset.i];
      if (x && x.sec && x.sec !== 'now') takeOut(x);
      return true;
    }
    if (/^Arrow(?:Up|Down)$/.test(e.key) && (r || f === input || f === ls || f.classList.contains('up'))) {
      const by = e.key === 'ArrowDown' ? 1 : -1;
      let i = r ? +r.dataset.i + by : by > 0 ? 0 : -1;
      while (i >= 0 && i < list.total && list.items[i] && list.items[i].head) i += by;
      if (i < 0) return tab === 'library' && input.focus(), true;
      if (i >= list.total) return true;
      return focusRow(i), true;
    }
    if (/^Arrow(?:Left|Right)$/.test(e.key)) {
      if (f === input) return false;
      if (f.getAttribute('role') === 'tab') (tab = tab === 'library' ? 'queue' : 'library'), go(), q(`[data-go=${tab}]`).focus();
      else if (r) {
        const all = [...r.querySelectorAll('button')];
        const n = all[all.indexOf(f) + (e.key === 'ArrowRight' ? 1 : -1)];
        if (n) n.focus();
      }
      return true;
    }
    if (e.key === 'Enter' && f === input) return find(), true;
    // Letters typed in the panel are for nothing else (the lyrics have keys of their own).
    return false;
  }
  if (SL.keys) SL.keys.add(keys, 97);
  // (while something is typed the lyrics' keys are off, these too)
  input.addEventListener('keydown', (e) => !e.isComposing && /^(?:Escape|Enter|ArrowUp|ArrowDown)$/.test(e.key) && keys(e) && (e.preventDefault(), e.stopPropagation()));
  // (Enter and Space press the button that has the focus, and only that)
  box.addEventListener('keydown', (e) => (e.key === 'Enter' || e.key === ' ') && e.stopPropagation());

  // ------------------------------------------------------------------ the choice of place, in the lyrics' settings
  let place = 'window';
  function marks() {
    const s = SL.player && SL.player.sheet;
    if (s) for (const b of s.querySelectorAll('[data-place]')) b.setAttribute('aria-checked', String(b.dataset.place === place));
  }

  // ------------------------------------------------------------------ what the page around it says
  const api = {
    recv(m) {
      if (m.t === 'now') {
        const other = m.now.uri !== now.uri || m.now.context !== now.context;
        now = m.now;
        paint();
        if (other && open) {
          if (tab === 'queue') queueChanged();
          else if (inner) (drawn.forEach((el) => (el.x = NaN)), draw()); // (which one is playing)
        }
        if (other) for (const p of [HOME, ...trail]) if (p.kind === 'recent') p.list = null;
      } else if (m.t === 'place') {
        place = m.place;
        marks();
        top = m.top;
        root.setProperty('--spot-top', top + 'px');
        relayout();
        // One player is enough: over the middle panel Spotify's own bar shows.
        if (!m.over) shut();
        else if (pinned && !open && !api.pinned) (api.pinned = true), toggle('library');
      } else if (m.t === 'queue') queueChanged();
      else if (m.t === 'say') say(m.text, m.bad ? 20000 : undefined);
      else if (m.t === 'find' && ctl.classList.contains('one-bar') === false) {
        tab = 'library';
        if (!open) toggle('queue'), (tab = 'library');
        used = performance.now();
        go();
        input.focus();
        input.select();
      }
    },
  };
  Object.defineProperty(g, '__slPlayer', { value: api });
  buttons();
  paint();
  ask('ready', {}).catch(() => {});
})(typeof globalThis !== 'undefined' ? globalThis : self);
