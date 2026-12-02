import '/surface-colors.js?v=3';
const $ = id => document.getElementById(id);
const editing = {};
let registeredUsers=[];
async function mutate(table,method,id,data) {
  const response = await fetch('/api/admin/'+table+(id ? '/'+id : ''),{
    method,headers:{'Content-Type':'application/json'},
    body: data ? JSON.stringify(data) : undefined,
  });
  const result = await response.json();
  if (response.status === 401) showAdmin(false);
  if (!response.ok) throw new Error(result.error);
}
function action(text,click) {
  const button = document.createElement('button');
  button.type = 'button';
  button.className = 'outline';
  button.textContent = text;
  button.onclick = click;
  return button;
}
let catalog = {products:[], categories:[]};
const sections = ['products','categories','account','chat','site','coupons','orders','notifications','weekly','users'];
const normalize = text => text.normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase().trim();

for (const tab of document.querySelectorAll('[data-panel]')) {
  tab.onclick = () => {
    for (const section of sections) $(section+'-panel').hidden = section !== tab.dataset.panel;
    for (const item of document.querySelectorAll('[data-panel]')) item.setAttribute('aria-pressed', item === tab);
    if (tab.dataset.panel === 'users') loadUsers().catch(reportError);
    if (tab.dataset.panel === 'chat') loadChat().catch(reportError);
    if (tab.dataset.panel === 'notifications') loadEmailSettings().catch(reportError);
    if (tab.dataset.panel === 'orders') loadOrders().catch(reportError);
    if (tab.dataset.panel === 'coupons') loadCoupons().catch(reportError);
    if (tab.dataset.panel === 'weekly') loadWeekly().catch(reportError);
    if (tab.dataset.panel === 'site') Promise.all([loadSite(),loadShippingFees()]).catch(reportError);
  };
}

function categoryLabelIds(row) {
  const ids=[]; while(row && !ids.includes(row.id)){ids.push(row.id);row=catalog.categories.find(item=>item.id===row.parent);} return ids;
}
function categoryLabel(row) {
  const names=[]; const seen=new Set();
  while(row && !seen.has(row.id)) {seen.add(row.id); names.unshift(row.name); row=catalog.categories.find(item=>item.id===row.parent);}
  return names.join(' / ');
}
function populateCategories(select, label) {
  const previous = select.value;
  select.replaceChildren(new Option(label,''),...catalog.categories.map(row => new Option(categoryLabel(row),row.id)));
  if (catalog.categories.some(row => row.id === previous)) select.value = previous;
}

async function refresh() {
  const response = await fetch('/api/catalog');
  if (!response.ok) throw new Error('A katalógus betöltése sikertelen.');
  catalog = await response.json();
  populateCategories($('products').elements.category,'Válassz kategóriát');
  populateCategories($('products-filters').elements.category,'Minden kategória');
  render('products');
  render('categories');
}

