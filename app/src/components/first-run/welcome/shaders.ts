// The water of Pier's welcome page, drawn on the graphics card. Everything that needs sharp edges
// (the word, the pier, the lamps, the boat) lies over it as text, SVG or a picture, so this can be
// drawn small and stretched. scripts/welcome-art.mjs bakes the still pictures from the same code.

/** Samples per pixel while the water moves. */
export const LIVE_SAMPLES = 4;

const NOISE = `
float h(vec2 p){p=fract(p*vec2(123.34,456.21));p+=dot(p,p+45.32);return fract(p.x*p.y);}
// Value noise with its slope: x is the height, yz how steep it is.
vec3 nd(vec2 p){vec2 i=floor(p),f=fract(p),u=f*f*f*(f*(f*6.-15.)+10.),d=30.*f*f*(f*(f-2.)+1.);
 float a=h(i),b=h(i+vec2(1,0)),c=h(i+vec2(0,1)),e=h(i+1.),k=a-b-c+e;
 return vec3(a+(b-a)*u.x+(c-a)*u.y+k*u.x*u.y,d*vec2(b-a+k*u.y,c-a+k*u.x));}
float n(vec2 p){vec2 i=floor(p),f=fract(p);f=f*f*f*(f*(f*6.-15.)+10.);
 return mix(mix(h(i),h(i+vec2(1,0)),f.x),mix(h(i+vec2(0,1)),h(i+1.),f.x),f.y);}
`;

export const VERTEX = `#version 300 es
void main(){vec2 p=vec2(gl_VertexID&1,gl_VertexID>>1)*4.-1.;gl_Position=vec4(p,0,1);}`;

/**
 * Night: sky, far hills and water, with the word's light in the air and on the water. The pier's
 * plane is 40 units away; `night-layout.ts` turns the same units into pixels for what lies on top.
 */
