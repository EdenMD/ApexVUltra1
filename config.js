// config.atom-storage.js
// "Can One Atom Store Your Data?" - APEX Video Engine config (portrait, word-synced, 14 scenes).
// 3D scenes use a CPU-only canvas engine (no WebGL). Real photos are fetched at render time with the same
// SerpAPI/Unsplash/Pexels/Pixabay chain as config_humanoid-soldiers.js (set SERPAPI_API_KEY etc.).
// If an image cannot be fetched its photo card is simply skipped. REVIEW fetched images for accuracy and licence.
const https  = require('https');
const http   = require('http');

// ── API keys ─────────────────────────────────────────────────────────────
const SERPAPI_KEY  = process.env.SERPAPI_API_KEY     || null;
const UNSPLASH_KEY = process.env.UNSPLASH_ACCESS_KEY || null;
const PEXELS_KEY   = process.env.PEXELS_API_KEY      || null;
const PIXABAY_KEY  = process.env.PIXABAY_API_KEY     || null;

const serpApiResultsCache = new Map();

function getSourceChain(preferred) {
    const chain = [];
    if (preferred) chain.push(preferred);
    if (!chain.includes('serpapi')  && SERPAPI_KEY)  chain.push('serpapi');
    if (!chain.includes('unsplash') && UNSPLASH_KEY) chain.push('unsplash');
    if (!chain.includes('pexels')   && PEXELS_KEY)   chain.push('pexels');
    if (!chain.includes('pixabay')  && PIXABAY_KEY)  chain.push('pixabay');
    return chain;
}

function fetchJSON(url, headers = {}) {
    return new Promise((resolve, reject) => {
        const lib  = url.startsWith('https') ? https : http;
        const opts = { headers: { 'User-Agent': 'APEX-Engine/2.0', ...headers }, timeout: 10000 };
        lib.get(url, opts, res => {
            if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
                res.resume();
                return fetchJSON(new URL(res.headers.location, url).toString(), headers).then(resolve).catch(reject);
            }
            if (res.statusCode !== 200) { res.resume(); return reject(new Error(`HTTP ${res.statusCode}`)); }
            let data = '';
            res.on('data', c => data += c);
            res.on('end', () => { try { resolve(JSON.parse(data)); } catch (e) { reject(new Error('JSON parse error')); } });
        }).on('error', reject).on('timeout', () => reject(new Error('Timeout')));
    });
}

function downloadToBase64(fileUrl, headers = {}) {
    return new Promise((resolve, reject) => {
        const opts = { headers: { 'User-Agent': 'APEX-Engine/2.0', ...headers }, timeout: 30000 };
        const makeReq = (url) => {
            const proto = url.startsWith('https') ? https : http;
            proto.get(url, opts, res => {
                if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
                    res.resume();
                    return makeReq(new URL(res.headers.location, url).toString());
                }
                if (res.statusCode !== 200) { res.resume(); return reject(new Error(`HTTP ${res.statusCode}`)); }
                const ct = res.headers['content-type'] || '';
                if (ct.includes('text/html')) { res.resume(); return reject(new Error('Server returned HTML instead of image')); }
                const chunks = [];
                res.on('data', c => chunks.push(c));
                res.on('end', () => {
                    const buf = Buffer.concat(chunks);
                    if (buf.length < 1024) return reject(new Error(`File too small (${buf.length}B)`));
                    resolve({ base64: buf.toString('base64'), contentType: ct.split(';')[0] || 'image/jpeg' });
                });
            }).on('error', reject).on('timeout', () => reject(new Error('Download timeout')));
        };
        makeReq(fileUrl);
    });
}

async function searchSerpApi(query, orientation, imageIndex = 0) {
    if (!SERPAPI_KEY) throw new Error('SERPAPI_API_KEY not set');
    const cacheKey = `${query.toLowerCase().trim()}::${orientation}`;
    let results = serpApiResultsCache.get(cacheKey);
    if (!results) {
        const url = `https://serpapi.com/search.json?engine=google_images&q=${encodeURIComponent(query)}&ijn=0&num=100&safe=active&api_key=${SERPAPI_KEY}`;
        const data = await fetchJSON(url, { Authorization: `Bearer ${SERPAPI_KEY}` });
        const all = data?.images_results || [];
        if (!all.length) throw new Error('No image results from SerpAPI');
        const usable = all.filter(r => r.original && !r.original.startsWith('x-raw-image'));
        results = usable.length ? usable : all;
        serpApiResultsCache.set(cacheKey, results);
        console.log(`[AtomStorage] SerpAPI cached: ${results.length} result(s) for "${query}"`);
    }
    const pick = results[imageIndex % results.length] || results[0];
    if (!pick?.original) throw new Error('No usable image URL');
    return pick.original;
}

async function searchUnsplash(query, orientation) {
    if (!UNSPLASH_KEY) throw new Error('No UNSPLASH_ACCESS_KEY');
    const data = await fetchJSON(`https://api.unsplash.com/photos/random?query=${encodeURIComponent(query)}&orientation=${orientation}&content_filter=high&client_id=${UNSPLASH_KEY}`);
    return data?.urls?.regular || data?.urls?.full || null;
}

async function searchPexels(query, orientation) {
    if (!PEXELS_KEY) throw new Error('No PEXELS_API_KEY');
    const orMap = { portrait: 'portrait', landscape: 'landscape', squarish: 'square' };
    const data = await fetchJSON(
        `https://api.pexels.com/v1/search?query=${encodeURIComponent(query)}&orientation=${orMap[orientation] || 'portrait'}&per_page=5&page=1`,
        { Authorization: PEXELS_KEY });
    const photos = data?.photos;
    if (!photos?.length) return null;
    const p = photos[Math.floor(Math.random() * photos.length)];
    return p?.src?.large2x || p?.src?.large || null;
}

async function searchPixabay(query, orientation) {
    if (!PIXABAY_KEY) throw new Error('No PIXABAY_API_KEY');
    const orMap = { portrait: 'vertical', landscape: 'horizontal', squarish: 'square' };
    const data = await fetchJSON(
        `https://pixabay.com/api/?key=${PIXABAY_KEY}&q=${encodeURIComponent(query)}&image_type=photo&orientation=${orMap[orientation] || 'vertical'}&safesearch=true&per_page=5&min_width=1080`);
    const hits = data?.hits;
    if (!hits?.length) return null;
    const h = hits[Math.floor(Math.random() * hits.length)];
    return h?.largeImageURL || h?.webformatURL || null;
}

async function getPicsum(orientation) {
    const w = orientation === 'landscape' ? 1920 : 1080;
    const h = orientation === 'landscape' ? 1080 : 1920;
    return `https://picsum.photos/seed/${Math.floor(Math.random() * 1000)}/${w}/${h}`;
}

async function searchSource(source, query, orientation, imageIndex) {
    switch (source) {
        case 'serpapi':  return searchSerpApi(query, orientation, imageIndex);
        case 'unsplash': return searchUnsplash(query, orientation);
        case 'pexels':   return searchPexels(query, orientation);
        case 'pixabay':  return searchPixabay(query, orientation);
        case 'picsum':   return getPicsum(orientation);
        default:         return null;
    }
}

// Walks forward through the cached SerpAPI result list when a link is dead.
async function trySerpApiWithFallback(query, orientation, startIndex) {
    const firstUrl = await searchSerpApi(query, orientation, startIndex);
    const results  = serpApiResultsCache.get(`${query.toLowerCase().trim()}::${orientation}`) || [];
    const total    = results.length || 1;
    let lastErr = null;
    for (let attempt = 0; attempt < total; attempt++) {
        const idx = (startIndex + attempt) % total;
        const candidateUrl = attempt === 0 ? firstUrl : results[idx]?.original;
        if (!candidateUrl) continue;
        try {
            if (attempt > 0) console.log(`[AtomStorage]  ↻ serpapi retry [#${idx}] for "${query}"`);
            const { base64, contentType } = await downloadToBase64(candidateUrl);
            return `data:${contentType};base64,${base64}`;
        } catch (e) {
            lastErr = e;
            console.warn(`[AtomStorage]  ⚠ serpapi [#${idx}] failed: ${e.message?.slice(0, 60)}`);
        }
    }
    throw lastErr || new Error('No working result in cached set');
}

async function fetchImageRobust(query, opts = {}) {
    const orientation = opts.orientation || 'portrait';
    const imageIndex  = opts.imageIndex || 0;
    for (const source of getSourceChain(opts.source || null)) {
        try {
            if (source === 'serpapi') {
                const uri = await trySerpApiWithFallback(query, orientation, imageIndex);
                console.log(`[AtomStorage] ✓ "${query}" #${imageIndex} via serpapi`);
                return uri;
            }
            const imageUrl = await searchSource(source, query, orientation, imageIndex);
            if (!imageUrl) continue;
            const { base64, contentType } = await downloadToBase64(imageUrl);
            console.log(`[AtomStorage] ✓ "${query}" via ${source}`);
            return `data:${contentType};base64,${base64}`;
        } catch (e) {
            console.warn(`[AtomStorage]  ⚠ ${source} failed for "${query}": ${e.message?.slice(0, 60)}`);
        }
    }
    console.warn(`[AtomStorage]  ✗ ALL sources failed for "${query}"`);
    return null;
}

// -- narration --
const TTS = {
  "hook": "Your phone remembers thousands of photos, songs and messages, using tiny pools of electrons. But atoms themselves can be positive, negative or neutral. Three states. So here's the question: could one single atom store a piece of your data? First, how does your phone do it today?",
  "flash": "Inside your phone, memory is built from flash cells. Each cell is a tiny transistor with a floating gate, an island of material wrapped in insulation. A high voltage pushes electrons through the insulation, and they get trapped on the island. Charged counts as one. Empty counts as zero. To read it, the chip checks how easily current flows.",
  "levels": "To store more, makers measure the charge in levels. Eight levels give three bits per cell. Sixteen levels give four. Then they stack cells into towers more than three hundred layers tall. The densest chip announced so far packs about thirty-seven gigabits into every square millimeter.",
  "flaws": "But flash has flaws. Every rewrite drives electrons through the insulation and slowly damages it, so a cell survives only about a thousand to a few thousand rewrites. Charge leaks away over the years, faster when it's hot. And cells are now so small they hold only a few hundred electrons, so losing a few can flip the data.",
  "scale": "Now zoom in. A single flash cell, even today, holds millions of atoms, and the stored charge is spread across all of them. One atom takes up millions of times less space than the cell it would replace.",
  "atom": "So what is an atom? A nucleus of positive protons and neutral neutrons, wrapped in negative electrons. When the counts match, the atom is neutral. Lose an electron and it turns positive. Gain one and it turns negative. Plus, neutral, minus: three states from one atom.",
  "trit": "Three states make a trit. One trit carries about one-point-six bits, not three. Eight bits give two hundred fifty-six combinations. Eight trits give six thousand, five hundred sixty-one. So trinary packs more into each site, if you can tell the three states apart.",
  "silicon": "Real physicists have seen this. On a silicon surface covered in hydrogen, a microscope tip can pluck off one hydrogen atom, leaving a dangling bond. That bond can hold zero, one or two electrons, so it can be positive, neutral or negative. Researchers have measured those three charge states, in cold labs.",
  "tip": "To write, you bring a needle-sharp tip within a nanometer of the atom and apply a voltage. An electron can tunnel across the gap, so you add one or take one away. To read, you sense the tiny current or force, which changes with the atom's charge.",
  "delft": "In 2016, a Delft team built a one-kilobyte memory from chlorine atoms on copper. Each bit is one chlorine atom sliding between two spots. That packed about five hundred terabits into a square inch. But it only worked at minus one-ninety-six degrees Celsius, and reading or writing took minutes.",
  "math": "Let's do the math. If every atom on a silicon surface held one trit, a single square millimeter would hold about ten terabits. That is hundreds of times more than the best flash today. And a one-centimeter cube, if every atom counted, would hold about ten zettabytes, roughly a tenth of what the world creates in a year. That's the theoretical ceiling, not a product.",
  "why": "So why isn't your phone atomic yet? Heat shakes atoms and scrambles the charge, so these memories need extreme cold. Writing is slow, because one tip moves atom by atom. Neighboring charges push on each other, so atoms can't be packed too close. And you can only reach atoms on the surface.",
  "alt": "Other ideas are closer. DNA can hold about two hundred fifteen petabytes in a gram. Glass discs written with lasers can store hundreds of terabytes and last for billions of years. Single atom magnets store a bit in an atom's spin, but only at very low temperatures.",
  "end": "So, can one atom store data? Yes, in a lab. Silicon dangling bonds really do have three charge states. But I couldn't find a large memory that uses them as trits, and everything atomic today needs extreme cold and a microscope. Your phone's flash will stay for a while. Atomic storage is the dream beyond it. Subscribe for more."
};