function addAttribute(name='',value='') {
  const row = document.createElement('div'); row.className='attribute-row';
  for (const [label,text] of [['Tulajdonság',name],['Érték',value]]) {
    const wrapper=document.createElement('label'); wrapper.textContent=label;
    const input=document.createElement('input'); input.value=text; input.maxLength=500; wrapper.append(input); row.append(wrapper);
  }
  row.append(action('Eltávolítás',()=>row.remove())); $('product-attributes').append(row);
}
$('add-product-attribute').onclick=()=>addAttribute();
function addPackaging(value='',variant) {
  const row=document.createElement('div'); row.className='packaging-row';
  row.dataset.id=variant?.id || '';
  for(const [key,title,initial] of [['label','Kiszerelés',value],['price','Ár (Ft)',variant?.price ?? ''],['stock','Készlet (db)',variant?.stock ?? 0]]) {
    const label=document.createElement('label');label.textContent=title;
    const input=document.createElement('input');input.dataset.field=key;input.value=initial;
    if(key==='label'){input.maxLength=160;input.placeholder='pl. 250 g';}else{input.type='number';input.min='0';input.step='1';}
    input.oninput=syncPackagingFields;label.append(input);row.append(label);
  }
  row.append(action('Eltávolítás',()=>{row.remove();syncPackagingFields();})); $('product-packaging').append(row);
  syncPackagingFields();
}
function syncPackagingFields(){
  const rows=[...$('product-packaging').children];
  const active=rows.filter(row=>row.querySelector('[data-field=label]').value.trim());
  for(const row of rows)for(const input of row.querySelectorAll('input'))input.required=active.includes(row);
  for(const key of ['price','stock']){$('products').elements[key].disabled=active.length>0;$('products').elements[key].required=!active.length;}
}
$('add-packaging').onclick=()=>addPackaging();
function addCategoryChild() {
  const row=document.createElement('div'); row.className='subcategory-row';
  const label=document.createElement('label'); label.textContent='Alkategória neve';
  const input=document.createElement('input'); input.type='text'; input.maxLength=160; input.placeholder='pl. Étcsokoládék'; input.setAttribute('list','category-child-suggestions'); input.autocomplete='off'; label.append(input);
  row.append(label,action('Eltávolítás',()=>row.remove())); $('category-children').append(row);
  return input;
}
$('add-category-child').onclick=()=>addCategoryChild().focus();
function syncCategoryPath() {
  const value=$('categories').elements.name.value;
  const parts=value.split('/'); const query=normalize(parts.pop());
  let parent=null; let found=true;
  for(const name of parts.map(part=>part.trim())) {
    const item=catalog.categories.find(item=>(item.parent || null)===parent && normalize(item.name)===normalize(name));
    if(!item){found=false;break;} parent=item.id;
  }
  const prefix=parts.length ? parts.map(part=>part.trim()).join(' / ')+' / ' : '';
  const choices=found ? catalog.categories.filter(item=>(item.parent || null)===parent && normalize(item.name).includes(query) && !categoryLabelIds(item).includes(editing.categories)) : [];
  $('category-path-suggestions').replaceChildren(...choices.map(item=>new Option(item.name,prefix+item.name)));
  const current=catalog.categories.find(item=>(item.parent || null)===parent && normalize(item.name)===query);
  $('category-child-suggestions').replaceChildren(...(current ? catalog.categories.filter(item=>item.parent===current.id) : []).map(item=>new Option(item.name,item.name)));
}
$('categories').elements.name.oninput=syncCategoryPath;
function openEditor(table, row) {
  const form = $(table);
  form.reset();
  if (table === 'products') {
    $('product-packaging').replaceChildren();
    const variants=row ? catalog.products.filter(item=>item.details?.sourceParent===row.id && item.details?.sourceArchived!=='1') : [];
    if(variants.length)for(const variant of variants){
      const attrs=JSON.parse(variant.details?.attributes || '[]');
      addPackaging(attrs.map(item=>item.value).join(' · ') || variant.details?.packaging || variant.name,variant);
    }else{
      const packaging=(row?.details?.packaging || '').split(/\r?\n/).filter(Boolean);
      if(packaging.length) for(const value of packaging)addPackaging(value,{price:row.price,stock:row.stock});
    }
    syncPackagingFields();
    $('product-attributes').replaceChildren();
    const attributes = JSON.parse(row?.details?.attributes || '[]');
    for (const item of attributes) addAttribute(item.name,item.value);
  }
  for (const field of form.querySelectorAll('[name^="detail_"]')) field.value=row?.details?.[field.name.slice(7)] ?? '';
  if (row) {
    editing[table] = row.id;
    form.elements.name.value = row.name;
    if (table === 'products') {
      for (const field of ['category','price','stock']) form.elements[field].value = row[field];
      form.elements.weekly.checked = Boolean(row.weekly);
    }
  }
  if(table === 'categories') {
    $('category-children').replaceChildren();
    form.elements.name.value=row ? categoryLabel(row) : '';
    syncCategoryPath();
  }
  form.hidden = false;
  form.elements.name.focus();
}

