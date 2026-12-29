import{k as v,i as w}from"./context-EqFKcJeb.js";import"./main-DivwDQi9.js";import"./send-q5FAu6Jk.js";import"./cleared-blbgXjp_.js";import"./storage-recovery-ChzX9Z7A.js";const S=`query ($id: Int) {
  Media(id: $id, type: ANIME) {
    relations {
      edges {
        relationType(version: 2)
        node {
          id
          format
          episodes
          status
          averageScore
          seasonYear
          title { english romaji userPreferred }
          coverImage { large }
          bannerImage
          description(asHtml: false)
          startDate { year month day }
          isAdult
        }
      }
    }
  }
}`,T=new Set(["SEQUEL","PREQUEL","PARENT","SIDE_STORY"]),A=6,D=40,u=new Map,g=new Map,f=new Map,h=6e4;async function y(e){const n=u.get(e);if(n&&Date.now()-n.at<30*6e4)return n.edges;const i=g.get(e);if(i)return i;const c=f.get(e);if(c!=null&&Date.now()-c<h)return[];const r=(async()=>{try{const s=(await w(S,{id:e},void 0,!0))?.Media?.relations?.edges??[];for(u.delete(e),u.set(e,{at:Date.now(),edges:s});u.size>250;)u.delete(u.keys().next().value);return f.delete(e),s}catch{for(f.set(e,Date.now());f.size>250;)f.delete(f.keys().next().value);return[]}finally{g.delete(e)}})();return g.set(e,r),r}function R(e){const n=f.get(e);return n!=null&&Date.now()-n<h}function M(e){if(!e?.year)return;const n=String(e.month??1).padStart(2,"0"),i=String(e.day??1).padStart(2,"0");return`${e.year}-${n}-${i}`}function E(e){return{id:e.id,name:(e.title.english??e.title.romaji??e.title.userPreferred??"").trim(),type:e.format==="MOVIE"?"movie":"series",format:e.format??void 0,poster:e.coverImage?.large??void 0,banner:e.bannerImage??void 0,description:(e.description??"").replace(/<[^>]+>/g,"").trim()||void 0,episodes:e.episodes??void 0,year:e.seasonYear??e.startDate?.year??void 0,startDate:M(e.startDate),rating:typeof e.averageScore=="number"&&e.averageScore>0?(e.averageScore/10).toFixed(1):void 0,upcoming:e.status==="NOT_YET_RELEASED",...e.isAdult?{adult:!0}:null}}async function U(e){const n=await v(e).catch(()=>null);if(!n)return[];const i=new Map,c=new Set([n]);let r=[n],a=0;for(;r.length>0&&a<A&&i.size<D;){const s=await Promise.all(r.map(p=>y(p))),o=[];for(const p of s)for(const d of p){if(!d.relationType||!T.has(d.relationType))continue;const t=d.node;if(!t||t.id==null||c.has(t.id))continue;c.add(t.id);const m=E(t);m.name&&i.set(t.id,m),o.push(t.id)}r=o,a++}return[...i.values()]}const q=e=>u.get(e)?.edges??null,L=20;async function x(e,n){const i=[],c=new Map;let r=[{id:e,dir:0}];for(c.set(e,0);r.length>0&&i.length<L;){const a=await Promise.all(r.map(o=>y(o.id)));if(n?.strict){for(let o=0;o<r.length;o++)if(a[o].length===0&&R(r[o].id))throw new Error("anime relations unavailable")}const s=[];for(let o=0;o<r.length;o++){const p=r[o].dir;for(const d of a[o]){if(d.relationType!=="PREQUEL"&&d.relationType!=="SEQUEL")continue;const t=d.node;if(!t||t.id==null||t.format==="MOVIE"||c.has(t.id))continue;const m=p+(d.relationType==="SEQUEL"?1:-1);c.set(t.id,m);const l=E(t);l.name&&(i.push({id:l.id,name:l.name,year:l.year,format:l.format,poster:l.poster,kind:m<0?"prequel":"sequel",upcoming:l.upcoming}),s.push({id:t.id,dir:m}))}}r=s}return i.sort((a,s)=>a.kind!==s.kind?a.kind==="prequel"?-1:1:a.kind==="prequel"?(s.year??0)-(a.year??0):(a.year??0)-(s.year??0)),i}export{U as anilistFranchise,x as animeRelations,R as animeRelationsUnavailable,q as knownRelations};
