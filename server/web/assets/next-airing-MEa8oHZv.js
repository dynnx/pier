import{O as c,x as o,i as u}from"./context-EqFKcJeb.js";import"./main-DivwDQi9.js";import"./send-q5FAu6Jk.js";import"./cleared-blbgXjp_.js";import"./storage-recovery-ChzX9Z7A.js";const g=`query ($id: Int) {
  Media(id: $id, type: ANIME) {
    id
    nextAiringEpisode { episode airingAt }
  }
}`,d=15*6e4;async function b(e,r){return!Number.isSafeInteger(e)||e<=0?null:(await o("anilist-next-airing",[e],async()=>{const n=(await u(g,{id:e},void 0,!0)).Media;if(!n||n.id!==e)return null;const t=n.nextAiringEpisode;return!t||!Number.isInteger(t.episode)||t.episode<=0||!Number.isFinite(t.airingAt)||t.airingAt<=0?null:{episode:t.episode,airingAt:t.airingAt}},{ttl:d,maxAge:r})).value}const l=`query ($id: Int) {
  Media(id: $id, type: ANIME) {
    id
    airingSchedule(perPage: 50) {
      nodes { episode airingAt }
    }
  }
}`;async function y(e,r){return!Number.isSafeInteger(e)||e<=0?null:(await o("anilist-airing-schedule",[e],async()=>{const n=(await u(l,{id:e},void 0,!0)).Media;if(!n||n.id!==e)return null;const t={};for(const s of n.airingSchedule?.nodes??[])!Number.isInteger(s.episode)||s.episode<=0||!Number.isFinite(s.airingAt)||s.airingAt<=0||(t[s.episode]=s.airingAt);return Object.keys(t).length>0?t:null},{ttl:d,maxAge:r})).value}function E(e,r){if(!(!r||new Set(e.filter(i=>Number.isInteger(i.season)&&i.season>0).map(i=>i.season)).size>1))for(const i of e){if(!Number.isInteger(i.season)||i.season<=0)continue;const n=r[i.episode];Number.isFinite(n)&&n>0&&(i.airDate=c(n*1e3))}}export{E as applyAiringSchedule,y as fetchAnilistAiringSchedule,b as fetchAnilistNextAiring};