function render(table) {
  const filters = Object.fromEntries(new FormData($(table+'-filters')));
  const categories = new Map(catalog.categories.map(row => [row.id,{name:categoryLabel(row),count:0}]));
  for (const item of catalog.products) categories.get(item.category).count++;
  const rows = catalog[table].filter(row => {
    if (table === 'products' && (row.details?.sourceType==='variation' || row.details?.sourceArchived==='1')) return false;
    if (!normalize(row.name).includes(normalize(filters.query))) return false;
    if (table === 'categories') {
      const count = categories.get(row.id).count;
      return !filters.count || (filters.count === 'has' ? count > 0 : count === 0);
    }
    return (!filters.category || filters.category === row.category) &&
      (!filters.min || row.price >= Number(filters.min)) &&
      (!filters.max || row.price <= Number(filters.max)) &&
      (!filters.stock || (filters.stock === 'available' ? row.stock > 0 : row.stock === 0));
  });
  const list = $(table+'-list');
  list.replaceChildren(...rows.map(row => {
    const line = document.createElement('div');
    line.className = 'line';
    if (row.image) {
      const image = document.createElement('img');
      image.className = 'admin-thumbnail';
      image.src = (row.image.startsWith('/media/') || row.image.startsWith('https://')) ? row.image : '/'+row.image+'.png';
      image.alt = '';
      image.loading = 'lazy';
      image.decoding = 'async';
      line.append(image);
    }
    const details = document.createElement('span');
    details.className = 'admin-details';
    details.textContent = table === 'products'
      ? row.name+' · '+categories.get(row.category).name+' · '+row.price+' Ft · '+row.stock+' db'
      : categoryLabel(row)+' · '+categories.get(row.id).count+' termék';
    const actions = document.createElement('div');
    actions.className = 'actions';
    actions.append(action('Szerkesztés',() => openEditor(table,row)),action('Törlés',async () => {
      if (!confirm('Törlöd ezt az elemet? '+row.name)) return;
      try {
        await mutate(table,'DELETE',row.id);
        if (editing[table] === row.id) {
          $(table).reset();
          $(table).hidden = true;
        }
        await refresh();
        $('status').textContent = 'Törölve.';
      } catch (error) { $('status').textContent = error.message; }
    }));
    line.append(details,actions);
    return line;
  }));
  if (!rows.length) list.textContent = 'Nincs találat.';
}

function readImage(file) {
  if (!['image/jpeg','image/png','image/webp'].includes(file.type) || file.size > 2*1024*1024) {
    throw new Error('Legfeljebb 2 MB-os JPG, PNG vagy WebP képet válassz.');
  }
  return new Promise((resolve,reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(new Error('A képfájl nem olvasható.'));
    reader.readAsDataURL(file);
  });
}

for (const table of ['products','categories']) {
  const form = $(table);
  const filters = $(table+'-filters');
  filters.oninput = () => render(table);
  filters.onreset = () => queueMicrotask(() => render(table));
  filters.onsubmit = event => event.preventDefault();
  $(table+'-add').onclick = () => openEditor(table);
  form.onreset = () => { delete editing[table]; };
  form.querySelector('.cancel-editor').onclick = () => {
    form.reset();
    form.hidden = true;
    $(table+'-add').focus();
  };
  form.onsubmit = async event => {
    event.preventDefault();
    const id = editing[table];
    const details = {...catalog[table].find(row=>row.id===id)?.details,...Object.fromEntries([...form.querySelectorAll('[name^="detail_"]')].map(field=>[field.name.slice(7),field.value.trim()]))};
    if (table === 'products') details.packaging=[...new Set([...$('product-packaging').querySelectorAll('[data-field=label]')].map(input=>input.value.trim()).filter(Boolean))].join('\n');
    if (table === 'products') details.attributes=JSON.stringify([...$('product-attributes').children].map(row=>{const inputs=row.querySelectorAll('input');return {name:inputs[0].value.trim(),value:inputs[1].value.trim()};}).filter(item=>item.name && item.value));
    const data = {name:form.elements.name.value,details};
    if (table === 'products') {
      Object.assign(data,{
        category:form.elements.category.value,
        price:Number(form.elements.price.value),
        stock:Number(form.elements.stock.value),
        weekly:Number(form.elements.weekly.checked),
      });
    }
    if(table === 'products') {
      data.variants=[...$('product-packaging').children].map(row=>({id:row.dataset.id || undefined,label:row.querySelector('[data-field=label]').value.trim(),price:Number(row.querySelector('[data-field=price]').value),stock:Number(row.querySelector('[data-field=stock]').value)})).filter(item=>item.label);
      if(data.variants.length){data.price=Math.min(...data.variants.map(item=>item.price));data.stock=data.variants.reduce((sum,item)=>sum+item.stock,0);details.sourceType='variable';details.sourcePriceMissing='0';}
    }
    if(table === 'categories') Object.assign(data,{path:form.elements.name.value.split('/').map(name=>name.trim()).filter(Boolean),children:[...$('category-children').querySelectorAll('input')].map(input=>input.value.trim()).filter(Boolean)});
    if(table === 'categories') data.name=data.path.at(-1) || '';
    const submit = form.querySelector('button[type=submit]') || form.querySelector('button:not([type=button])');
    submit.disabled = true;
    try {
      const file = form.elements.image.files[0];
      if (file) data.image = await readImage(file);
      else if (!id || form.elements.removeImage.checked) data.image = '';
      await mutate(table,id ? 'PUT' : 'POST',id,data);
      form.reset();
      form.hidden = true;
      await refresh();
      $('status').textContent = 'Mentve.';
    } catch (error) { $('status').textContent = error.message; }
    finally { submit.disabled = false; }
  };
}