export const nightShader = (samples: number) => `#version 300 es
precision highp float;out vec4 O;
uniform vec2 R;      // size in pixels
uniform float T;     // seconds
uniform float K;     // how far the word is lit
uniform float HY;    // height of the horizon over the middle
uniform float N;     // first sample, so several passes add up to a finer picture
uniform vec4 B;      // start of the pier, middle and size of the word's picture
uniform float WX;    // from the start of the pier to the end of the word
uniform float PIER;  // 0 leaves out what stands on the pier
uniform sampler2D X; // the word
uniform sampler2D Y; // its light: near in red, wide in green
${NOISE}
const float D=40.,EYE=1.35,DECK=1.62,FL=1.7;
const vec3 LIT=vec3(1.,.80,.55);
vec3 sky(vec3 d){float y=max(d.y,0.);
 vec3 c=mix(vec3(.030,.078,.150),vec3(.0055,.0215,.0600),smoothstep(0.,.20,y));c=mix(c,vec3(.0010,.0034,.0120),smoothstep(.10,.50,y));
 c=mix(c,vec3(.42,.125,.070),.62*exp(-y*15.)*(.30+.70*smoothstep(.25,-.75,d.x)));c+=vec3(.05,.012,.040)*exp(-y*7.)*smoothstep(.5,-.8,d.x);
 if(d.y<.045){float a=.016+.017*n(vec2(d.x*3.1+9.,2.))+.004*n(vec2(d.x*17.,5.)),b=.004+.017*n(vec2(d.x*4.7+2.,7.));
 c=mix(c,vec3(.022,.030,.066),(1.-smoothstep(a-.0008,a+.0008,d.y))*.8);c=mix(c,vec3(.0055,.0115,.0260),(1.-smoothstep(b-.0008,b+.0008,d.y))*.9);}
 return c;}
vec2 spot(vec2 p){return (p-vec2(0.,B.y))/B.zw+.5;}
float fade(vec2 t){vec2 e=smoothstep(vec2(0),vec2(.12),t)*smoothstep(vec2(0),vec2(.12),1.-t);return e.x*e.y;}
vec3 glow(vec2 p){vec2 t=spot(p),x=textureLod(Y,t,0.).rg*fade(t);return LIT*(x.x*.055+x.y*.20)*K*smoothstep(0.,2.2,p.y);}
// What stands on the pier, as the water mirrors it. a = covers what is behind.
vec4 pier(vec2 p){float x=p.x,e0=B.x,a=0.;vec3 c=glow(p);
 vec2 t=spot(p);float w=(t.x>0.&&t.x<1.&&t.y>0.&&t.y<1.)?textureLod(X,t,.6).r:0.;
 c=mix(c,vec3(1.,.90,.73)*1.06*K,w*step(.001,K)*min(1.,K*1.2));a=w*min(1.,K*1.6);
 if(x>e0&&PIER>0.){float px=x-e0-.35,at=floor(px/2.6+.5),y=p.y-DECK;
  float dk=smoothstep(0.,.03,.10-abs(y+.10));
  float post=smoothstep(.02,0.,abs(px-2.6*at-(h(vec2(at,3.))-.5)*(.30+.10*y))-.062-.025*h(vec2(at,8.)))*step(p.y,DECK);
  float beam=smoothstep(.02,0.,abs(y+.42)-.03),m=max(max(dk,post),beam);
  c=mix(c,vec3(.0040,.0066,.0080),m);a=max(a,m);
  float lx=x-e0-WX-3.2,li=floor(lx/5.4+.5),dx=lx-5.4*li;
  if(li>=0.&&li<9.){float on=smoothstep(0.,.5,T*1.6-(8.-li)*.09);
   float pole=smoothstep(.02,0.,abs(dx)-.028)*step(DECK,p.y)*step(p.y,DECK+1.75);c=mix(c,vec3(.006,.009,.011),pole);a=max(a,pole);
   float r=length(vec2(dx,y-1.78));c+=vec3(1.,.70,.40)*on*(smoothstep(.115,.07,r)*1.3+.010/(r*r+.03)*exp(-r*.9)*smoothstep(0.,1.6,p.y));}}
 return vec4(c,a);}
// How the water leans. Waves too small to see from here come back as roughness instead.
vec2 slope(vec2 p,float fp,out float miss){vec2 s=vec2(0);miss=0.;float f=.22,a=.034;
 for(int i=0;i<7;i++){float k=smoothstep(.75,.2,fp*f);
  if(k>0.){vec2 q=p*f*vec2(.62,1.15)+vec2(T*.10*(1.+float(i)*.35),T*.22*(1.+float(i)*.2))+float(i)*17.3;
   q=mat2(.94,.34,-.34,.94)*q;if(i%2==1)q=mat2(.8,-.6,.6,.8)*q;s+=k*a*nd(q).yz;}
  miss+=(1.-k)*a*a*.9;f*=1.93;a*=.90;}
 return s;}
void main(){vec3 acc=vec3(0);
 for(int i=0;i<${samples};i++){float k=float(i)+N;
  vec2 j=vec2(h(gl_FragCoord.xy*.0137+k*1.71),h(gl_FragCoord.yx*.0191+k*2.37+3.)),j2=vec2(h(j*91.7+.3),h(j.yx*73.1+.7));
  vec2 uv=(gl_FragCoord.xy+j-.5-.5*R)/R.y;vec3 rd=normalize(vec3(uv.x,uv.y-HY,FL)),ro=vec3(0,EYE,0),c;
  vec2 hp=(ro+rd*(D/rd.z)).xy;
  if(rd.y>=0.)c=sky(rd);
  else{vec3 w=ro-rd*EYE/rd.y;float d=length(w-ro),ms;vec2 s=slope(w.xz,min(d*d/(R.y*FL*EYE)*.55+.001,8.),ms);
   s+=sqrt(-2.*log(max(j2.x,1e-4))*ms)*vec2(cos(6.283*j2.y),sin(6.283*j2.y));s*=mix(1.,.45,smoothstep(20.,200.,d));
   vec3 M=normalize(vec3(-s.x,1.,-s.y)),r=reflect(rd,M);r.y=abs(r.y)+.0005;
   float fr=.02+.98*pow(1.-max(dot(-rd,M),0.),5.);vec3 q=sky(normalize(r));
   if(w.z<D){vec3 e=w+r*(D-w.z)/max(r.z,.01);vec4 E=pier(e.xy);float keep=smoothstep(.20,.40,gl_FragCoord.y/R.y);q=q*(1.-E.a*keep)+E.rgb*mix(.05,1.5,keep);}
   c=q*fr*1.05+vec3(.0006,.0030,.0078);c=mix(c,vec3(.045,.045,.085),smoothstep(60.,900.,d)*.5);}
  if(hp.y>0.)c+=glow(hp);
  acc+=min(c,vec3(1.15));}
 acc/=${samples}.;acc=acc/(1.+max(acc-.75,0.)*.35);
 acc=pow(acc,vec3(1./2.2));acc+=(h(gl_FragCoord.xy*.731+.17+N)-.5)*.013;O=vec4(acc,1);}`;

