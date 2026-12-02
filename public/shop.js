import '/surface-colors.js?v=3';
for (const id of ['drop-gloss','icing-depth','title-wobble','menu-drop-gloss']) {
  document.body.style.setProperty('--filter-'+id,'url("'+location.origin+location.pathname+'#'+id+'")');
}
const $ = id => document.getElementById(id);
const money = value => new Intl.NumberFormat('hu-HU',{style:'currency',currency:'HUF',maximumFractionDigits:0}).format(value);
let catalog = {products:[],categories:[]};
let cart = {};
let activeCoupon;
let customer = {};
let checkoutTotal = 0;
let orderId;
function button(label, click) {
  const node = document.createElement('button');
  node.textContent = label;
  node.onclick = click;
  return node;
}
function picture(image) {
  const node = document.createElement('img');
  node.src = (image.startsWith('/media/') || image.startsWith('https://')) ? image : '/' + image + '.png';
  node.alt = '';
  node.loading = 'lazy';
  node.decoding = 'async';
  return node;
}
function variantLabel(product){
  const attrs=JSON.parse(product.details?.attributes || '[]');
  return attrs.map(item=>item.value).join(' · ') || product.details?.packaging || product.name;
}
function variantQuantity(product){
  const label=variantLabel(product);const match=label.match(/(\d+(?:[.,]\d+)?)\s*(kg|g|gr|ml|l|liter|db)?\b/i);
  return match ? Number(match[1].replace(',','.')) * (/^(kg|l|liter)$/i.test(match[2]||'')?1000:1) : Infinity;
}
function compareVariants(a,b){return variantQuantity(a)-variantQuantity(b) || variantLabel(a).localeCompare(variantLabel(b),'hu',{numeric:true});}
function plainProductText(value='') {
  const html=value.replace(/<br\s*\/?s*>|<\/(?:p|div|li|h[1-6])>/gi,'\n').replace(/\r?\\n/g,'\n');
  return new DOMParser().parseFromString(html,'text/html').body.textContent.trim();
}
function uniqueProductSpecs(specs,selectedPackaging=''){
  const normalizeValue=value=>String(value).normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase().replace(/\s+/g,'').trim();
  const quantity=value=>{const m=normalizeValue(value).match(/^(\d+(?:[.,]\d+)?)(kg|g|gr|ml|l|db)?$/);return m?String(Number(m[1].replace(',','.'))*(/^(kg|l)$/.test(m[2]||'')?1000:1))+(m[2]==='kg'||m[2]==='gr'?'g':m[2]==='l'?'ml':m[2]||''):normalizeValue(value);};
  const seen=new Set();const result=[];
  if(selectedPackaging)seen.add('quantity:'+quantity(selectedPackaging));
  for(const [key,value] of specs){
    if(!value || !String(value).trim())continue;
    const kind=normalizeValue(key);const isQuantity=/^(kiszereles|tomeg|tomeg\(g\)|nettotoltotomeg|mennyiseg)$/.test(kind);
    const normalized=isQuantity ? 'quantity:'+quantity(kind==='tomeg(g)'?value+' g':value) : kind+':'+normalizeValue(value);
    if(seen.has(normalized))continue;
    seen.add(normalized);result.push([key,kind==='tomeg(g)'?value+' g':value]);
  }
  return result;
}
function openProduct(product) {
  let dialog=$('product-detail-dialog');
  if(!dialog){
    dialog=document.createElement('dialog');dialog.id='product-detail-dialog';document.body.append(dialog);
    let pointerStartedOutside=false;
    const outside=event=>{const rect=dialog.getBoundingClientRect();return event.clientX<rect.left || event.clientX>rect.right || event.clientY<rect.top || event.clientY>rect.bottom;};
    dialog.addEventListener('pointerdown',event=>{pointerStartedOutside=event.target===dialog && outside(event);});
    dialog.addEventListener('click',event=>{
      if(pointerStartedOutside && event.target===dialog && outside(event))dialog.close();
      pointerStartedOutside=false;
    });
  }
  dialog.replaceChildren();dialog.setAttribute('aria-labelledby','product-detail-title');
  const close=button('×',()=>dialog.close());close.className='outline product-detail-close';close.setAttribute('aria-label','Bezárás');
  const title=document.createElement('h2');title.id='product-detail-title';title.textContent=product.name;
  const layout=document.createElement('div');layout.className='product-detail-layout';
  const gallery=document.createElement('div');gallery.className='product-detail-gallery';
  const mainImage=picture(product.image || 'ingredients');mainImage.alt=product.name;gallery.append(mainImage);
  const images=[...new Set([product.image,...JSON.parse(product.details?.images || '[]')].filter(Boolean))];
  if(images.length>1){const thumbs=document.createElement('div');thumbs.className='product-detail-thumbnails';for(const src of images){const pick=button('',()=>{mainImage.src=picture(src).src;});pick.setAttribute('aria-label','Termékkép megnyitása');pick.append(picture(src));thumbs.append(pick);}gallery.append(thumbs);}
  const purchase=document.createElement('div');purchase.className='product-detail-purchase';
  const variants=catalog.products.filter(item=>item.details?.sourceParent===product.id && item.details?.sourceArchived!=='1').sort(compareVariants);
  let selected=variants.find(item=>item.stock>0 && item.details?.sourcePriceMissing!=='1') || variants[0] || product;
  const price=document.createElement('strong');price.className='product-detail-price';
  const stock=document.createElement('p');stock.className='product-detail-stock';
  const data=document.createElement('div');data.className='product-detail-data';
  const add=button('Kosárba',()=>{dialog.close();if($('favorites-dialog').open)$('favorites-dialog').close();change(selected,1);});
  const update=()=>{
    const details={...product.details,...Object.fromEntries(Object.entries(selected.details || {}).filter(([,value])=>value!==''))};
    price.textContent=details.sourcePriceMissing==='1'?'Ár egyeztetés alatt':money(selected.price);
    stock.textContent=selected.stock>0?'Készleten: '+selected.stock+' db':'Jelenleg nem elérhető';
    add.disabled=!selected.stock || details.sourcePriceMissing==='1';
    data.replaceChildren();
    for(const [heading,value] of [['Röviden',details.shortDescription],['A termékről',details.description || product.details?.description],['Vásárlási tudnivalók',details.purchaseNote]]){
      if(!value)continue;const section=document.createElement('section');const h=document.createElement('h3');h.textContent=heading;const text=document.createElement('div');text.className='product-description-text';text.textContent=plainProductText(value);section.append(h,text);data.append(section);
    }
    const specs=[['Kategória',categoryAncestors(product.category).map(item=>item.name).join(' / ')],['Kiszerelés',variants.length?'':details.packaging],['Márka',details.brand],['Származási hely',details.origin],['Cikkszám',details.sku],['Vonalkód / GTIN',details.barcode],['Tömeg (g)',variants.length && /\b(?:g|kg)\b/i.test(variantLabel(selected))?'':details.weight],['Hosszúság (cm)',details.length],['Szélesség (cm)',details.width],['Magasság (cm)',details.height],['Címkék',details.tags],['Szállítási osztály',details.shippingClass],['Akciós ár (Ft)',details.salePrice],['Akció kezdete',details.saleStart],['Akció vége',details.saleEnd],...[...JSON.parse(selected.details?.attributes || '[]'),...JSON.parse(product.details?.attributes || '[]').filter(item=>!variants.length || !/tömeg|kiszerelés|mennyiség|töltőtömeg/i.test(item.name))].map(item=>[item.name,item.value])].filter(([key,value])=>value && String(value).trim());
    const cleanSpecs=uniqueProductSpecs(specs,variants.length?variantLabel(selected):'');
    if(cleanSpecs.length){const section=document.createElement('section');const h=document.createElement('h3');h.textContent='Termékadatok';const dl=document.createElement('dl');const seen=new Set();for(const [key,value] of cleanSpecs){if(seen.has(key+value))continue;seen.add(key+value);const row=document.createElement('div');const dt=document.createElement('dt');dt.textContent=key;const dd=document.createElement('dd');dd.textContent=value;row.append(dt,dd);dl.append(row);}section.append(h,dl);data.append(section);}
  };
  if(variants.length){const label=document.createElement('label');label.textContent='Kiszerelés / változat';const select=document.createElement('select');for(const variant of variants)select.append(new Option(variantLabel(variant),variant.id));select.value=selected.id;select.onchange=()=>{selected=variants.find(item=>item.id===select.value);update();};label.append(select);purchase.append(label);}
  purchase.append(price,stock,add);layout.append(gallery,purchase);dialog.append(close,title,layout,data);update();dialog.showModal();
}
function renderProducts(root, products) {
  root.replaceChildren(...products.filter(product=>product.details?.sourceArchived!=='1' && (root.id==='favorites-list' || product.details?.sourceType!=='variation')).map((product,index)=>{
    const card=document.createElement('article');card.className='card compact-product';card.style.setProperty('--enter',Math.min(index,7)*50+'ms');
    const open=button('',()=>openProduct(product));open.className='product-open';
    if(product.image)open.append(picture(product.image));
    const title=document.createElement('h3');title.textContent=product.name;open.append(title);
    const favorite=button(customer.favorites?.includes(product.id)?'♥':'♡',()=>toggleFavorite(product.id,favorite));favorite.className='outline product-favorite';favorite.setAttribute('aria-label','Kedvenc megjelölése: '+product.name);favorite.setAttribute('aria-pressed',Boolean(customer.favorites?.includes(product.id)));favorite.title='Kedvencek';
    card.append(open,favorite);return card;
  }));
}
const normalize = text => text.normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase().trim();
const categoryColors = ['#e9afc6','#c4d9b8','#c9c1e3','#f4d58f','#edbb9b'];
const categoryColorById = new Map();
function categoryAncestors(id) {
  const result=[]; const seen=new Set();
  while (id && !seen.has(id)) { seen.add(id); const item=catalog.categories.find(row=>row.id===id); if(!item) break; result.unshift(item); id=item.parent; }
  return result;
}
if(document.body.dataset.page==='home'){
  $('toggle-categories').hidden=true;
  $('category-panel').classList.add('is-open');
  $('category-panel').inert=false;
  $('toggle-categories').setAttribute('aria-expanded','true');
}
$('toggle-categories').onclick = () => {
  if(document.body.dataset.page==='home')return;
  const toggle = $('toggle-categories');
  const open = toggle.getAttribute('aria-expanded') !== 'true';
  toggle.setAttribute('aria-expanded',String(open));
  $('category-panel').classList.toggle('is-open',open);
  $('category-panel').inert = !open;
};
function renderCategories() {
  const selected = catalog.categories.find(item => item.id === $('category').value);
  const children = catalog.categories.filter(item=>(item.parent || '') === (selected?.id || ''))
    .sort((a,b)=>Number(/^Egyéb(?: cukrászati anyagok)?$/i.test(a.name))-Number(/^Egyéb(?: cukrászati anyagok)?$/i.test(b.name)));
  const root = $('categories');
  root.replaceChildren();
  const navigation = $('category-navigation');
  navigation.replaceChildren();
  if (selected) {
    const back = button('‹ Vissza',() => {
      $('category').value = selected.parent || '';
      filter();
    });
    back.className = 'category-back';
    back.title='Vissza az előző kategóriaszintre';
    back.setAttribute('aria-label','Vissza az előző kategóriaszintre');
    navigation.append(back);

  }
  for (const item of children) {
    const node = button('',() => {
      if (document.body.dataset.page === 'home') { location.href='/termekek?category='+encodeURIComponent(item.id); return; }
      $('category').value = item.id;
      $('search').reset();
      filter();
    });
    const label = document.createElement('strong');
    label.textContent = item.name;
    node.className = 'category-block';
    if (!categoryColorById.has(item.id)) categoryColorById.set(item.id,categoryColors[Math.floor(Math.random()*categoryColors.length)]);
    node.style.backgroundColor = categoryColorById.get(item.id);
    node.append(label);
    root.append(node);
  }
}
const productsPerPage=20;
let productPage=1;
let previousProductFilter='';
function filter(requestedPage) {
  const query = normalize($('search').querySelector('input').value);
  const category = $('category').value;
  const key=JSON.stringify([query,category]);
  if(key!==previousProductFilter)productPage=1;
  previousProductFilter=key;
  if(Number.isInteger(requestedPage))productPage=requestedPage;
  const matchingParents=new Set(catalog.products.filter(product=>normalize(product.name).includes(query)).map(product=>product.details?.sourceParent || product.id));
  const products = catalog.products.filter(product => product.details?.sourceType!=='variation' && product.details?.sourceArchived!=='1' && (!category || categoryAncestors(product.category).some(item=>item.id===category)) && matchingParents.has(product.id));
  const pages=Math.max(1,Math.ceil(products.length/productsPerPage));
  productPage=Math.max(1,Math.min(productPage,pages));
  renderCategories();
  renderProducts($('products'),products.slice((productPage-1)*productsPerPage,productPage*productsPerPage));
  const pager=$('product-pagination');pager.replaceChildren();pager.hidden=pages<=1;
  if(pages>1){
    const go=page=>{filter(page);$('products').scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'instant':'smooth',block:'start'});};
    const previous=button('Előző',()=>go(productPage-1));previous.disabled=productPage===1;pager.append(previous);
    const indexes=[...new Set([1,...Array.from({length:5},(_,i)=>productPage+i-2).filter(n=>n>1 && n<pages),pages])].sort((a,b)=>a-b);
    let last=0;
    for(const page of indexes){
      if(last && page-last>1){const dots=document.createElement('span');dots.textContent='…';dots.setAttribute('aria-hidden','true');pager.append(dots);}
      const item=button(String(page),()=>go(page));item.setAttribute('aria-label',page+'. oldal');if(page===productPage)item.setAttribute('aria-current','page');pager.append(item);last=page;
    }
    const next=button('Következő',()=>go(productPage+1));next.disabled=productPage===pages;pager.append(next);
    const status=document.createElement('span');status.className='pagination-status';status.setAttribute('role','status');status.textContent=productPage+'. / '+pages+' oldal · '+products.length+' termék';pager.append(status);
  }
  if(!products.length){const empty=document.createElement('p');empty.className='products-empty';empty.textContent='Nincs találat a kiválasztott feltételekkel.';$('products').append(empty);}
}
let cartWork = Promise.resolve();
function syncCart(data) {
  const request = cartWork.then(async () => {
    const response = await fetch('/api/cart',data ? {
      method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(data),
    } : undefined);
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    cart = result.items;
    renderCart();
  });
  cartWork = request.catch(() => {});
  return request;
}
async function change(product, step) {
  try {
    await syncCart({id:product.id,step});
    orderId = undefined;
    const count = $('count');
    count.classList.remove('pop');
    void count.offsetWidth;
    count.classList.add('pop');
    if (step > 0 && !$('cart').open) $('cart').showModal();
  } catch {
    if (!$('cart').open) $('cart').showModal();
    $('coupon-status').textContent = 'A kosár módosítása sikertelen. Próbáld újra.';
  }
}
function renderCart() {
  let total=0, count=0, highest=0, targeted=0;
  const lines = [];
  for (const product of catalog.products) {
    const quantity = Math.min(product.stock,cart[product.id] || 0);
    if (!quantity) continue;
    count += quantity;
    total += quantity * product.price;
    highest = Math.max(highest,product.price);
    if (product.id === activeCoupon?.product) targeted += quantity * product.price;
    const line = document.createElement('article');
    line.className = 'cart-row';
    if (product.image) line.append(picture(product.image));
    const detail = document.createElement('div');
    const title = document.createElement('strong');
    title.textContent = product.name;
    const price = document.createElement('small');
    price.textContent = money(product.price) + ' / db';
    detail.append(title,price);
    const controls = document.createElement('div');
    controls.className = 'cart-quantity';
    const minus = button('−',() => change(product,-1));
    const plus = button('+',() => change(product,1));
    minus.setAttribute('aria-label',product.name + ' mennyiségének csökkentése');
    plus.setAttribute('aria-label',product.name + ' mennyiségének növelése');
    plus.disabled = quantity >= product.stock;
    controls.append(minus,String(quantity),plus);
    const sum = document.createElement('strong');
    sum.textContent = money(quantity * product.price);
    const remove = button('Törlés',() => change(product,-quantity));
    remove.className = 'outline cart-remove';
    line.append(detail,controls,sum,remove);
    lines.push(line);
  }
  $('cart-lines').replaceChildren(...lines);
  $('count').textContent = count;
  const eligible = activeCoupon?.scope === 'product' ? targeted : activeCoupon?.scope === 'highest' ? highest : total;
  const discount = activeCoupon ? Math.round(eligible * activeCoupon.percent / 100) : 0;
  checkoutTotal = total - discount;
  document.getElementById('checkout-open').disabled = count === 0;
  document.getElementById('coupon-form').hidden = count === 0;
  if (!count) document.getElementById('cart-lines').textContent = 'A kosarad üres. Válassz valamit a kínálatból!';
  $('remove-coupon').hidden = !activeCoupon;
  $('coupon-status').textContent = activeCoupon ? (eligible ? 'Kedvezmény: −' + money(discount) : 'A kupon a kosár jelenlegi tartalmára nem érvényes.') : '';
  $('total').textContent = count ? 'Összesen ' + money(total - discount) : 'A kosár üres.';
}
$('open-cart').onclick = () => $('cart').showModal();
$('category').onchange = filter;
$('search').onsubmit = event => { event.preventDefault(); if ($('search-dialog').open) $('search-dialog').close(); filter(); $('catalog').scrollIntoView(); };
const searchInput = $('search').querySelector('input');
const suggestions = $('search-suggestions');
function suggestProducts() {
  const query = normalize(searchInput.value);
  const matches = [...query].length < 3 ? [] : [...new Set(
    catalog.products.filter(product => normalize(product.name).includes(query)).map(product => product.name)
  )].slice(0, 8);
  suggestions.replaceChildren(...matches.map(name => button(name, () => {
    searchInput.value = name;
    $('category').value = '';
    $('search').requestSubmit();
  })));
  suggestions.hidden = !matches.length;
}
searchInput.addEventListener('input', suggestProducts);
$('search-dialog').addEventListener('close', () => {
  suggestions.hidden = true;
});