function showAdmin(authenticated) {
  $('admin-panel').hidden = !authenticated;
  $('login').style.display = authenticated ? 'none' : '';
  if(!authenticated){$('users-tab').hidden=true;$('users-list').replaceChildren();}
}

async function account(action, data = {}) {
  const response = await fetch('/api/admin/' + action, {
    method:'POST', headers:{'Content-Type':'application/json'}, body:JSON.stringify(data),
  });
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
}

function handle(control, action) {
  return async event => {
    event.preventDefault();
    control.disabled = true;
    try { $('status').textContent = await action(); }
    catch (error) { $('status').textContent = error.message; }
    finally { control.disabled = false; }
  };
}

const login = $('login');
login.onsubmit = handle(login.querySelector('button'), async () => {
  await account('login', Object.fromEntries(new FormData(login)));
  login.reset();
  showAdmin(true);
  await refresh();
  await refreshUserPermission();
  return 'Sikeres belépés.';
});

const logout = $('logout');
logout.onclick = handle(logout, async () => {
  await account('logout');
  showAdmin(false);
  return 'Kijelentkeztél.';
});

const password = $('password-change');
password.onsubmit = handle(password.querySelector('button'), async () => {
  await account('password', Object.fromEntries(new FormData(password)));
  password.reset();
  showAdmin(false);
  return 'Jelszó mentve. Lépj be az új jelszóval.';
});

const chatForm = $('chat-form');
const siteForm = $('site-form');
let lastChatId;
const reportError = error => { $('status').textContent = error.message; };

async function loadChat() {
  const response = await fetch('/api/admin/chat');
  if (response.status === 401) { showAdmin(false); return; }
  if (!response.ok) throw new Error('A chat nem tölthető be.');
  const {messages} = await response.json();
  const id = messages.at(-1)?.id ?? 0;
  if (lastChatId === id) return;
  lastChatId = id;
  const log = $('chat-messages');
  log.replaceChildren(...messages.map(message => {
    const row = document.createElement('article');
    const author = document.createElement('strong');
    author.textContent = message.username;
    const time = document.createElement('time');
    time.dateTime = message.sent_at;
    time.textContent = ' · ' + new Date(message.sent_at).toLocaleString('hu-HU');
    const body = document.createElement('p');
    body.textContent = message.body;
    row.append(author,time,body);
    return row;
  }));
  if (!messages.length) log.textContent = 'Még nincs üzenet.';
  log.scrollTop = log.scrollHeight;
}
chatForm.onsubmit = handle(chatForm.querySelector('button'), async () => {
  await account('chat',Object.fromEntries(new FormData(chatForm)));
  chatForm.reset();
  await loadChat();
  return 'Üzenet elküldve.';
});
setInterval(() => {
  if (!$('admin-panel').hidden && !$('chat-panel').hidden && !document.hidden) loadChat().catch(reportError);
},5000);

async function loadSite() {
  const response = await fetch('/api/site');
  if (!response.ok) throw new Error('Az oldalbeállítások nem tölthetők be.');
  const {text,enabled} = await response.json();
  siteForm.elements.text.value = text;
  siteForm.elements.enabled.checked = Boolean(enabled);
}
siteForm.onsubmit = handle(siteForm.querySelector('button'), async () => {
  await account('site',{text:siteForm.elements.text.value,enabled:siteForm.elements.enabled.checked});
  return 'Szalagcím mentve.';
});
const couponForm = $('coupon-editor');
let couponId;
function updateCouponScope() {
  const targeted = couponForm.elements.scope.value === 'product';
  $('coupon-target').hidden = !targeted;
  couponForm.elements.product.required = targeted;
}
couponForm.elements.scope.onchange = updateCouponScope;
couponForm.onreset = () => {
  couponId = undefined;
  queueMicrotask(updateCouponScope);
};
async function loadCoupons() {
  const response = await fetch('/api/admin/coupons');
  if (response.status === 401) { showAdmin(false); return; }
  if (!response.ok) throw new Error('A kuponok nem tölthetők be.');
  const coupons = await response.json();
  const select = couponForm.elements.product;
  const previous = select.value;
  select.replaceChildren(new Option('Válassz terméket',''),...catalog.products.map(product => new Option(product.name,product.id)));
  if (catalog.products.some(product => product.id === previous)) select.value = previous;
  const scopes = {cart:'Teljes kosár',highest:'Legdrágább termék egy darabja'};
  $('coupon-list').replaceChildren(...coupons.map(coupon => {
    const row = document.createElement('div');
    row.className = 'line';
    const scope = scopes[coupon.scope] ?? (catalog.products.find(product => product.id === coupon.product)?.name ?? 'Törölt termék');
    row.append(coupon.code+' · '+coupon.percent+'% · '+scope,
      action('Szerkesztés',() => {
        couponId = coupon.id;
        for (const field of ['code','percent','scope','product']) couponForm.elements[field].value = coupon[field] ?? '';
        updateCouponScope();
        couponForm.elements.code.focus();
      }),
      action('Törlés',async () => {
        if (!confirm('Törlöd ezt a kupont? '+coupon.code)) return;
        try {
          await mutate('coupons','DELETE',coupon.id);
          if (couponId === coupon.id) couponForm.reset();
          await loadCoupons();
        } catch (error) { reportError(error); }
      }));
    return row;
  }));
  if (!coupons.length) $('coupon-list').textContent = 'Még nincs kupon.';
}
couponForm.onsubmit = handle(couponForm.querySelector('button'),async () => {
  const data = Object.fromEntries(new FormData(couponForm));
  data.percent = Number(data.percent);
  await mutate('coupons',couponId ? 'PUT' : 'POST',couponId,data);
  couponForm.reset();
  await loadCoupons();
  return 'Kupon mentve.';
});
let orders = [];
const orderFilters = $('order-filters');
orderFilters.onchange = renderOrders;
orderFilters.onsubmit = event => event.preventDefault();