// -- engine (canvas 3D) + helpers --
const ENGINE3D = `var W=1080,H=1920,cvs=document.getElementById('c'),ctx=cvs.getContext('2d');
var V={add:function(a,b){return[a[0]+b[0],a[1]+b[1],a[2]+b[2]]},sub:function(a,b){return[a[0]-b[0],a[1]-b[1],a[2]-b[2]]},mul:function(a,s){return[a[0]*s,a[1]*s,a[2]*s]},dot:function(a,b){return a[0]*b[0]+a[1]*b[1]+a[2]*b[2]},cross:function(a,b){return[a[1]*b[2]-a[2]*b[1],a[2]*b[0]-a[0]*b[2],a[0]*b[1]-a[1]*b[0]]},len:function(a){return Math.hypot(a[0],a[1],a[2])},norm:function(a){var l=Math.hypot(a[0],a[1],a[2])||1;return[a[0]/l,a[1]/l,a[2]/l]},lerp:function(a,b,t){return[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t,a[2]+(b[2]-a[2])*t]}};
function rng(s){var a=s>>>0;return function(){a|=0;a=a+0x6D2B79F5|0;var t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}}
function clamp(x,a,b){return Math.max(a,Math.min(b,x))}
function sm(x){x=clamp(x,0,1);return x*x*(3-2*x)}
function lerp(a,b,t){return a+(b-a)*t}
function rgba(c,a){return 'rgba('+Math.round(clamp(c[0],0,255))+','+Math.round(clamp(c[1],0,255))+','+Math.round(clamp(c[2],0,255))+','+(a==null?1:clamp(a,0,1))+')'}
function mixc(a,b,t){return[a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t,a[2]+(b[2]-a[2])*t]}
var cam=null;
var STAR_R=800;
function setCam(pos,target,focal,cx,cy,up){var f=V.norm(V.sub(target,pos)),r=V.norm(V.cross(f,up||[0,1,0])),u=V.cross(r,f);cam={pos:pos,f:f,r:r,u:u,focal:focal,cx:cx,cy:cy}}
function proj(p){var d=V.sub(p,cam.pos),z=V.dot(d,cam.f);if(z<0.05)return null;return{x:cam.cx+cam.focal*V.dot(d,cam.r)/z,y:cam.cy-cam.focal*V.dot(d,cam.u)/z,z:z}}
// ---- geometry ----
function basis(a){var t=Math.abs(a[1])<0.9?[0,1,0]:[1,0,0];var e1=V.norm(V.cross(a,t));return[e1,V.cross(a,e1)]}
function boxF(c,s){var x=s[0]/2,y=s[1]/2,z=s[2]/2;function P(a,b,e){return[c[0]+a*x,c[1]+b*y,c[2]+e*z]}return[
 {v:[P(-1,-1,1),P(1,-1,1),P(1,1,1),P(-1,1,1)],n:[0,0,1]},{v:[P(1,-1,-1),P(-1,-1,-1),P(-1,1,-1),P(1,1,-1)],n:[0,0,-1]},{v:[P(1,-1,1),P(1,-1,-1),P(1,1,-1),P(1,1,1)],n:[1,0,0]},
 {v:[P(-1,-1,-1),P(-1,-1,1),P(-1,1,1),P(-1,1,-1)],n:[-1,0,0]},{v:[P(-1,1,1),P(1,1,1),P(1,1,-1),P(-1,1,-1)],n:[0,1,0]},{v:[P(-1,-1,-1),P(1,-1,-1),P(1,-1,1),P(-1,-1,1)],n:[0,-1,0]}]}
function planeF(c,hu,hv,nu,nv){var F=[],n=V.norm(V.cross(hu,hv));for(var i=0;i<nu;i++)for(var j=0;j<nv;j++){(function(i,j){function P(a,b){return V.add(c,V.add(V.mul(hu,-1+2*(i+a)/nu),V.mul(hv,-1+2*(j+b)/nv)))}F.push({v:[P(0,0),P(1,0),P(1,1),P(0,1)],n:n})})(i,j)}return F}
function cylF(p0,p1,r,seg){seg=seg||16;var a=V.norm(V.sub(p1,p0)),bs=basis(a),e1=bs[0],e2=bs[1];function R(k,p){var t=2*Math.PI*k/seg;return V.add(p,V.add(V.mul(e1,r*Math.cos(t)),V.mul(e2,r*Math.sin(t))))}var F=[];
 for(var k=0;k<seg;k++){var t=2*Math.PI*(k+.5)/seg;F.push({v:[R(k,p0),R(k+1,p0),R(k+1,p1),R(k,p1)],n:V.add(V.mul(e1,Math.cos(t)),V.mul(e2,Math.sin(t)))})}
 var c1=[],c0=[];for(var k=0;k<seg;k++){c1.push(R(k,p1));c0.push(R(seg-k,p0))}F.push({v:c1,n:a});F.push({v:c0,n:V.mul(a,-1)});return F}
function coneF(b,tip,r,seg){seg=seg||16;var a=V.norm(V.sub(tip,b)),bs=basis(a),e1=bs[0],e2=bs[1];function R(k){var t=2*Math.PI*k/seg;return V.add(b,V.add(V.mul(e1,r*Math.cos(t)),V.mul(e2,r*Math.sin(t))))}var F=[];
 for(var k=0;k<seg;k++){var t=2*Math.PI*(k+.5)/seg;F.push({v:[R(k),R(k+1),tip],n:V.norm(V.add(V.add(V.mul(e1,Math.cos(t)),V.mul(e2,Math.sin(t))),V.mul(a,0.4)))})}
 var c0=[];for(var k=0;k<seg;k++)c0.push(R(seg-k));F.push({v:c0,n:V.mul(a,-1)});return F}
// ---- draw list (painter) ----
var items=[];
function mesh(F,o){for(var i=0;i<F.length;i++){var fc=F[i],pts=[],ok=true,cz=0,cen=[0,0,0];
  for(var j=0;j<fc.v.length;j++){var q=proj(fc.v[j]);if(!q){ok=false;break}pts.push(q);cz+=q.z;cen=V.add(cen,fc.v[j])}
  if(!ok)continue;cen=V.mul(cen,1/fc.v.length);var n=fc.n,tc=V.norm(V.sub(cam.pos,cen));
  if(n&&V.dot(n,tc)<=0){if(o.dbl)n=V.mul(n,-1);else if(o.closed)continue}
  var col=o.base;
  if(!o.emissive){var L=V.norm(V.sub(o.light||[300,500,400],cen)),df=n?Math.max(0,V.dot(n,L)):0.6,amb=o.amb==null?0.1:o.amb,k=amb+(1-amb)*df*(o.int||1);col=[o.base[0]*k,o.base[1]*k,o.base[2]*k];
   if(o.spec&&n){var Hh=V.norm(V.add(L,tc)),s=Math.pow(Math.max(0,V.dot(n,Hh)),o.shin||50)*o.spec;col=[col[0]+255*s,col[1]+250*s,col[2]+235*s]}}
  var fill=rgba(col,o.alpha==null?1:o.alpha);
  items.push({k:'p',pts:pts,depth:cz/pts.length-(o.bias||0),fill:fill,stroke:o.edge||fill,sw:o.edgeW||0.8})}}
function line(a,b,col,w,o){o=o||{};var A=proj(a),B=proj(b);if(!A||!B)return;items.push({k:'l',A:A,B:B,depth:(A.z+B.z)/2-(o.bias||0),col:col,w:w,add:o.add})}
function disk(c3,r3,fn,bias){var q=proj(c3);if(!q)return;items.push({k:'d',x:q.x,y:q.y,r:cam.focal*r3/q.z,depth:q.z-(bias||0),fn:fn})}
function flush(){items.sort(function(a,b){return b.depth-a.depth});
 for(var i=0;i<items.length;i++){var it=items[i];
  if(it.k==='p'){ctx.beginPath();ctx.moveTo(it.pts[0].x,it.pts[0].y);for(var j=1;j<it.pts.length;j++)ctx.lineTo(it.pts[j].x,it.pts[j].y);ctx.closePath();ctx.fillStyle=it.fill;ctx.fill();ctx.strokeStyle=it.stroke;ctx.lineWidth=it.sw;ctx.lineJoin='round';ctx.stroke()}
  else if(it.k==='l'){ctx.save();if(it.add)ctx.globalCompositeOperation='lighter';ctx.strokeStyle=it.col;ctx.lineWidth=it.w;ctx.lineCap='round';ctx.beginPath();ctx.moveTo(it.A.x,it.A.y);ctx.lineTo(it.B.x,it.B.y);ctx.stroke();ctx.restore()}
  else{ctx.save();it.fn(ctx,it.x,it.y,it.r);ctx.restore()}}
 items.length=0}
// ---- stars, nebula, post ----
function mkStars(seed,n){var r=rng(seed),a=[];for(var i=0;i<n;i++){var x=r()*2-1,y=r()*2-1,z=r()*2-1,l=Math.hypot(x,y,z);if(l>1||l<.1){i--;continue}x/=l;y/=l;z/=l;var m=Math.pow(r(),3.2),tp=r(),col=tp<.15?[170,200,255]:tp<.6?[255,255,255]:tp<.85?[255,240,200]:[255,200,150];a.push({d:[x,y,z],b:.25+.75*m,c:col,s:.6+1.9*m,ph:r()*6.28})}return a}
function drawStars(st,t){if(!cam)return;for(var i=0;i<st.length;i++){var s=st[i],p=proj(V.add(cam.pos,V.mul(s.d,STAR_R)));if(!p||p.x<-5||p.x>W+5||p.y<-5||p.y>H+5)continue;var tw=0.82+0.18*Math.sin(t*1.7+s.ph);ctx.fillStyle=rgba(s.c,s.b*tw);ctx.beginPath();ctx.arc(p.x,p.y,s.s,0,6.283);ctx.fill();if(s.s>2.1){ctx.fillStyle=rgba(s.c,s.b*0.18);ctx.beginPath();ctx.arc(p.x,p.y,s.s*3.2,0,6.283);ctx.fill()}}}
function nebula(seed,t,amt){var r=rng(seed);ctx.save();ctx.globalCompositeOperation='lighter';for(var i=0;i<5;i++){var x=r()*W,y=r()*H,rad=300+r()*500,hue=r()<.5?[40,60,140]:[90,40,120],g=ctx.createRadialGradient(x,y,0,x,y,rad);g.addColorStop(0,rgba(hue,.10*(amt==null?1:amt)));g.addColorStop(1,rgba(hue,0));ctx.fillStyle=g;ctx.fillRect(0,0,W,H)}ctx.restore()}
var grainC=null;
function grainInit(){grainC=document.createElement('canvas');grainC.width=grainC.height=256;var g=grainC.getContext('2d'),im=g.createImageData(256,256),r=rng(99);for(var i=0;i<im.data.length;i+=4){var v=r()*255;im.data[i]=im.data[i+1]=im.data[i+2]=v;im.data[i+3]=255}g.putImageData(im,0,0)}
function post(t,vig){var g=ctx.createRadialGradient(540,960,480,540,960,1150);g.addColorStop(0,'rgba(0,0,0,0)');g.addColorStop(1,'rgba(0,0,0,'+(vig==null?.6:vig)+')');ctx.fillStyle=g;ctx.fillRect(0,0,W,H);
 if(!grainC)grainInit();ctx.save();ctx.globalAlpha=.06;ctx.globalCompositeOperation='overlay';var ox=Math.floor(t*24*37)%256,oy=Math.floor(t*24*91)%256;for(var x=-256;x<W;x+=256)for(var y=-256;y<H;y+=256)ctx.drawImage(grainC,x+ox,y+oy);ctx.restore()}
// ---- HUD ----
function txt(s,x,y,sz,col,al,a,font){ctx.save();ctx.globalAlpha=a==null?1:clamp(a,0,1);ctx.font=(font||'bold')+' '+sz+'px "Courier New",monospace';ctx.fillStyle=col||'#dff0ff';ctx.textAlign=al||'center';ctx.fillText(s,x,y);ctx.restore()}
function big(s,x,y,sz,col,a){ctx.save();ctx.globalAlpha=a==null?1:clamp(a,0,1);ctx.font='900 '+sz+'px Impact,"Arial Black",sans-serif';ctx.textAlign='center';ctx.shadowColor=col;ctx.shadowBlur=30;ctx.fillStyle='#fff';ctx.fillText(s,x,y);ctx.shadowBlur=0;ctx.lineWidth=3;ctx.strokeStyle=col;ctx.strokeText(s,x,y);ctx.restore()}
function hl(x0,y0,x1,y1,col,w,a,dash){ctx.save();ctx.globalAlpha=a==null?1:clamp(a,0,1);ctx.strokeStyle=col;ctx.lineWidth=w||2;if(dash)ctx.setLineDash(dash);ctx.beginPath();ctx.moveTo(x0,y0);ctx.lineTo(x1,y1);ctx.stroke();ctx.restore()}
function callout(ax,ay,tx,ty,title,sub,a,col){col=col||'#9fe0ff';a=clamp(a,0,1);if(a<=0)return;ctx.save();ctx.globalAlpha=a;ctx.strokeStyle=col;ctx.lineWidth=2;ctx.beginPath();ctx.arc(ax,ay,7,0,6.283);ctx.stroke();
 ctx.font='bold 34px "Courier New",monospace';var w=Math.max(ctx.measureText(title).width,sub?ctx.measureText(sub).width*0.9:0),dir=tx<ax?-1:1;if(dir>0&&tx+w+16>1030)tx=1030-w-16;if(dir<0&&tx-w-16<50)tx=50+w+16;ctx.beginPath();ctx.moveTo(ax,ay);ctx.lineTo(tx,ty);ctx.strokeStyle=col;ctx.stroke();hl(tx,ty,tx+dir*(w+10),ty,col,2,1);
 ctx.fillStyle='#fff';ctx.textAlign=dir<0?'right':'left';ctx.fillText(title,tx+dir*4,ty-10);if(sub){ctx.font='bold 22px "Courier New",monospace';ctx.fillStyle=col;ctx.fillText(sub,tx+dir*4,ty+26)}ctx.restore()}
function tagbox(s,x,y,sz,col,a){ctx.save();ctx.globalAlpha=clamp(a,0,1);ctx.font='bold '+sz+'px "Courier New",monospace';var w=ctx.measureText(s).width+36,h=sz+24;ctx.fillStyle='rgba(6,14,30,.72)';ctx.fillRect(x-w/2,y-h/2,w,h);ctx.strokeStyle=col;ctx.lineWidth=2;ctx.strokeRect(x-w/2,y-h/2,w,h);ctx.fillStyle=col;ctx.textAlign='center';ctx.fillText(s,x,y+sz*0.34);ctx.restore()}
function glow(x,y,r,col,a){var g=ctx.createRadialGradient(x,y,0,x,y,r);g.addColorStop(0,rgba(col,a));g.addColorStop(0.35,rgba(col,a*0.35));g.addColorStop(1,rgba(col,0));ctx.save();ctx.globalCompositeOperation='lighter';ctx.fillStyle=g;ctx.fillRect(x-r,y-r,r*2,r*2);ctx.restore()}
// ---- timeline / word sync ----
var rev={};
function trig(word,t){for(var i=0;i<LABELS.length;i++){var l=LABELS[i];if(rev[l.id]!==undefined)continue;if((l.w&&l.w===word)||(l.t!==undefined&&t>l.t))rev[l.id]=t}}
function age(id,t){return rev[id]===undefined?-1:t-rev[id]}
function vis(id,t,hold){var a=age(id,t);if(a<0)return 0;return clamp(a/.5,0,1)*(hold?clamp(1-(a-hold)/.8,0,1):1)}
function fade(id,t,d){var a=age(id,t);return a<0?0:clamp(a/(d||0.5),0,1)}
var baseT=0,baseAt=performance.now(),lastEv=-1,dtSum=0,evN=0;
function frame(t){ctx.save();render(t);ctx.restore()}
window.addEventListener('apexframe',function(e){var d=e.detail||{},w=(d.word||'').toLowerCase().replace(/[^a-z0-9]/g,''),t=+d.t||0;if(lastEv>=0){dtSum+=Math.abs(t-lastEv);evN++}lastEv=t;baseT=t;baseAt=performance.now();trig(w,t);frame(t)});
function loop(){var frequent=evN>6&&dtSum/evN<0.12;if(!frequent){var t=baseT+Math.min(0.6,(performance.now()-baseAt)/1000);trig('',t);frame(t)}requestAnimationFrame(loop)}
function boot(){if(typeof init==='function')init();frame(0);document.body.setAttribute('data-ready','1');requestAnimationFrame(loop)}

// ---------- extra geometry ----------
function sphereF(c,r,lat,lon,jit,seed){lat=lat||10;lon=lon||16;var R=rng(seed||1),J=[];for(var i=0;i<=lat;i++){J.push([]);for(var j=0;j<=lon;j++)J[i].push(j===lon?J[i][0]:(1+(jit||0)*(R()-.5)))}
 function P(i,j){var th=Math.PI*i/lat,ph=2*Math.PI*j/lon,rr=r*J[i][j];return[c[0]+rr*Math.sin(th)*Math.cos(ph),c[1]+rr*Math.cos(th),c[2]+rr*Math.sin(th)*Math.sin(ph)]}
 var F=[];for(var i=0;i<lat;i++)for(var j=0;j<lon;j++){var v=[P(i,j),P(i,j+1),P(i+1,j+1),P(i+1,j)],cen=V.mul(V.add(V.add(v[0],v[1]),V.add(v[2],v[3])),.25);F.push({v:v,n:V.norm(V.sub(cen,c))})}return F}
function loft(x0,z0,y0,y1,rad,seg,sides){var F=[];function P(k,j){var s=k/seg,y=y0+(y1-y0)*s,r=rad(s),a=2*Math.PI*j/sides;return[x0+r*Math.cos(a),y,z0+r*Math.sin(a)]}
 for(var k=0;k<seg;k++)for(var j=0;j<sides;j++){var v=[P(k,j),P(k,j+1),P(k+1,j+1),P(k+1,j)],a=2*Math.PI*(j+.5)/sides;F.push({v:v,n:[Math.cos(a),0,Math.sin(a)]})}return F}
function glowLine(a,b,col,w,o){o=o||{};line(a,b,rgba(col,.22*(o.a||1)),w*5,{add:1,bias:o.bias});line(a,b,rgba(col,.55*(o.a||1)),w*2.2,{add:1,bias:o.bias});line(a,b,rgba([255,255,255],.95*(o.a||1)),w,{add:1,bias:o.bias})}
function skyBG(top,bot){var g=ctx.createLinearGradient(0,0,0,H);g.addColorStop(0,rgba(top));g.addColorStop(1,rgba(bot));ctx.fillStyle=g;ctx.fillRect(0,0,W,H)}
// ---------- Earth (any camera): continents projected as true 3D points ----------
var LAND=[[[-17,15],[-10,30],[10,37],[32,31],[43,12],[51,12],[40,-15],[33,-27],[20,-35],[12,-17],[9,4],[-8,5]],
[[-10,36],[-9,43],[0,50],[10,58],[30,70],[70,73],[110,77],[140,72],[170,66],[160,52],[140,40],[122,30],[120,22],[106,10],[100,2],[95,16],[80,8],[72,20],[60,25],[48,30],[36,35],[28,41],[10,44]],
[[-168,66],[-140,70],[-95,72],[-60,60],[-55,48],[-70,42],[-80,26],[-97,18],[-86,10],[-78,8],[-105,20],[-118,33],[-125,48],[-150,60]],
[[-78,8],[-60,10],[-35,-5],[-40,-22],[-58,-38],[-68,-54],[-75,-48],[-72,-30],[-81,-5]],
[[114,-22],[130,-12],[143,-11],[153,-26],[146,-39],[135,-34],[115,-34]],[[-55,60],[-20,70],[-30,83],[-60,80]],
[[-180,-70],[-120,-75],[-60,-72],[0,-70],[60,-68],[120,-66],[180,-70],[180,-90],[-180,-90]]];
var CITIES=[[-74,41],[-0.1,51.5],[2.3,48.9],[37.6,55.8],[77.2,28.6],[121,31],[139.7,35.7],[116.4,39.9],[-118.2,34],[-99,19.4],[-46.6,-23.5],[31.2,30],[3.4,6.5],[28,-26],[151,-34],[72.8,19],[90.4,23.8],[106.8,-6.2],[100.5,13.7],[-58.4,-34.6],[18.4,-33.9],[36.8,-1.3],[55.3,25.2],[-87.6,41.9],[-79.4,43.7],[10,50],[30,50],[-3.7,40.4],[126.9,37.5],[-70.6,-33.4]];
function dens(poly){var o=[];for(var i=0;i<poly.length;i++){var a=poly[i],b=poly[(i+1)%poly.length],n=Math.max(1,Math.ceil(Math.hypot(b[0]-a[0],b[1]-a[1])/5));for(var k=0;k<n;k++)o.push([a[0]+(b[0]-a[0])*k/n,a[1]+(b[1]-a[1])*k/n])}return o}
var LANDD=LAND.map(dens),CLOUDS=(function(){var r=rng(77),a=[];for(var i=0;i<70;i++)a.push([r()*360-180,Math.asin(r()*1.6-.8)*180/Math.PI,.5+r()]);return a})();
function sp3(c,Rw,lon,lat,E){var p=lat*Math.PI/180,a=E-lon*Math.PI/180;return[c[0]+Rw*Math.cos(p)*Math.cos(a),c[1]+Rw*Math.sin(p),c[2]+Rw*Math.cos(p)*Math.sin(a)]}
function addEarth(center,Rw,E,Sun,o){o=o||{};var d=V.sub(cam.pos,center),dist=V.len(d);if(dist<=Rw*1.0001)return;var q=proj(center);if(!q)return;var rpx=cam.focal*Rw/Math.sqrt(dist*dist-Rw*Rw),sdir=V.norm(Sun);
 var sc=[V.dot(sdir,cam.r),V.dot(sdir,cam.u),V.dot(sdir,cam.f)];
 items.push({k:'d',x:q.x,y:q.y,r:rpx,depth:q.z+(o.bias||0),fn:function(c,x,y,r){
  function pt(lon,lat,ec){var P=sp3(center,Rw,lon,lat,ec),n=V.mul(V.sub(P,center),1/Rw),vis=V.dot(n,V.norm(V.sub(cam.pos,P)))>0,Q=proj(P);if(!Q)return null;var px=Q.x,py=Q.y;if(!vis){var dx=px-x,dy=py-y,l=Math.hypot(dx,dy)||1;px=x+dx/l*r;py=y+dy/l*r}return{x:px,y:py,v:vis,n:n,P:P}}
  c.save();c.beginPath();c.arc(x,y,r,0,6.283);c.clip();
  var g=c.createRadialGradient(x-r*.3,y-r*.3,r*.1,x,y,r*1.05);g.addColorStop(0,'#2d6fb8');g.addColorStop(1,'#0b2a63');c.fillStyle=g;c.fillRect(x-r,y-r,2*r,2*r);
  for(var i=0;i<LANDD.length;i++){var pl=LANDD[i],any=false,pts=[];for(var j=0;j<pl.length;j++){var q2=pt(pl[j][0],pl[j][1],E);if(!q2){pts=null;break}pts.push(q2);if(q2.v)any=true}if(!pts||!any)continue;c.beginPath();c.moveTo(pts[0].x,pts[0].y);for(var j=1;j<pts.length;j++)c.lineTo(pts[j].x,pts[j].y);c.closePath();c.fillStyle=i===6?'#e8f0f6':'#4f7d45';c.fill();c.strokeStyle='rgba(30,60,30,.5)';c.lineWidth=Math.max(1,r*.004);c.stroke()}
  c.globalAlpha=.3;for(var i=0;i<CLOUDS.length;i++){var cl=CLOUDS[i],q2=pt(cl[0],cl[1],E*1.08);if(!q2||!q2.v)continue;c.fillStyle='#fff';c.beginPath();c.ellipse(q2.x,q2.y,r*.06*cl[2]*1.6,r*.025*cl[2],0,0,6.283);c.fill()}c.globalAlpha=1;
  // day/night terminator
  var lf=-sc[2],off=r*.95*Math.sqrt(Math.max(0,1-lf*lf)),ol=Math.hypot(sc[0],sc[1])||1,gx=x+sc[0]/ol*off*.8,gy=y-sc[1]/ol*off*.8,lit=clamp((lf+1)/2,0,1);
  var ng=c.createRadialGradient(gx,gy,r*(.15+.7*lit),gx,gy,r*(.9+1.2*lit));ng.addColorStop(0,'rgba(0,0,10,0)');ng.addColorStop(1,'rgba(0,0,10,.93)');c.fillStyle=ng;c.fillRect(x-r,y-r,2*r,2*r);
  // city lights on the night side
  for(var i=0;i<CITIES.length;i++){var q2=pt(CITIES[i][0],CITIES[i][1],E);if(!q2||!q2.v)continue;var nl=V.dot(q2.n,sdir);if(nl>0)continue;c.fillStyle='rgba(255,210,120,'+clamp(-nl*1.6,0,.9)+')';c.beginPath();c.arc(q2.x,q2.y,Math.max(1,r*.006),0,6.283);c.fill()}
  c.restore();
  // atmosphere rim
  var at=c.createRadialGradient(x,y,r*.97,x,y,r*1.09);at.addColorStop(0,'rgba(120,180,255,.6)');at.addColorStop(1,'rgba(120,180,255,0)');c.save();c.globalCompositeOperation='lighter';c.fillStyle=at;c.beginPath();c.arc(x,y,r*1.09,0,6.283);c.fill();c.restore()}})}
function addMoon(center,Rw,Sun,o){var d=V.sub(cam.pos,center),dist=V.len(d);if(dist<=Rw)return;var q=proj(center);if(!q)return;var rpx=cam.focal*Rw/Math.sqrt(dist*dist-Rw*Rw),sdir=V.norm(Sun),sc=[V.dot(sdir,cam.r),V.dot(sdir,cam.u),V.dot(sdir,cam.f)];
 items.push({k:'d',x:q.x,y:q.y,r:rpx,depth:q.z,fn:function(c,x,y,r){c.beginPath();c.arc(x,y,r,0,6.283);c.save();c.clip();c.fillStyle='#8d8d94';c.fillRect(x-r,y-r,2*r,2*r);var R=rng(5);for(var i=0;i<46;i++){var a=R()*6.283,dd=Math.sqrt(R())*r*.92,cr=r*(.02+R()*.09);c.fillStyle='rgba(50,50,60,'+(.2+R()*.25)+')';c.beginPath();c.arc(x+Math.cos(a)*dd,y+Math.sin(a)*dd,cr,0,6.283);c.fill();c.strokeStyle='rgba(200,200,210,.25)';c.lineWidth=Math.max(1,cr*.12);c.stroke()}
  var lf=-sc[2],off=r*.9*Math.sqrt(Math.max(0,1-lf*lf)),ol=Math.hypot(sc[0],sc[1])||1,gx=x+sc[0]/ol*off*.8,gy=y-sc[1]/ol*off*.8,lit=clamp((lf+1)/2,0,1),ng=c.createRadialGradient(gx,gy,r*(.1+.7*lit),gx,gy,r*(.9+1.3*lit));ng.addColorStop(0,'rgba(0,0,8,0)');ng.addColorStop(1,'rgba(0,0,8,.95)');c.fillStyle=ng;c.fillRect(x-r,y-r,2*r,2*r);c.restore()}})}

// ---------- atom / electron helpers ----------
var COL={pos:[255,98,82],neu:[170,184,208],neg:[64,172,255],gold:[255,214,90],si:[146,158,188],h:[238,240,250],cl:[120,232,150],cu:[206,128,82],ele:[120,205,255]};
function qcol(q){return q>0?COL.pos:q<0?COL.neg:COL.neu}
function ball(c,r,col,o){o=o||{};var a=o.a==null?1:o.a;disk(c,r,function(g,x,y,rad){rad=Math.max(rad,1.2);
 if(o.halo){var hk=o.haloK||2.6,g0=g.createRadialGradient(x,y,rad*.8,x,y,rad*hk),hc=o.haloCol||col;g0.addColorStop(0,rgba(hc,.5*(o.haloA==null?1:o.haloA)*a));g0.addColorStop(1,rgba(hc,0));g.fillStyle=g0;g.beginPath();g.arc(x,y,rad*hk,0,6.283);g.fill()}
 var g1=g.createRadialGradient(x-rad*.35,y-rad*.4,rad*.08,x,y,rad);g1.addColorStop(0,rgba(mixc(col,[255,255,255],.65),a));g1.addColorStop(.55,rgba(col,a));g1.addColorStop(1,rgba(mixc(col,[0,0,24],.55),a));g.fillStyle=g1;g.beginPath();g.arc(x,y,rad,0,6.283);g.fill()},o.bias||0)}
function bond(a,b,al){line(a,b,'rgba(190,212,255,'+(al==null?.5:al)+')',2.6)}
function electron(p,r,al){ball(p,r||.09,COL.ele,{halo:1,haloK:3.4,haloA:.9,a:al==null?1:al})}
function plusminus(txtv,x,y,sz,col,a){txt(txtv,x,y,sz,col,'center',a,'900')}
function tipMesh(p,len,rad,lightP){mesh(coneF(V.add(p,[0,len,0]),p,rad,14),{base:[210,200,170],light:lightP||[10,30,10],amb:.3,spec:.9,shin:30,closed:true,edge:'rgba(255,240,200,.4)'});mesh(cylF(V.add(p,[0,len,0]),V.add(p,[0,len+len*3,0]),rad,14),{base:[150,150,162],light:lightP||[10,30,10],amb:.3,spec:.7,closed:true})}
function stageFlash(t,tc){var d=Math.abs(t-tc);if(d<.4){ctx.save();ctx.globalAlpha=(1-d/.4)*.7;ctx.fillStyle='#bfe6ff';ctx.fillRect(0,0,W,H);ctx.restore()}}

function boxO(c,ax,ay,az,s){var x=s[0]/2,y=s[1]/2,z=s[2]/2;function P(a,b,e){return V.add(c,V.add(V.add(V.mul(ax,a*x),V.mul(ay,b*y)),V.mul(az,e*z)))}return[
 {v:[P(-1,-1,1),P(1,-1,1),P(1,1,1),P(-1,1,1)],n:az},{v:[P(1,-1,-1),P(-1,-1,-1),P(-1,1,-1),P(1,1,-1)],n:V.mul(az,-1)},{v:[P(1,-1,1),P(1,-1,-1),P(1,1,-1),P(1,1,1)],n:ax},
 {v:[P(-1,-1,-1),P(-1,-1,1),P(-1,1,1),P(-1,1,-1)],n:V.mul(ax,-1)},{v:[P(-1,1,1),P(1,1,1),P(1,1,-1),P(-1,1,-1)],n:ay},{v:[P(-1,-1,-1),P(1,-1,-1),P(1,-1,1),P(-1,-1,1)],n:V.mul(ay,-1)}]}
`;

