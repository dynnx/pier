import{i as T}from"./context-EqFKcJeb.js";import{es as P}from"./hub-runtime-CeD0ufPP.js";const C=`query ($s: String, $id: Int) {
  Page(perPage: 5) {
    media(search: $s, id: $id, type: MANGA) {
      id
      title { english romaji native }
      synonyms
      relations {
        edges {
          relationType
          node {
            id
            idMal
            type
            format
            episodes
            seasonYear
            startDate { year }
            title { english romaji }
            coverImage { extraLarge large }
            bannerImage
            averageScore
          }
        }
      }
    }
  }
}`,$=`query ($s: String) {
  Page(perPage: 1) {
    media(search: $s, type: MANGA) {
      recommendations(sort: RATING_DESC, perPage: 14) {
        nodes {
          mediaRecommendation {
            title { english romaji }
          }
        }
      }
    }
  }
}`,N=12,g=new Map,h=new Map;function A(s){return s?.english??s?.romaji??null}const I=s=>s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu,"");async function O(s,f=""){const o=Number(/^(?:al::|anilist:)(\d+)$/.exec(f)?.[1])||null,i=o?`#${o}`:I(s);if(!i)return null;if(g.has(i))return g.get(i)??null;try{const l=(await T(C,o?{id:o}:{s},void 0,!0))?.Page?.media,d=((o?l?.[0]:l?.find(e=>[e.title?.english,e.title?.romaji,e.title?.native,...e.synonyms??[]].some(a=>!!a&&I(a)===i)))?.relations?.edges??[]).filter(e=>e.node?.type==="ANIME"),m=e=>{const a=e.node.format,u=(A(e.node.title)??"").toLowerCase(),S=/\b(cm|pv|commercial|promo|promotion|trailer|teaser|recap|special)\b/.test(u),L=/season\s*[2-9]|[2-9](nd|rd|th)\s*season|part\s*[2-9]|final season|\bii+\b|arise from/.test(u);let r;return a==="TV"?r=0:a==="TV_SHORT"?r=1:a==="ONA"?r=2:a==="MOVIE"?r=3:a==="OVA"||a==="SPECIAL"?r=4:r=6,e.relationType!=="ADAPTATION"&&(r+=5),L&&(r+=8),S&&(r+=20),r},c=e=>e.node.startDate?.year??e.node.seasonYear??9999,n=[...d].sort((e,a)=>{const u=m(e)-m(a);return u!==0?u:c(e)-c(a)})[0];if(!n)return l&&g.set(i,null),null;const t=n.node,M=A(t.title),v={anilistId:t.id,malId:t.idMal??void 0,title:M??"Adaptation",cover:t.coverImage?.extraLarge??t.coverImage?.large??void 0,banner:t.bannerImage??void 0,format:t.format??void 0,episodes:t.episodes??void 0,year:t.seasonYear??t.startDate?.year??void 0,score:t.averageScore??void 0};return g.set(i,v),v}catch{return null}}async function j(s,f){const o=s.trim().toLowerCase();if(!o)return[];const i=`${f}\0${o}`;if(h.has(i))return h.get(i);try{const l=(await T($,{s},void 0,!0))?.Page?.media?.[0]?.recommendations?.nodes??[],p=new Set([o]),y=[];for(const c of l){const n=A(c.mediaRecommendation?.title??null);if(!n)continue;const t=n.trim().toLowerCase();p.has(t)||(p.add(t),y.push(n))}const d=[],m=new Set;for(const c of y.slice(0,N)){const n=(await P(f,c))[0];n&&(m.has(n.id)||n.title.trim().toLowerCase()!==o&&(m.add(n.id),d.push(n)))}return h.set(i,d),d}catch{return[]}}export{O as m,j as s};