try {
  const response = await fetch('/api/catalog');
  if (!response.ok) throw new Error();
  catalog = await response.json();
  document.getElementById('search').querySelector('input').value = new URLSearchParams(location.search).get('q') ?? '';
  if (document.getElementById('search-dialog').open) suggestProducts();

  const initialCategory = new URLSearchParams(location.search).get('category');
  if (catalog.categories.some(item => item.id === initialCategory)) document.getElementById('category').value = initialCategory;
  const weekly = catalog.products.filter(product => product.weekly);
  renderProducts($('offers'),weekly);
  if (!weekly.length) $('offers').textContent = 'Jelenleg nincs heti ajánlat.';
  filter();
  renderCart();
} catch { document.getElementById('products').textContent = 'A kínálat betöltése sikertelen.'; }


function addFrosting(section) {
  const frosting = document.createElement('div');
  frosting.className = 'frosting bottom';
  frosting.setAttribute('aria-hidden', 'true');
  const drops = [[4,5.2,15],[14,4.6,12],[24,6.1,16],[36,4.8,13],[45,5.6,15],[57,6.3,12],[69,4.7,16],[79,6,14],[92,5.2,12]];
  drops.forEach(([x,width,height]) => {
    const sway = (Math.random() < .5 ? -1 : 1) * (1 + Math.random() * 2);
    const drop = document.createElement('i');
    drop.style.cssText = `--x:${x}%;--w:clamp(9px,${width}vw,64px);--h:${height}px;--curve:55%;--time:${4 + Math.random() * 4}s;--delay:${-Math.random() * 7}s;--sway:${sway}px`;
    const gloss = document.createElement("span");
    gloss.className = "glossy-drop";
    gloss.append(drop);
    frosting.append(gloss);
  });
  const colors = ['#fa649f','#ffbf36','#50b4e9','#f2d1a8'];
  [2,6,10,15,18,23,27,32,35,39,43,46,50,54,59,63,67,71,75,79,83,87,91,95,98].forEach((x,index) => {
    const sprinkle = document.createElement('b');
    sprinkle.style.cssText = `--x:${x}%;--turn:${[34,-36,58,-18,12][index % 5]}deg;--color:${colors[index % colors.length]};--delay:${-index * .27}s`;
    frosting.append(sprinkle);
  });
  section.append(frosting);
}