// -- scene code: each defines LABELS (word triggers) and render(t) --
const CODE = {
  hook: `var LABELS=[{id:'t1',t:.4},{id:'phone',w:'phone',t:.8},{id:'atoms',w:'atoms',t:6.2},{id:'three',w:'three',t:9.4},{id:'q',w:'question',t:11.8},{id:'today',w:'today',t:15.8}];
var ST=mkStars(3,600),RC=rng(21),CELLS=[],ATOMS=[];for(var i=0;i<64;i++)CELLS.push(RC()<.5?1:0);for(var i=0;i<7*5*4;i++)ATOMS.push(RC()<.34?1:RC()<.5?0:-1);
var TH=[[255,120,110],[110,200,255],[255,215,110],[140,235,160],[200,150,255],[255,160,210]];
function stg(t){return t<4.2?0:t<8.4?1:t<12.4?2:3}
function render(t){
 ctx.fillStyle='#030611';ctx.fillRect(0,0,W,H);skyBG([4,8,24],[16,24,58]);STAR_R=800;
 var s=stg(t),t0=[0,4.2,8.4,12.4][s],dur=[4.2,4.2,4,6][s],u=clamp((t-t0)/dur,0,1),LP=[8,14,10];
 if(s===0){setCam([0,.6,lerp(10,7,u)],[0,0,0],1150,540,900);var yaw=.5*Math.sin(t*.6),ax=[Math.cos(yaw),0,-Math.sin(yaw)],az=[Math.sin(yaw),0,Math.cos(yaw)];
  mesh(boxO([0,0,0],ax,[0,1,0],az,[2.4,4.8,.28]),{base:[40,46,64],light:LP,amb:.25,spec:.9,shin:26,closed:true,edge:'rgba(170,200,255,.5)'});
  for(var i=0;i<12;i++){var cx=-.75+(i%3)*.75,cy=1.55-Math.floor(i/3)*.8;mesh(boxO(V.add(V.mul(ax,cx),V.add([0,cy,0],V.mul(az,.16))),ax,[0,1,0],az,[.62,.62,.02]),{base:TH[i%6],emissive:true,closed:true,alpha:.92})}
  glow(540,900,520,[110,150,255],.22)}
 else if(s===1){setCam([lerp(7,4.4,u),lerp(6,4.4,u),lerp(8,5.5,u)],[0,0,0],1150,540,900);
  mesh(planeF([0,-.2,0],[5,0,0],[0,0,5],10,10),{base:[24,96,60],dark:[4,20,14],k:.8,light:LP,amb:.4,spec:.4,dbl:true,edge:'rgba(120,220,150,.28)'});
  for(var i=0;i<8;i++){mesh(boxF([-2.8+i*.8,-.1,-2.2],[.4,.18,.9]),{base:[210,210,220],light:LP,spec:.8,closed:true});mesh(boxF([-2.8+i*.8,-.1,2.2],[.4,.18,.9]),{base:[210,210,220],light:LP,spec:.8,closed:true})}
  mesh(boxF([0,.2,0],[3.8,.5,3.8]),{base:[24,26,34],light:LP,amb:.22,spec:.9,shin:30,closed:true,edge:'rgba(150,190,255,.6)'});for(var k=0;k<5;k++)line([-1.5,.47,-1.4+k*.7],[1.5,.47,-1.4+k*.7],'rgba(90,200,255,.35)',1.6)}
 else if(s===2){setCam([lerp(7.4,4.8,u),lerp(7,4.6,u),lerp(7.5,5.4,u)],[0,0,0],1150,540,900);
  for(var i=0;i<64;i++){var gx=-2.8+(i%8)*.8,gz=-2.8+Math.floor(i/8)*.8,on=CELLS[i];mesh(boxF([gx,0,gz],[.56,.5,.56]),{base:on?[70,140,255]:[50,56,80],light:LP,amb:.3,spec:.7,closed:true,edge:'rgba(150,200,255,.5)'});if(on)glow((proj([gx,.3,gz])||{x:0}).x,(proj([gx,.3,gz])||{y:0}).y,46,[90,170,255],.5)}}
 else{setCam([Math.sin(t*.25)*8.5,lerp(5.5,4,u),Math.cos(t*.25)*8.5],[0,0,0],1150,540,900);var k=0;
  for(var x=0;x<7;x++)for(var y=0;y<5;y++)for(var z=0;z<4;z++){var p=[(x-3)*.9,(y-2)*.9,(z-1.5)*.9],q=ATOMS[k++];if(x<6)bond(p,[(x-2)*.9,(y-2)*.9,(z-1.5)*.9],.18);if(y<4)bond(p,[(x-3)*.9,(y-1)*.9,(z-1.5)*.9],.18);ball(p,.28,qcol(q),{halo:q!==0,haloK:2.2,haloA:.9})}}
 drawStars(ST,t);flush();stageFlash(t,4.2);stageFlash(t,8.4);stageFlash(t,12.4);
 txt('01 · CAN ONE ATOM STORE DATA?',60,200,26,'#9fc0ff','left',fade('t1',t,.6));
 var nm=['YOUR PHONE','THE MEMORY CHIP','FLASH CELLS: EACH HOLDS CHARGE','ATOMS: + · 0 · −'];tagbox(nm[s],540,1530,28,'#9fe0ff',1);
 var a1=vis('phone',t,3.6);if(a1>0)tagbox('PHOTOS · SONGS · MESSAGES = ELECTRONS',540,360,26,'#ffffff',a1);
 var a2=vis('atoms',t,3.2);if(a2>0)tagbox('ATOMS CAN BE + , − OR NEUTRAL',540,360,28,'#ffd23f',a2);
 var a3=fade('q',t,.6);if(a3>0)big('ONE ATOM = ONE DATA?',540,370,60,'#4dd0ff',a3);
 var a4=fade('today',t,.5);if(a4>0)tagbox('FIRST: HOW DOES YOUR PHONE DO IT?',540,470,26,'#ffffff',a4);
 post(t,.55)}
`,
  flash: `var LABELS=[{id:'t1',t:.4},{id:'cells',w:'cells',t:2.2},{id:'gate',w:'floating',t:5},{id:'volt',w:'voltage',t:8},{id:'trap',w:'trapped',t:10.6},{id:'rd',w:'read',t:16}];
var ER=rng(5),EL=[];for(var i=0;i<16;i++)EL.push({x:-1.3+ER()*2.6,z:-.7+ER()*1.4,ph:ER()*6,k:ER()});
var LP=[-6,10,8];
function render(t){
 ctx.fillStyle='#03060f';ctx.fillRect(0,0,W,H);skyBG([6,10,26],[18,26,56]);
 var ca=-.5+Math.sin(t*.18)*.35;setCam([Math.sin(ca)*10.5,5.2,Math.cos(ca)*10.5],[0,1.7,0],1150,540,880);
 // silicon substrate, source/drain, oxide, floating gate, control gate (cutaway)
 mesh(boxF([0,-.6,0],[6.4,1.0,2.6]),{base:[84,96,126],light:LP,amb:.3,spec:.4,closed:true,edge:'rgba(170,190,240,.4)'});
 mesh(boxF([-2.4,-.05,0],[1.4,.3,2.6]),{base:[130,90,170],light:LP,amb:.35,closed:true,edge:'rgba(200,170,255,.5)'});mesh(boxF([2.4,-.05,0],[1.4,.3,2.6]),{base:[130,90,170],light:LP,amb:.35,closed:true,edge:'rgba(200,170,255,.5)'});
 var ox=age('volt',t);var oxA=.28;mesh(boxF([0,.3,0],[3.4,.12,2.6]),{base:[120,220,255],light:LP,amb:.5,alpha:oxA+.12,closed:true,edge:'rgba(150,230,255,.7)'});
 var chg=clamp(age('volt',t)/4.5,0,1),fgc=mixc([60,70,100],[255,214,90],chg);
 mesh(boxF([0,.95,0],[3.0,.9,2.4]),{base:fgc,light:LP,amb:.45,spec:.8,shin:26,closed:true,edge:'rgba(255,240,200,.7)'});
 mesh(boxF([0,1.75,0],[3.4,.12,2.6]),{base:[120,220,255],light:LP,amb:.5,alpha:.4,closed:true,edge:'rgba(150,230,255,.7)'});
 var cg=age('volt',t)>0?mixc([150,150,170],[255,230,120],clamp(age('volt',t)/.8,0,1)):[150,150,170];
 mesh(boxF([0,2.35,0],[3.8,1.0,2.6]),{base:cg,light:LP,amb:.4,spec:.8,shin:22,closed:true,edge:'rgba(255,255,255,.5)'});
 // electrons: wander in the channel, then tunnel up into the floating gate after the high voltage
 var inFG=0;for(var i=0;i<EL.length;i++){var e=EL[i],tt=age('volt',t),go=tt>=0?clamp((tt-e.k*3.2)/1.6,0,1):0,x=e.x+Math.sin(t*1.7+e.ph)*.18,z=e.z+Math.cos(t*1.3+e.ph)*.14,y=lerp(-.05,.95,sm(go));if(go>=1){inFG++;x=e.x*.78;z=e.z*.7;y=.95+Math.sin(t*2.2+e.ph)*.12}
  electron([x,y,z],.12)}
 flush();
 var P=function(p){return proj(p)};
 txt('02 · HOW YOUR PHONE REMEMBERS',60,200,26,'#9fc0ff','left',fade('t1',t,.6));
 var a0=vis('cells',t,4);if(a0>0)tagbox('A FLASH CELL = A TINY TRANSISTOR',540,330,28,'#ffffff',a0);
 var p1=P([1.5,.95,1.3]),a1=vis('gate',t,5);if(a1>0&&p1)callout(p1.x,p1.y,p1.x+60,p1.y-250,'FLOATING GATE','AN ISLAND WRAPPED IN INSULATION',a1,'#ffe27a');
 var p2=P([1.5,.3,1.3]),a1b=vis('gate',t,5);if(a1b>0&&p2)callout(p2.x,p2.y,p2.x+10,p2.y+190,'INSULATION','(OXIDE)',a1b,'#9fe8ff');
 var p3=P([1.7,2.35,1.3]),a2=vis('volt',t,4.5);if(a2>0&&p3)callout(p3.x,p3.y,p3.x-80,p3.y-210,'HIGH VOLTAGE','PUSHES ELECTRONS THROUGH',a2,'#ffffff');
 var a3=fade('trap',t,.5);if(a3>0)tagbox('ELECTRONS TRAPPED: '+inFG+' (SCHEMATIC)',540,1490,26,'#ffd23f',a3);
 var tb=fade('trap',t,.5);if(tb>0)tagbox(chg>.9?'CHARGED = 1':'EMPTY = 0',540,1430,30,chg>.9?'#ffd23f':'#9fb4d8',tb);
 var a4=fade('rd',t,.6);if(a4>0){tagbox('READ: HOW EASILY DOES CURRENT FLOW?',540,330,26,'#7fe0ff',a4);var q1=P([-2.4,-.05,1.4]),q2=P([2.4,-.05,1.4]);if(q1&&q2){ctx.save();ctx.globalAlpha=a4;for(var k=0;k<6;k++){var s=((t*.6+k/6)%1);var x=lerp(q1.x,q2.x,s),y=lerp(q1.y,q2.y,s);ctx.fillStyle='rgba(120,220,255,'+(chg>.9?.25:.9)+')';ctx.beginPath();ctx.arc(x,y+30,chg>.9?3:6,0,6.283);ctx.fill()}ctx.restore()}}
 post(t,.5)}
`,
  levels: `var LABELS=[{id:'t1',t:.4},{id:'eight',w:'eight',t:2.2},{id:'sixteen',w:'sixteen',t:5},{id:'towers',w:'towers',t:8.6},{id:'sq',w:'square',t:15}];
var ST=mkStars(9,700);
function glassF(x,bits,fill,col,t){var n=Math.pow(2,bits);mesh(cylF([x,0,0],[x,4,0],.62,20),{base:[170,200,255],light:[6,10,8],amb:.4,alpha:.2,closed:true,edge:'rgba(180,210,255,.55)'});
 var h=4*fill;if(h>.02)mesh(cylF([x,.02,0],[x,h,0],.56,20),{base:col,light:[6,10,8],amb:.55,spec:.5,closed:true,alpha:.95});for(var k=1;k<n;k++){var y=4*k/n;line([x-.62,y,0],[x+.62,y,0],'rgba(255,255,255,'+(n>8?.3:.55)+')',n>8?1:2)}}
function render(t){
 ctx.fillStyle='#03060f';ctx.fillRect(0,0,W,H);skyBG([6,10,26],[20,28,62]);STAR_R=800;
 var k=sm((t-7.5)/3);setCam([lerp(0,7,k),lerp(4.2,6.4,k),lerp(13,15,k)],[lerp(0,2.4,k),lerp(2,4.4,k),0],1050,540,880);drawStars(ST,t);
 mesh(planeF([0,-.02,0],[14,0,0],[0,0,10],10,6),{base:[36,50,90],dark:[6,10,24],k:.6,light:[0,10,8],amb:.3,spec:.4,dbl:true,edge:'rgba(120,170,255,.16)'});flush();
 var g=sm((t-1.4)/2),fills=[.22+.0,.36,.58+.2*Math.sin(t*1.4)*(t>2?1:0),.7+.2*Math.sin(t*1.7)*(t>4.6?1:0)];
 glassF(-4.6,1,.5,[120,200,255],t);glassF(-1.6,2,.5,[150,255,170],t);glassF(1.4,3,fills[2]*g+.001,[255,214,90],t);glassF(4.4,4,fills[3]*clamp((t-4.4)/1.6,0,1)+.001,[255,120,190],t);
 flush();
 // the tower of layers
 var nl=Math.floor(clamp((t-8.2)/4,0,1)*332),LP=[6,16,10];
 if(nl>0){for(var i=0;i<nl;i+=2){var y=i*.03;mesh(boxF([6.4,y+.4,0],[2.4,.026,2.4]),{base:i%4?[90,110,170]:[110,140,210],light:LP,amb:.45,spec:.4,closed:true,alpha:.95})}}
 flush();
 txt('03 · MORE BITS, MORE LAYERS',60,200,26,'#9fc0ff','left',fade('t1',t,.6));
 var P=function(p){return proj(p)};
 var names=[['1 BIT','2 LEVELS',-4.6],['2 BITS','4 LEVELS',-1.6],['3 BITS','8 LEVELS',1.4],['4 BITS','16 LEVELS',4.4]];
 for(var i=0;i<4;i++){var q=P([names[i][2],-.2,1]),a=fade(i<2?'t1':(i===2?'eight':'sixteen'),t,.5);if(q&&a>0){tagbox(names[i][0],q.x,q.y+56,26,'#ffffff',a);txt(names[i][1],q.x,q.y+112,22,'#9fc4ff','center',a)}}
 var a1=vis('eight',t,3.2);if(a1>0)tagbox('TLC: 8 LEVELS = 3 BITS PER CELL',540,330,26,'#ffd23f',a1);
 var a2=vis('sixteen',t,3.4);if(a2>0)tagbox('QLC: 16 LEVELS = 4 BITS PER CELL',540,330,26,'#ff9ac8',a2);
 var a3=fade('towers',t,.5);if(a3>0)tagbox('LAYERS: '+Math.max(1,nl)+(nl>=330?'  (332)':''),540,330,32,'#ffffff',a3);
 var a4=fade('sq',t,.6);if(a4>0)tagbox('BEST ANNOUNCED: ~37.6 Gb PER mm²',540,1500,30,'#7fe0ff',a4);
 post(t,.5)}
`,
  flaws: `var LABELS=[{id:'t1',t:.4},{id:'flaw',w:'flaws',t:.8},{id:'rew',w:'rewrite',t:2.6},{id:'leak',w:'leaks',t:9},{id:'hund',w:'hundred',t:14.6}];
var ST=mkStars(47,500),CR=rng(3),LP=[-6,10,8];
function render(t){
 ctx.fillStyle='#03060f';ctx.fillRect(0,0,W,H);skyBG([6,10,26],[20,28,62]);
 setCam([Math.sin(t*.12-.5)*9,4.6,Math.cos(t*.12-.5)*9],[0,.9,0],1150,540,880);STAR_R=800;drawStars(ST,t);
 var cyc=Math.floor(clamp(age('rew',t),0,99)*220),wear=clamp(age('rew',t)/8,0,1),lk=clamp(age('leak',t)/6,0,1);
 mesh(boxF([0,-.6,0],[6,1,2.6]),{base:[84,96,126],light:LP,amb:.3,spec:.4,closed:true,edge:'rgba(170,190,240,.4)'});
 var oxc=mixc([120,220,255],[255,110,90],wear);mesh(boxF([0,.3,0],[3.4,.12,2.6]),{base:oxc,light:LP,amb:.55,alpha:.5,closed:true,edge:rgba(oxc,.9)});
 for(var i=0;i<Math.floor(wear*22);i++){var x=-1.6+CR()*3.2,z=-1.2+CR()*2.4;line([x,.24,z],[x+(CR()-.5)*.5,.36,z+(CR()-.5)*.4],'rgba(255,90,70,.95)',2)}
 mesh(boxF([0,.95,0],[3,.9,2.4]),{base:[255,214,90],light:LP,amb:.45,spec:.8,closed:true,edge:'rgba(255,240,200,.7)'});
 var n=Math.round(lerp(300,262,lk)),k=0;
 for(var i=0;i<24;i++){var a=i*2.1,x=Math.cos(a)*1.1,z=Math.sin(a)*.8,vis2=i<(24*n/300);if(vis2)electron([x,.95+Math.sin(t*2+i)*.1,z],.1);}
 for(var i=0;i<10;i++){var u=((t*.5+i/10)%1),a=i*2.7;if(lk>0)electron([Math.cos(a)*1.3*(1+u),.95-u*1.6,Math.sin(a)*1.1*(1+u)],.09,(1-u)*lk)}
 mesh(boxF([0,1.75,0],[3.4,.12,2.6]),{base:[120,220,255],light:LP,amb:.5,alpha:.35,closed:true});mesh(boxF([0,2.3,0],[3.8,.9,2.6]),{base:[150,150,170],light:LP,amb:.4,spec:.8,closed:true,edge:'rgba(255,255,255,.5)'});
 flush();
 txt('03 · THE FLAWS OF FLASH',60,200,26,'#9fc0ff','left',fade('t1',t,.6));
 var a0=vis('flaw',t,1.8);if(a0>0)tagbox('FLASH HAS FLAWS',540,330,36,'#ff9a8a',a0);
 var a1=vis('rew',t,6.2);if(a1>0)tagbox('EVERY REWRITE DAMAGES THE INSULATION',540,330,26,'#ff8a7a',a1);
 if(rev.rew!==undefined){ctx.save();ctx.fillStyle='rgba(6,14,30,.72)';ctx.fillRect(110,1430,860,130);ctx.strokeStyle='#ff8a7a';ctx.lineWidth=2;ctx.strokeRect(110,1430,860,130);ctx.restore();txt('REWRITES: '+Math.min(cyc,3000).toLocaleString('en-US'),540,1486,34,'#ffffff','center',1);txt('~1,000 (QLC) TO A FEW THOUSAND (TLC) BEFORE WEAR-OUT',540,1534,19,'#ffb0a0','center',1)}
 var a2=vis('leak',t,5);if(a2>0)tagbox('CHARGE LEAKS OVER THE YEARS · FASTER WHEN HOT',540,330,24,'#ffd23f',a2);
 var a3=fade('hund',t,.6);if(a3>0){tagbox('ELECTRONS LEFT: ~'+n+' (SCHEMATIC)',540,330,28,'#7fe0ff',a3);txt('A FEW LOST = DATA CAN FLIP',540,388,20,'#9fb4d8','center',a3)}
 post(t,.5)}
`,
  scale: `var LABELS=[{id:'t1',t:.4},{id:'zoom',w:'zoom',t:.8},{id:'mil',w:'millions',t:5.6},{id:'rep',w:'replace',t:12}];
var ST=mkStars(12,600),N=10,AT=[];for(var x=0;x<N;x++)for(var y=0;y<N;y++)for(var z=0;z<N;z++)AT.push([(x-4.5)*.5,(y-4.5)*.5,(z-4.5)*.5]);
function render(t){
 ctx.fillStyle='#03060f';ctx.fillRect(0,0,W,H);skyBG([6,10,26],[20,28,62]);
 var z1=sm((t-.8)/4.8),z2=sm((t-11.4)/3.4),d=lerp(16,6.6,z1)+z2*5,ca=t*.2;setCam([Math.sin(ca)*d,lerp(3,2,z1)+z2*2,Math.cos(ca)*d],[0,0,0],1150,540,880);STAR_R=800;drawStars(ST,t);
 for(var i=0;i<AT.length;i++){var p=AT[i],hi=(i===555);ball(p,hi?.22:.15,hi?COL.gold:COL.si,{halo:hi,haloK:3.2,a:hi?1:.82})}
 var c=[0,0,0],s=2.5;var E=[[-1,-1,-1],[1,-1,-1],[1,1,-1],[-1,1,-1],[-1,-1,1],[1,-1,1],[1,1,1],[-1,1,1]].map(function(v){return[v[0]*s,v[1]*s,v[2]*s]});
 [[0,1],[1,2],[2,3],[3,0],[4,5],[5,6],[6,7],[7,4],[0,4],[1,5],[2,6],[3,7]].forEach(function(e){line(E[e[0]],E[e[1]],'rgba(120,220,255,.8)',2.6)});
 flush();
 txt('04 · HOW SMALL IS SMALL?',60,200,26,'#9fc0ff','left',fade('t1',t,.6));
 var a0=vis('zoom',t,4.2);if(a0>0)tagbox('ZOOM IN: ONE FLASH CELL',540,330,30,'#ffffff',a0);
 var n=Math.floor(3000000*clamp(age('mil',t)/2.4,0,1));var a1=fade('mil',t,.5);if(a1>0){tagbox('ATOMS IN A CELL: ~'+n.toLocaleString('en-US'),540,330,30,'#ffd23f',a1);txt('ROUGH ESTIMATE · CHARGE IS SPREAD ACROSS ALL OF THEM',540,388,20,'#9fb4d8','center',a1)}
 var q=proj(AT[555]);var a2=fade('mil',t,.8);if(a2>0&&q)callout(q.x,q.y,q.x+120,q.y-260,'ONE ATOM','MILLIONS OF TIMES LESS ROOM',a2,'#ffe27a');
 var a3=fade('rep',t,.6);if(a3>0)tagbox('THAT IS THE GAP ATOMIC STORAGE TRIES TO CLOSE',540,1500,26,'#7fe0ff',a3);
 post(t,.5)}
`,
  atom: `var LABELS=[{id:'t1',t:.4},{id:'nuc',w:'nucleus',t:1.6},{id:'els',w:'electrons',t:4.6},{id:'match',w:'match',t:7},{id:'lose',w:'lose',t:9.6},{id:'gain',w:'gain',t:12.4},{id:'plus',w:'plus',t:15.6}];
var ST=mkStars(14,600),NR=rng(33),NUC=[];for(var i=0;i<12;i++){var a=NR()*6.283,b=Math.acos(NR()*2-1),r=.42*Math.cbrt(NR());NUC.push([r*Math.sin(b)*Math.cos(a),r*Math.cos(b),r*Math.sin(b)*Math.sin(a),i<6?1:0])}
var SH=[{r:1.45,tilt:.5,n:2,sp:1.9},{r:2.35,tilt:-.4,n:4,sp:1.1}];
function elecs(t){var out=[],k=0;for(var s=0;s<2;s++){for(var i=0;i<SH[s].n;i++){var a=t*SH[s].sp+i*6.283/SH[s].n,x=Math.cos(a)*SH[s].r,z=Math.sin(a)*SH[s].r,ct=Math.cos(SH[s].tilt),st=Math.sin(SH[s].tilt);out.push({p:[x,z*st,z*ct],id:k++,s:s,i:i,a:a})}}return out}
function render(t){
 ctx.fillStyle='#03060f';ctx.fillRect(0,0,W,H);skyBG([6,10,26],[20,28,62]);
 var ca=t*.14;setCam([Math.sin(ca)*7,2.6,Math.cos(ca)*7],[0,0,0],1250,540,880);STAR_R=800;drawStars(ST,t);
 var tl=rev.lose,tg=rev.gain,E=elecs(t),q=0,cnt=6;
 var lostId=5;if(tl!==undefined&&t>tl)cnt-=1;
 var back=tg!==undefined?clamp((t-tg)/1.6,0,1):0;if(back>=1){cnt+=1}var extra=tg!==undefined?clamp((t-tg-1.2)/1.6,0,1):0;if(extra>=1)cnt+=1;q=6-cnt;
 var halo=q>0?COL.pos:q<0?COL.neg:COL.neu,ha=Math.abs(q)>0?1:.0;glow((proj([0,0,0])||{x:540}).x,(proj([0,0,0])||{y:860}).y,260,q>0?[255,110,90]:q<0?[90,180,255]:[170,190,230],.38);
 for(var i=0;i<NUC.length;i++)ball(NUC[i].slice(0,3),.2,NUC[i][3]?COL.pos:COL.neu,{halo:NUC[i][3]&&fade('nuc',t,.6)>0,haloK:2,haloA:.5});
 // orbits
 for(var s=0;s<2;s++){var p0=null;for(var k=0;k<=60;k++){var a=k*6.283/60,x=Math.cos(a)*SH[s].r,z=Math.sin(a)*SH[s].r,p=[x,z*Math.sin(SH[s].tilt),z*Math.cos(SH[s].tilt)];if(p0)line(p0,p,'rgba(150,190,255,.3)',1.4);p0=p}}
 for(var i=0;i<E.length;i++){var e=E[i],p=e.p;if(e.id===5){var tl2=tl===undefined?-1:t-tl;if(tl2>0){var out=clamp(tl2/2.2,0,1),dir=V.norm(p),pp=V.add(p,V.mul(dir,out*7));var bk=back>0?(1-sm(back)):1;if(back>0){pp=V.add(p,V.mul(dir,(1-sm(back))*7))}p=pp}}
  electron(p,.17)}
 if(tg!==undefined&&t>tg+1.2){var u=clamp((t-tg-1.2)/1.6,0,1),op=elecs(t)[3].p,st=[6.5,3,-4],pp=V.lerp(st,op,sm(u));electron(pp,.17)}
 flush();
 txt('05 · WHAT IS AN ATOM?',60,200,26,'#9fc0ff','left',fade('t1',t,.6));
 var a1=vis('nuc',t,3.4);if(a1>0)tagbox('NUCLEUS: PROTONS (+) AND NEUTRONS (0)',540,330,26,'#ffffff',a1);
 var a2=vis('els',t,2.2);if(a2>0)tagbox('ELECTRONS (−) AROUND IT',540,330,30,'#7fe0ff',a2);
 var q1=fade('match',t,.5);if(q1>0){ctx.save();ctx.fillStyle='rgba(6,14,30,.72)';ctx.fillRect(110,1430,860,150);ctx.strokeStyle=rgba(halo,1);ctx.lineWidth=3;ctx.strokeRect(110,1430,860,150);ctx.restore();
  txt('PROTONS: 6 (+)      ELECTRONS: '+cnt+' (−)',540,1486,28,'#cfeaff','center',q1);txt(q===0?'COUNTS MATCH → NEUTRAL':q>0?'LOST ONE → POSITIVE (+)':'GAINED ONE → NEGATIVE (−)',540,1544,34,q===0?'#c8d4ee':q>0?'#ff8a7a':'#7fc4ff','center',q1)}
 var sym=q>0?'+':q<0?'−':'0';var as=fade('match',t,.5);if(as>0)big(sym,540,540,170,q>0?'#ff6a5a':q<0?'#4aa8ff':'#c8d4ee',as);
 var a3=vis('lose',t,2.6);if(a3>0)tagbox('LOSE AN ELECTRON',540,330,34,'#ff8a7a',a3);
 var a4=vis('gain',t,3);if(a4>0)tagbox('GAIN AN ELECTRON',540,330,34,'#7fc4ff',a4);
 var a5=fade('plus',t,.6);if(a5>0)tagbox('PLUS · NEUTRAL · MINUS = 3 STATES',540,330,28,'#ffd23f',a5);
 post(t,.5)}
`,
  trit: `var LABELS=[{id:'t1',t:.4},{id:'trit',w:'trit',t:1.2},{id:'pt',w:'onepointsix',t:4.4},{id:'b256',w:'fiftysix',t:8.4},{id:'b6561',w:'sixtyone',t:11.4},{id:'tri',w:'trinary',t:14}];
var ST=mkStars(16,500),TR=[2,1,0,0,2,1,2,0],QS=[1,0,-1,-1,1,0,1,-1];
function render(t){
 ctx.fillStyle='#03060f';ctx.fillRect(0,0,W,H);skyBG([6,10,26],[20,28,62]);
 setCam([0,0,13.5],[0,.3,0],1000,540,880);STAR_R=800;drawStars(ST,t);
 var LP=[0,10,14];
 // row of 8 atoms = 8 trits
 for(var i=0;i<8;i++){var x=-3.85+i*1.1,a=fade('trit',t,.5+i*.1),y=6.3;if(a>0){var q=QS[i];ball([x,y,0],.42,qcol(q),{halo:q!==0,haloK:2.4,a:a})}}
 // bars: 8 bits (256) vs 8 trits (6,561), linear scale (x1000)
 var g1=fade('b256',t,.8),g2=fade('b6561',t,1.4),h1=.256*g1,h2=6.561*g2;
 mesh(planeF([0,-6.6,0],[9,0,0],[0,0,5],4,2),{base:[40,54,96],dark:[6,10,24],k:.6,light:LP,amb:.35,dbl:true,edge:'rgba(120,170,255,.2)'});
 if(h1>.01)mesh(boxF([-2.6,-6.6+h1/2,0],[2.2,h1,2.2]),{base:[130,200,255],light:LP,amb:.4,spec:.6,closed:true,edge:'rgba(220,240,255,.7)'});
 if(h2>.01)mesh(boxF([2.6,-6.6+h2/2,0],[2.2,h2,2.2]),{base:[255,214,90],light:LP,amb:.4,spec:.7,closed:true,edge:'rgba(255,240,200,.8)'});
 flush();
 txt('06 · THREE STATES = A TRIT',60,200,26,'#9fc0ff','left',fade('t1',t,.6));
 for(var i=0;i<8;i++){var a=fade('trit',t,.5+i*.1),p=proj([-3.85+i*1.1,6.3,0]);if(a>0&&p){txt(String(TR[i]),p.x,p.y-52,30,'#ffffff','center',a);txt(QS[i]>0?'+':QS[i]<0?'−':'0',p.x,p.y+60,26,QS[i]>0?'#ff8a7a':QS[i]<0?'#7fc4ff':'#c8d4ee','center',a)}}
 var a0=vis('trit',t,3.4);if(a0>0)tagbox('ONE ATOM, THREE STATES = ONE TRIT',540,330,26,'#ffffff',a0);
 var a1=fade('pt',t,.6);if(a1>0){tagbox('1 TRIT ≈ 1.58 BITS  (log2 3)',540,330,30,'#ffd23f',a1);if(t>7)a1=a1*(1-fade('b256',t,.4))}
 var p1=proj([-2.6,-6.6+h1,0]),p2=proj([2.6,-6.6+h2,0]);
 if(g1>0&&p1){tagbox('8 BITS: 2^8 = 256',p1.x,p1.y-80,26,'#9fe0ff',g1)}
 if(g2>0&&p2){tagbox('8 TRITS: 3^8 = 6,561',p2.x,p2.y-80,26,'#ffd23f',g2)}
 var a4=fade('tri',t,.6);if(a4>0)tagbox('MORE PER SITE · IF YOU CAN TELL 3 STATES APART',540,1520,24,'#ff9a8a',a4);
 txt('LINEAR SCALE · BARS IN UNITS OF 1,000',540,1585,20,'#7fa8d8','center',g1);
 post(t,.5)}
`,
  silicon: `var LABELS=[{id:'t1',t:.4},{id:'hyd',w:'hydrogen',t:2},{id:'pluck',w:'pluck',t:6.2},{id:'dang',w:'dangling',t:9.6},{id:'zero',w:'zero',t:11.8},{id:'meas',w:'measured',t:16.6}];
var ST=mkStars(18,500),N=6,SP=1.0,TI=3,TJ=2;
function sp(i,j){return[(i-2.5)*SP,0,(j-2.5)*SP]}
function render(t){
 ctx.fillStyle='#03060f';ctx.fillRect(0,0,W,H);skyBG([6,10,26],[20,28,62]);
 var k=sm(t/6);setCam([lerp(8,5.4,k),lerp(6.5,5.2,k),lerp(9,6.4,k)],[0,.2,0],1150,540,880);STAR_R=800;drawStars(ST,t);
 var tp=rev.pluck,u1=tp===undefined?0:clamp((t-tp)/2.2,0,1),u2=tp===undefined?0:clamp((t-tp-2.2)/1.6,0,1);
 for(var i=0;i<N;i++)for(var j=0;j<N;j++){var p=sp(i,j),dg=(i===TI&&j===TJ);
  var q2=[p[0]+.5,-.95,p[2]+.5];bond(p,q2,.16);ball(q2,.3,[70,84,130],{a:.6});
  var cq=0;if(dg&&rev.zero!==undefined){var ph=Math.floor(((t-rev.zero)/1.9)%3+3)%3;cq=[1,0,-1][ph]}
  ball(p,.36,dg&&u1>0?qcol(cq):[88,108,172],{halo:dg&&u1>0,haloK:2.6,a:1});
  var hp=[p[0],.85,p[2]];if(dg){var tipP=[p[0],lerp(5,1.5,sm(clamp(u1*1.6,0,1))),p[2]];if(u1>0){var lift=sm(clamp((u1-.45)/.55,0,1));hp=V.lerp(hp,[p[0],lerp(.85,5,lift)+u2*4,p[2]+u2*2],1);hp[1]=lerp(.85,1.1,sm(clamp(u1*2,0,1)))+lift*3.9+u2*3;hp[2]=p[2]+u2*3}
   if(u2<1)ball(hp,.15,COL.h,{a:1-u2})}else ball(hp,.15,COL.h,{a:1});
  if(!dg)bond(p,hp,.4)}
 var dp=sp(TI,TJ);if(rev.pluck!==undefined){var tipy=u1<.55?lerp(6,1.7,sm(u1/.55)):lerp(1.7,6.5,sm((u1-.55)/.45));tipMesh([dp[0],tipy,dp[2]],.5,.16,[8,12,8])}
 flush();
 if(rev.dang!==undefined&&u1>0){var q=proj([dp[0],.9,dp[2]]);if(q){glow(q.x,q.y,90,[255,230,150],.35*fade('dang',t,.6))}}
 txt('07 · IT HAS BEEN SEEN: THE DANGLING BOND',60,200,26,'#9fc0ff','left',fade('t1',t,.6));
 var a0=vis('hyd',t,4);if(a0>0)tagbox('SILICON SURFACE COVERED IN HYDROGEN',540,330,26,'#ffffff',a0);
 var a1=vis('pluck',t,3.4);if(a1>0)tagbox('A TIP PLUCKS OFF ONE HYDROGEN ATOM',540,330,26,'#ffd23f',a1);
 var qd=proj([dp[0],.7,dp[2]]),a2=fade('dang',t,.5);if(a2>0&&qd)callout(qd.x,qd.y,qd.x+130,qd.y-250,'DANGLING BOND','AN OPEN SPOT FOR ELECTRONS',a2,'#ffe27a');
 if(rev.zero!==undefined){var ph=Math.floor(((t-rev.zero)/1.9)%3+3)%3,q3=[1,0,-1][ph],a3=fade('zero',t,.5);var nt=['0 ELECTRONS → POSITIVE (+)','1 ELECTRON → NEUTRAL (0)','2 ELECTRONS → NEGATIVE (−)'][ph];ctx.save();ctx.fillStyle='rgba(6,14,30,.72)';ctx.fillRect(110,1450,860,110);ctx.strokeStyle=rgba(qcol(q3),1);ctx.lineWidth=3;ctx.strokeRect(110,1450,860,110);ctx.restore();txt(nt,540,1518,34,q3>0?'#ff8a7a':q3<0?'#7fc4ff':'#c8d4ee','center',a3)}
 var a4=fade('meas',t,.6);if(a4>0)tagbox('MEASURED WITH MICROSCOPES AT LOW TEMPERATURE',540,1600,22,'#7fe0ff',a4);
 txt('SCHEMATIC',900,200,20,'#7fa8d8','right',.8);
 post(t,.5)}
`,
  tip: `var LABELS=[{id:'t1',t:.4},{id:'write',w:'write',t:.8},{id:'tip',w:'tip',t:2.4},{id:'tun',w:'tunnel',t:7.6},{id:'read',w:'read',t:12.6}];
var ST=mkStars(19,500);
function state(t){var T0=rev.tun===undefined?1e9:rev.tun,d=t-T0;if(d<0)return 0;if(d<1.2)return 0;if(d<3.6)return -1;if(d<5.4)return 0;return 1}
function render(t){
 ctx.fillStyle='#03060f';ctx.fillRect(0,0,W,H);skyBG([6,10,26],[20,28,62]);
 setCam([Math.sin(t*.1)*2,3,7.4],[0,1.0,0],1250,540,880);STAR_R=800;drawStars(ST,t);
 var LP=[6,12,8],T0=rev.tun===undefined?1e9:rev.tun,d=t-T0,q=state(t);
 mesh(boxF([0,-.55,0],[6.4,.9,3]),{base:[96,110,150],light:LP,amb:.3,spec:.4,closed:true,edge:'rgba(170,190,240,.4)'});
 for(var i=-1;i<=1;i++){var p=[i*1.35,.35,0],fo=i===0;ball(p,.42,fo?qcol(q):COL.neu,{halo:fo&&q!==0,haloK:2.8})}
 var ty=lerp(5.6,2.5,sm(clamp((t-2.4)/2,0,1)))+.04*Math.sin(t*5);if(rev.tip!==undefined||t>2.4)tipMesh([0,ty,0],.5,.17,LP);
 // electron hops: in at T0+1.0 (tip -> atom), out at +3.6 (atom -> tip), another out at +5.4
 var hop=function(a,b,u){var p=V.lerp(a,b,u);p[1]+=Math.sin(u*Math.PI)*.5;electron(p,.14)};
 var tipP=[0,ty-.1,0],atP=[0,.45,0];
 if(d>.2&&d<1.2)hop(tipP,atP,clamp((d-.2)/1,0,1));if(d>3.6&&d<4.6)hop(atP,tipP,clamp(d-3.6,0,1));if(d>5.4&&d<6.4)hop(atP,tipP,clamp(d-5.4,0,1));
 flush();
 txt('08 · WRITING AND READING AN ATOM',60,200,26,'#9fc0ff','left',fade('t1',t,.6));
 var a0=vis('write',t,2.2);if(a0>0)tagbox('WRITE = ADD OR REMOVE ONE ELECTRON',540,330,26,'#ffffff',a0);
 var pt=proj([0,ty+1,0]),a1=fade('tip',t,.5);if(a1>0&&pt)callout(pt.x,pt.y,pt.x+150,pt.y-110,'NEEDLE-SHARP TIP','ABOUT 1 NM FROM THE ATOM',a1,'#ffe27a');
 var vv=d>.2&&d<3.6?'+ VOLTAGE PULSE':d>3.6?'− VOLTAGE PULSE':'VOLTAGE: OFF';
 var a2=fade('tun',t,.5),a2t=vis('tun',t,4.6);if(a2t>0)tagbox('ELECTRON TUNNELS ACROSS THE GAP',540,330,26,'#7fe0ff',a2t);if(a2>0){tagbox(vv,540,1400,26,'#ffd23f',a2);tagbox(q<0?'STATE: NEGATIVE (−)':q>0?'STATE: POSITIVE (+)':'STATE: NEUTRAL (0)',540,1470,30,q<0?'#7fc4ff':q>0?'#ff8a7a':'#c8d4ee',a2)}
 var a3=fade('read',t,.6);if(a3>0){tagbox('READ: TINY CURRENT OR FORCE DEPENDS ON CHARGE',540,330,24,'#9fe8a8',a3);ctx.save();ctx.globalAlpha=a3;ctx.fillStyle='rgba(6,14,30,.75)';ctx.fillRect(250,1500,580,70);ctx.strokeStyle='#9fe8a8';ctx.lineWidth=2;ctx.strokeRect(250,1500,580,70);var iv=q<0?.9:q>0?.2:.5;ctx.fillStyle='#9fe8a8';ctx.fillRect(262,1520,556*iv,30);ctx.restore();txt('SIGNAL',250,1490,20,'#9fe8a8','left',a3)}
 post(t,.5)}
`,
  delft: `var LABELS=[{id:'t1',t:.4},{id:'delft',w:'delft',t:1.6},{id:'cl',w:'chlorine',t:4.6},{id:'five',w:'five',t:9.4},{id:'minus',w:'minus',t:12.8},{id:'min',w:'minutes',t:15.8}];
var ST=mkStars(23,500),FR=rng(61),NB=6,NR=8,FLIP=[];for(var i=0;i<NB*NR;i++)FLIP.push(2+FR()*13);
function render(t){
 ctx.fillStyle='#03060f';ctx.fillRect(0,0,W,H);skyBG([6,10,26],[20,28,62]);
 setCam([Math.sin(t*.12)*1.6,lerp(11,8.5,sm(t/6)),lerp(8,6.4,sm(t/6))],[0,0,.2],1200,540,880);STAR_R=800;drawStars(ST,t);
 var LP=[6,14,8],SPc=.62;
 mesh(planeF([0,-.3,0],[5.2,0,0],[0,0,3.6],2,2),{base:[120,70,40],dark:[28,16,10],k:.9,light:LP,amb:.45,spec:.5,dbl:true,edge:'rgba(255,170,110,.25)'});
 for(var i=-8;i<=8;i++)for(var j=-5;j<=5;j++){if(Math.abs(i)<=6&&Math.abs(j)<=4)ball([i*.62*.5*2*.5*2/2,-.1,j*.62],.12,COL.cu,{a:.55});}
 var tt=rev.cl===undefined?1e9:rev.cl;
 for(var b=0;b<NB*NR;b++){var bi=b%NB,bj=Math.floor(b/NB),xa=(-NB+bi*2)*SPc*.5+(-.31),xb=xa+SPc,z=(bj-3.5)*SPc,st=(t>FLIP[b]&&t>tt)?1:(b%3?0:1),u=(t>FLIP[b]&&t>tt)?sm(clamp((t-FLIP[b])/.7,0,1)):0,
  from=(b%3?0:1),pos=from===0?lerp(xa,xb,u):lerp(xb,xa,u);if(t<tt){pos=from===0?xa:xb}
  ball([xa,.0,z],.07,[20,24,40],{a:.9});ball([xb,.0,z],.07,[20,24,40],{a:.9});ball([pos,.16,z],.21,COL.cl,{halo:1,haloK:2.2,haloA:.5})}
 // the tip visits one bit
 var vi=Math.floor(t*.6)%NB,vz=(Math.floor(t*.6/NB)%NR-3.5)*SPc;tipMesh([(-NB+vi*2)*SPc*.5+SPc*.2,1.4+.25*Math.sin(t*3),vz],.4,.14,LP);
 flush();
 txt('09 · THE REAL RECORD: DELFT, 2016',60,200,26,'#9fc0ff','left',fade('t1',t,.6));
 var a0=vis('delft',t,3.2);if(a0>0)tagbox('A 1-KILOBYTE ATOMIC MEMORY',540,330,28,'#ffffff',a0);
 var a1=vis('cl',t,4.6);if(a1>0)tagbox('1 BIT = ONE CHLORINE ATOM IN ONE OF TWO SPOTS',540,330,24,'#9fe8a8',a1);
 var a2=vis('five',t,3.2);if(a2>0)tagbox('≈ 500 TERABITS PER SQUARE INCH',540,330,28,'#ffd23f',a2);
 var a3=vis('minus',t,3);if(a3>0)tagbox('ONLY AT −196 °C, IN A VACUUM',540,330,28,'#7fc4ff',a3);
 var a4=fade('min',t,.6);if(a4>0)tagbox('READ / WRITE TOOK MINUTES',540,330,28,'#ff9a8a',a4);
 post(t,.5)}
`,
  math: `var LABELS=[{id:'t1',t:.4},{id:'math',w:'math',t:.6},{id:'terab',w:'terabits',t:5.2},{id:'hund',w:'hundreds',t:8},{id:'cube',w:'cube',t:11.2},{id:'ceil',w:'ceiling',t:17.4}];
var ST=mkStars(29,500),BARS=[['HDD','~1',1,[160,170,190]],['BEST FLASH','~24',24.3,[110,170,255]],['DELFT ATOMS','502',502,[130,235,160]],['1 TRIT / SURFACE ATOM','~6,900',6930,[255,214,90]]];
function hgt(v){return .5+Math.log10(v)*1.55}
function render(t){
 ctx.fillStyle='#03060f';ctx.fillRect(0,0,W,H);skyBG([6,10,26],[20,28,62]);
 var kc=sm((t-10.6)/2.4);setCam([lerp(0,3.6,kc),lerp(5,4.5,kc),lerp(15,16,kc)],[lerp(0,3,kc),lerp(3,3.4,kc),0],1000,540,880);STAR_R=800;drawStars(ST,t);
 var LP=[0,12,10];mesh(planeF([0,-.02,0],[10,0,0],[0,0,6],6,4),{base:[40,54,96],dark:[6,10,24],k:.6,light:LP,amb:.35,dbl:true,edge:'rgba(120,170,255,.18)'});flush();
 var g=[fade('t1',t,.8),fade('t1',t,1.6),fade('terab',t,1),fade('terab',t,1.8)];
 for(var i=0;i<4;i++){var h=hgt(BARS[i][2])*g[i]+.001,x=-4.8+i*2.6;if(i<3||g[i]>0)mesh(boxF([x,h/2,0],[1.8,h,1.8]),{base:BARS[i][3],light:LP,amb:.4,spec:.7,closed:true,edge:'rgba(240,250,255,.6)'})}
 // 1 cm cube of atoms
 if(kc>0){var A=7,s=.55;for(var x=0;x<A;x++)for(var y=0;y<A;y++)for(var z=0;z<A;z++){ball([7.4+(x-3)*s,3.2+(y-3)*s,(z-3)*s],.15,COL.si,{a:kc*.9})}var c=[7.4,3.2,0],h=2.2;[[-1,-1,-1],[1,-1,-1],[1,1,-1],[-1,1,-1],[-1,-1,1],[1,-1,1],[1,1,1],[-1,1,1]].map(function(v){return[c[0]+v[0]*h,c[1]+v[1]*h,c[2]+v[2]*h]});}
 flush();
 txt('10 · THE MATH',60,200,26,'#9fc0ff','left',fade('t1',t,.6));
 for(var i=0;i<4;i++){var q=proj([-4.8+i*2.6,0,1.2]),a=g[i];if(q&&a>0){txt(BARS[i][1]+' Tb/in²',q.x,q.y+44,i===3?22:24,'#ffffff','center',a);txt(BARS[i][0],q.x,q.y+80,i===3?15:19,'#9fb4d8','center',a)}}
 var a0=vis('math',t,4.4);if(a0>0)tagbox('DATA DENSITY, LOG SCALE (Tb PER SQ. INCH)',540,330,24,'#ffffff',a0);
 var a1=vis('terab',t,2.8);if(a1>0)tagbox('1 TRIT PER SURFACE ATOM ≈ 10 Tb PER mm²',540,330,24,'#ffd23f',a1);
 var a2=vis('hund',t,3);if(a2>0)tagbox('HUNDREDS OF TIMES THE BEST FLASH',540,330,28,'#9fe8a8',a2);
 var a3=fade('cube',t,.6);if(a3>0){tagbox('A 1-cm CUBE, EVERY ATOM = 1 TRIT',540,330,26,'#ffffff',a3);var cp=proj([7.4,3.2,0]);if(cp&&kc>.3){txt('≈ 10 ZETTABYTES',cp.x,cp.y-300,38,'#ffd23f','center',kc);txt('~ A TENTH OF THE WORLD\\'S DATA CREATED IN A YEAR',cp.x,cp.y-258,18,'#9fb4d8','center',kc)}}
 var a4=fade('ceil',t,.6);if(a4>0)tagbox('THEORETICAL CEILING, NOT A PRODUCT',540,1520,28,'#ff9a8a',a4);
 txt('MY ESTIMATE · ASSUMES ~6.8×10¹⁴ SURFACE ATOMS PER cm² AND 1.585 BITS PER TRIT',540,1585,17,'#7fa8d8','center',fade('terab',t,.8));
 post(t,.5)}
`,
  why: `var LABELS=[{id:'t1',t:.4},{id:'heat',w:'heat',t:2.6},{id:'slow',w:'slow',t:8.4},{id:'nb',w:'neighboring',t:12.2},{id:'surf',w:'surface',t:17.6}];
var ST=mkStars(37,500),NR=rng(8),Q0=[];for(var i=0;i<36;i++)Q0.push(NR()<.34?1:NR()<.5?0:-1);
function jit(i,t,amp,ax){return amp*Math.sin(t*(7+i%5)+i*1.7+ax)}
function render(t){
 ctx.fillStyle='#03060f';ctx.fillRect(0,0,W,H);skyBG([6,10,26],[20,28,62]);
 setCam([Math.sin(t*.1)*2,7.2,8.6],[0,0,0],1150,540,880);STAR_R=800;drawStars(ST,t);
 var T=sm(age('heat',t)/4)*(1-sm((t-8)/1.2)),amp=T*.2;var wrote=rev.slow===undefined?0:Math.floor(clamp((t-rev.slow)/.45,0,36));
 for(var i=0;i<6;i++)for(var j=0;j<6;j++){var k=i*6+j,p=[(i-2.5)*1.0+jit(k,t,amp,0),0,(j-2.5)*1.0+jit(k,t,amp,2)],q=Q0[k];
  if(T>.6&&Math.sin(t*3.1+k*2.3)>.82)q=-q||1;if(rev.slow!==undefined&&k>=wrote&&t>rev.slow)q=0;
  ball(p,.3,qcol(q),{halo:q!==0,haloK:2.2});var buried=[p[0]+.5,-.9,p[2]+.5];if(rev.surf!==undefined&&t>rev.surf-.5){ball(buried,.26,[80,96,150],{a:.5*fade('surf',t,.8)})}}
 // serial tip: visits one atom at a time
 if(rev.slow!==undefined){var kk=Math.min(35,wrote),ti=Math.floor(kk/6),tj=kk%6;tipMesh([(ti-2.5)*1.0,1.5,(tj-2.5)*1.0],.45,.14,[6,12,8])}
 // neighbours push on each other
 if(rev.nb!==undefined&&t>rev.nb){var a=fade('nb',t,.6);for(var i=0;i<5;i++){var p0=[(i-2.5),.0,-.5],p1=[(i-1.5),.0,-.5];line(V.add(p0,[.38,.55,0]),V.add(p1,[-.38,.55,0]),'rgba(255,120,100,'+(.9*a)+')',3);}}
 flush();
 txt('11 · WHY NOT YET?',60,200,26,'#9fc0ff','left',fade('t1',t,.6));
 var a0=vis('heat',t,4.8);if(a0>0)tagbox('HEAT SHAKES ATOMS · CHARGES SCRAMBLE',540,330,26,'#ff9a8a',a0);
 if(a0>0){var th=ctx;ctx.save();ctx.globalAlpha=a0;ctx.fillStyle='rgba(6,14,30,.75)';ctx.fillRect(110,1450,860,80);ctx.strokeStyle='#ff9a8a';ctx.lineWidth=2;ctx.strokeRect(110,1450,860,80);ctx.fillStyle='rgba(120,200,255,.3)';ctx.fillRect(140,1476,800,26);ctx.fillStyle=T>.5?'#ff6a5a':'#7fc4ff';ctx.fillRect(140,1476,800*clamp(T,.04,1),26);ctx.restore();txt(T>.5?'WARM: STATES FLIP':'COLD: STATES HOLD',540,1445,22,'#cfd6e6','center',a0)}
 var a1=vis('slow',t,4.2);if(a1>0)tagbox('ONE TIP, ONE ATOM AT A TIME = SLOW',540,330,26,'#ffd23f',a1);
 var a2=vis('nb',t,4.6);if(a2>0)tagbox('NEIGHBORING CHARGES PUSH ON EACH OTHER',540,330,24,'#ff8a7a',a2);
 var a3=fade('surf',t,.6);if(a3>0)tagbox('ONLY SURFACE ATOMS CAN BE REACHED',540,330,26,'#9fe0ff',a3);
 post(t,.5)}
`,
  alt: `var LABELS=[{id:'t1',t:.4},{id:'dna',w:'dna',t:1.2},{id:'glass',w:'glass',t:6},{id:'mag',w:'magnets',t:12}];
var ST=mkStars(41,500);
function render(t){
 ctx.fillStyle='#03060f';ctx.fillRect(0,0,W,H);skyBG([6,10,26],[20,28,62]);
 setCam([Math.sin(t*.12)*2,4.6,11.6],[0,2.2,0],1150,540,880);STAR_R=800;drawStars(ST,t);
 var LP=[0,14,12];
 mesh(planeF([0,-.02,0],[11,0,0],[0,0,7],6,4),{base:[40,54,96],dark:[6,10,24],k:.6,light:LP,amb:.35,dbl:true,edge:'rgba(120,170,255,.18)'});
 [-4.8,0,4.8].forEach(function(x){mesh(cylF([x,0,0],[x,.5,0],1.5,24),{base:[70,80,120],light:LP,amb:.4,spec:.6,closed:true,edge:'rgba(180,200,255,.5)'})});
 // DNA double helix
 var da=fade('dna',t,.8);if(da>0){for(var i=0;i<40;i++){var y=.8+i*.1,a=i*.5+t*.8,p1=[-4.8+Math.cos(a)*.7,y,Math.sin(a)*.7],p2=[-4.8-Math.cos(a)*.7,y,-Math.sin(a)*.7];ball(p1,.13,[110,200,255],{a:da});ball(p2,.13,[255,140,190],{a:da});if(i%2===0)line(p1,p2,'rgba(220,235,255,'+(.6*da)+')',2)}}
 // glass disc with glowing nano-structures
 var ga=fade('glass',t,.8);if(ga>0){var rr=rng(3);mesh(cylF([0,1.6,-.12],[0,1.6,.12],1.3,36),{base:[150,210,235],light:LP,amb:.45,spec:.9,alpha:.55*ga,closed:true,edge:'rgba(200,240,255,.7)'});for(var k=0;k<60;k++){var a=rr()*6.283,d=rr()*1.15;ball([Math.cos(a+t*.3)*d,1.6+Math.sin(a+t*.3)*d,0],.04,[255,214,120],{a:ga,halo:1,haloK:3})}}
 // single-atom magnet: atom + flipping spin arrow
 var ma=fade('mag',t,.8);if(ma>0){var up=Math.sin(t*1.4)>0,y0=1.8;ball([4.8,y0,0],.55,[150,200,255],{a:ma,halo:1});var d=up?1:-1;mesh(cylF([4.8,y0,0],[4.8,y0+d*1.1,0],.07,10),{base:[255,214,90],emissive:true,closed:true});mesh(coneF([4.8,y0+d*1.1,0],[4.8,y0+d*1.5,0],.2,12),{base:[255,214,90],emissive:true,closed:true})}
 flush();
 txt('12 · OTHER IDEAS ARE CLOSER',60,200,26,'#9fc0ff','left',fade('t1',t,.6));
 var P=function(x){return proj([x,.2,2.2])};
 var q1=P(-4.8),q2=P(0),q3=P(4.8);
 if(q1&&da>0){tagbox('DNA',q1.x,q1.y+40,28,'#9fe0ff',da);txt('~215 PETABYTES PER GRAM',q1.x,q1.y+92,20,'#cfeaff','center',da)}
 if(q2&&ga>0){tagbox('5D GLASS DISC',q2.x,q2.y+40,26,'#ffe27a',ga);txt('~360 TB, LASER-WRITTEN',q2.x,q2.y+92,20,'#cfeaff','center',ga);txt('LASTS BILLIONS OF YEARS (EST.)',q2.x,q2.y+124,17,'#9fb4d8','center',ga)}
 if(q3&&ma>0){tagbox('SINGLE-ATOM MAGNET',q3.x,q3.y+40,24,'#ffd23f',ma);txt('1 BIT = ONE ATOM\\'S SPIN',q3.x,q3.y+92,20,'#cfeaff','center',ma);txt('ONLY AT VERY LOW TEMPERATURE',q3.x,q3.y+124,17,'#9fb4d8','center',ma)}
 post(t,.5)}
`,
  end: `var LABELS=[{id:'t1',t:.4},{id:'yes',w:'yes',t:3.2},{id:'three',w:'three',t:6.4},{id:'cold',w:'extreme',t:12},{id:'dream',w:'dream',t:17},{id:'sub',w:'subscribe',t:19.6}];
var ST=mkStars(43,700),ER=rng(77),AT=[];for(var i=0;i<7*5*4;i++)AT.push(ER()<.34?1:ER()<.5?0:-1);
function render(t){
 ctx.fillStyle='#03060f';ctx.fillRect(0,0,W,H);skyBG([6,10,26],[22,28,66]);
 var ca=t*.2;setCam([Math.sin(ca)*10.5,lerp(5,3.4,sm(t/18)),Math.cos(ca)*10.5],[0,0,0],1050,540,900);STAR_R=800;drawStars(ST,t);
 var k=0,flipT=age('three',t);
 for(var x=0;x<7;x++)for(var y=0;y<5;y++)for(var z=0;z<4;z++){var p=[(x-3)*.95,(y-2)*.95,(z-1.5)*.95],q=AT[k++];if(flipT>0&&((k*7+Math.floor(flipT*2))%5===0))q=((k+Math.floor(flipT*2))%3)-1;if(x<6)bond(p,[(x-2)*.95,(y-2)*.95,(z-1.5)*.95],.16);if(y<4)bond(p,[(x-3)*.95,(y-1)*.95,(z-1.5)*.95],.16);ball(p,.3,qcol(q),{halo:q!==0,haloK:2.2})}
 flush();
 txt('13 · THE VERDICT',60,200,26,'#9fc0ff','left',fade('t1',t,.6));
 var a0=vis('t1',t,3);if(a0>0)tagbox('CAN ONE ATOM STORE DATA?',540,330,32,'#ffffff',a0);
 var a1=vis('yes',t,3.4);if(a1>0)big('YES, IN A LAB',540,360,64,'#4dff9a',a1);
 var a2=vis('three',t,5.4);if(a2>0)tagbox('SILICON DANGLING BONDS HAVE 3 CHARGE STATES',540,330,24,'#ffd23f',a2);
 var a3=vis('cold',t,4.8);if(a3>0)tagbox('NO LARGE TRIT MEMORY FOUND · ALL NEED COLD + A MICROSCOPE',540,330,20,'#ff9a8a',a3);
 var a4=vis('dream',t,2.6);if(a4>0)tagbox('FLASH STAYS FOR NOW · ATOMS ARE THE DREAM BEYOND',540,330,22,'#9fe0ff',a4);
 var a5=fade('sub',t,.6);if(a5>0){ctx.save();ctx.globalAlpha=a5;ctx.fillStyle='#e63946';ctx.fillRect(300,1400,480,110);ctx.strokeStyle='#fff';ctx.lineWidth=5;ctx.strokeRect(300,1400,480,110);ctx.restore();big('SUBSCRIBE',540,1475,62,'#ff9aa2',a5)}
 post(t,.55)}
`,
};

