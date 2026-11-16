const $ = id => document.getElementById(id);
const money = value => new Intl.NumberFormat('hu-HU',{style:'currency',currency:'HUF',maximumFractionDigits:0}).format(value);
let catalog = {products:[],categories:[]};
let cart = {};
let activeCoupon;
let customer = {};
let checkoutTotal = 0;
let orderId;
try { cart = JSON.parse(localStorage.getItem('feti-cart')) || {}; } catch {}
function button(label, click) {
  const node = document.createElement('button');
  node.textContent = label;
  node.onclick = click;
  return node;
}
function picture(image) {
  const node = document.createElement('img');
  node.src = image.startsWith('/media/') ? image : '/' + image + '.png';
  node.alt = '';
  return node;
}
function renderProducts(root, products) {
  root.replaceChildren(...products.map((product,index) => {
    const card = document.createElement('article');
    card.className = 'card';
    card.style.setProperty('--enter',Math.min(index,7) * 50 + 'ms');
    if (product.image) card.append(picture(product.image));
    const body = document.createElement('div');
    body.className = 'card-body';
    const title = document.createElement('h3');
    title.textContent = product.name;
    const price = document.createElement('strong');
    price.textContent = money(product.price);
    const add = button(product.stock ? 'Kosárba' : 'Elfogyott',() => {
      if (root.id === 'favorites-list') $('favorites-dialog').close();
      change(product,1);
    });
    add.disabled = !product.stock;
    const favorite = button(customer.favorites?.includes(product.id) ? '♥ Kedvenc' : '♡ Kedvencekhez',() => toggleFavorite(product.id,favorite));
    favorite.className = 'outline';
    favorite.setAttribute('aria-pressed',Boolean(customer.favorites?.includes(product.id)));
    body.append(title,price,add,favorite);
    card.append(body);
    return card;
  }));
}
const normalize = text => text.normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase().trim();
function filter() {
  const query = normalize($('search').querySelector('input').value);
  const category = $('category').value;
  const products = catalog.products.filter(product => (!category || product.category === category) && normalize(product.name).includes(query));
  $('results').textContent = products.length ? products.length + ' termék' : 'Nincs találat.';
  renderProducts($('products'),products);
}
function change(product, step) {
  const quantity = Math.max(0,Math.min(product.stock,(cart[product.id] || 0) + step));
  orderId = undefined;
  if (quantity) cart[product.id] = quantity;
  else delete cart[product.id];
  localStorage.setItem('feti-cart',JSON.stringify(cart));
  renderCart();
  const count = document.getElementById("count");
  count.classList.remove('pop');
  void count.offsetWidth;
  count.classList.add('pop');
  if (step > 0 && !$('cart').open) $('cart').showModal();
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
let photoUrl;
$('photo').onchange = event => {
  const file = event.target.files[0];
  if (!file) return;
  if (!['image/jpeg','image/png','image/webp'].includes(file.type) || file.size > 10*1024*1024) {
    $('photo-status').textContent = 'Válassz legfeljebb 10 MB-os JPG, PNG vagy WebP képet.';
    return;
  }
  if (photoUrl) URL.revokeObjectURL(photoUrl);
  photoUrl = URL.createObjectURL(file);
  $('photo-preview').src = photoUrl;
  $('photo-status').textContent = file.name;
};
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
  if (document.getElementById('search-dialog').open) suggestProducts();
  $('category').replaceChildren(new Option('Összes', ''),...catalog.categories.map(item => new Option(item.name,item.id)));
  $('categories').replaceChildren(...catalog.categories.map((item,index) => {
    const node = button('',() => {
      $('category').value = item.id;
      $('search').reset();
      filter();
      $('catalog').scrollIntoView();
    });
    node.style.setProperty('--enter',Math.min(index,7) * 50 + 'ms');
    const label = document.createElement('strong');
    label.textContent = item.name;
    if (item.image) node.append(picture(item.image));
    node.append(label);
    return node;
  }));
  const weekly = catalog.products.filter(product => product.weekly);
  renderProducts($('offers'),weekly);
  if (!weekly.length) $('offers').textContent = 'Jelenleg nincs heti ajánlat.';
  filter();
  renderCart();
} catch { $('results').textContent = 'A kínálat betöltése sikertelen.'; }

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
addFrosting(document.querySelector('.category-section'));
addFrosting(document.querySelector('#weekly'));
addFrosting(document.querySelector('.custom'));
addFrosting(document.querySelector('#catalog'));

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
  if (titleMotionPreference.matches) titleMotion.endElement();
  else titleMotion.beginElement();
}
updateTitleMotion();
titleMotionPreference.addEventListener('change',updateTitleMotion);
for (const section of document.querySelectorAll('header, main > section, footer')) {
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

for (const [index,item] of [...document.querySelectorAll('.masthead nav > :is(a,.nav-search), #profile-admin, #open-cart')].entries()) {
  const namespace = 'http://www.w3.org/2000/svg';
  const icing = document.createElementNS(namespace,'svg');
  icing.setAttribute('class','menu-icing');
  icing.setAttribute('aria-hidden','true');
  icing.setAttribute('viewBox','-2 -38 104 58');
  icing.setAttribute('preserveAspectRatio','none');
  const gradient = document.createElementNS(namespace,'linearGradient');
  gradient.id = 'menu-glaze-' + index;
  gradient.setAttribute('x2','0%');
  gradient.setAttribute('y2','100%');
  for (const [offset,tone] of [['0%','highlight'],['55%','mid'],['100%','shadow']]) {
    const stop = document.createElementNS(namespace,'stop');
    stop.setAttribute('offset',offset);
    stop.setAttribute('class','icing-'+tone);
    gradient.append(stop);
  }
  const defs = document.createElementNS(namespace,'defs');
  defs.append(gradient);
  icing.append(defs);
  icing.style.setProperty('--menu-glaze-fill','url(#'+gradient.id+')');
  const shape = depth => `M0 4 C7 4 8 ${14+depth} 17 ${14+depth} S26 7 33 7 C40 7 41 ${16+depth} 50 ${16+depth} S60 6 67 6 C73 6 74 ${13+depth} 83 ${13+depth} S94 4 100 4 C98 -5 102 -14 100 -23 Q100 -36 87 -35 C73 -33 63 -37 50 -36 S26 -33 13 -35 Q0 -36 0 -23 C2 -14 -2 -5 0 4 Z`;
  const shine = depth => `M11 ${10+depth} Q16 ${14+depth} 22 ${10+depth} M44 ${12+depth} Q50 ${16+depth} 56 ${11+depth} M77 ${9+depth} Q83 ${13+depth} 89 ${9+depth}`;
  const preference = matchMedia('(prefers-reduced-motion: reduce)');
  for (const [name,draw] of [['fill',shape],['rim',shape],['glint',shine]]) {
    const path = document.createElementNS(namespace,'path');
    path.setAttribute('class','icing-'+name);
    path.setAttribute('d',draw(0));
    const motion = document.createElementNS(namespace,'animate');
    motion.setAttribute('attributeName','d');
    motion.setAttribute('values',[0,-2,2,0].map(draw).join(';'));
    motion.setAttribute('dur','6s');
    motion.setAttribute('repeatCount','indefinite');
    motion.setAttribute('begin','indefinite');
    path.append(motion);
    icing.append(path);
    preference.addEventListener('change',() => preference.matches ? motion.endElement() : motion.beginElement());
  }
  item.append(icing);
  if (!preference.matches) for (const motion of icing.querySelectorAll('animate')) motion.beginElement();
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
    localStorage.removeItem('feti-cart');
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
  await profileAction(event.submitter?.value ?? 'login',Object.fromEntries(new FormData($('profile-login'))));
  $('profile-login').reset();
  await loadProfile();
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
  await profileAction('logout');
  await loadProfile();
  return 'Kijelentkeztél.';
});
loadProfile().catch(error => { $('profile-status').textContent = error.message; });