addFrosting(document.querySelector('.hero'));

addFrosting(document.querySelector('#weekly'));
addFrosting(document.querySelector('.custom'));
addFrosting(document.querySelector('#catalog'));
for (const section of document.querySelectorAll('.home-info')) {
  addFrosting(section);
  if (section.querySelector(':scope > .section-lighting')) continue;
  const lighting = document.createElement('div');
  lighting.className = 'section-lighting';
  lighting.setAttribute('aria-hidden','true');
  section.prepend(lighting);
}
addFrosting(document.querySelector('#cake-intro'));

addFrosting(document.querySelector('header'));
if ('IntersectionObserver' in window && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      if (!entry.isIntersecting) continue;
      entry.target.classList.replace('motion-pending','motion-reveal');
      observer.unobserve(entry.target);
    }
  }, {rootMargin:'0px 0px -36px'});
  for (const section of document.querySelectorAll('#weekly,#custom,#catalog')) {
    section.classList.add('motion-pending');
    observer.observe(section);
    section.addEventListener('focusin',() => {
      section.classList.remove('motion-pending');
      observer.unobserve(section);
    },{once:true});
  }
}

$('open-search').onclick = () => {
  $('search-dialog').showModal();
  $('search').querySelector('input').focus();
};



const palette = [
  ['#e9afc6','#ac6987'],
  ['#c4d9b8','#839c73'],
  ['#c9c1e3','#9480b3'],
  ['#f4d58f','#b38542'],
  ['#edbb9b','#ae745c'],
];
for (let index = palette.length - 1; index > 0; index--) {
  const swap = Math.floor(Math.random() * (index + 1));
  [palette[index],palette[swap]] = [palette[swap],palette[index]];
}
document.querySelectorAll('.masthead nav > :is(a,.nav-search)').forEach((item,index) => {
  const [glaze,rim] = palette[index % palette.length];
  item.style.setProperty('--glaze',glaze);
  item.style.setProperty('--rim',rim);
});
document.querySelectorAll('.categories button').forEach((item,index) => {
  item.style.backgroundColor = palette[(index + 2) % palette.length][0];
});

