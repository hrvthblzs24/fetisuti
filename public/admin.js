const $ = id => document.getElementById(id);
const editing = {};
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
  button.className = 'outline';
  button.textContent = text;
  button.onclick = click;
  return button;
}
let catalog = {products:[], categories:[]};
const sections = ['products','categories','account','chat','site','coupons','orders','notifications'];
const normalize = text => text.normalize('NFD').replace(/\p{Diacritic}/gu,'').toLowerCase().trim();

for (const tab of document.querySelectorAll('[data-panel]')) {
  tab.onclick = () => {
    for (const section of sections) $(section+'-panel').hidden = section !== tab.dataset.panel;
    for (const item of document.querySelectorAll('[data-panel]')) item.setAttribute('aria-pressed', item === tab);
    if (tab.dataset.panel === 'chat') loadChat().catch(reportError);
    if (tab.dataset.panel === 'notifications') loadEmailSettings().catch(reportError);
    if (tab.dataset.panel === 'orders') loadOrders().catch(reportError);
    if (tab.dataset.panel === 'coupons') loadCoupons().catch(reportError);
    if (tab.dataset.panel === 'site') Promise.all([loadSite(),loadShippingFees()]).catch(reportError);
  };
}

function populateCategories(select, label) {
  const previous = select.value;
  select.replaceChildren(new Option(label,''),...catalog.categories.map(row => new Option(row.name,row.id)));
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

function openEditor(table, row) {
  const form = $(table);
  form.reset();
  if (row) {
    editing[table] = row.id;
    form.elements.name.value = row.name;
    if (table === 'products') {
      for (const field of ['category','price','stock']) form.elements[field].value = row[field];
      form.elements.weekly.checked = Boolean(row.weekly);
    }
  }
  form.hidden = false;
  form.elements.name.focus();
}

function render(table) {
  const filters = Object.fromEntries(new FormData($(table+'-filters')));
  const categories = new Map(catalog.categories.map(row => [row.id,{name:row.name,count:0}]));
  for (const item of catalog.products) categories.get(item.category).count++;
  const rows = catalog[table].filter(row => {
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
      image.src = row.image.startsWith('/media/') ? row.image : '/'+row.image+'.png';
      image.alt = '';
      line.append(image);
    }
    const details = document.createElement('span');
    details.className = 'admin-details';
    details.textContent = table === 'products'
      ? row.name+' · '+categories.get(row.category).name+' · '+row.price+' Ft · '+row.stock+' db'
      : row.name+' · '+categories.get(row.id).count+' termék';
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
    const data = {name:form.elements.name.value};
    if (table === 'products') {
      Object.assign(data,{
        category:form.elements.category.value,
        price:Number(form.elements.price.value),
        stock:Number(form.elements.stock.value),
        weekly:Number(form.elements.weekly.checked),
      });
    }
    const submit = form.querySelector('button');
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
  list.replaceChildren(...selected.filter(order => Boolean(order.completed) === showCompleted).map(orderEntry));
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
  const completed = Boolean(order.completed);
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
  entry.append(heading,action('Részletek',() => showOrder(order)),done);
  return entry;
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
      image.src = product.image.startsWith('/media/') ? product.image : '/' + product.image + '.png';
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
  const {authenticated} = await response.json();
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