// Shared pastel surfaces for dialogs and expandable content.
const palette=[{h:339,s:53,l:83},{h:97,s:33,l:81},{h:259,s:37,l:83},{h:44,s:83,l:79},{h:23,s:65,l:80},{h:199,s:57,l:83}];
const selector='dialog,details,dialog fieldset,dialog section,dialog .product-detail-purchase,dialog .customer-order,dialog .order-summary,dialog .summary-box,form#products > fieldset,form#categories > fieldset';
const assigned=new WeakMap();const used=new Set();let previous=-1;
const tiles=[
  '<path d="M-12 18 Q-6 6 0 18 T24 18 T48 18 T72 18"/>',
  '<circle cx="12" cy="12" r="4"/><circle cx="36" cy="36" r="4"/>',
  '<path d="M0 0L48 48M-24 0L24 48M24 0L72 48"/>',
  '<path d="M0 24L24 0L48 24L24 48Z"/>',
  '<path d="M8 12l6 3M32 8l-3 6M30 33l6 3M8 36l3-6"/>',
  '<path d="M8 16q0-8 8-8t8 8q0 8-8 8t-8-8M32 40q0-8 8-8t8 8"/>'
];
let previousPattern=-1;
function paint(element,force=false){
  if(assigned.has(element) && !force)return;
  const parent=element.parentElement?.closest('[data-candy-surface]');
  const parentFamily=parent ? assigned.get(parent) : -1;
  const choices=palette.map((_,i)=>i).filter(i=>i!==previous && i!==parentFamily);
  const family=choices[Math.floor(Math.random()*choices.length)];const base=palette[family];
  let color;
  do{color='hsl('+base.h+' '+(base.s+Math.random()*4).toFixed(3)+'% '+(base.l+Math.random()*4).toFixed(3)+'%)';}while(used.has(color));
  used.add(color);assigned.set(element,family);previous=family;
  element.dataset.candySurface='';element.style.backgroundColor=color;element.style.setProperty('--candy-surface',color);
  const patterns=tiles.map((_,i)=>i).filter(i=>i!==previousPattern && String(i)!==parent?.dataset.candyPattern);
  const pattern=patterns[Math.floor(Math.random()*patterns.length)];previousPattern=pattern;element.dataset.candyPattern=pattern;
  const svg='<svg xmlns="http://www.w3.org/2000/svg" width="48" height="48" viewBox="0 0 48 48"><g fill="none" stroke="#795358" stroke-opacity=".14" stroke-width="1.2" stroke-linecap="round">'+tiles[pattern]+'</g></svg>';
  element.style.backgroundImage='url("data:image/svg+xml,'+encodeURIComponent(svg)+'")';
  element.style.backgroundSize='48px 48px';element.style.backgroundRepeat='repeat';
  element.style.boxShadow=element.tagName==='DIALOG'?'0 24px 70px #392b4066, inset 0 2px 0 #fff6e8aa':'0 5px 0 #79535820, 0 10px 24px #59343d1c, inset 0 2px 0 #fff6e899';
}
function scan(root,force=false){
  if(root.nodeType!==1)return;
  if(root.matches(selector))paint(root,force);
  for(const element of root.querySelectorAll(selector))paint(element,force);
}
scan(document.body);
// Only new content is painted, so colors remain stable while typing or opening panels.
new MutationObserver(records=>{
  for(const record of records){
    if(record.type==='attributes'){if(record.target.open)scan(record.target,true);}
    else for(const node of record.addedNodes)scan(node);
  }
}).observe(document.body,{childList:true,subtree:true,attributes:true,attributeFilter:['open']});

const backToTop=document.createElement('button');backToTop.type='button';backToTop.id='back-to-top';backToTop.hidden=true;backToTop.setAttribute('aria-label','Vissza az oldal tetejére');backToTop.title='Vissza a tetejére';
backToTop.innerHTML='<svg viewBox="0 0 48 48" aria-hidden="true"><path class="sugar-gloss" d="M9 29Q6 16 17 10"/><path class="sugar-arrow" d="M15 26Q19 22 24 16Q29 22 33 26M24 17V34"/><path class="sugar-sprinkle" d="M10 19l3 2M34 12l-2 4M35 32l3-1"/></svg>';
backToTop.onclick=()=>window.scrollTo({top:0,behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth'});
document.body.append(backToTop);
let scrollFrame=false;
const updateBackToTop=()=>{backToTop.hidden=window.scrollY<350;scrollFrame=false;};
window.addEventListener('scroll',()=>{if(!scrollFrame){scrollFrame=true;requestAnimationFrame(updateBackToTop);}},{passive:true});updateBackToTop();