// -- real-photo queries and where each photo card appears --
const IMAGE_QUERIES = {
  "cross": "3D NAND flash cross section electron microscope",
  "die": "NAND flash memory chip die",
  "stm": "scanning tunneling microscope silicon surface atoms",
  "tip": "scanning tunneling microscope tip atoms",
  "delft": "TU Delft atomic memory chlorine atoms",
  "dna": "DNA data storage",
  "glass": "5D optical data storage glass disc"
};
const CARDS = {
  "flash": [
    {
      "img": "cross",
      "cap": "FLASH MEMORY UNDER AN ELECTRON MICROSCOPE",
      "w": "cells",
      "t": 2.2,
      "x": 690,
      "y": 430,
      "wd": 350,
      "rot": 4
    }
  ],
  "levels": [
    {
      "img": "die",
      "cap": "A REAL MEMORY CHIP",
      "w": "towers",
      "t": 8.4,
      "x": 50,
      "y": 430,
      "wd": 350,
      "rot": -4
    }
  ],
  "silicon": [
    {
      "img": "stm",
      "cap": "ATOMS SEEN WITH A TUNNELING MICROSCOPE",
      "w": "measured",
      "t": 16.6,
      "x": 690,
      "y": 430,
      "wd": 350,
      "rot": 3
    }
  ],
  "tip": [
    {
      "img": "tip",
      "cap": "A SCANNING TUNNELING MICROSCOPE",
      "w": "tip",
      "t": 2.4,
      "x": 690,
      "y": 430,
      "wd": 350,
      "rot": 3
    }
  ],
  "delft": [
    {
      "img": "delft",
      "cap": "ATOM-SCALE MEMORY RESEARCH (DELFT)",
      "w": "delft",
      "t": 1.6,
      "x": 690,
      "y": 430,
      "wd": 350,
      "rot": 4
    }
  ],
  "alt": [
    {
      "img": "dna",
      "cap": "DNA DATA STORAGE",
      "w": "dna",
      "t": 1.2,
      "x": 30,
      "y": 430,
      "wd": 320,
      "rot": -4
    },
    {
      "img": "glass",
      "cap": "5D GLASS STORAGE",
      "w": "glass",
      "t": 6,
      "x": 730,
      "y": 430,
      "wd": 320,
      "rot": 4
    }
  ]
};

