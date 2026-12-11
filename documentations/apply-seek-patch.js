#!/usr/bin/env node
// Usage: node apply-seek-patch.js <in-config.js> <out-config.js>
// Rewrites every html-record layer whose HTML uses the standard apexframe
// reveal script so all motion is driven by video time instead of the real clock.
const fs = require('fs');
const path = require('path');
const [, , IN, OUT] = process.argv;
if (!IN || !OUT) { console.error('usage: node apply-seek-patch.js <in> <out>'); process.exit(1); }

const raw = fs.readFileSync(IN, 'utf8');
const cfg = require(path.resolve(IN));

const SEEK_SCRIPT = `<script>(function(){function n(w){return (w||'').toLowerCase().replace(/[^a-z0-9]/g,'')}
var E=[].slice.call(document.querySelectorAll('[data-w],[data-t]'));
var TL=[];
function mk(e,kf,dur,ease,t){var a=e.animate(kf,{duration:dur,easing:ease,fill:'forwards'});a.pause();a.currentTime=0;TL.push({a:a,t0:t})}
function seek(t){var all=document.getAnimations();
 for(var i=0;i<all.length;i++){var a=all[i];if(typeof CSSAnimation!=='undefined'&&a instanceof CSSAnimation){a.pause();a.currentTime=t*1000}}
 for(var j=0;j<TL.length;j++)TL[j].a.currentTime=Math.max(0,(t-TL[j].t0)*1000)}
seek(0);
window.addEventListener('apexframe',function(ev){var d=ev.detail||{},w=n(d.word),t=+d.t||0;E.forEach(function(e){var on=e.classList.contains('on'),gone=e.classList.contains('gone');
 var ew=e.getAttribute('data-w'),et=e.getAttribute('data-t'),hw=e.getAttribute('data-hw'),ht=e.getAttribute('data-ht');
 if(!on&&!gone&&((ew&&ew===w)||(et!==null&&t>=parseFloat(et)))){e.classList.add('on');
  mk(e,[{opacity:0},{opacity:1}],400,'ease',t);
  if(e.style.transform!=='none')mk(e,[{transform:'translateY(60px) scale(.82)'},{transform:'none'}],650,'cubic-bezier(.2,1.5,.4,1)',t)}
 if(on&&!gone&&((hw&&hw===w)||(ht!==null&&ht!==''&&t>=parseFloat(ht)))){e.classList.add('gone');
  mk(e,[{opacity:1},{opacity:0}],300,'ease',t);mk(e,[{transform:'none'},{transform:'scale(.7)'}],300,'ease',t)}});
 seek(t)});
document.body.setAttribute('data-ready','1')})();</script>`;

let patched = 0, skipped = 0;
cfg.scenes.forEach((sc, i) => (sc.layers || []).forEach((l) => {
  if (l.type !== 'html-record' || !l.html) return;
  if (!/apexframe/.test(l.html) || /a\.pause\(\);a\.currentTime=0/.test(l.html)) { skipped++; return; }
  let h = l.html;
  h = h.replace('.rv.gone{opacity:0!important;transform:scale(.7)!important;transition:all .3s}', '.rv.gone{opacity:0;transform:scale(.7)}');
  h = h.replace('</style>', '.rv{transition:none!important}</style>');
  const re = /<script>[\s\S]*?<\/script>/;
  if (!re.test(h)) throw new Error('scene ' + i + ': no <script> found');
  l.html = h.replace(re, () => SEEK_SCRIPT);
  patched++;
}));

const header = raw.split('\n').filter((x) => x.startsWith('//')).join('\n');
fs.writeFileSync(OUT, (header ? header + '\n' : '') + 'module.exports = ' + JSON.stringify(cfg) + ';\n');
console.log(`patched ${patched} layer(s), skipped ${skipped}`);