async function loadOrders() {
  const response = await fetch('/api/admin/orders');
  if (response.status === 401) { showAdmin(false); return; }
  if (!response.ok) throw new Error('A rendelések nem tölthetők be.');
  orders = await response.json();
  populateCategories(orderFilters.elements.category,'Minden kategória');
  renderOrders();
}

function renderOrders() {
  const category = orderFilters.elements.category.value;
  const selected = orders.filter(order => !category || order.lines.some(line => line.category === category));
  const list = $('order-list');
  list.replaceChildren(...selected.filter(order => Boolean(order.completed || order.cancelledAt) === showCompleted).map(orderEntry));
  if (!list.children.length) list.textContent = 'Nincs rendelés ebben a nézetben.';
}

let showCompleted = false;
for (const view of document.querySelectorAll('[data-order-view]')) {
  view.onclick = () => {
    showCompleted = view.dataset.orderView === 'done';
    for (const item of document.querySelectorAll('[data-order-view]')) item.setAttribute('aria-pressed',item === view);
    renderOrders();
  };
}

function orderEntry(order) {
  const entry = document.createElement('article');
  entry.className = 'admin-order-row';
  const title = document.createElement('strong');
  title.textContent = order.name;
  const meta = document.createElement('small');
  meta.textContent = new Date(order.created).toLocaleString('hu-HU') + ' · ' + new Intl.NumberFormat('hu-HU').format(order.total) + ' Ft';
  const heading = document.createElement('div');
  heading.append(title,meta);
  const statuses = {new:'Új rendelés',preparing:'Összekészítés alatt',shipped:'Feladva',completed:'Teljesítve',cancelled:'Lemondva'};
  const status = document.createElement('select');
  status.setAttribute('aria-label','Rendelési állapot');
  const current = order.status ?? (order.cancelledAt ? 'cancelled' : order.completed ? 'completed' : order.dispatchedAt ? 'shipped' : 'new');
  status.replaceChildren(...Object.entries(statuses).filter(([key]) => key !== 'cancelled' || current === key).map(([key,text]) => new Option(text,key)));
  status.value = current;
  status.disabled = current === 'cancelled';
  status.onchange = async () => {
    status.disabled = true;
    try { await mutate('orders','PUT',order.id,{action:'status',status:status.value}); await loadOrders(); }
    catch (error) { status.value=current; reportError(error); }
    finally { status.disabled=current === 'cancelled'; }
  };
  heading.append(status);  const completed = Boolean(order.completed);
  const done = action(completed ? 'Visszaállítás' : 'Teljesítve', async () => {
    done.disabled = true;
    try {
      await mutate('orders','PUT',order.id,{completed:!completed});
      order.completed = !completed;
      renderOrders();
    } catch (error) {
      reportError(error);
    } finally { done.disabled = false; }
  });
  entry.append(heading,action('Részletek',() => showOrder(order)));
  if (order.cancelledAt) {
    const status = document.createElement('span');
    status.textContent = 'Lemondva';
    entry.append(status);
  } else {
    entry.append(done);
    for (const [kind,label] of [['dispatch','Feladási értesítő küldése'],['cancel','Rendelés lemondása']]) {
      if (kind === 'cancel' && order.dispatchedAt) continue;
      const control = action(kind === 'dispatch' && order.dispatchNotifiedAt ? 'Feladási értesítő sorba állítva' : label,async () => {
        if (kind === 'dispatch') { openDispatch(order); return; }
        if (!confirm(label+'?')) return;
        control.disabled = true;
        try {
          await mutate('orders','PUT',order.id,{action:kind});
          await loadOrders();
          $('status').textContent = kind === 'cancel' ? 'Rendelés lemondva, készlet visszaállítva.' : 'Feladási értesítő a küldési sorba került.';
        } catch (error) { reportError(error); }
        finally { control.disabled = false; }
      });
      control.disabled = kind === 'dispatch' && Boolean(order.dispatchNotifiedAt);
      entry.append(control);
    }
  }
  if (order.completed || order.cancelledAt) {
    const remove = action('Törlés',async () => {
      if (!confirm('Végleg törlöd ezt a lezárt rendelést? '+order.id)) return;
      remove.disabled = true;
      try {
        await mutate('orders','DELETE',order.id);
        await loadOrders();
        $('status').textContent = 'Lezárt rendelés törölve.';
      } catch (error) { reportError(error); }
      finally { remove.disabled = false; }
    });
    entry.append(remove);
  }  return entry;
}