for (const section of document.querySelectorAll('body:has(.hero) :is(header,main > section,footer)')) {
  const namespace = 'http://www.w3.org/2000/svg';
  for (const side of ['left','right']) {
    const rail = document.createElementNS(namespace,'svg');
    rail.setAttribute('class','section-rail ' + side);
    rail.setAttribute('aria-hidden','true');
    rail.setAttribute('viewBox','0 0 14 100');
    rail.setAttribute('preserveAspectRatio','none');
    const path = document.createElementNS(namespace,'path');
    path.setAttribute('d','M 0 0 H 5 C 5 18 10 30 6 50 C 3 70 9 82 5 100 H 0 Z');
    rail.append(path);
    section.prepend(rail);
  }
}

for (const heading of document.querySelectorAll('main > section :is(h1,h2)')) {
  const label = document.createElement('span');
  label.className = 'title-icing';
  label.append(...heading.childNodes);
  heading.append(label);
}

const titleMotion = document.getElementById('title-motion');
const titleMotionPreference = matchMedia('(prefers-reduced-motion: reduce)');
function updateTitleMotion() {
  if (titleMotionPreference.matches) titleMotion?.endElement?.();
  else titleMotion?.beginElement?.();
}
updateTitleMotion();
titleMotionPreference.addEventListener?.('change',updateTitleMotion);
for (const section of document.querySelectorAll('header, main > section, footer')) {
  if (section.querySelector(':scope > .section-lighting')) continue;
  const lighting = document.createElement('div');
  lighting.className = 'section-lighting';
  lighting.setAttribute('aria-hidden', 'true');
  section.prepend(lighting);
}