const DAY = `
float fbm(vec2 p){float a=.5,s=0.;for(int i=0;i<6;i++){s+=a*n(p);p=mat2(1.6,1.2,-1.2,1.6)*p;a*=.5;}return s;}
const float HW=1.75;
mat2 rot(float a){return mat2(cos(a),sin(a),-sin(a),cos(a));}
float hull(vec2 p){p.y=-p.y;float y=clamp((p.y+2.1)/4.5,0.,1.),w=mix(.60,.84,smoothstep(0.,.35,y))*sqrt(max(0.,1.-pow(max(y-.38,0.)/.62,2.1)));return max(abs(p.x)-w,max(-2.1-p.y,p.y-2.4));}
float deck(vec2 p){return max(abs(p.x)-HW,-5.6-p.y);}
float cap(vec2 p,vec2 s,float l){float y=p.y+4.9,m=1e3;for(int k=0;k<2;k++)for(int j=0;j<5;j++){vec2 q=vec2(p.x-(k==0?-1.:1.)*(HW+.02),y-3.3*float(j));m=min(m,length(q-s*clamp(dot(q,s),0.,l))-.15);}return m;}
// The boat rides up and down on its rope; day-scene.tsx moves its picture by the same amount.
vec2 bp(vec2 p,float t){return rot(-.13)*(p-vec2(-3.45,.35+.03*sin(t*.7)));}
// 17 units high at every size, and held at the right-hand edge.
vec2 place(vec2 f){vec2 u=(f-.5*R)/R.y*17.;u.x-=(R.x/R.y-1.6)*17.*.5;return rot(.17)*(u-vec2(6.9,1.2));}
vec3 tone(vec3 A){return pow(A/(A+.55)*1.45,vec3(1./2.2));}
`;

/** Day: the water from above, with the shadows of the pier and the boat. */
export const dayShader = (samples: number) => `#version 300 es
precision highp float;out vec4 O;
uniform vec2 R;uniform float T,N;
uniform float V; // 1 darkens the corner the text stands in
${NOISE}${DAY}
vec3 water(vec2 p){
 vec2 q=p+vec2(fbm(p*.35+T*.03),fbm(p*.35+9.-T*.02))*1.4;float d=fbm(q*.16+3.);
 vec3 c=mix(vec3(.003,.030,.044),vec3(.008,.082,.094),smoothstep(.25,.75,d));
 vec2 s=vec2(0);float f=1.5,a=.9;for(int i=0;i<5;i++){vec2 r=rot(.5*float(i)+.3)*p*f*vec2(1.,.55)+T*vec2(.25,.12)*(1.+float(i)*.3)+float(i)*7.;s+=a*nd(r).yz;f*=1.85;a*=.74;}
 float l=dot(s,normalize(vec2(-.8,.55)));c*=max(.35,1.+.30*l);c+=vec3(.9,.86,.70)*pow(max(l*.36,0.),7.)*.9*smoothstep(.35,.7,n(p*9.+T));
 return c;}
void main(){vec3 A=vec3(0);vec2 sun=normalize(vec2(1.,-.50));
 for(int i=0;i<${samples};i++){float k=float(i)+N;vec2 j=vec2(h(gl_FragCoord.xy*.013+k*1.7),h(gl_FragCoord.yx*.019+k*2.3)),p=place(gl_FragCoord.xy+j);
 if(deck(p)<-.12)continue; // under the pier, never seen
 vec3 c=water(p);
 vec2 wob=vec2(n(p*2.2+T*.3)-.5,n(p*2.2+8.-T*.2)-.5)*.16;
 float sh=max(smoothstep(.10,-.10,deck(p-sun*2.3+wob)),smoothstep(.1,-.1,hull(bp(p-sun*.55+wob,T))));
 sh=max(sh,smoothstep(.07,-.07,cap(p-sun*2.3+wob,sun,1.35)));c*=1.-.66*sh;
 c+=vec3(.30,.42,.40)*smoothstep(.07,0.,abs(hull(bp(p,T)))-.05*n(p*7.+T))*.22;
 A+=c;}A/=${samples}.;
 vec2 v=gl_FragCoord.xy/R;A*=1.-V*.42*smoothstep(.62,0.,v.x)*smoothstep(1.,.2,v.y);
 O=vec4(tone(A)+(h(gl_FragCoord.xy*.73+N)-.5)*.014,1);}`;