function showOrder(order) {
  const entry = $('order-detail-body');
  entry.replaceChildren();
  $('order-detail-title').textContent = 'Rendelés · ' + order.name;
  const items = document.createElement('div');
  items.className = 'admin-order-items';
  for (const line of order.lines) {
    const item = document.createElement('article');
    const product = catalog.products.find(product => product.id === line.id);
    if (product?.image) {
      const image = document.createElement('img');
      image.src = (product.image.startsWith('/media/') || product.image.startsWith('https://')) ? product.image : '/' + product.image + '.png';
      image.alt = '';
      item.append(image);
    }
    const description = document.createElement('span');
    const name = document.createElement('strong');
    name.textContent = line.name;
    const unit = document.createElement('small');
    unit.textContent = line.quantity + ' db × ' + line.price + ' Ft';
    description.append(name,unit);
    const amount = document.createElement('strong');
    amount.textContent = line.quantity * line.price + ' Ft';
    item.append(description,amount);
    items.append(item);
  }
  entry.append(items);
  const info = document.createElement('div');
  info.className = 'admin-order-info';
  entry.append(info);
  const address = value => [value.name,value.postal,value.city,value.street].join(', ');
  const fulfillment = {post:'MPL postán maradó',courier:'MPL házhozszállítás',pickup:'Személyes átvétel'};
  const payment = {cod:'Utánvét',store:'Fizetés az üzletben',simplepay:'SimplePay'};
  const money = value => new Intl.NumberFormat('hu-HU').format(value) + ' Ft';
  const groups = [
    ['Rendelés', [['Azonosító',order.id],['Dátum',new Date(order.created).toLocaleString('hu-HU')]]],
    ['Kapcsolat és számlázás', [['E-mail',order.email],['Telefon',order.phone],['Számlázási cím',order.billing && address(order.billing)],['Adószám',order.taxNumber]]],
    ['Átvétel és fizetés', [['Átvételi mód',fulfillment[order.delivery]],['Szállítási cím',order.shipping && address(order.shipping)],['Fizetési mód',payment[order.payment]],['Megjegyzés',order.note]]],
    ['Összesítő', [['Termékek',money(order.subtotal)],['Kedvezmény',order.discount ? money(-order.discount) : null],['Szállítás',money(order.deliveryFee ?? 0)],['Fizetési díj',money(order.paymentFee ?? 0)],['Fizetendő',money(order.total)]]],
  ];
  for (const [name,fields] of groups) {
    const group = document.createElement('div');
    const title = document.createElement('h3');
    title.textContent = name;
    group.append(title);
    for (const [label,value] of fields) {
      if (!value) continue;
      const row = document.createElement('p');
      const caption = document.createElement('strong');
      caption.textContent = label + ' ';
      row.append(caption,value);
      group.append(row);
    }
    info.append(group);
  }
  $('order-detail').showModal();
}
try {
  const response = await fetch('/api/admin/session');
  if (!response.ok) throw new Error('Az admin munkamenet nem érhető el.');
  const {authenticated,canManageUsers} = await response.json();
  $('users-tab').hidden=!canManageUsers;
  showAdmin(authenticated);
  if (authenticated) await refresh();
} catch (error) {
  $('status').textContent = error.message;
}