const headerIcing = document.querySelector('header > .frosting');
const headerPatternObserver = new ResizeObserver(([entry]) => {
  for (const drop of headerIcing.querySelectorAll('i')) {
    const fraction = parseFloat(drop.style.getPropertyValue('--x')) / 100;
    drop.style.setProperty('--grid-x',(-fraction * entry.contentRect.width) + 'px');
  }
});
headerPatternObserver.observe(headerIcing);

const touchLayout = matchMedia('(pointer:coarse), (max-width:760px)').matches;
function blendGlaze(from,to,amount) {
  const channels = [1,3,5].map(offset => {
    const start = parseInt(from.slice(offset,offset+2),16);
    const end = parseInt(to.slice(offset,offset+2),16);
    return Math.round(start + (end-start)*amount).toString(16).padStart(2,'0');
  });
  return '#'+channels.join('');
}
for (const [index,item] of [...document.querySelectorAll('.masthead nav > :is(a,.nav-search), #profile-admin, #open-cart')].entries()) {
  const namespace = 'http://www.w3.org/2000/svg';
  const icing = document.createElementNS(namespace,'svg');
  icing.setAttribute('class','menu-icing');
  icing.setAttribute('aria-hidden','true');
  icing.setAttribute('viewBox','-2 -38 104 58');
  icing.setAttribute('preserveAspectRatio','none');
  const style = getComputedStyle(item);
  const glaze = style.getPropertyValue('--glaze').trim() || '#f4d58f';
  const rim = style.getPropertyValue('--rim').trim() || '#b38542';
  const gradient = document.createElementNS(namespace,'linearGradient');
  gradient.id = 'menu-glaze-' + index;
  gradient.setAttribute('x2','0%');
  gradient.setAttribute('y2','100%');
  for (const [offset,tone] of [['0%','highlight'],['55%','mid'],['100%','shadow']]) {
    const stop = document.createElementNS(namespace,'stop');
    stop.setAttribute('offset',offset);
    stop.setAttribute('stop-color',tone === 'highlight' ? blendGlaze(glaze,'#fff2ce',.62) : tone === 'shadow' ? blendGlaze(glaze,rim,.5) : glaze);
    gradient.append(stop);
  }
  const defs = document.createElementNS(namespace,'defs');
  defs.append(gradient);
  icing.append(defs);

  const shape = depth => `M0 4 C7 4 8 ${14+depth} 17 ${14+depth} S26 7 33 7 C40 7 41 ${16+depth} 50 ${16+depth} S60 6 67 6 C73 6 74 ${13+depth} 83 ${13+depth} S94 4 100 4 C98 -5 102 -14 100 -23 Q100 -36 87 -35 C73 -33 63 -37 50 -36 S26 -33 13 -35 Q0 -36 0 -23 C2 -14 -2 -5 0 4 Z`;
  const shine = depth => `M11 ${10+depth} Q16 ${14+depth} 22 ${10+depth} M44 ${12+depth} Q50 ${16+depth} 56 ${11+depth} M77 ${9+depth} Q83 ${13+depth} 89 ${9+depth}`;
  if (touchLayout) {
    const image = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-2 -38 104 58" preserveAspectRatio="none"><defs><linearGradient id="g" x2="0" y2="1"><stop stop-color="${blendGlaze(glaze,'#fff2ce',.62)}"/><stop offset=".55" stop-color="${glaze}"/><stop offset="1" stop-color="${blendGlaze(glaze,rim,.5)}"/></linearGradient></defs><path d="${shape(0)}" fill="url(#g)" stroke="${rim}" vector-effect="non-scaling-stroke"/><path d="${shine(0)}" fill="none" stroke="white" stroke-linecap="round" opacity=".7" vector-effect="non-scaling-stroke"/></svg>`;
    item.style.setProperty('--mobile-menu-image','url("data:image/svg+xml,'+encodeURIComponent(image)+'")');
    item.classList.add('mobile-menu-glaze','has-menu-icing');
    continue;
  }
  const preference = matchMedia('(prefers-reduced-motion: reduce)');
  for (const [name,draw] of [['fill',shape],['rim',shape],['glint',shine]]) {
    const path = document.createElementNS(namespace,'path');
    path.setAttribute('class','icing-'+name);
    if (name === 'fill') path.setAttribute('fill','url(#'+gradient.id+')');
    path.setAttribute('d',draw(0));
    icing.append(path);

    const motion = document.createElementNS(namespace,'animate');
    motion.setAttribute('attributeName','d');
    motion.setAttribute('values',[0,-2,2,0].map(draw).join(';'));
    motion.setAttribute('dur','6s');
    motion.setAttribute('repeatCount','indefinite');
    motion.setAttribute('begin','indefinite');
    path.append(motion);
    preference.addEventListener?.('change',() => preference.matches ? motion.endElement?.() : motion.beginElement?.());
  }
  item.prepend(icing);
  item.classList.add('has-menu-icing');
  if (!preference.matches) for (const motion of icing.querySelectorAll('animate')) motion.beginElement?.();
}
async function loadNotice() {
  const response = await fetch('/api/site');
  if (!response.ok) return;
  const {text,enabled} = await response.json();
  if (!enabled || !text) return;
  const notice = $('shop-notice');
  notice.querySelector('span').textContent = text;
  notice.hidden = false;
  const track = notice.querySelector('.notice-track');
  const label = track.firstElementChild;
  const observer = new ResizeObserver(() => {
    const distance = Math.max(0,label.offsetWidth - track.clientWidth);
    track.classList.toggle('notice-overflows',distance > 0);
    track.style.setProperty('--notice-distance',-distance + 'px');
    track.style.setProperty('--notice-duration',Math.max(5,distance / 24) + 's');
  });
  observer.observe(track);
  observer.observe(label);
}
loadNotice().catch(() => {});

const couponForm = $('coupon-form');
couponForm.onsubmit = async event => {
  event.preventDefault();
  const submit = couponForm.querySelector('button');
  submit.disabled = true;
  try {
    const response = await fetch('/api/coupon',{
      method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({code:couponForm.elements.code.value}),
    });
    const result = await response.json();
    if (!response.ok) throw new Error(result.error);
    activeCoupon = {...result,code:couponForm.elements.code.value.trim()};
    orderId = undefined;
    renderCart();
  } catch (error) { $('coupon-status').textContent = error.message; }
  finally { submit.disabled = false; }
};
$('remove-coupon').onclick = () => {
  activeCoupon = undefined;
  orderId = undefined;
  couponForm.reset();
  renderCart();
};

const checkoutForm = $('checkout-form');
let checkoutOptions = {};
fetch('/api/checkout').then(response => response.json()).then(options => {
  checkoutOptions = options;
  if ($('checkout').open) updateDelivery();
}).catch(() => {});
function shippingPrice() {
  const mode = checkoutForm.elements.delivery.value;
  return mode === 'courier' ? checkoutOptions.courierFee : mode === 'post' ? checkoutOptions.postFee : null;
}
function deliveryTotal() { return Number.isInteger(shippingPrice()) && Number.isInteger(checkoutOptions.codFee) ? shippingPrice() + checkoutOptions.codFee : 0; }
function updateDelivery() {
  const mode = checkoutForm.elements.delivery.value;
  const post = mode === 'post';
  const configured = Number.isInteger(shippingPrice()) && Number.isInteger(checkoutOptions.codFee);
  const different = post || (mode === 'courier' && checkoutForm.elements.different.checked);
  $('different-address').hidden = mode !== 'courier';
  $('shipping-fields').hidden = !different;
  $('shipping-street-label').textContent = post ? 'Posta neve és címe' : 'Utca, házszám';
  for (const input of $('shipping-fields').querySelectorAll('input')) {
    input.required = different;
    input.disabled = !different;
  }
  $('checkout-payment').textContent = configured
    ? 'Utánvét · Szállítás ' + money(shippingPrice()) + ' · Utánvétdíj ' + money(checkoutOptions.codFee)
    : mode ? 'Ehhez a szállítási módhoz még nincs beállítva díj.' : 'Válassz szállítási módot.';
  showReview();
  if (checkoutOptions.preview) document.getElementById("checkout-payment").textContent = "Publikus előnézet. A rendelésleadás szünetel.";
  if (!configured || checkoutOptions.preview) checkoutForm.querySelector('.checkout-actions button:last-child').disabled = true;
}
checkoutForm.elements.delivery.onchange = updateDelivery;
checkoutForm.elements.different.onchange = updateDelivery;
function checkoutAddress(data, prefix) {
  return Object.fromEntries(['name','postal','city','street'].map(field => [field,data.get(prefix+'-'+field)]));
}

function orderItems() {
  return catalog.products.flatMap(product => {
    const quantity = Math.min(product.stock,cart[product.id] || 0);
    return quantity ? [{id:product.id,quantity,name:product.name,price:product.price}] : [];
  });
}
function showReview() {
  $('checkout-items').replaceChildren(...orderItems().map(item => {
    const row = document.createElement('li');
    row.textContent = item.quantity + ' × ' + item.name + ' · ' + money(item.price * item.quantity);
    return row;
  }));
  $('checkout-total').textContent = 'Fizetendő: ' + money(checkoutTotal + deliveryTotal());
  checkoutForm.querySelector('button[type=submit],button:last-child').disabled = !orderItems().length;
}
$('checkout-open').onclick = () => {
  $('cart').close();
  checkoutForm.hidden = false;
  $('checkout-success').hidden = true;
  $('checkout-status').textContent = '';
  updateDelivery();
  $('checkout').showModal();
};
$('checkout-back').onclick = () => {
  $('checkout').close();
  $('cart').showModal();
};
checkoutForm.onsubmit = async event => {
  event.preventDefault();
  const submit = event.submitter;
  submit.disabled = true;
  orderId ??= crypto.randomUUID();
  try {
    const data = new FormData(checkoutForm);
    const billing = {...checkoutAddress(data,'billing'),name:data.get('name')};
    const alternateShipping = data.get('delivery') === 'post' || (data.get('delivery') === 'courier' && data.has('different'));
    const shipping = alternateShipping ? checkoutAddress(data,'shipping') : billing;
    const response = await fetch('/api/orders',{
      method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({
        ...Object.fromEntries(data),id:orderId,
        billing,shipping,taxNumber:data.get('taxNumber'),accepted:data.has('accepted'),
        delivery:data.get('delivery'),payment:'cod',
        items:orderItems().map(({id,quantity}) => ({id,quantity})),
        coupon:activeCoupon?.code ?? '',expectedTotal:checkoutTotal + deliveryTotal(),
      }),
    });
    const result = await response.json();
    if (!response.ok) {
      if (response.status === 409) {
        const latest = await fetch('/api/catalog');
        if (latest.ok) catalog = await latest.json();
        // Return to the cart so the customer can verify stock and reapply a changed coupon.
        activeCoupon = undefined;
        orderId = undefined;
        filter();
        renderProducts($('offers'),catalog.products.filter(product => product.weekly));
        renderCart();
        $('checkout').close();
        $('cart').showModal();
        $('coupon-status').textContent = result.error;
        return;
      }
      throw new Error(result.error);
    }
    for (const item of orderItems()) catalog.products.find(product => product.id === item.id).stock -= item.quantity;
    cart = {};
    activeCoupon = undefined;
    orderId = undefined;

    checkoutForm.reset();
    checkoutForm.hidden = true;
    $('checkout-success').hidden = false;
    $('order-confirmation').textContent = 'Rendelésed rögzítettük. Azonosító: ' + result.id + ' · Fizetendő átvételkor: ' + money(result.total);
    filter();
    renderProducts($('offers'),catalog.products.filter(product => product.weekly));
    renderCart();
  } catch (error) {
    $('checkout-status').textContent = error.message;
  } finally {
    submit.disabled = false;
  }
};

async function profileAction(action, data = {}) {
  const response = await fetch('/api/profile',{
    method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({...data,action}),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result;
}

async function loadProfile() {
  const response = await fetch('/api/profile');
  if (!response.ok) throw new Error('A fiók nem tölthető be.');
  customer = await response.json();
  const signedIn = Boolean(customer.email);
  $('profile-admin').hidden = !customer.admin;
  $('profile-login').hidden = signedIn;
  $('profile-settings').hidden = !signedIn;
  $('profile-link-box').hidden = customer.admin === true;
  $('profile-email').textContent = customer.email ?? '';
  for (const field of $('profile-save').elements) {
    if (field.name) field.value = customer.profile?.[field.name] ?? '';
  }
  filter();
  renderProducts($('offers'),catalog.products.filter(product => product.weekly));
}

function fillCheckoutProfile() {
  if (!customer.email) return;
  const profile = customer.profile ?? {};
  for (const [field,value] of [
    ['email',customer.email],['name',profile.name],['phone',profile.phone],
    ['billing-postal',profile.postal],['billing-city',profile.city],['billing-street',profile.street],
  ]) {
    const input = checkoutForm.elements[field];
    if (!input.value && value) input.value = value;
  }
}
$('checkout-open').addEventListener('click',fillCheckoutProfile);

function renderFavorites() {
  const products = catalog.products.filter(product => customer.favorites?.includes(product.id));
  const list = $('favorites-list');
  renderProducts(list,products);
  if (!products.length) list.textContent = customer.email ? 'Még nincs kedvenc terméked.' : 'A kedvencek mentéséhez jelentkezz be.';
}
async function toggleFavorite(id, control) {
  if (!customer.email) {
    if ($('favorites-dialog').open) $('favorites-dialog').close();
    $('open-profile').click();
    $('profile-status').textContent = 'A kedvencek mentéséhez jelentkezz be.';
    return;
  }
  control.disabled = true;
  try {
    const result = await profileAction('favorite',{id,selected:!customer.favorites.includes(id)});
    customer.favorites = result.favorites;
    filter();
    renderProducts($('offers'),catalog.products.filter(product => product.weekly));
    renderFavorites();
  } catch (error) {
    if (!$('favorites-dialog').open) {
      renderFavorites();
      $('favorites-dialog').showModal();
    }
    $('favorites-status').textContent = error.message;
  } finally { control.disabled = false; }
}
$('open-profile').onclick = () => {
  $('profile-status').textContent = '';
  $('profile-dialog').showModal();
};
$('open-favorites').onclick = () => {
  $('favorites-status').textContent = '';
  renderFavorites();
  $('favorites-dialog').showModal();
};
function profileHandler(work) {
  return async event => {
    event.preventDefault();
    const control = event.submitter || event.currentTarget;
    control.disabled = true;
    try { $('profile-status').textContent = await work(event); }
    catch (error) { $('profile-status').textContent = error.message; }
    finally { control.disabled = false; }
  };
}
$('profile-login').onsubmit = profileHandler(async event => {
  await cartWork;
  await profileAction(event.submitter?.value ?? 'login',Object.fromEntries(new FormData($('profile-login'))));
  $('profile-login').reset();
  await loadProfile();
  await syncCart();
  return 'Beléptél.';
});
$('profile-save').onsubmit = profileHandler(async () => {
  await profileAction('save',{profile:Object.fromEntries(new FormData($('profile-save')))});
  await loadProfile();
  return 'Adatok mentve.';
});
$('profile-link').onsubmit = profileHandler(async () => {
  const form = $('profile-link');
  const password = form.elements.password.value;
  form.reset();
  await profileAction('link',{password});
  await loadProfile();
  return 'Adminfiók összekapcsolva.';
});
$('profile-logout').onclick = profileHandler(async () => {
  await cartWork;
  await profileAction('logout');
  await loadProfile();
  await syncCart();
  return 'Kijelentkeztél.';
});
loadProfile().catch(error => { $('profile-status').textContent = error.message; });


async function initializeCart() {
  let legacy;
  try { legacy = JSON.parse(localStorage.getItem('feti-cart')); } catch {}
  await syncCart(legacy ? {legacy} : undefined);
  if (legacy) {
    try { localStorage.removeItem('feti-cart'); } catch {}
  }
}
initializeCart().catch(() => {
  $('coupon-status').textContent = 'A mentett kosár nem tölthető be.';
});
$('clear-category').onclick = () => {
  $('category').value = '';
  $('search').reset();
  history.replaceState(null,'','/termekek');
  filter();
};
$('open-my-orders').onclick = async () => {
  $('profile-dialog').close();
  const list = $('my-orders-list');
  list.textContent = 'Rendelések betöltése…';
  $('my-orders-dialog').showModal();
  try {
    const response = await fetch('/api/my-orders');
    if (!response.ok) throw new Error('A rendelések nem tölthetők be. Jelentkezz be újra.');
    const orders = await response.json();
    const labels = {new:'Új rendelés',preparing:'Összekészítés alatt',shipped:'Feladva',completed:'Teljesítve',cancelled:'Lemondva'};
    list.replaceChildren(...orders.map(order => {
      const card=document.createElement('article');
      card.className='customer-order';
      const title=document.createElement('h3');
      title.textContent=labels[order.status] ?? 'Új rendelés';
      const date=document.createElement('p');
      date.textContent=new Date(order.created).toLocaleString('hu-HU');
      const id=document.createElement('small');
      id.textContent=order.id;
      card.append(title,date,id);
      for (const line of order.lines) {
        const row=document.createElement('p');
        row.textContent=line.quantity+' × '+line.name+' · '+money(line.price*line.quantity);
        card.append(row);
      }
      const total=document.createElement('strong');
      total.textContent='Végösszeg: '+money(order.total);
      card.append(total);
      return card;
    }));
    if (!orders.length) {
      const empty = document.createElement('div');
      empty.className = 'customer-order';
      const message = document.createElement('p');
      message.textContent = 'Még nincs rendelésed. A bejelentkezve leadott rendeléseidet itt követheted majd.';
      const link = document.createElement('a');
      link.className = 'button';
      link.href = '/termekek';
      link.textContent = 'Megnézem a kínálatot';
      empty.append(message,link);
      list.append(empty);
    }
  } catch(error) { list.textContent=error.message; }
};