const OV_CSS = `.rv{position:absolute;opacity:0;transform:translateY(40px) scale(.88);transition:opacity .45s ease,transform .6s cubic-bezier(.2,1.4,.4,1)}
.rv.on{opacity:1;transform:none}.rv.gone{opacity:0;transform:scale(.9);transition:all .35s}
.card{background:#f4efe2;padding:14px 14px 48px;box-shadow:0 22px 50px rgba(0,0,0,.65);position:relative}
.card img{width:100%;height:300px;object-fit:cover;display:block}
.cap{position:absolute;left:8px;right:8px;bottom:12px;text-align:center;font:700 15px 'DejaVu Sans Mono',monospace;color:#231b12}
.tape{position:absolute;left:50%;top:-16px;width:110px;height:34px;margin-left:-55px;background:rgba(255,226,140,.82);transform:rotate(-3deg)}`;
const OV_JS = `(function(){function n(w){return (w||'').toLowerCase().replace(/[^a-z0-9]/g,'')}
var E=[].slice.call(document.querySelectorAll('.rv[data-w]'));
window.addEventListener('apexframe',function(ev){var d=ev.detail||{},w=n(d.word),t=+d.t||0;E.forEach(function(e){
 if(!e.classList.contains('on')&&!e.classList.contains('gone')&&((e.getAttribute('data-w')===w)||(t>=parseFloat(e.getAttribute('data-t'))))){e.classList.add('on');e._t0=t}
 if(e.classList.contains('on')&&!e.classList.contains('gone')&&e._t0!==undefined&&t-e._t0>8)e.classList.add('gone')})})})();`;
