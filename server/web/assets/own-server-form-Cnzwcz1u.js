import{j as r,r as u,u as E,X as Ne}from"./context-EqFKcJeb.js";import{t as Te,M8 as Pe,av as Re,db as Q,ay as pe,kj as Ce,M6 as Ee,LN as Me,M9 as Ie,Ma as Ae,Mb as Be,Mc as qe,bM as me,Ih as he,DV as ze,DW as Oe,rI as Ue,ke as Le,Md as De,Me as _e,i2 as He,Mf as ee,b6 as te,dQ as re,ed as $,q$ as $e,s5 as We,jV as ae,Mg as Fe,b7 as se,zu as Ge,CS as Ke,bh as Je,hS as Ve,ib as Ye}from"./hub-runtime-CeD0ufPP.js";import{p as Xe,o as Qe}from"./image-utils-D0cUioQq.js";import{O as Ze,t as et,s as tt,p as rt,a as at}from"./connect-BDsIC7yl.js";import{a as st,s as nt,c as ot,p as it}from"./stream-proxy-DK8IqgXw.js";function lt({items:t,onOpen:e,award:a=!1,art:s,scrollKey:i,min:o=144,alwaysActive:n=!1,releasePosters:l=!0}){return t&&t.length===0?null:r.jsx(Te,{min:o,shape:"portrait",scrollKey:i,alwaysActive:n||t===null,children:t===null?Array.from({length:8}).map((d,c)=>r.jsxs("div",{className:"w-full animate-pulse motion-reduce:animate-none",children:[r.jsx("div",{className:"aspect-[2/3] w-full rounded-xl bg-elevated/60"}),r.jsx("div",{className:"mt-2 h-3.5 w-4/5 rounded bg-elevated/50"})]},c)):t.map(d=>r.jsx(ct,{m:d,onOpen:e,award:a,art:s,releasePosters:l},d.id))})}const ct=u.memo(function({m:e,onOpen:a,award:s,art:i,releasePosters:o,ring:n=!0}){const l=Pe(e,{open:()=>a(e)});return r.jsxs("button",{ref:l.ref,type:"button",onClick:()=>a(e),className:"group flex w-full flex-col gap-2 text-start",children:[r.jsxs("div",{className:"relative w-full transition-transform duration-300 ease-[cubic-bezier(0.32,0.72,0.24,1)] group-hover:-translate-y-1.5 motion-reduce:transition-none motion-reduce:group-hover:translate-y-0",children:[r.jsx(Re,{src:e.cover,seed:e.id,ratio:"portrait",lazy:o?"release":!0,className:`${n?"harbor-card-ring ":""}rounded-xl shadow-[0_2px_8px_-2px_rgba(0,0,0,0.4),inset_0_1px_0_rgba(255,255,255,0.06)] transition-[box-shadow] duration-300 group-hover:shadow-[0_24px_48px_-14px_rgba(0,0,0,0.65),inset_0_1px_0_rgba(255,255,255,0.08)]`}),s&&i&&r.jsx("img",{src:i,alt:"",draggable:!1,className:"pointer-events-none absolute start-1.5 top-1.5 h-8 w-8 object-contain drop-shadow-[0_3px_9px_rgba(0,0,0,0.6)]"})]}),r.jsx("p",{className:"line-clamp-2 text-[13px] font-medium leading-snug text-ink",children:e.title})]})}),dt="rounded-2xl bg-elevated ring-1 ring-edge-soft shadow-[0_3px_16px_-8px_rgba(0,0,0,0.55)]",ut="h-12 w-full rounded-xl border border-edge bg-canvas px-4 text-[15px] text-ink outline-none transition-colors placeholder:text-ink-subtle focus:border-ink",pt="flex h-12 items-center justify-center gap-2 rounded-xl bg-accent text-[15px] font-semibold text-canvas transition-all hover:opacity-90 active:scale-[0.98] disabled:opacity-60",ge="harbor.manga.hiddenRows",mt=[{key:"anilist",label:"Your AniList"}];let R=ht();const J=new Set;function ht(){try{const t=localStorage.getItem(ge);return t?new Set(JSON.parse(t)):new Set}catch{return new Set}}function fe(){try{localStorage.setItem(ge,JSON.stringify([...R]))}catch{}}function be(){for(const t of J)t()}function gt(t){R.has(t)||(R=new Set(R),R.add(t),fe(),be())}function ft(t){R.has(t)&&(R=new Set(R),R.delete(t),fe(),be())}function xe(){const[,t]=u.useReducer(e=>e+1,0);return u.useEffect(()=>(J.add(t),()=>{J.delete(t)}),[]),R}function lr(){const t=xe(),e=E(),a=mt.filter(s=>t.has(s.key));return a.length===0?null:r.jsxs("div",{className:"mt-6 flex flex-wrap items-center gap-2",children:[r.jsx("span",{className:"text-[12.5px] font-medium text-ink-subtle",children:e("Hidden sections")}),a.map(s=>r.jsxs("button",{type:"button",onClick:()=>ft(s.key),className:"inline-flex items-center gap-1.5 rounded-full border border-edge-soft bg-elevated/40 px-3 py-1 text-[12.5px] font-medium text-ink-muted transition-colors hover:bg-elevated/70 hover:text-ink active:scale-95 motion-reduce:active:scale-100",children:[r.jsx(Q,{size:13,strokeWidth:2.4}),e(s.label)]},s.key))]})}function bt(t){try{return localStorage.getItem(t)!=="0"}catch{return!0}}function xt({storageKey:t,title:e,leading:a,trailing:s,className:i,rootRef:o,hideKey:n,children:l}){const d=E(),[c,g]=u.useState(()=>bt(t)),m=xe(),h=()=>{g(S=>{const f=!S;try{localStorage.setItem(t,f?"1":"0")}catch{}return f})};return n&&m.has(n)?null:r.jsxs("section",{ref:o,className:`flex flex-col gap-3 ${i??""}`,children:[r.jsxs("div",{className:"group/section flex flex-wrap items-center gap-x-3 gap-y-2",children:[r.jsxs("button",{type:"button",onClick:h,"aria-expanded":c,className:"group flex items-center gap-2.5 text-start active:scale-[0.99] motion-reduce:active:scale-100",children:[r.jsx(pe,{size:18,strokeWidth:2.4,className:`shrink-0 text-ink-subtle transition-transform duration-300 ease-out group-hover:text-ink-muted motion-reduce:transition-none ${c?"":"-rotate-90"}`}),a,r.jsx("h2",{className:"text-[18px] font-semibold tracking-tight text-ink",children:e})]}),s,n&&r.jsx("button",{type:"button",onClick:()=>gt(n),"aria-label":d("Hide {title}",{title:e}),className:"ms-auto grid h-8 w-8 shrink-0 place-items-center rounded-full text-ink-subtle opacity-0 transition-[opacity,background-color,color] hover:bg-elevated/60 hover:text-ink focus-visible:opacity-100 group-hover/section:opacity-100 motion-reduce:transition-none",children:r.jsx(Ce,{size:15,strokeWidth:2.2})})]}),r.jsx("div",{className:c?"":"hidden",children:r.jsx("div",{className:"flex flex-col gap-3 pt-0.5",children:l})})]})}function cr({title:t,subtitle:e,art:a,award:s=!1,collapsibleKey:i,hideKey:o,scrollKey:n,items:l,load:d,loadStream:c,onOpen:g}){const[m,h]=u.useState(null),S=l??m,[f,j]=u.useState(!1),y=u.useRef(null);if(u.useEffect(()=>{const v=y.current;if(!v||f)return;if(typeof IntersectionObserver>"u"){j(!0);return}const x=new IntersectionObserver(I=>{I[0]?.isIntersecting&&j(!0)},{rootMargin:"1000px 0px"});x.observe(v);const M=window.setTimeout(()=>j(!0),8e3);return()=>{x.disconnect(),window.clearTimeout(M)}},[f]),u.useEffect(()=>{if(!f||l)return;let v=!1;return c?c(x=>{v||x.length===0||u.startTransition(()=>{h(M=>{const I=M??[],p=new Set(I.map(w=>w.id)),b=x.filter(w=>!p.has(w.id));return b.length?[...I,...b]:I})})}).catch(()=>{}).finally(()=>{v||h(x=>x??[])}):d&&d().then(x=>{v||u.startTransition(()=>h(x))}).catch(()=>{v||u.startTransition(()=>h([]))}),()=>{v=!0}},[f]),S&&S.length===0)return null;const N=a?r.jsx("img",{src:a,alt:"",draggable:!1,width:36,height:36,className:"h-9 w-9 shrink-0 object-contain drop-shadow-[0_3px_10px_rgba(0,0,0,0.5)]"}):s?r.jsx(Ee,{size:17,className:"shrink-0 text-accent",strokeWidth:2.2}):void 0,T=r.jsx(lt,{items:S,onOpen:g,award:s,art:a,scrollKey:n??`manga:${t}`});return i?r.jsx(xt,{storageKey:i,rootRef:y,hideKey:o,title:t,leading:N,trailing:e?r.jsx("span",{className:"text-[13px] text-ink-subtle",children:e}):void 0,children:T}):r.jsxs("section",{ref:y,className:"flex flex-col gap-3",children:[r.jsxs("div",{className:"flex items-center gap-3",children:[N,r.jsxs("div",{className:"flex items-baseline gap-2.5",children:[r.jsx("h2",{className:"text-[18px] font-semibold tracking-tight text-ink",children:t}),e&&r.jsx("span",{className:"text-[13px] text-ink-subtle",children:e})]})]}),T]})}function dr({target:t}){const e=E();return t.id?r.jsx("button",{type:"button","aria-label":e("titleArt.changeCover"),title:e("titleArt.changeCover"),onClick:()=>Ie(t),className:"absolute bottom-2 end-2 z-10 grid h-9 w-9 place-items-center rounded-full bg-black/65 text-white opacity-0 transition-opacity duration-150 hover:bg-black/85 focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/80 group-hover/cover:opacity-100 motion-reduce:transition-none",children:r.jsx(Me,{size:16,"aria-hidden":!0})}):null}const yt=1500;class vt{constructor(e){this.player=e}player;readers=new Map;last={sound:null,volume:0,hold:!0};leaving;set(e,a){this.readers.set(e,a),this.ask()}leave(e){this.readers.delete(e),this.ask()}touched(){this.player.touched()}ask(){clearTimeout(this.leaving);const e=[...this.readers.values()];if(!e.length){this.player.set({...this.last,hold:!0}),this.leaving=setTimeout(()=>{this.last={sound:null,volume:0,hold:!0},this.player.set(this.last)},yt);return}const{sound:a,volume:s}=e[e.length-1],i=e.some(o=>o.voice)||e.every(o=>o.away);this.last={sound:a,volume:s,hold:i},this.player.set(this.last)}}const wt=["rain","fire","cafe"],kt=32e3;Float32Array.from({length:257},(t,e)=>Math.sin(Math.PI*e/256)**.7);const St=.9,ne=.12,oe=1200,jt=t=>2*Math.min(1,Math.max(0,t))**1.8;function Nt(t){return new Promise((e,a)=>{const s=new Worker(new URL("/assets/worker-DmeXu-F9.js",import.meta.url),{type:"module"});s.onmessage=({data:i})=>{s.terminate(),e(i)},s.onerror=()=>{s.terminate(),a(new Error("The sound could not be made"))},s.postMessage(t)})}function Tt(){const t=window.AudioContext??window.webkitAudioContext;return t?new t:null}class Pt{constructor(e=Tt,a=Nt){this.openContext=e,this.make=a}openContext;make;wish={sound:null,volume:0,hold:!1};playing=null;resting;set(e){const{sound:a,volume:s,hold:i}=this.wish;a===e.sound&&s===e.volume&&i===e.hold||(this.wish=e,this.playing&&this.playing.kind!==e.sound&&this.end(this.playing),!this.playing&&e.sound&&!e.hold&&this.begin(e.sound),this.follow())}touched(){const{sound:e,hold:a}=this.wish;e&&!a&&this.playing&&this.playing.context.state!=="running"&&this.follow()}begin(e){let a=null;try{a=this.openContext()}catch{}if(!a)return;const s=a.createGain();s.gain.value=0,s.connect(a.destination);const i={kind:e,context:a,gain:s,ready:!1};this.playing=i,this.make(e).then(o=>{if(this.playing===i){for(const[n,l]of o){const d=a.createBuffer(2,n.length,kt);d.copyToChannel(n,0),d.copyToChannel(l,1);const c=a.createBufferSource();c.buffer=d,c.loop=!0,c.connect(s),c.start()}i.ready=!0,this.follow()}}).catch(()=>{this.playing===i&&(this.playing=null),a.close().catch(()=>{})})}follow(){const{playing:e,wish:a}=this;if(!e)return;clearTimeout(this.resting);const{context:s}=e;if(a.hold){this.fade(e,0,ne),this.resting=setTimeout(()=>{s.suspend().catch(()=>{})},oe);return}s.state!=="running"&&s.resume().catch(()=>{}),e.ready&&this.fade(e,jt(a.volume),St)}fade({context:e,gain:a},s,i){const o=e.currentTime;a.gain.cancelScheduledValues(o),a.gain.setValueAtTime(a.gain.value,o),a.gain.setTargetAtTime(s,o,i)}end(e){clearTimeout(this.resting),this.playing=null,this.fade(e,0,ne),setTimeout(()=>{e.context.close().catch(()=>{})},oe)}}const ye="harbor.reading.sounds.v1",W={sound:null,volume:45};function Rt(){try{const t=JSON.parse(localStorage.getItem(ye)||"{}"),e=Number(t?.volume??W.volume);return{sound:wt.find(a=>a===t?.sound)??null,volume:Number.isFinite(e)?Math.min(100,Math.max(0,e)):W.volume}}catch{return W}}let D=null;const V=new Set;function Y(){return D??=Rt(),D}function ur(t){D={...Y(),...t};try{localStorage.setItem(ye,JSON.stringify(D))}catch{}for(const e of V)e()}function Ct(t){return V.add(t),()=>V.delete(t)}const Et=()=>u.useSyncExternalStore(Ct,Y,Y),ie=["play","playing","pause","ended","volumechange","emptied"],Mt=700;function It(){const t=qe();if(t==="playing"||t==="loading")return!0;const e=window.speechSynthesis;return e?.speaking&&!e.paused?!0:[...document.querySelectorAll("video")].some(a=>!a.paused&&!a.ended&&!a.muted&&a.volume>0&&!Be(a))}function At(t){const e=Ae(t);for(const s of ie)document.addEventListener(s,t,!0);document.addEventListener("visibilitychange",t);const a=setInterval(t,Mt);return()=>{e(),clearInterval(a);for(const s of ie)document.removeEventListener(s,t,!0);document.removeEventListener("visibilitychange",t)}}const Bt=new vt(new Pt);function pr({readingAloud:t=!1,reader:e,through:a=Bt}){const{sound:s,volume:i}=Et(),o=u.useRef({}).current;u.useEffect(()=>{if(!s)return;const l=()=>a.set(o,{sound:s,volume:i/100,away:document.hidden||!!e?.current?.closest("[data-layer-inactive]"),voice:t||It()});return l(),At(l)},[s,i,t,e,a,o]);const n=!!s;u.useEffect(()=>{if(!n)return;const l=()=>a.touched();return window.addEventListener("pointerdown",l,!0),window.addEventListener("keydown",l,!0),()=>{window.removeEventListener("pointerdown",l,!0),window.removeEventListener("keydown",l,!0),a.leave(o)}},[n,a,o])}const _=18;function H({label:t,icon:e,onClick:a,active:s=!1,disabled:i=!1,shortcut:o,pressed:n,buttonRef:l,anchor:d=!1}){return r.jsx(he,{label:t,side:"bottom",shortcut:o,children:r.jsx("button",{ref:l,type:"button","data-tv-nav-cell":!0,"data-studio-reader-anchor":d||void 0,"aria-label":t,"aria-pressed":n,disabled:i,onMouseDown:c=>c.preventDefault(),onClick:c=>{c.stopPropagation(),a()},className:`grid h-9 w-9 place-items-center rounded-full transition-[background-color,color,transform] duration-150 ease-[cubic-bezier(0.16,1,0.3,1)] active:scale-95 disabled:pointer-events-none disabled:opacity-35 ${s?"bg-white/15 text-white":"text-white/80 hover:bg-white/10 hover:text-white"}`,children:e})})}function mr({visible:t,title:e,subtitle:a,backLabel:s,onBack:i,actions:o,center:n}){return r.jsxs("header",{"data-tauri-drag-region":!0,"data-tv-nav-zone":"reader-top","data-hidden":t?void 0:"","aria-hidden":t?void 0:!0,inert:t?void 0:!0,onClick:l=>l.stopPropagation(),className:"studio-reader-chrome absolute inset-x-0 top-0 z-30 flex h-[calc(var(--studio-bar-h,44px)+48px)] items-start gap-2 bg-[linear-gradient(to_bottom,rgba(0,0,0,0.72),rgba(0,0,0,0.38)_55%,transparent)] px-3 pt-[var(--studio-bar-h,44px)] text-white",children:[r.jsxs("div",{className:"flex min-w-0 flex-1 items-center gap-1.5",children:[r.jsx(H,{label:s,icon:r.jsx(me,{size:_}),onClick:i}),n??r.jsxs("div",{className:"min-w-0","data-tauri-drag-region":!0,children:[r.jsx("div",{className:"truncate text-[13px] font-medium text-white/75","data-tauri-drag-region":!0,children:e}),a&&r.jsx("div",{className:"truncate text-[11px] text-white/45","data-tauri-drag-region":!0,children:a})]})]}),r.jsx("div",{className:"flex shrink-0 items-center gap-1",children:o})]})}function qt({value:t,max:e,onChange:a,label:s,dir:i,disabled:o=!1,step:n=1,min:l=0,onCommit:d}){const c=Math.max(0,e-l),g=c>0?(Math.min(e,Math.max(l,t))-l)/c*100:0;return r.jsx("input",{type:"range",dir:i,"aria-label":s,className:"studio-reader-range",min:l,max:Math.max(l,e),step:n,value:Math.min(e,Math.max(l,t)),disabled:o||c<=0,style:{"--fill":`${g}%`},onChange:m=>a(Number(m.currentTarget.value)),onPointerUp:m=>d?.(Number(m.currentTarget.value)),onKeyUp:m=>d?.(Number(m.currentTarget.value)),onClick:m=>m.stopPropagation()})}function hr({visible:t,onPrev:e,onNext:a,prevDisabled:s,nextDisabled:i,prevLabel:o,nextLabel:n,slider:l,label:d,start:c,end:g,panelOpen:m=!1}){return r.jsx("footer",{"data-tv-nav-zone":"reader-bottom","data-hidden":t?void 0:"","aria-hidden":t?void 0:!0,inert:t?void 0:!0,onClick:h=>h.stopPropagation(),className:"studio-reader-chrome absolute inset-x-0 bottom-0 z-30 bg-[linear-gradient(to_top,rgba(0,0,0,0.78),rgba(0,0,0,0.4)_60%,transparent)] px-3 pt-8 text-white",style:{paddingBottom:"calc(0.625rem + var(--harbor-music-dock, 0px))"},children:r.jsxs("div",{className:`flex items-center gap-2 ${m?"min-[900px]:pe-[380px]":""}`,children:[r.jsx(H,{label:o,icon:r.jsx(ze,{size:_}),onClick:e,disabled:s}),c,r.jsxs("div",{className:"flex min-w-0 flex-1 flex-col items-stretch px-1",children:[l,r.jsx("div",{className:"mt-0.5 text-center text-[11px] tabular-nums text-white/60",children:d})]}),g,r.jsx(H,{label:n,icon:r.jsx(Oe,{size:_}),onClick:a,disabled:i})]})})}function ve(t,e,a,s){const i=u.useRef(e);i.current=e,u.useEffect(()=>{if(!t)return;const o=l=>{l.key==="Escape"&&(l.preventDefault(),l.stopPropagation(),i.current())},n=l=>{const d=a.current,c=l.target;!d||!c||d.contains(c)||c.closest?.("[data-studio-reader-anchor]")||c.closest?.("[role='listbox'], [role='menu'], [role='option']")||i.current()};return window.addEventListener("keydown",o,!0),s&&window.addEventListener("pointerdown",n,!0),()=>{window.removeEventListener("keydown",o,!0),window.removeEventListener("pointerdown",n,!0)}},[t,s,a])}function gr({open:t,onClose:e,title:a,tabs:s,tab:i,onTab:o,children:n,style:l}){const d=E(),c=u.useRef(null);return ve(t,e,c,!1),t?r.jsxs("aside",{ref:c,"data-tv-nav-zone":"reader-panel","aria-label":a,onClick:g=>g.stopPropagation(),onMouseUp:g=>g.stopPropagation(),style:l,className:"studio-anim-fade-in absolute inset-y-0 end-0 z-40 flex w-[min(380px,100vw)] flex-col border-s border-edge bg-surface text-ink shadow-[0_0_60px_-20px_rgba(0,0,0,0.8)]",children:[r.jsxs("div",{className:"flex items-center justify-between px-5 pb-3 pt-4",children:[r.jsx("h2",{className:"text-[17px] font-semibold tracking-[-0.01em]",children:a}),r.jsx(he,{label:d("Close panel"),side:"bottom",children:r.jsx("button",{type:"button","data-tv-nav-cell":!0,"aria-label":d("Close panel"),onClick:e,className:"grid h-8 w-8 place-items-center rounded-full text-ink-muted transition-colors duration-150 hover:bg-raised hover:text-ink",children:r.jsx(Ne,{size:17})})})]}),r.jsx("div",{className:"px-5 pb-3",children:r.jsx(we,{options:s,value:i,onChange:o,label:a})}),r.jsx("div",{className:"min-h-0 flex-1 overflow-y-auto overscroll-contain px-3",style:{paddingBottom:"calc(1.5rem + var(--harbor-music-dock, 0px))"},children:n})]}):null}function fr({active:t=!1,onClick:e,children:a,trailing:s,title:i}){return r.jsxs("div",{className:`group flex items-center gap-1 rounded-lg transition-colors duration-150 ${t?"bg-raised text-ink":"text-ink-muted hover:bg-elevated hover:text-ink"}`,children:[r.jsx("button",{type:"button","data-tv-nav-cell":!0,title:i,"data-current-chapter":t||void 0,"aria-current":t?"true":void 0,onClick:e,className:"min-w-0 flex-1 px-3 py-2 text-start text-[14px] leading-snug",children:a}),s]})}function br({open:t,onClose:e,label:a,children:s,footer:i}){const o=u.useRef(null);return ve(t,e,o,!0),t?r.jsxs("div",{ref:o,role:"dialog","aria-label":a,"data-tv-nav-zone":"reader-flow",onClick:n=>n.stopPropagation(),onMouseUp:n=>n.stopPropagation(),className:"studio-anim-pop studio-reader-popover absolute end-3 top-14 z-50 flex max-h-[calc(100%-8.5rem-var(--harbor-music-dock,0px))] w-[min(352px,calc(100vw-1.5rem))] flex-col rounded-xl border border-edge bg-surface text-ink shadow-[0_24px_70px_-20px_rgba(0,0,0,0.85)]",children:[r.jsx("div",{className:"min-h-0 flex-1 space-y-3.5 overflow-y-auto overscroll-contain p-3.5",children:s}),i&&r.jsx("div",{className:"border-t border-edge p-2.5",children:i})]}):null}function we({options:t,value:e,onChange:a,label:s}){const i=Math.max(0,t.findIndex(n=>n.id===e)),o=t.some(n=>n.id===e);return r.jsxs("div",{role:"radiogroup","aria-label":s,className:"relative grid rounded-full bg-elevated p-[3px]",style:{gridTemplateColumns:`repeat(${t.length}, minmax(0, 1fr))`},children:[o&&r.jsx("span",{"aria-hidden":!0,className:"pointer-events-none absolute inset-y-[3px] start-[3px] rounded-full bg-white shadow-[0_1px_3px_rgba(0,0,0,0.3)] transition-transform duration-[220ms] ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:transition-none rtl:[--flow-dir:-1]",style:{width:`calc((100% - 6px) / ${t.length})`,transform:`translateX(calc(${i*100}% * var(--flow-dir, 1)))`}}),t.map(n=>{const l=n.id===e;return r.jsxs("button",{type:"button",role:"radio","aria-checked":l,"data-tv-nav-cell":!0,disabled:n.disabled,onClick:()=>a(n.id),className:`relative z-[1] flex h-7 min-w-0 items-center justify-center gap-1 truncate rounded-full px-2 text-[12.5px] font-medium transition-colors duration-150 disabled:opacity-35 ${l?"text-[#0f0f0f]":"text-ink-muted hover:text-ink"}`,children:[n.icon,r.jsx("span",{className:"truncate",children:n.label}),n.count!=null&&r.jsx("span",{className:`text-[11px] ${l?"text-black/50":"text-ink-subtle"}`,children:n.count})]},n.id)})]})}function ke({label:t,value:e,children:a}){return r.jsxs("div",{className:"space-y-1.5",children:[r.jsxs("div",{className:"flex items-baseline justify-between gap-3 px-0.5",children:[r.jsx("span",{className:"text-[13px] text-ink",children:t}),e!=null&&r.jsx("span",{className:"text-[12px] tabular-nums text-ink-muted",children:e})]}),a]})}function zt({label:t,value:e,options:a,onChange:s}){return r.jsx(ke,{label:t,children:r.jsx(we,{options:a,value:e,onChange:s,label:t})})}function xr({label:t,value:e,min:a,max:s,step:i,display:o,onChange:n}){return r.jsx(ke,{label:t,value:o,children:r.jsx("div",{className:"px-0.5",children:r.jsx(qt,{value:e,min:a,max:s,step:i,onChange:n,label:t})})})}function yr({label:t,value:e,onChange:a}){const s=E();return r.jsx(zt,{label:t,value:e?"on":"off",options:[{id:"on",label:s("On")},{id:"off",label:s("Off")}],onChange:i=>a(i==="on")})}function vr({title:t,children:e}){return r.jsxs("section",{className:"space-y-3.5 border-t border-edge pt-3.5",children:[r.jsx("h3",{className:"px-0.5 text-[11px] font-semibold uppercase tracking-[0.08em] text-ink-subtle",children:t}),e]})}function wr({keys:t}){return r.jsx("ul",{className:"space-y-1",children:t.map(e=>r.jsxs("li",{className:"flex items-center justify-between gap-3 rounded-md px-1 py-1 text-[13px] text-ink-muted",children:[r.jsx("span",{children:e.label}),r.jsx("span",{className:"flex shrink-0 gap-1",children:e.keys.map(a=>r.jsx("kbd",{className:"min-w-[22px] rounded-md border border-edge bg-elevated px-1.5 py-0.5 text-center font-sans text-[11.5px] text-ink",children:a},a))})]},e.label))})}function kr({children:t,onClick:e,active:a=!1,icon:s}){return r.jsxs("button",{type:"button","data-tv-nav-cell":!0,"aria-pressed":a,onClick:e,className:`inline-flex h-7 items-center gap-1.5 rounded-full px-3 text-[12.5px] font-medium transition-colors duration-150 ${a?"bg-white text-[#0f0f0f]":"bg-elevated text-ink-muted hover:bg-raised hover:text-ink"}`,children:[s,t]})}function Sr({onBack:t,backLabel:e,label:a,error:s}){return r.jsxs("div",{className:"studio-anim-fade-in fixed inset-0 z-[90] bg-black text-white",role:"status",children:[r.jsx("div",{className:"absolute inset-x-0 top-0 h-[var(--studio-bar-h,44px)]","data-tauri-drag-region":!0}),r.jsx("div",{className:"absolute start-3 top-[var(--studio-bar-h,44px)]",children:r.jsx(H,{label:e,icon:r.jsx(me,{size:_}),onClick:t})}),r.jsx("div",{className:"grid h-full place-items-center","data-tauri-drag-region":!0,children:s??r.jsx("span",{"aria-label":a,className:"h-4 w-4 animate-spin rounded-full border-[1.5px] border-white/15 border-t-white/80 motion-reduce:animate-none"})})]})}const jr=[{id:"off",label:"Off"},{id:"rain",label:"Rain"},{id:"fire",label:"Fireplace"},{id:"cafe",label:"Quiet cafe"}],Ot="harbor.ebook.reader.background.v1";function Ut(t,e,a=Ot){if(!e){t.removeItem(a);return}const s=t.getItem(a);t.removeItem(a);try{t.setItem(a,e)}catch(i){if(s!==null)try{t.setItem(a,s)}catch{}throw i}}const Lt="harbor-reader-backgrounds",B="backgrounds",Dt=".authority";function Se(t){return t+Dt}let z=null;function O(){return typeof indexedDB<"u"}function Z(){return z||(z=new Promise((t,e)=>{const a=indexedDB.open(Lt,1);a.onupgradeneeded=()=>{const s=a.result;s.objectStoreNames.contains(B)||s.createObjectStore(B)},a.onsuccess=()=>t(a.result),a.onerror=()=>e(a.error??new Error("Could not open reader storage.")),a.onblocked=()=>e(new Error("Reader storage is blocked by another window."))}),z.catch(()=>{z=null})),z}async function _t(t){const e=await Z();return new Promise((a,s)=>{const i=e.transaction(B,"readonly"),o=i.objectStore(B).get(t);o.onsuccess=()=>a(typeof o.result=="string"?o.result:null),o.onerror=()=>s(o.error??new Error("Could not read reader storage.")),i.onabort=()=>s(i.error??new Error("Could not read reader storage."))})}async function X(t,e){const a=await Z();return new Promise((s,i)=>{const o=a.transaction(B,"readwrite");o.objectStore(B).put(e,t),o.oncomplete=()=>s(),o.onerror=()=>i(o.error??new Error("Could not save reader storage.")),o.onabort=()=>i(o.error??new Error("Could not save reader storage."))})}async function je(t){const e=await Z();return new Promise((a,s)=>{const i=e.transaction(B,"readwrite");i.objectStore(B).delete(t),i.oncomplete=()=>a(),i.onerror=()=>s(i.error??new Error("Could not clear reader storage.")),i.onabort=()=>s(i.error??new Error("Could not clear reader storage."))})}function Ht(t){try{const e=localStorage.getItem(Se(t));return e==="local"||e==="deleted"?e:null}catch{return null}}function A(t,e){try{const a=Se(t);e?localStorage.setItem(a,e):localStorage.removeItem(a)}catch{}}function U(t){try{return localStorage.removeItem(t),!0}catch{return!1}}function F(t){try{const e=localStorage.getItem(t);return e?.startsWith("data:image/")?e:null}catch{return null}}async function $t(t){const e=Ht(t);if(e==="deleted"){const a=U(t);if(O())try{await je(t)}catch{return null}return a&&A(t,null),null}if(e==="local"){const a=F(t);if(a){if(O())try{await X(t,a),A(t,null),U(t)}catch{}return a}A(t,null)}if(O())try{const a=await _t(t);if(a)return a;const s=F(t);if(s){try{await X(t,s)}catch{return s}return U(t),A(t,null),s}return null}catch{}return F(t)}async function Wt(t,e){if(O())try{await X(t,e),A(t,null),U(t);return}catch{}Ut(localStorage,e,t),A(t,"local")}async function Ft(t){A(t,"deleted");const e=U(t);O()&&await je(t),e&&A(t,null)}const q={zoom:1,x:50,y:50};function Nr(t,e){return{backgroundImage:`url(${JSON.stringify(t)})`,backgroundSize:"cover",backgroundPosition:"center",transform:`translate(${(e.x-50)*(e.zoom-1)}%, ${(e.y-50)*(e.zoom-1)}%) scale(${e.zoom})`,transformOrigin:"center"}}function C(t,e,a){return Math.min(a,Math.max(e,t))}function G(t,e){const a=typeof t=="number"?t:Number(t);return Number.isFinite(a)?a:e}function Gt(t){try{const e=localStorage.getItem(t);if(!e)return q;const a=JSON.parse(e);return{zoom:C(G(a?.zoom,q.zoom),1,2.5),x:C(G(a?.x,q.x),0,100),y:C(G(a?.y,q.y),0,100)}}catch{return q}}function Tr({imageKey:t,transformKey:e,idPrefix:a}){const s=E(),i=Ue(),[o,n]=u.useState(null),[l,d]=u.useState(()=>Gt(e)),[c,g]=u.useState(!1),[m,h]=u.useState(null),S=u.useRef(null),f=u.useRef(!1),j=u.useRef(0);u.useEffect(()=>{const p=++j.current;let b=!0;return $t(t).then(w=>{b&&j.current===p&&n(w)}),()=>{b=!1}},[t]);const y=p=>{d(b=>{const w={...b,...typeof p=="function"?p(b):p};try{localStorage.setItem(e,JSON.stringify(w))}catch{}return w})},N=()=>{d(q);try{localStorage.removeItem(e)}catch{}},T=async p=>{j.current++;try{p?await Wt(t,p):await Ft(t),p||N(),n(p),h(null)}catch{h(s("Couldn't save that background. Reader background storage is full. Try a smaller image or clear cached data."))}},v=()=>{f.current||S.current?.click()},x=async p=>{if(!(!p||f.current)){f.current=!0,g(!0),h(null);try{const b=await Xe(p);if(!b?.startsWith("data:image/"))throw new Error("Invalid image");const w=new Image;w.src=b,await w.decode(),await T(await Qe(b))}catch{h(s("Couldn't read that image. Try a different file."))}finally{f.current=!1,g(!1)}}},M=()=>[{id:`${a}-background-change`,label:s("Change background"),disabled:f.current,run:v},...o?[{id:`${a}-background-resize`,label:s("Resize & move"),children:[{id:`${a}-background-zoom-in`,label:s("Zoom in"),group:"zoom",dismiss:"keep-open",repeatable:!0,run:()=>y(p=>({zoom:C(p.zoom+.1,1,2.5)}))},{id:`${a}-background-zoom-out`,label:s("Zoom out"),group:"zoom",dismiss:"keep-open",repeatable:!0,run:()=>y(p=>({zoom:C(p.zoom-.1,1,2.5)}))},{id:`${a}-background-move-left`,label:s("Move left"),group:"move",dismiss:"keep-open",repeatable:!0,run:()=>y(p=>({zoom:Math.max(p.zoom,1.1),x:C(p.x-20,0,100)}))},{id:`${a}-background-move-right`,label:s("Move right"),group:"move",dismiss:"keep-open",repeatable:!0,run:()=>y(p=>({zoom:Math.max(p.zoom,1.1),x:C(p.x+20,0,100)}))},{id:`${a}-background-move-up`,label:s("Move up"),group:"move",dismiss:"keep-open",repeatable:!0,run:()=>y(p=>({y:C(p.y-5,0,100)}))},{id:`${a}-background-move-down`,label:s("Move down"),group:"move",dismiss:"keep-open",repeatable:!0,run:()=>y(p=>({y:C(p.y+5,0,100)}))},{id:`${a}-background-reset-resize`,label:s("Reset size & position"),group:"reset",dismiss:"keep-open",repeatable:!0,run:N}]},{id:`${a}-background-reset`,label:s("Reset background"),disabled:f.current,run:()=>T(null)}]:[]];return{image:o,transform:l,updateTransform:y,actions:M,onContextMenu:p=>{const b=p.target;!(b instanceof Element)||b.closest("article, button, input, select, textarea, a, img, [data-reader-panel]")||i.open(p,{kind:"actions",id:`${a}-reader-background`,label:s("Background"),actions:M})},input:r.jsx("input",{ref:S,type:"file",accept:"image/*",className:"hidden",onChange:p=>{const b=p.currentTarget.files?.[0];p.currentTarget.value="",x(b)}}),error:m?r.jsx("p",{role:"alert",className:"text-sm text-red-400",children:m}):null,controls:r.jsxs("div",{className:"flex flex-wrap gap-2",children:[r.jsx("button",{type:"button",disabled:c,onClick:v,className:"rounded-xl border border-current/20 px-3 py-2 text-sm disabled:opacity-50",children:s(c?"Compressing…":"Change background")}),o&&r.jsx("button",{type:"button",disabled:c,onClick:()=>{T(null)},className:"rounded-xl border border-current/20 px-3 py-2 text-sm disabled:opacity-50",children:s("Reset background")})]})}}function Pr(t,e){const a=u.useRef(e);a.current=e;const s=e.onTurn!==null,{enabled:i}=e;u.useEffect(()=>{const o=t.current;if(!o||!i)return;let n=1,l=1,d=0;const c=Le(o,{onStart:()=>{n=l=a.current.size??1},onScale:h=>{a.current.size!==null&&(l=n*h,d||=requestAnimationFrame(()=>{d=0,a.current.onSize(l,!1)}))},onEnd:()=>{cancelAnimationFrame(d),d=0,a.current.size!==null&&a.current.onSize(l,!0)}}),g=De({distance:60,allowed:(h,S)=>{if(!a.current.onTurn)return!1;const f=_e(S.target);if(!f||!o.contains(f))return!0;const j=f.scrollLeft,y=f.scrollWidth-f.clientWidth,T=getComputedStyle(f).direction==="rtl"?j+y:j;return h==="right"?T<=1:T>=y-1},onSwipe:h=>a.current.onTurn?.(h)}),m=h=>{h.defaultPrevented||!g.wheel(h)||(h.cancelable&&h.preventDefault(),h.stopPropagation())};return s&&o.addEventListener("wheel",m,{passive:!1}),()=>{cancelAnimationFrame(d),c(),o.removeEventListener("wheel",m),g.dispose()}},[t,i,s])}const le=String.raw`// Pier manga source plugin, minimal annotated example.
//
// This whole file runs as the body of a function that receives one argument named
// harbor. There is no DOM, no fetch, no storage. Reach the network only through
// harbor.http and parse HTML only through harbor.parseHtml.
//
// Replace BASE and the selectors with the real site you are targeting. The structure
// (five required methods + optional tags) is what matters.

const BASE = "https://example-manga-host.test";

async function getDoc(path) {
  const res = await harbor.http(BASE + path, { responseType: "text" });
  if (!res.ok) throw new Error("http " + res.status + " for " + path);
  return harbor.parseHtml(res.body);
}

// Covers and page images MUST be absolute http(s) or Pier drops them.
function abs(url) {
  if (!url) return undefined;
  if (/^https?:\/\//i.test(url)) return url;
  if (url.startsWith("//")) return "https:" + url;
  if (url.startsWith("/")) return BASE + url;
  return BASE + "/" + url;
}

function cardToSummary(el) {
  const link = el.querySelector("a.cover");
  const img = el.querySelector("img");
  if (!link) return null;
  const href = link.attr("href") || "";
  return {
    // The id is opaque to Pier and handed straight back to detail/chapters.
    id: href.replace(/^\/manga\//, "").replace(/\/$/, ""),
    title: (link.attr("title") || el.querySelector(".title")?.text() || "").trim(),
    cover: abs(img?.attr("data-src") || img?.attr("src")),
  };
}

const plugin = {
  // id must match the manifest id in repo.json.
  id: "example-source",
  name: "Example Source",

  // offset is an item offset (0, 48, 96, ...). tagId is set when the user filters.
  async popular(offset, tagId) {
    const page = Math.floor(offset / 48) + 1;
    const query = tagId ? "&genre=" + encodeURIComponent(tagId) : "";
    const doc = await getDoc("/browse?sort=popular&page=" + page + query);
    return doc.querySelectorAll(".grid .card").map(cardToSummary).filter(Boolean);
  },

  async search(query, offset, tagId) {
    const page = Math.floor(offset / 48) + 1;
    const tag = tagId ? "&genre=" + encodeURIComponent(tagId) : "";
    const doc = await getDoc("/search?q=" + encodeURIComponent(query) + "&page=" + page + tag);
    return doc.querySelectorAll(".grid .card").map(cardToSummary).filter(Boolean);
  },

  async detail(id) {
    const doc = await getDoc("/manga/" + id);
    const root = doc.querySelector(".series");
    if (!root) return null;
    return {
      id,
      title: root.querySelector("h1")?.text() || id,
      altTitle: root.querySelector(".alt-title")?.text(),
      cover: abs(root.querySelector("img.poster")?.attr("src")),
      description: root.querySelector(".summary")?.text(),
      status: root.querySelector(".status")?.text(),
      author: root.querySelector(".author")?.text(),
      lastChapter: root.querySelector(".chapter-list li a")?.text(),
    };
  },

  async chapters(id) {
    const doc = await getDoc("/manga/" + id + "/chapters");
    return doc
      .querySelectorAll(".chapter-list li a")
      .map((a) => {
        const href = a.attr("href") || "";
        return {
          // Encode what pageUrls will need (the chapter path) into the id.
          id: href.replace(/^\//, ""),
          chapter: a.attr("data-number") || null,
          title: a.querySelector(".name")?.text(),
          volume: a.attr("data-volume") || null,
          pages: 0,
          language: "en",
          publishAt: a.querySelector(".date")?.attr("datetime") || undefined,
        };
      })
      .filter((c) => c.id);
  },

  async pageUrls(chapterId) {
    // responseType json returns the parsed value directly (or null if invalid).
    const data = await harbor.http(BASE + "/api/" + chapterId + "/pages", { responseType: "json" });
    if (data && Array.isArray(data.images)) return data.images.map(abs).filter(Boolean);
    // Fallback: scrape the reader page. parseHtml cannot see <script> tags, so if the
    // list lived in a script you would regex res.body instead.
    const doc = await getDoc("/" + chapterId);
    return doc
      .querySelectorAll(".reader img")
      .map((img) => abs(img.attr("data-src") || img.attr("src")))
      .filter(Boolean);
  },

  // Optional. Defining tags() shows a genre filter and passes tagId back in.
  async tags() {
    const doc = await getDoc("/genres");
    return doc
      .querySelectorAll(".genre-list a")
      .map((a) => ({ id: (a.attr("href") || "").replace(/^\/genre\//, ""), name: a.text(), group: "Genre" }))
      .filter((t) => t.id && t.name);
  },
};
`,Kt=`{
  "name": "My Manga Repo",
  "plugins": [
    {
      "id": "example-source",
      "name": "Example Source",
      "version": "1.0.0",
      "lang": "en",
      "nsfw": false,
      "icon": "https://example-manga-host.test/icon.png",
      "entry": "example.plugin.js"
    }
  ]
}
`,Jt=`{
  "type": "ebook",
  "name": "My eBook Repo",
  "plugins": [
    {
      "id": "example-source",
      "name": "Example eBook Source",
      "version": "1.7.0",
      "lang": "en",
      "nsfw": false,
      "icon": "https://example-ebook-host.test/icon.png",
      "entry": "example.plugin.js"
    }
  ]
}
`,Vt=String.raw`# Pier manga source plugin API

Pier ships zero sources and hosts nothing. Every source is a plugin you install from a
repo URL you paste in yourself. A plugin is one JavaScript file that runs in a locked-down
Web Worker: no DOM, no fetch, no storage, no Tauri. Its only link to the outside is the
"harbor" bridge Pier injects. You implement one object, MangaProvider, and Pier drives
it.

## 1. The MangaProvider interface

    type MangaProvider = {
      id: string;
      name: string;
      popular(offset: number, tagId?: string): Promise<MangaSummary[]>;
      search(query: string, offset: number, tagId?: string): Promise<MangaSummary[]>;
      detail(id: string): Promise<MangaSummary | null>;
      chapters(id: string): Promise<MangaChapter[]>;
      pageUrls(chapterId: string): Promise<string[]>;
      tags?(): Promise<MangaTag[]>;
    };

- offset is an item offset, not a page number. Page one is 0, page two is 48 (MANGA_PAGE).
  If your backend pages by number, divide by 48.
- tagId is set when the user filters by a tag. Defining tags() turns on that filter.
- id values are opaque to Pier and handed straight back to detail, chapters, and
  pageUrls. Encode whatever you need into them (slug, numeric id, path).

## 2. Return shapes

    type MangaSummary = {
      id: string;             // required, your stable identifier
      title: string;          // required
      altTitle?: string;
      cover?: string;         // MUST be an absolute http(s) URL or it is dropped
      year?: number;
      status?: string;        // e.g. "ongoing" | "completed"
      description?: string;
      contentRating?: string;
      lastChapter?: string;
      author?: string;
    };

    type MangaChapter = {
      id: string;             // required
      chapter: string | null; // chapter number as a string, or null
      title?: string;
      volume?: string | null;
      pages: number;          // integer >= 0; 0 is fine if unknown
      language: string;       // ISO code, defaults to "en"
      group?: string;         // scanlation group
      publishAt?: string;     // date string
    };

    type MangaTag = { id: string; name: string; group?: string };

Pier sanitizes everything you return. Hard rules:
- Summaries missing id or title are dropped. Chapters missing id are dropped.
- cover and every pageUrls entry must be absolute http(s). Resolve relative URLs yourself.
  Do not set chapter.downloaded.
- Result counts cap at: summaries 500, chapters 5000, page URLs 2000, tags 1000.

## 3. The host bridge (the "harbor" object)

    harbor.http(url, opts)     // mediated network request
    harbor.grpc(url, bytes, opts) // binary gRPC request
    harbor.parseHtml(html)     // parse HTML into a queryable tree
    harbor.register(provider)  // register your provider (alternative to a global)
    harbor.log(...args)        // debug log

harbor.http(url, opts) => Promise. opts (all optional):

    { method?: string,                             // default GET
      headers?: Record<string, string>,
      body?: string,                               // ignored on GET/HEAD
      responseType?: "text" | "json" | "base64",   // default text
      timeoutMs?: number }                         // clamped 1000..45000, default 20000

Returns:
- text / base64: { status, ok, headers, body }. base64 body is base64 bytes (binary).
- json: the already-parsed value, or null if the body was not valid JSON.

Host rules for harbor.http:
- http(s) only. Private, loopback, and link-local hosts are blocked.
- These request headers are stripped: host, cookie, authorization, origin, referer,
  content-length, connection, and anything starting with sec- or x-harbor. You can set
  user-agent.
- Cookies are never sent. The response body is capped at 8 MB.
- At most 6 in-flight harbor.http calls per plugin. Batch with care.

harbor.grpc(url, request, opts) sends one framed Protobuf request. request may be a
Uint8Array, ArrayBuffer, byte array, or base64 string. The plugin remains responsible for
encoding and decoding its source's Protobuf schema.

    { headers?: Record<string, string>,
      timeoutMs?: number,
      mode?: "grpc" | "grpc-web" } // default "grpc"

It returns { status, ok, headers, body, messages, trailers, grpcStatus, grpcMessage }.
body is the first response message as Uint8Array; messages contains every response frame,
so unary and server-streaming methods are supported. Pier requests identity encoding and
rejects compressed, malformed, oversized, or incomplete frames. Standard binary gRPC is
for Tauri desktop/mobile; web deployments require a CORS-enabled binary gRPC-Web endpoint.
The same URL, 8 MB, timeout, header, and six-request concurrency protections apply.

harbor.parseHtml(html) => Promise<HDocument>. The host strips script, style, and iframe
tags before you see the tree, so you CANNOT read data hidden in a script tag this way. For
that, fetch as text and regex the raw body instead.

    const doc = await harbor.parseHtml(res.body);
    doc.querySelector(sel);     // HElement | null
    doc.querySelectorAll(sel);  // HElement[]
    el.text();                  // text content, collapsed and trimmed
    el.attr(name);              // attribute value, or null

Supported selectors: tag, #id, .class (stacked .a.b), *, [attr], [attr=v], [attr*=v],
[attr^=v], [attr$=v], [attr~=v], descendant (space), child (>), groups (a, b).
Not supported: sibling combinators (+ ~), pseudo-classes (:not, :nth-child), case-
insensitive attribute flags. Keep selectors simple.

## 4. The worker environment

Available: the harbor bridge, standard JS built-ins (Object, Array, JSON, Math, Date,
Promise, RegExp, Map, Set, and the rest), timers, TextEncoder/TextDecoder, atob/btoa, URL,
URLSearchParams, crypto, console (DevTools only).

Not available (removed or undefined): fetch, XMLHttpRequest, WebSocket, importScripts,
indexedDB, localStorage, Worker, self, globalThis, window, document, location, navigator,
postMessage. Do all networking through harbor.http and all parsing through harbor.parseHtml.

Per-method host timeouts: popular/search/detail 20s, chapters 25s, pageUrls 30s, tags 15s.
Exceed it and the worker is torn down and the call rejects.

## 5. Writing the file

Your file runs as the body of a function that receives harbor. Register your provider
either by declaring a top-level "plugin" object, or by calling harbor.register(...). If you
do both, harbor.register wins. The object must have id, name, and the five required
methods, or install fails with "plugin registered no provider".

Constraints: source under 2 MB; rely on no global except harbor and the built-ins; keep
methods idempotent and side-effect free (workers are warmed and respawned freely).

## 6. The repo / manifest format

A repo is a JSON file you host anywhere. Users paste its URL into Pier.

    {
      "name": "My Manga Repo",
      "plugins": [
        {
          "id": "my-source",                 // must match your provider id
          "name": "My Source",
          "version": "1.0.0",
          "lang": "en",
          "nsfw": false,
          "icon": "https://example.com/icon.png",
          "entry": "my-source.plugin.js"      // absolute, or relative to the repo URL
        }
      ]
    }

- entry resolves with new URL(entry, repoUrl), so a filename next to repo.json works.
- Only id, name, and entry are required per plugin. Missing any of the three: skipped.
- The repo JSON and every plugin file go through the same host safety checks.

## 7. Hosting and adding

Serve repo.json and each plugin JS from any static HTTPS host (GitHub Pages,
raw.githubusercontent.com, an object store, your own server). The simplest layout is
repo.json and the plugin files side by side in one folder.

In Pier: Manga > Set up a source > Extensions > paste your repo.json URL > Install. On
install Pier fetches the source, hashes it (SHA-256), spins up a throwaway worker to
confirm it registers a valid provider, then stores it. Enabled plugins load on startup as
sources of kind "plugin", exactly like the built-in Suwayomi and local folder sources.

## 8. Debugging checklist

- "plugin registered no provider": no top-level plugin and no harbor.register call, or the
  object is missing id/name.
- A row is empty: items failed sanitization, usually a relative cover or page URL. Make
  them absolute http(s).
- A method never returns: you hit a method timeout, or the 6-concurrent harbor.http limit
  and later calls queued behind rejected ones.
- HTML data missing: it lived in a stripped tag (script/style/iframe). Regex the raw text
  body instead of parseHtml.
- ReferenceError on fetch/window/document: not available. Use harbor.http / harbor.parseHtml.
`;function K(t,e,a){try{const s=new Blob([e],{type:a}),i=URL.createObjectURL(s),o=document.createElement("a");o.href=i,o.download=t,document.body.appendChild(o),o.click(),o.remove(),window.setTimeout(()=>URL.revokeObjectURL(i),1e3)}catch{navigator.clipboard?.writeText(e)}}function L({n:t,title:e,body:a,ebook:s=!1}){return r.jsxs("div",{className:"flex gap-3.5",children:[r.jsx("span",{className:s?"grid h-7 w-7 shrink-0 place-items-center text-[13px] font-semibold text-ink-subtle":"grid h-7 w-7 shrink-0 place-items-center rounded-full bg-accent/15 text-[13px] font-bold text-accent",children:t}),r.jsxs("div",{className:"flex min-w-0 flex-col gap-0.5",children:[r.jsx("span",{className:s?"text-[15px] font-semibold text-ink":"text-[14.5px] font-semibold text-ink",children:e}),r.jsx("span",{className:"text-[13.5px] leading-relaxed text-ink-muted",children:a})]})]})}function ce({code:t,ebook:e=!1}){return r.jsx("div",{className:e?"max-h-80 overflow-auto rounded-lg border border-edge-soft bg-canvas p-4":"max-h-80 overflow-auto rounded-xl bg-canvas p-4 ring-1 ring-edge-soft",children:r.jsx("pre",{className:"whitespace-pre text-[11.5px] leading-relaxed text-ink-muted",children:r.jsx("code",{children:t})})})}function Yt(t){return t.replaceAll("MangaProvider","EBookProvider").replaceAll("MangaSummary","EBookSummary").replaceAll("MangaChapter","EBookChapter").replaceAll("MangaTag","EBookTag").replaceAll("MANGA_PAGE","EBOOK_PAGE").replaceAll("manga","ebook").replaceAll("Manga","eBook")}function Xt(t){const e=Yt(t).replace("Pier ebook source plugin","Pier eBook source plugin").replace("Covers and page images MUST be absolute http(s) or Pier drops them.","Covers MUST be absolute http(s) or Pier drops them.").replace(`async function getDoc(path) {
  const res = await harbor.http(BASE + path, { responseType: "text" });
  if (!res.ok) throw new Error("http " + res.status + " for " + path);
  return harbor.parseHtml(res.body);
}`,`async function getDoc(path) {
  const res = await harbor.http(BASE + path, { responseType: "text" });
  if (!res.ok) throw new Error("http " + res.status + " for " + path);
  return harbor.parseHtml(res.body);
}

// Binary gRPC source helper. Pass the raw Protobuf message—not a five-byte gRPC
// frame. Bundle the source's generated Protobuf encode/decode functions into this
// file, then use the decoded values in popular/search/detail/chapters/content.
async function grpcMessages(methodPath, requestBytes, decodeMessage) {
  const res = await harbor.grpc(BASE + methodPath, requestBytes, {
    mode: "grpc", // use "grpc-web" only for a gRPC-Web endpoint
    timeoutMs: 20000,
  });
  if (!res.ok) {
    throw new Error("gRPC " + (res.grpcStatus ?? res.status) + ": " + (res.grpcMessage || methodPath));
  }
  return res.messages.map(decodeMessage);
}`).replace("function cardToSummary(el) {",`function cleanTitle(value) {
  return (value || "")
    .replace(/[^\\p{L}\\p{N}'’]+/gu, " ")
    .replace(/\\s+(?:kol|كول)$/iu, "")
    .replace(/\\s+/g, " ")
    .trim();
}

function cardToSummary(el) {`).replace("function cardToSummary(el) {",`// Pier passes only tag IDs declared by tags(). Translate reserved IDs
// to the real query parameters supported by the source.
function browseQuery(tagId) {
  const params = new URLSearchParams();
  if (tagId?.startsWith("status:")) params.set("status", tagId.slice(7));
  if (tagId?.startsWith("sort:")) params.set("sort", tagId.slice(5));
  const query = params.toString();
  return query ? "&" + query : "";
}

function cardToSummary(el) {`).replace(`    const query = tagId ? "&genre=" + encodeURIComponent(tagId) : "";
    const doc = await getDoc("/browse?sort=popular&page=" + page + query);`,`    const filters = browseQuery(tagId);
    const doc = await getDoc("/browse?page=" + page + filters);`).replace(`    const tag = tagId ? "&genre=" + encodeURIComponent(tagId) : "";
    const doc = await getDoc("/search?q=" + encodeURIComponent(query) + "&page=" + page + tag);`,`    const filters = browseQuery(tagId);
    const doc = await getDoc("/search?q=" + encodeURIComponent(query) + "&page=" + page + filters);`).replace('  const href = link.attr("href") || "";',`  const rawTitle = (link.attr("title") || el.querySelector(".title")?.text() || "").trim();
  const href = link.attr("href") || "";`).replace('    title: (link.attr("title") || el.querySelector(".title")?.text() || "").trim(),',"    title: cleanTitle(rawTitle),").replace("    title: cleanTitle(rawTitle),",`    title: cleanTitle(rawTitle),
    // Metadata hints are optional. Exact IDs beat title matching when the source has them.
    seriesTitle: el.attr("data-series-title") || undefined,
    altTitles: (el.attr("data-alt-titles") || "").split("|").filter(Boolean),
    isbn: el.attr("data-isbn") || undefined,
    googleBooksId: el.attr("data-google-books-id") || undefined,
    openLibraryId: el.attr("data-open-library-id") || undefined,
    wikidataId: el.attr("data-wikidata-id") || undefined,
    anilistId: Number(el.attr("data-anilist-id")) || undefined,`).replace('    cover: abs(img?.attr("data-src") || img?.attr("src")),',`    cover: abs(img?.attr("data-src") || img?.attr("src")),
    status: el.attr("data-status") || undefined,
    originalLanguage: el.attr("data-original-language") || undefined,
    genres: (el.attr("data-genres") || "").split("|").filter(Boolean),
    chapters: Number(el.attr("data-chapters")) || undefined,
    score: Number(el.attr("data-rating")) || undefined,
    trendingScore: Number(el.attr("data-trending-score")) || undefined,
    // Customize these selectors/markers for the site. Pier drops true entries.
    isFanMade:
      !!el.querySelector("[data-edition='fan'], .fan-edition") ||
      /(?:fan[ -]?made|fan edition|نسخة\\s*الفان)/iu.test(rawTitle),`).replace('      title: root.querySelector("h1")?.text() || id,','      title: cleanTitle(root.querySelector("h1")?.text() || id),').replace('      title: cleanTitle(root.querySelector("h1")?.text() || id),',`      title: cleanTitle(root.querySelector("h1")?.text() || id),
      // Send every identifier the site exposes. Omit unknown values; never invent IDs.
      seriesTitle: root.querySelector(".series-title")?.text(),
      altTitles: root.querySelectorAll(".alt-title").map((node) => node.text()).filter(Boolean),
      isbn: root.attr("data-isbn") || undefined,
      googleBooksId: root.attr("data-google-books-id") || undefined,
      openLibraryId: root.attr("data-open-library-id") || undefined,
      wikidataId: root.attr("data-wikidata-id") || undefined,
      anilistId: Number(root.attr("data-anilist-id")) || undefined,`).replace('      lastChapter: root.querySelector(".chapter-list li a")?.text(),',`      chapters: Number(root.attr("data-chapters")) || undefined,
      volumes: Number(root.attr("data-volumes")) || undefined,
      originalLanguage: root.attr("data-original-language") || undefined,
      genres: root.querySelectorAll(".genres a").map((node) => node.text()).filter(Boolean),
      score: Number(root.attr("data-rating")) || undefined,
      trendingScore: Number(root.attr("data-trending-score")) || undefined,`).replace("  async chapters(id) {",`  // Flat shape: return the source's explicit volume on every chapter. "0" is a
  // valid first volume. Never derive a volume from words in the chapter title.
  // Pier also accepts [{ volume: "0", chapters: [...] }, ...].
  async chapters(id) {`).replace(`.map((a) => {
        const href = a.attr("href") || "";`,`.map((a, position) => {
        const href = a.attr("href") || "";`).replace('          volume: a.attr("data-volume") || null,',`          // Keep the site's value stable: "0", "1", "2", and so on.
          volume: a.attr("data-volume") ?? undefined,
          // Optional exact source title, e.g. "المجلد الأول: طبيعة الشيطان لا تتغير".
          volumeTitle: a.attr("data-volume-title") || undefined,`).replace('          chapter: a.attr("data-number") || null,',`          chapter: a.attr("data-number") || undefined,
          // Zero-based reading position. Reverse newest-first source lists before mapping.
          position,`).replace('          publishAt: a.querySelector(".date")?.attr("datetime") || undefined,',`          publishAt: a.querySelector(".date")?.attr("datetime") || undefined,
          // Use a number or the source's text count, such as "1.2K".
          views: a.querySelector(".views")?.text().replace(/\\s*views?$/i, "").trim() || undefined,`),a=e.indexOf("  async pageUrls(chapterId) {"),s=e.indexOf(`

  // Optional.`,a);if(a<0||s<0)return e;const i=`${e.slice(0,a)}  async content(chapterId) {
    const doc = await getDoc("/" + chapterId);
    // Select only real chapter blocks. querySelectorAll keeps DOM/source order;
    // never sort, reverse, or deduplicate prose (including Arabic/RTL text).
    const blocks = doc.querySelectorAll(
      ".chapter-content > p, .chapter-content > blockquote",
    );
    return blocks.map((node) => node.text().trim()).filter(Boolean).join("\\n\\n");
  },${e.slice(s)}`,o=i.indexOf("  // Optional."),n=i.indexOf(`
  },
};`,o);return o<0||n<0?i:`${i.slice(0,o)}  // Optional native filters. Declare only IDs the source implements.
  // Unsupported filters fall back to Pier-side metadata filtering/sorting.
  async tags() {
    return [
      { id: "status:ongoing", name: "Ongoing", group: "Status" },
      { id: "status:completed", name: "Completed", group: "Status" },
      { id: "status:hiatus", name: "Hiatus", group: "Status" },
      { id: "sort:popular", name: "Popular", group: "Sort" },
      { id: "sort:chapters", name: "Chapters", group: "Sort" },
      { id: "sort:rating", name: "Rating", group: "Sort" },
    ];
  },${i.slice(n+5)}`}const Qt=String.raw`# Pier eBook source plugin API

An eBook plugin is one JavaScript file running in Pier's isolated worker. It has no DOM,
fetch, storage, files, or Tauri access. Networking and HTML parsing go through harbor.

    type EBookProvider = {
      id: string;
      name: string;
      popular(offset: number, tagId?: string): Promise<EBookSummary[]>;
      search(query: string, offset: number, tagId?: string): Promise<EBookSummary[]>;
      detail(id: string): Promise<EBookSummary | null>;
      chapters(id: string): Promise<Array<EBookChapter | EBookVolume>>;
      content(chapterId: string): Promise<string | { text?: string; images?: string[] }>;
      tags?(): Promise<EBookTag[]>;
    };

    type EBookChapter = {
      id: string;
      chapter?: string;
      title?: string;
      position?: number;
      volume?: string;
      volumeTitle?: string;
      publishAt?: string;
      views?: number | string;
    };

    type EBookVolume = {
      volume: string;
      volumeTitle?: string;
      chapters: EBookChapter[];
    };

    type EBookSummary = {
      id: string;
      title: string;
      seriesTitle?: string;
      altTitle?: string;
      altTitles?: string[];
      author?: string;
      authors?: string[];
      anilistId?: number;
      googleBooksId?: string;
      openLibraryId?: string;
      wikidataId?: string;
      isbn?: string;
      cover?: string;
      internalCover?: string;
      description?: string;
      year?: number;
      status?: string;
      originalLanguage?: string;
      genres?: string[];
      chapters?: number;
      volumes?: number;
      score?: number;
      trendingScore?: number;
      siteUrl?: string;
      isFanMade?: boolean;
    };

EBookSummary requires id and title. It may include altTitle, cover, internalCover, year, status,
description, author or authors, genres, chapters, volumes, siteUrl, and isFanMade. Cover,
internalCover, and siteUrl must be absolute HTTP(S) URLs. Set isFanMade: true from the source site's own
edition badge or metadata and Pier will discard that entry. If a site only marks fan
editions in titles, detect that site's marker in the plugin and set isFanMade rather than
making Pier guess. Return the canonical title; Pier also normalizes punctuation used
as word separators and removes trailing source branding such as "kol"/"كول" before
metadata matching.

status should use a stable source value such as ongoing, completed, or hiatus.
originalLanguage accepts a language name or ISO-style code such as zh, ko, or ja. score
is the source rating, while trendingScore is an optional numeric signal used for
Pier-side Trending sorting. Return chapters on summaries when the source exposes a
total chapter count.

## Browse filters and tags

    type EBookTag = { id: string; name: string; group?: string };

tags() declares the native filters a source backend actually supports. Pier forwards a
tagId to popular(offset, tagId) or search(query, offset, tagId) only when tags() includes
that exact ID. Unsupported controls safely fall back to filtering and sorting the metadata
already returned by the source.

Reserved eBook filter IDs:

    status:ongoing
    status:completed
    status:hiatus
    sort:popular
    sort:chapters
    sort:rating

Name and Trending currently use Pier-side sorting. Return only the reserved IDs your
backend truly implements; tags() may be omitted entirely. Pier passes at most one native
tag per call. Translate status:* and sort:* into the source's real query parameters—do not
treat them as genre slugs.

Before Pier renders a source result, it resolves metadata in this order:

1. anilistId, when supplied by the source.
2. AniList exact normalized title, seriesTitle, and alternate-title matching.
3. googleBooksId or isbn, then Google Books exact title and alternate-title matching.
4. openLibraryId or isbn, then Open Library exact title and alternate-title matching.
5. wikidataId, then Wikidata exact label and alias matching.

Return identifiers only when they are explicitly present in the source. anilistId is the
numeric AniList media ID. openLibraryId is the work ID with or without the /works/ prefix.
googleBooksId is the Google Books volume ID and wikidataId is a Q-prefixed Wikidata item ID.
isbn accepts ISBN-10 or ISBN-13; separators are allowed. seriesTitle groups separate books
or volumes under one canonical work. altTitle accepts one alias; altTitles accepts all
known language/native aliases. Better source hints mean fewer metadata requests and avoid
wrong matches. Pier preserves the source id and chapter route while replacing display
metadata with the resolved canonical record. If no metadata provider matches, Pier
shows the clean source record unchanged.

EBookChapter requires id. chapter is the chapter number or source label. position is the
zero-based reading position, where lower values are earlier. Supply position for every
chapter or omit it from every chapter. When every chapter has a position, Pier uses that
exact order. Without positions, Pier sorts numbered chapters numerically, followed by
unnumbered chapters in natural title order. views accepts a number or the source's text
count. publishAt accepts the source's date string.

Return volume data in one of these two forms:

    // Flat: repeat the explicit source volume on every chapter.
    [{
      id: "v0-c1",
      volume: "0",
      volumeTitle: "Volume One: The Beginning",
      chapter: "1",
      position: 0,
      title: "Chapter 1",
      views: 1200
    }]

    // Nested: put each source volume around its chapters.
    [{
      volume: "0",
      volumeTitle: "Volume One: The Beginning",
      chapters: [{ id: "v0-c1", chapter: "1", position: 0, title: "Chapter 1", views: "1.2K" }]
    }]

Volume "0" is valid. Keep volume identifiers stable and return every source volume,
including volumes with one chapter or more than 1000 chapters. Do not derive volume data
from chapter titles. Omit volume only when the source has no volume structure. Do not
return volume headers as fake chapters. volumeTitle is optional and must contain the
source's real volume name. Pier displays it in the volume picker; volumes without a
title keep the generated Volume N label.

Pier groups chapters by the supplied volume and sorts numbered volumes numerically.
content() returns readable text, or an object containing text and/or absolute HTTP(S)
image URLs. Return chapter blocks in their original source order. querySelectorAll returns
nodes in DOM order, so map them directly and join them without sort(), reverse(), Set-based
deduplication, or direction-dependent reordering. This rule also applies to decoded repeated
fields and streamed messages from binary gRPC sources. Pier handles RTL presentation; a
plugin must not reverse Arabic text or paragraph order.

Select the narrowest real chapter container and its content blocks rather than reading the
whole page. Do not hardcode randomized decoy class names. harbor.parseHtml removes script,
style, and iframe nodes and omits elements hidden by explicit stylesheet rules using
display, visibility, content-visibility, large negative text indentation, or off-screen
positioning before the plugin receives the tree. The plugin must still exclude visible
navigation, adverts, donation widgets, comments, and other non-chapter blocks with precise
selectors.

Use harbor.http(url, opts), harbor.grpc(url, protobufBytes, opts) for binary gRPC, and
harbor.parseHtml(html) for selector parsing.
harbor.http supports method, headers, body, responseType (text, json, or base64), and
timeoutMs. Private, loopback, and link-local hosts are blocked; cookies and sensitive
headers are stripped. harbor.parseHtml exposes querySelector, querySelectorAll, text(),
and attr(name). Script, style, and iframe nodes are removed.

## Binary gRPC transport

Use the full RPC method URL, such as
https://source.example/package.Service/ListBooks. request is one raw Protobuf message;
Pier adds the five-byte gRPC frame. The plugin must bundle the source's generated or
handwritten Protobuf encoder and decoder because Pier cannot infer a source's schema.

    type GrpcOptions = {
      headers?: Record<string, string>;
      timeoutMs?: number;             // clamped to 1,000-45,000 ms
      mode?: "grpc" | "grpc-web";     // defaults to "grpc"
    };

    type GrpcResult = {
      status: number;                 // HTTP status
      ok: boolean;                    // HTTP success and successful gRPC status
      headers: Record<string, string>;
      body: Uint8Array;               // first decoded gRPC frame payload
      messages: Uint8Array[];         // every payload, in server order
      trailers: Record<string, string>;
      grpcStatus?: number;
      grpcMessage?: string;
    };

    const request = BookListRequest.encode({ offset: 0, limit: 48 }).finish();
    const result = await harbor.grpc(
      "https://source.example/books.BookService/ListBooks",
      request,
      { mode: "grpc", timeoutMs: 20000 },
    );
    if (!result.ok) throw new Error(result.grpcMessage || "gRPC " + result.grpcStatus);
    const books = result.messages.map((bytes) => BookListReply.decode(bytes));

request accepts Uint8Array, ArrayBuffer, a byte array, or base64. body and messages are
Uint8Array values inside the plugin. Unary calls normally return one message; server
streaming returns every message in messages. Pier currently requests identity encoding
and rejects compressed, malformed, incomplete, or responses larger than 8 MB. Native
Tauri builds use binary gRPC. Browser builds require a CORS-enabled binary gRPC-Web
endpoint and mode: "grpc-web"; browsers cannot call an ordinary HTTP/2 gRPC endpoint.
Transport failures reject the Promise. A server gRPC error resolves with ok: false and
grpcStatus/grpcMessage when supplied by the endpoint.

The same six in-flight request limit, URL protection, header filtering, and timeouts used
by harbor.http apply to harbor.grpc. Authorization, cookies, private/loopback hosts, and
tracker hosts remain blocked. repo.json needs no transport field: it only identifies and
versions the plugin, while example.plugin.js chooses harbor.http or harbor.grpc.

Register a top-level plugin object or call harbor.register(provider). Host repo.json and
the plugin file on HTTPS, then paste the manifest URL into eBook > Sources > Extensions.

    {
      "type": "ebook",
      "name": "My eBook Repo",
      "plugins": [{
      "id": "my-source",
      "name": "My Source",
      "version": "1.7.0",
        "lang": "en",
        "nsfw": false,
        "entry": "my-source.plugin.js"
      }]
    }

The provider id must match the manifest id. repo.json contains installation metadata
only. Return book metadata hints, volumes, chapters, dates, and views from
example.plugin.js. Source files are
limited to 2 MB. Pier validates popular, search, detail, chapters, and content during
installation. Existing image-based plugins using pageUrls remain supported for
compatibility.`;function Rr({kind:t="manga"}){const e=E(),[a,s]=u.useState(!1),[i,o]=u.useState(""),n=t==="ebook",l=n?Xt(le):le,d=n?Jt:Kt,c=n?Qt:Vt,g=(m,h)=>{navigator.clipboard?.writeText(h),o(m),window.setTimeout(()=>o(""),1600)};return r.jsxs("div",{className:"flex flex-col gap-3",children:[r.jsx("p",{className:n?"mt-2 text-[15px] font-semibold text-ink":"mt-2 px-1 text-[12.5px] font-bold uppercase tracking-[0.12em] text-ink-subtle",children:e("Make your own source")}),r.jsxs("div",{className:n?"ebook-source-card":`transition-all ${a?"ring-edge":"hover:ring-edge"} ${dt}`,children:[r.jsxs("button",{type:"button","aria-expanded":a,onClick:()=>s(m=>!m),className:n?"flex w-full items-center gap-3 py-4 text-start":"flex w-full items-center gap-4 px-5 py-4 text-start active:scale-[0.99]",children:[r.jsx("span",{className:n?"ebook-source-icon":"grid h-12 w-12 shrink-0 place-items-center rounded-xl bg-canvas text-ink-muted ring-1 ring-edge-soft",children:r.jsx(He,{size:20})}),r.jsxs("span",{className:"flex min-w-0 flex-1 flex-col gap-0.5",children:[r.jsx("span",{className:n?"text-[15px] font-semibold text-ink":"text-[16px] font-semibold text-ink",children:e("Build a source plugin")}),r.jsx("span",{className:n?"text-[13px] leading-relaxed text-ink-muted":"truncate text-[13px] text-ink-muted",children:e(n?"Build a source for a library you are authorized to access.":"Write a scraper for any site, host it, and install it like any other plugin")})]}),r.jsx(pe,{size:20,className:`shrink-0 text-ink-subtle transition-transform ${a?"rotate-180":""}`})]}),a&&r.jsxs("div",{className:n?"flex flex-col gap-6 border-t border-edge-soft py-4":"flex flex-col gap-6 border-t border-edge-soft p-5",children:[r.jsxs("div",{className:"flex flex-col gap-4",children:[r.jsx(L,{ebook:n,n:1,title:e("Write one JavaScript file"),body:e("Implement the {provider} object: popular, search, detail, chapters, {contentMethod}, and optional tags. Nothing else.",{provider:n?"EBookProvider":"MangaProvider",contentMethod:n?"content":"pageUrls"})}),r.jsx(L,{ebook:n,n:2,title:e("Use the harbor bridge"),body:e(n?"Reach HTTP sources with harbor.http(url, opts), binary gRPC sources with harbor.grpc(url, protobufBytes, opts), and parse HTML with harbor.parseHtml(html). There is no fetch, DOM, or storage in the sandbox.":"Reach the network with harbor.http(url, opts) and parse HTML with harbor.parseHtml(html). There is no fetch, DOM, or storage in the sandbox.")}),r.jsx(L,{ebook:n,n:3,title:e("Host it with a repo.json"),body:e("Put your plugin file and a repo.json manifest on any static HTTPS host: GitHub Pages, a raw gist, an object store, your own server.")}),r.jsx(L,{ebook:n,n:4,title:e("Install it in Extensions"),body:e("Paste your repo.json URL into Extensions above, then install. That is how you bring any site's sources back.")})]}),r.jsxs("div",{className:"flex flex-col gap-2.5",children:[r.jsxs("div",{className:"flex items-center justify-between gap-3",children:[r.jsxs("span",{className:"inline-flex items-center gap-1.5 text-[13px] font-semibold text-ink-muted",children:[r.jsx(ee,{size:15})," example.plugin.js"]}),r.jsxs("button",{type:"button",onClick:()=>g("plugin",l),className:n?"ebook-source-button":"inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[12.5px] font-medium text-ink-subtle transition-colors hover:text-ink",children:[i==="plugin"?r.jsx(te,{size:14,strokeWidth:2.6,className:n?"text-ink":"text-accent"}):r.jsx(re,{size:13}),e(i==="plugin"?"Copied":"Copy")]})]}),r.jsx(ce,{code:l,ebook:n})]}),r.jsxs("div",{className:"flex flex-col gap-2.5",children:[r.jsxs("div",{className:"flex items-center justify-between gap-3",children:[r.jsxs("span",{className:"inline-flex items-center gap-1.5 text-[13px] font-semibold text-ink-muted",children:[r.jsx(ee,{size:15})," repo.json"]}),r.jsxs("button",{type:"button",onClick:()=>g("repo",d),className:n?"ebook-source-button":"inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-[12.5px] font-medium text-ink-subtle transition-colors hover:text-ink",children:[i==="repo"?r.jsx(te,{size:14,strokeWidth:2.6,className:n?"text-ink":"text-accent"}):r.jsx(re,{size:13}),e(i==="repo"?"Copied":"Copy")]})]}),r.jsx(ce,{code:d,ebook:n}),n&&r.jsx("p",{className:"text-[12px] leading-relaxed text-ink-subtle",children:e("repo.json identifies and versions the plugin. Filtering, title cleanup, volumes, chapters, dates, and views are returned by example.plugin.js.")})]}),r.jsxs("div",{className:"flex flex-wrap gap-2.5",children:[r.jsxs("button",{type:"button",onClick:()=>K(`harbor-${t}-plugin-api.md`,c,"text/markdown"),className:n?"ebook-source-button ebook-source-button-primary":"inline-flex h-11 items-center gap-2 rounded-xl bg-accent px-5 text-[14px] font-semibold text-canvas transition-all hover:opacity-90 active:scale-95",children:[r.jsx($,{size:17,strokeWidth:2.2}),e("Download full API reference")]}),r.jsxs("button",{type:"button",onClick:()=>K("example.plugin.js",l,"text/javascript"),className:n?"ebook-source-button":"inline-flex h-11 items-center gap-2 rounded-xl bg-raised px-5 text-[14px] font-semibold text-ink-muted ring-1 ring-edge-soft transition-all hover:text-ink active:scale-95",children:[r.jsx($,{size:16}),"example.plugin.js"]}),r.jsxs("button",{type:"button",onClick:()=>K("repo.json",d,"application/json"),className:n?"ebook-source-button":"inline-flex h-11 items-center gap-2 rounded-xl bg-raised px-5 text-[14px] font-semibold text-ink-muted ring-1 ring-edge-soft transition-all hover:text-ink active:scale-95",children:[r.jsx($,{size:16}),"repo.json"]})]}),r.jsx("p",{className:"text-[12.5px] leading-relaxed text-ink-subtle",children:e("Plugins run sandboxed in an isolated worker with no access to your files, accounts, or the rest of Pier. What a plugin scrapes is between you and the site it targets. Only install plugins from repositories you trust.")})]})]})]})}const Zt={komga:"http://192.168.1.20:25600",kavita:"http://192.168.1.20:5000",opds:"http://192.168.1.20:8080/opds"},er={komga:"Your comics show up in Manga and your books in eBooks",kavita:"Your manga and comics show up in Manga and your books in eBooks",opds:"Any book or comic feed, from Calibre, Komga, Kavita and others"},de={komga:"You can make a key in Komga under your account, API Keys.",kavita:"Your key is in Kavita under Settings, API Key.",opds:""};function ue(t,e){const a=!e||Ke().some(n=>n.id===t.id),s=!e||Je().some(n=>n.id===t.id),i=!a||!!Ve(t),o=!s||Ye(t);return i&&o}function tr({kind:t,editId:e,inputClass:a=ut,buttonClass:s=pt,onDone:i}){const o=E(),[n]=u.useState(()=>e?st(e):void 0),[l,d]=u.useState(n?.name??""),[c,g]=u.useState(n?.baseUrl??""),[m,h]=u.useState(n?.auth??(t==="opds"?"none":"key")),[S,f]=u.useState(n?.username??""),[j,y]=u.useState(""),[N,T]=u.useState(null),[v,x]=u.useState(null),M=!!n&&n.auth===m&&m!=="none",I=()=>({kind:t,name:l,address:c,auth:m,username:S,secret:j}),p=async k=>{if(!N){if(x(null),k&&n&&!j&&c.trim()===n.baseUrl&&m===n.auth&&(m!=="password"||S.trim()===n.username)){const P={...n,name:l.trim()||n.name};nt(P,ot(n.id)),ue(P,!0)?i():x({ok:!1,text:o("Could not save this server")});return}T(k?"save":"test");try{const P=await et(I(),n?.id);k?ue(tt(P),!!n)?i():x({ok:!1,text:o("Could not save this server")}):x({ok:!0,text:o("Connected to {name}",{name:P.server.name})})}catch(P){x({ok:!1,text:o(rt(it(P),t,m),at(P,t))})}finally{T(null)}}},b=k=>P=>{k(P),x(null)},w=m==="password"?t==="opds"?"none":"key":"password";return r.jsxs("form",{className:"flex flex-col gap-2.5",onSubmit:k=>{k.preventDefault(),p(!0)},children:[r.jsx("input",{value:l,onChange:k=>d(k.target.value),placeholder:o("Name (optional)"),"aria-label":o("Name (optional)"),spellCheck:!1,className:a}),r.jsx("input",{value:c,onChange:k=>b(g)(k.target.value),placeholder:Zt[t],"aria-label":o("Server address"),inputMode:"url",autoCapitalize:"off",autoCorrect:"off",spellCheck:!1,className:a}),m!=="none"&&r.jsxs("div",{className:"flex flex-col gap-2.5 rounded-xl border border-edge-soft bg-canvas/50 p-3",children:[r.jsxs("div",{className:"flex items-center gap-2 text-ink-muted",children:[r.jsx(We,{size:14}),r.jsx("span",{className:"text-[12.5px] font-semibold",children:o(m==="key"?"API key":"Sign in")})]}),m==="password"&&r.jsx("input",{value:S,onChange:k=>b(f)(k.target.value),placeholder:o(t==="komga"?"Email":"Username"),"aria-label":o(t==="komga"?"Email":"Username"),autoCapitalize:"off",autoCorrect:"off",spellCheck:!1,className:a}),r.jsx("input",{value:j,onChange:k=>b(y)(k.target.value),placeholder:o(M?"Leave empty to keep the saved one":m==="key"?"API key":"Password"),"aria-label":o(m==="key"?"API key":"Password"),type:"password",autoComplete:"off",className:a}),m==="key"&&de[t]&&r.jsx("p",{className:"text-[12.5px] leading-relaxed text-ink-subtle",children:o(de[t])})]}),t!=="kavita"&&r.jsx("button",{type:"button",onClick:()=>{h(w),y(""),x(null)},className:"self-start text-[13px] font-medium text-ink-subtle transition-colors hover:text-ink",children:o(w==="none"?"This feed needs no sign-in":w==="key"?"Use an API key instead":"This server needs a username and password")}),v&&r.jsxs("p",{role:"status",className:`flex items-center gap-1.5 text-[13px] font-medium ${v.ok?"text-accent":"text-danger"}`,children:[v.ok?r.jsx(ae,{size:15,className:"shrink-0"}):r.jsx(Fe,{size:15,className:"shrink-0"}),v.text]}),r.jsxs("div",{className:"flex gap-2.5",children:[r.jsxs("button",{type:"button",onClick:()=>{p(!1)},disabled:N!==null,className:"flex h-12 flex-1 items-center justify-center gap-2 rounded-xl bg-raised text-[14.5px] font-semibold text-ink-muted ring-1 ring-edge-soft transition-all hover:text-ink active:scale-[0.98] disabled:opacity-60 motion-reduce:active:scale-100",children:[N==="test"?r.jsx(se,{size:16,className:"animate-spin motion-reduce:animate-none"}):r.jsx(ae,{size:16}),o("Test connection")]}),r.jsxs("button",{type:"submit",disabled:N!==null,className:`flex-1 ${s}`,children:[N==="save"?r.jsx(se,{size:17,className:"animate-spin motion-reduce:animate-none"}):n?r.jsx(Ge,{size:17,strokeWidth:2.2}):r.jsx(Q,{size:17,strokeWidth:2.4}),o(n?"Save":"Add server")]})]})]})}const rr=["komga","kavita","opds"];function Cr({cardClass:t,rowClass:e,iconClass:a,plusClass:s,inputClass:i,buttonClass:o}){const n=E(),[l,d]=u.useState(null);return rr.map(c=>r.jsxs("div",{className:`transition-all ${l===c?"ring-edge":"hover:ring-edge"} ${t}`,children:[r.jsxs("button",{type:"button","aria-expanded":l===c,onClick:()=>d(g=>g===c?null:c),className:e,children:[r.jsx("span",{className:a,children:r.jsx($e,{size:20,"aria-hidden":"true"})}),r.jsxs("span",{className:"flex min-w-0 flex-1 flex-col gap-0.5",children:[r.jsx("span",{className:"text-[16px] font-semibold text-ink",children:c==="opds"?n("OPDS feed"):Ze[c]}),r.jsx("span",{className:"truncate text-[13px] text-ink-muted",children:n(er[c])})]}),r.jsx("span",{className:s,children:r.jsx(Q,{size:18,strokeWidth:2.4,className:`transition-transform ${l===c?"rotate-45":""}`})})]}),l===c&&r.jsx("div",{className:"harbor-rise border-t border-edge-soft p-5",children:r.jsx(tr,{kind:c,inputClass:i,buttonClass:o,onDone:()=>d(null)})})]},c))}export{dr as C,zt as F,ut as I,cr as M,Cr as O,Rr as P,jr as R,kr as S,tr as a,Et as b,wr as c,ke as d,xr as e,yr as f,vr as g,pr as h,Pr as i,mr as j,H as k,hr as l,qt as m,br as n,gr as o,fr as p,Sr as q,Nr as r,ur as s,lt as t,Tr as u,dt as v,pt as w,xt as x,lr as y};