const emailForm = $('email-settings');
async function loadEmailSettings() {
  const response = await fetch('/api/admin/notifications');
  if (!response.ok) throw new Error('Az értesítési beállítások nem tölthetők be.');
  const data = await response.json();
  emailForm.elements.gmailAddress.value = data.gmailAddress;
  $('gmail-password-status').textContent = data.hasGmailPassword ? 'Van mentett alkalmazásjelszó. Csak cserekor töltsd ki.' : 'A küldő Google-fiók alkalmazásjelszavát add meg.';
  emailForm.elements.recipients.value = data.recipients.join('\n');
  $('email-status').textContent = data.configured ? 'Az e-mail-küldés be van állítva.' : 'Az e-mail-küldéshez még be kell állítani a küldő szolgáltatást.';
}
emailForm.onsubmit = handle(emailForm.querySelector('button'),async () => {
  await account('notifications',{recipients:emailForm.elements.recipients.value.split(/[\s,;]+/).filter(Boolean),gmailAddress:emailForm.elements.gmailAddress.value.trim().toLowerCase(),gmailPassword:emailForm.elements.gmailPassword.value.replace(/\s+/g,'')});
  emailForm.reset();
  await loadEmailSettings();
  return 'Értesítési beállítások mentve.';
});
const testEmail = $('send-test-email');
testEmail.onclick = handle(testEmail, async () => {
  await account('notifications/test');
  return 'A küldő szolgáltatás elfogadta a próbaértesítést. Nézd meg a beérkező leveleket.';
});


const shippingForm = $('shipping-form');
const shippingFields = ['courierFee','postFee','codFee'];
async function loadShippingFees() {
  const response = await fetch('/api/checkout');
  if (!response.ok) throw new Error('A szállítási díjak nem tölthetők be.');
  const fees = await response.json();
  for (const key of shippingFields) shippingForm.elements[key].value = fees[key] ?? '';
}
shippingForm.onsubmit = handle(shippingForm.querySelector('button'),async () => {
  const fees = Object.fromEntries(shippingFields.map(key => {
    const value = shippingForm.elements[key].value;
    return [key,value === '' ? null : Number(value)];
  }));
  await account('shipping',fees);
  return 'Szállítási és fizetési díjak mentve.';
});
let dispatchOrder;
const dispatchForm = $('dispatch-form');
function openDispatch(order) {
  dispatchOrder = order.id;
  dispatchForm.reset();
  $('dispatch-recipient').textContent = order.name + ' · ' + order.email;
  $('dispatch-status').textContent = '';
  $('dispatch-dialog').showModal();
}
dispatchForm.onsubmit = async event => {
  event.preventDefault();
  const submit = event.submitter;
  submit.disabled = true;
  try {
    await mutate('orders','PUT',dispatchOrder,{action:'dispatch',message:dispatchForm.elements.message.value});
    $('dispatch-dialog').close();
    await loadOrders();
    $('status').textContent = 'Saját feladási üzenet a küldési sorba került.';
  } catch (error) { $('dispatch-status').textContent = error.message; }
  finally { submit.disabled = false; }
};
const testOrderForm = $('test-order-form');
testOrderForm.onsubmit = handle(testOrderForm.querySelector('button'),async () => {
  await account('test-order',{email:testOrderForm.elements.email.value});
  showCompleted = false;
  for (const view of document.querySelectorAll('[data-order-view]')) view.setAttribute('aria-pressed',view.dataset.orderView === 'pending');
  await loadOrders();
  return 'Tesztrendelés létrehozva. A feladási értesítőt külön küldheted el.';
});