function cardsHtml(key, img) {
    return (CARDS[key] || []).filter(c => img[c.img]).map(c =>
        `<div class="rv" data-w="${c.w}" data-t="${c.t}" style="left:${c.x}px;top:${c.y}px;width:${c.wd}px"><div class="card" style="transform:rotate(${c.rot}deg)"><div class="tape"></div><img src="${img[c.img]}"><div class="cap">${c.cap}</div></div></div>`).join('');
}
function cinematicScene(code, cards) {
    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><style>
  *{margin:0;padding:0;box-sizing:border-box}
  html,body{width:1080px;height:1920px;overflow:hidden;background:#000}
  canvas{position:absolute;left:0;top:0;width:1080px;height:1920px}
  ${OV_CSS}
</style></head><body><canvas id="c" width="1080" height="1920"></canvas>${cards}
<script>${ENGINE3D}
${code}
boot();
</script><script>${OV_JS}</script></body></html>`;
    return { type: 'html-record', html, audioSync: true, cursor: false, waitFor: '[data-ready="1"]', fps: 30,
        viewport: { width: 1080, height: 1920 }, x: 0, y: 0, width: 1080, height: 1920, fit: 'cover' };
}
const ORDER = ["hook", "flash", "levels", "flaws", "scale", "atom", "trit", "silicon", "tip", "delft", "math", "why", "alt", "end"];
const TRANS = ['fade','fade','wipe-left','fade','fade','wipe-up','fade','fade','wipe-left','fade','fade','wipe-up','fade','fade'];
function build(img) {
    return {
        output: { title: 'atom-storage', format: 'portrait', fps: 30, crf: 23, preset: 'medium' },
        defaults: { voice: 'am_adam', speed: 0.94, transition: 'fade', transitionDuration: 0.3 },
        scenes: ORDER.map((k, i) => ({ transition: TRANS[i], tts: { text: TTS[k], pauseAfter: .25 }, captions: false,
            layers: [{ type: 'background', color: '#000' }, cinematicScene(CODE[k], cardsHtml(k, img))] })),
    };
}
async function loadImages() {
    const img = {};
    for (const [k, q] of Object.entries(IMAGE_QUERIES)) {
        try { img[k] = await fetchImageRobust(q, { orientation: 'squarish', imageIndex: 0 }); } catch (e) { img[k] = null; }
    }
    return img;
}
const result = (async () => build(await loadImages()))();
result.build = build;
module.exports = result;