/** Only for the baked pictures: the pier (BOAT 0) or the boat with its rope (BOAT 1) on nothing. */
export const pierShader = (samples: number) => `#version 300 es
precision highp float;out vec4 O;
uniform vec2 R,AT;uniform float N,BOAT;
${NOISE}${DAY}
float posts(vec2 p){float y=p.y+4.9,i=max(0.,floor(y/3.3+.5));return length(vec2(abs(p.x)-HW-.02,y-3.3*i))-.17;}
void main(){vec4 A=vec4(0);vec2 sun=normalize(vec2(1.,-.50));
 for(int i=0;i<${samples};i++){float k=float(i)+N;vec2 f=gl_FragCoord.xy+AT,j=vec2(h(f*.013+k*1.7),h(f.yx*.019+k*2.3)),p=place(f+j);
 vec3 c=vec3(0);float al=0.;
 vec2 a=vec2(-HW,1.7),b=vec2(-3.05,2.45),pa=p-a,ba=b-a;float hh=clamp(dot(pa,ba)/dot(ba,ba),0.,1.),rp=length(pa-ba*hh-normalize(vec2(ba.y,-ba.x))*(-.6*hh*(1.-hh)));
 vec2 q=bp(p,0.);float H=hull(q);
 if(BOAT>0.){if(H<0.){float in_=-H;vec3 w=vec3(.62,.60,.55)*(.92+.1*n(q*vec2(30.,3.)));
  if(in_>.09){float ribs=smoothstep(.45,.5,abs(fract(q.y*2.6)-.5));w=vec3(.215,.125,.066)*(.75+.35*n(q*vec2(26.,2.)))*(1.-.35*ribs);
   w*=.72+.5*smoothstep(-.6,.6,q.x);w*=1.-.55*smoothstep(.34,.09,in_)*step(q.x,.1);w*=1.-.45*smoothstep(.012,.0,abs(fract(q.x*5.5)-.5)/5.5);
   for(int k=0;k<3;k++){float yy=1.25-float(k)*1.35,th=abs(q.y-yy)-.15;if(th<0.)w=vec3(.50,.335,.20)*(.85+.25*n(vec2(q.y*40.,q.x*3.)));else if(q.y<yy)w*=1.-.45*smoothstep(.22,0.,th);}
   for(int k=0;k<2;k++){vec2 o=rot(k==0?.05:-.06)*(q-vec2(k==0?-.20:.22,-.1));float oar=max(abs(o.x)-(o.y<-.95?.075:.026),abs(o.y)-1.45);if(oar<0.)w=vec3(.74,.60,.42);else if(max(abs(o.x-.07)-.03,abs(o.y)-1.45)<0.)w*=.6;}
  }c=w;al=1.;}
 float ro=smoothstep(.045,.025,rp);c=mix(c,vec3(.70,.62,.48),ro);al=max(al,ro);if(al>0.&&H>=0.)c=vec3(.70,.62,.48);}else{
 if(deck(p)<0.){float pw=.205,id=floor(p.y/pw),fy=fract(p.y/pw),v=h(vec2(id,3.));
  float g=fbm(vec2(p.x*1.6+v*50.,p.y*26.));vec3 w=mix(vec3(.30,.245,.19),vec3(.47,.40,.325),v)*(.72+.5*g);w=mix(w,vec3(.38,.36,.33)*(.8+.4*g),.45*h(vec2(id,9.)));
  float gap=smoothstep(.07,.02,min(fy,1.-fy));w*=1.-.80*gap;w*=1.+.18*smoothstep(.8,.95,fy)*(1.-gap);
  float nl=min(length(vec2(abs(p.x)-HW+.20,(fy-.5)*pw)),length(vec2(p.x,(fy-.5)*pw)));w*=1.-.6*smoothstep(.022,.010,nl);
  float ed=abs(p.x)-HW+.13;if(ed>0.)w=vec3(.36,.30,.235)*(.8+.4*fbm(vec2(p.x*20.,p.y*1.4)));w*=1.-.5*smoothstep(.03,0.,abs(ed));
  w*=1.-.62*smoothstep(.03,-.03,cap(p,sun,1.35));c=w*vec3(1.16,1.06,.92);al=1.;}
 float P=posts(p);if(P<0.){c=vec3(.40,.335,.26)*(.75+.35*sin((P+.17)*150.)*.35+.25*n(p*9.));c*=.8+.5*smoothstep(-.17,0.,P)*step(0.,-1.);al=1.;}}
 A+=vec4(c*al,al);}
 O=A.a>0.?vec4(tone(A.rgb/A.a)*A.a/${samples}.,A.a/${samples}.):vec4(0);}`;