let weeklySlots = [];
async function loadWeekly() {
  await refresh();
  weeklySlots = catalog.products.filter(product => product.weekly).slice(0,4).map(product => product.id);
  while (weeklySlots.length < 4) weeklySlots.push('');
  $('weekly-options').replaceChildren(...weeklySlots.map((id,index) => {
    const slot = document.createElement('div');
    slot.className = 'weekly-slot';
    const label = document.createElement('label');
    label.textContent = 'Ajánlat '+(index+1);
    const input = document.createElement('input');
    input.type = 'search';
    input.placeholder = 'Terméknév keresése…';
    input.autocomplete = 'off';
    input.value = catalog.products.find(product => product.id === id)?.name ?? '';
    const results = document.createElement('div');
    results.className = 'weekly-results';
    const selected = document.createElement('p');
    const update = () => {
      const product = catalog.products.find(product => product.id === weeklySlots[index]);
      selected.textContent = product ? product.name+' · '+product.price+' Ft' : 'Nincs kiválasztott termék';
    };
    const search = () => {
      const query = normalize(input.value);
      const matches = query ? catalog.products.filter(product => normalize(product.name).includes(query) && !weeklySlots.some((value,other) => other !== index && value === product.id)).slice(0,8) : [];
      results.replaceChildren(...matches.map(product => action(product.name+' · '+product.price+' Ft',() => {
        weeklySlots[index] = product.id;
        input.value = product.name;
        results.replaceChildren();
        update();
      })));
      if (query && !matches.length) results.textContent = 'Nincs választható találat.';
    };
    input.oninput = () => { weeklySlots[index] = ''; update(); search(); };
    label.append(input);
    const clear = action('Törlés',() => {
      weeklySlots[index] = '';
      input.value = '';
      results.replaceChildren();
      update();
      input.focus();
    });
    update();
    slot.append(label,selected,results,clear);
    return slot;
  }));
}
$('weekly-form').onsubmit = handle($('weekly-form').querySelector('button'),async () => {
  await account('weekly',{ids:weeklySlots.filter(Boolean)});
  await refresh();
  return 'Heti ajánlatok mentve.';
});

async function refreshUserPermission(){
  const response=await fetch('/api/admin/session');const data=await response.json();$('users-tab').hidden=!data.canManageUsers;
  if(!data.canManageUsers && !$('users-panel').hidden){$('users-panel').hidden=true;$('products-panel').hidden=false;$('users-list').replaceChildren();}
}
async function loadUsers(){
  const response=await fetch('/api/admin/users');const data=await response.json();if(!response.ok)throw new Error(data.error);
  registeredUsers=data.users;$('legacy-feri-box').hidden=!data.legacyFeri;renderUsers();
}
function renderUsers(){
  const query=normalize($('users-search').value);
  const rows=registeredUsers.filter(user=>normalize(user.email+' '+(user.profile.name || '')).includes(query));
  $('users-list').replaceChildren(...rows.map(user=>{
    const card=document.createElement('details');card.className='registered-user';
    const summary=document.createElement('summary');const name=document.createElement('strong');name.textContent=user.profile.name || user.email;
    const email=document.createElement('span');email.textContent=user.email;const role=document.createElement('span');role.className='user-role';role.textContent=user.protected?'Tulajdonos':user.isAdmin?'Admin':'Vásárló';summary.append(name,email,role);
    const dl=document.createElement('dl');
    for(const [label,value] of [['Név',user.profile.name],['E-mail',user.email],['Telefonszám',user.profile.phone],['Irányítószám',user.profile.postal],['Település',user.profile.city],['Cím',user.profile.street],['Rendelések száma',String(user.orderCount)]]){const row=document.createElement('div');const dt=document.createElement('dt');dt.textContent=label;const dd=document.createElement('dd');dd.textContent=value || 'Nincs megadva';row.append(dt,dd);dl.append(row);}
    const actions=document.createElement('div');actions.className='actions';
    if(!user.protected){
      actions.append(action(user.isAdmin?'Adminjog visszavonása':'Adminjog megadása',()=>userMutation(user.isAdmin?'revoke':'grant',user.email)),action('Felhasználó törlése',()=>userMutation('delete',user.email)));
    }
    card.append(summary,dl,actions);return card;
  }));
  if(!rows.length)$('users-list').textContent='Nincs ilyen regisztrált felhasználó.';
}
async function userMutation(action,email){
  const message=action==='delete'?'Végleg törlöd ezt a fiókot és a mentett profilját, kosarát? A korábbi rendelések megmaradnak.':action==='grant'?'Adminjogot adsz ennek a felhasználónak? Hozzáférhet a rendelésekhez és a bolt beállításaihoz.':action==='retireLegacyFeri'?'Biztosan működik Feri új adminbelépése? A régi dferi belépés végleg megszűnik.':'Visszavonod a felhasználó adminjogát?';
  if(!confirm(message+(email?'\n'+email:'')))return;
  try{const response=await fetch('/api/admin/users',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,email})});const data=await response.json();if(!response.ok)throw new Error(data.error);await loadUsers();$('users-status').textContent='A módosítás mentve.';}catch(error){$('users-status').textContent=error.message;}
}
$('users-search').oninput=renderUsers;
$('users-reload').onclick=()=>loadUsers().catch(reportError);
$('retire-feri').onclick=()=>userMutation('retireLegacyFeri');
