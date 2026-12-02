import {execFileSync} from 'node:child_process';
import { join } from 'node:path';
import nodemailer from 'nodemailer';
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readFileSync } from 'node:fs';
import { randomUUID, timingSafeEqual, createHash, randomBytes, scryptSync } from 'node:crypto';

const dataDir = process.env.DATA_DIR || 'data';
const publicOrigin = process.env.PUBLIC_ORIGIN ? new URL(process.env.PUBLIC_ORIGIN).origin : '';
const preview = process.env.PUBLIC_PREVIEW === '1';
mkdirSync(dataDir, { recursive: true });
const db = new DatabaseSync(join(dataDir,'shop.sqlite'));
db.exec(`PRAGMA foreign_keys=ON;
CREATE TABLE IF NOT EXISTS categories(id TEXT PRIMARY KEY,name TEXT NOT NULL,image TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS products(id TEXT PRIMARY KEY,name TEXT NOT NULL,category TEXT NOT NULL REFERENCES categories(id),price INTEGER NOT NULL,stock INTEGER NOT NULL,weekly INTEGER NOT NULL,image TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS settings(key TEXT PRIMARY KEY)`);
if (!db.prepare("SELECT 1 FROM settings WHERE key='seeded'").get()) {
  db.exec('BEGIN');
  const category = db.prepare('INSERT INTO categories VALUES (?,?,?)');
  for (const row of [['ingredients','Alapanyagok'],['decor','Tortadíszek'],['tools','Sütőeszközök'],['prints','Ostya és cukorlap']]) category.run(...row, row[0]);
  const product = db.prepare('INSERT INTO products VALUES (?,?,?,?,?,?,?)');
  for (const row of [['chocolate','Étcsokoládé pasztilla 54% · 1 kg','ingredients',4990],['pistachio','Pisztáciapaszta 100% · 250 g','ingredients',3990],['sprinkles','Unikornis cukorszórás · 100 g','decor',1290],['tips','Díszítőcső készlet habzsákkal','tools',2290]]) product.run(...row, 10, 1, row[0]);
  db.exec("INSERT INTO settings VALUES ('seeded'); COMMIT");
}
// Optional catalogue details survive server restarts and existing databases.
for (const table of ['products','categories']) {
  if (!db.prepare('PRAGMA table_info('+table+')').all().some(column => column.name === 'details')) {
    db.exec("ALTER TABLE "+table+" ADD COLUMN details TEXT NOT NULL DEFAULT '{}'");
  }
}

if (!db.prepare('PRAGMA table_info(categories)').all().some(column => column.name === 'parent')) {
  db.exec('BEGIN IMMEDIATE');
  try {
    db.exec('ALTER TABLE categories ADD COLUMN parent TEXT REFERENCES categories(id)');
    const rows=db.prepare('SELECT id,name FROM categories').all();
    const paths=new Map(rows.map(row=>[row.name.split(/\s*(?:>|\/)\s*/).join(' > '),row.id]));
    for (const row of rows) {
      const parts=row.name.split(/\s*(?:>|\/)\s*/);
      let parent=null;
      for (let depth=1;depth<parts.length;depth++) {
        const path=parts.slice(0,depth).join(' > ');
        if (!paths.has(path)) {
          const id=randomUUID();
          db.prepare('INSERT INTO categories(id,name,image,parent) VALUES (?,?,?,?)').run(id,parts[depth-1],'',parent);
          paths.set(path,id);
        }
        parent=paths.get(path);
      }
      db.prepare('UPDATE categories SET name=?,parent=? WHERE id=?').run(parts.at(-1),parent,row.id);
    }
    db.exec('CREATE INDEX IF NOT EXISTS categories_parent ON categories(parent); COMMIT');
  } catch(error) { db.exec('ROLLBACK'); throw error; }
}

// One-time demo catalogue deployment; the marker survives later inventory resets.
if(!db.prepare("SELECT 1 FROM settings WHERE key='woo-test-deployed-2026-12-02'").get()) {
  const options={env:process.env,stdio:'inherit'};
  execFileSync(process.execPath,['import-woo-test.mjs','seed/woo-test-products.json.gz','--keep-existing'],options);
  execFileSync(process.execPath,['merge-test-packaging.mjs'],options);
  db.prepare('INSERT INTO settings(key) VALUES (?)').run('woo-test-deployed-2026-12-02');
}
db.exec('CREATE TABLE IF NOT EXISTS admin_account (id INTEGER PRIMARY KEY CHECK(id=1), salt TEXT NOT NULL, digest TEXT NOT NULL)');
db.exec("CREATE TABLE IF NOT EXISTS admin_users (username TEXT PRIMARY KEY,salt TEXT NOT NULL,digest TEXT NOT NULL); INSERT OR IGNORE INTO admin_users SELECT 'hbazsi024',salt,digest FROM admin_account; CREATE TABLE IF NOT EXISTS admin_chat (id INTEGER PRIMARY KEY,username TEXT NOT NULL,body TEXT NOT NULL,sent_at TEXT NOT NULL)");
function savePassword(username,password) {
  if(username.startsWith('profile:')){
    const salt=randomBytes(16).toString('hex');
    db.prepare('UPDATE customer_accounts SET salt=?,digest=? WHERE email=?').run(salt,scryptSync(password,salt,64).toString('hex'),username.slice(8));return;
  }
  const salt = randomBytes(16).toString('hex');
  const digest = scryptSync(password,salt,64).toString('hex');
  db.prepare('INSERT OR REPLACE INTO admin_users VALUES (?,?,?)').run(username,salt,digest);
}
function passwordMatches(username,password) {
  const account = username.startsWith('profile:') ? db.prepare('SELECT salt,digest FROM customer_accounts WHERE email=?').get(username.slice(8)) : db.prepare('SELECT salt,digest FROM admin_users WHERE username=?').get(username);
  return Boolean(account && typeof password === 'string' && password.length <= 256 &&
    timingSafeEqual(scryptSync(password,account.salt,64),Buffer.from(account.digest,'hex')));
}
if (process.env.ADMIN_INITIAL_PASSWORD && !db.prepare('SELECT 1 FROM admin_users WHERE username=?').get('hbazsi024')) {
  savePassword('hbazsi024',process.env.ADMIN_INITIAL_PASSWORD);
}
if (!db.prepare("SELECT 1 FROM settings WHERE key='legacy-dferi-retired'").get() && process.env.DFERI_INITIAL_PASSWORD && !db.prepare('SELECT 1 FROM admin_users WHERE username=?').get('dferi')) {
  savePassword('dferi',process.env.DFERI_INITIAL_PASSWORD);
}
db.exec('CREATE TABLE IF NOT EXISTS storefront_notice (id INTEGER PRIMARY KEY CHECK(id=1), text TEXT NOT NULL, enabled INTEGER NOT NULL)');
db.exec('CREATE TABLE IF NOT EXISTS coupons (id TEXT PRIMARY KEY, code TEXT UNIQUE NOT NULL, percent INTEGER NOT NULL, scope TEXT NOT NULL, product TEXT)');
db.exec('CREATE TABLE IF NOT EXISTS orders(id TEXT PRIMARY KEY, created TEXT NOT NULL, details TEXT NOT NULL)');
const courierFee = /^\d{1,6}$/.test(process.env.COURIER_FEE_HUF ?? '') ? Number(process.env.COURIER_FEE_HUF) : null;
const postFee = /^\d{1,6}$/.test(process.env.MPL_POST_FEE_HUF ?? '') ? Number(process.env.MPL_POST_FEE_HUF) : null;
const codFee = /^\d{1,6}$/.test(process.env.COD_FEE_HUF ?? '') ? Number(process.env.COD_FEE_HUF) : null;
db.exec('CREATE TABLE IF NOT EXISTS shipping_fees (id INTEGER PRIMARY KEY CHECK(id=1), courierFee INTEGER, postFee INTEGER, codFee INTEGER)');
function shippingFees() {
  return db.prepare('SELECT courierFee,postFee,codFee FROM shipping_fees WHERE id=1').get() ?? {courierFee,postFee,codFee};
}
function orderAddress(address) {
  const fields = ['name','postal','city','street'];
  if (!fields.every(field => typeof address?.[field] === 'string' && address[field].trim() && address[field].length <= 160) || !/^\d{4}$/.test(address.postal.trim())) return null;
  return Object.fromEntries(fields.map(field => [field,address[field].trim()]));
}
db.exec('CREATE TABLE IF NOT EXISTS completed_orders(id TEXT PRIMARY KEY REFERENCES orders(id))');
db.exec(`CREATE TABLE IF NOT EXISTS notification_settings (id INTEGER PRIMARY KEY, recipients TEXT NOT NULL);
INSERT OR IGNORE INTO notification_settings VALUES (1,'["tcgmilanofficial@gmail.com"]');
CREATE TABLE IF NOT EXISTS order_email_queue (id TEXT PRIMARY KEY, payload TEXT NOT NULL, attempts INTEGER NOT NULL DEFAULT 0)`);
db.exec(`CREATE TABLE IF NOT EXISTS gmail_sender (id INTEGER PRIMARY KEY CHECK(id=1), address TEXT NOT NULL, password TEXT NOT NULL);
DROP TABLE IF EXISTS notification_sender;
DROP TABLE IF EXISTS mail_provider;`);
function mailSettings() {
  return db.prepare('SELECT address,password FROM gmail_sender WHERE id=1').get();
}
function recipients() {
  return JSON.parse(db.prepare('SELECT recipients FROM notification_settings WHERE id=1').get().recipients);
}
async function deliverMail(mail, payload, id) {
  const transport = nodemailer.createTransport({
    host:'smtp.gmail.com',port:465,secure:true,
    auth:{user:mail.address,pass:mail.password},
    connectionTimeout:8000,greetingTimeout:8000,socketTimeout:12000,
  });
  const result = await transport.sendMail({
    from:{name:'Feti-Süti',address:mail.address},...payload,
    ...(id ? {messageId:'<feti-order-'+id+'@gmail.com>'} : {}),
  });
  if (result.rejected.length) throw new Error('A Gmail egy vagy több címzettet elutasított.');
}

let sending = false;
async function sendQueuedEmails() {
  const mail = mailSettings();
  if (!mail || sending) return;
  sending = true;
  try {
    for (const job of db.prepare('SELECT * FROM order_email_queue WHERE attempts < 5 ORDER BY rowid LIMIT 10').all()) {
      db.prepare('UPDATE order_email_queue SET attempts=attempts+1 WHERE id=?').run(job.id);
      try {
        await deliverMail(mail,JSON.parse(job.payload),job.id);
        db.prepare('DELETE FROM order_email_queue WHERE id=?').run(job.id);
      } catch (error) { console.error('Order email delivery failed:',error.name); }
    }
  } finally { sending = false; }
}
setInterval(() => void sendQueuedEmails(),60000).unref();

db.exec("CREATE TABLE IF NOT EXISTS customer_accounts(email TEXT PRIMARY KEY,salt TEXT NOT NULL,digest TEXT NOT NULL,profile TEXT NOT NULL DEFAULT '{}',favorites TEXT NOT NULL DEFAULT '[]',admin TEXT)");
db.exec(`CREATE TABLE IF NOT EXISTS customer_carts(email TEXT PRIMARY KEY REFERENCES customer_accounts(email) ON DELETE CASCADE, items TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS customer_sessions(token TEXT PRIMARY KEY,email TEXT NOT NULL REFERENCES customer_accounts(email) ON DELETE CASCADE,salt TEXT NOT NULL,expiry INTEGER NOT NULL)`);
// Explicit, one-time recovery for the existing Feri admin; never repeats on restart.
const feriResetVersion=process.env.DFERI_PASSWORD_RESET_VERSION?.trim();
if(feriResetVersion && !db.prepare("SELECT 1 FROM settings WHERE key='legacy-dferi-retired'").get()){
  const marker='dferi-password-reset:'+createHash('sha256').update(feriResetVersion).digest('hex');
  if(!db.prepare('SELECT 1 FROM settings WHERE key=?').get(marker)){
    const password=process.env.DFERI_INITIAL_PASSWORD;
    if(typeof password!=='string'||password.length<8||password.length>256)throw new Error('Az adminjelszó visszaállításához a DFERI_INITIAL_PASSWORD 8–256 karakter legyen.');
    db.exec('BEGIN');
    try{
      savePassword('dferi',password);
      db.prepare("DELETE FROM customer_sessions WHERE email IN (SELECT email FROM customer_accounts WHERE admin='dferi')").run();
      db.prepare('INSERT INTO settings(key) VALUES (?)').run(marker);
      db.exec('COMMIT');
      console.log('Feri adminjelszava egyszeri visszaállítással frissült.');
    }catch(error){db.exec('ROLLBACK');throw error;}
  }
}
db.exec('CREATE TABLE IF NOT EXISTS profile_admins(email TEXT PRIMARY KEY REFERENCES customer_accounts(email) ON DELETE CASCADE)');
const customerSessionAge = 30 * 24 * 60 * 60 * 1000;
const tokenHash = token => createHash('sha256').update(token).digest('hex');
const customerCart = email => JSON.parse(db.prepare('SELECT items FROM customer_carts WHERE email=?').get(email)?.items ?? '{}');
const saveCustomerCart = (email,items) => db.prepare('INSERT INTO customer_carts VALUES (?,?) ON CONFLICT(email) DO UPDATE SET items=excluded.items').run(email,JSON.stringify(items));
function mergeCart(...sources) {
  const items = Object.create(null);
  const stock = db.prepare('SELECT stock FROM products WHERE id=?');
  for (const source of sources) {
    if (!source || typeof source !== 'object' || Array.isArray(source)) continue;
    for (const [id,quantity] of Object.entries(source)) {
      if (!Number.isSafeInteger(quantity) || quantity < 1 || (!Object.hasOwn(items,id) && Object.keys(items).length >= 50)) continue;
      const available = stock.get(id)?.stock ?? 0;
      if (available) items[id] = Math.min(available,(items[id] ?? 0) + quantity);
    }
  }
  return items;
}
const customerLookup = db.prepare('SELECT * FROM customer_accounts WHERE email=?');
const masterPassword = process.env.ADMIN_MASTER_PASSWORD;
const masterEmail = 'hrvthblzs24@icloud.com';
const allowedAdmins = new Map([
  [process.env.DFERI_ADMIN_EMAIL?.trim().toLowerCase(),'dferi'],
  [process.env.OWNER_ADMIN_EMAIL?.trim().toLowerCase(),'hbazsi024'],
].filter(([email,admin]) => email && (admin!=='dferi' || !db.prepare("SELECT 1 FROM settings WHERE key='legacy-dferi-retired'").get())));
if (masterPassword || db.prepare('SELECT 1 FROM admin_users WHERE username=?').get(masterEmail)) allowedAdmins.set(masterEmail,masterEmail);
let customerLoginAllowedAt = 0;
const sessions = new Map();
const sessionAge = 8 * 60 * 60 * 1000;
let loginAllowedAt = 0;

const tables = {
  categories: ['name','image','details','parent'],
  products: ['name','category','price','stock','weekly','image','details'],
};
const assets = new Set(['hero','ingredients','decor','tools','prints','chocolate','pistachio','sprinkles','tips','photo']);
const mime = {html:'text/html',css:'text/css',js:'text/javascript',png:'image/png',svg:'image/svg+xml'};
const staticPath = /^(?:index\.html|admin\.html|style\.css|shop\.js|admin\.js|surface-colors\.js|cake-designer.js|three.module.js|three.core.js|OrbitControls.js|[a-z]+\.png|cursor-(?:blue|pink)\.svg)$/;
const imageLimit = 2 * 1024 * 1024;
function decodeImage(value) {
  const match = typeof value === 'string' && value.match(/^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/]+={0,2})$/);
  if (!match) return null;
  const [,type,encoded] = match;
  const bytes = Buffer.from(encoded,'base64');
  if (bytes.length > imageLimit || bytes.toString('base64') !== encoded) return null;
  const valid = type === 'png' ? bytes.subarray(0,8).toString('hex') === '89504e470d0a1a0a'
    : type === 'jpeg' ? bytes.subarray(0,3).toString('hex') === 'ffd8ff'
    : bytes.toString('ascii',0,4) === 'RIFF' && bytes.toString('ascii',8,12) === 'WEBP';
  return valid ? { type, bytes } : null;
}
function catalogRows(table) {
  return db.prepare(`SELECT *, CASE WHEN image LIKE 'data:image/%' THEN '/media/' || '${table}/' || id ELSE image END AS public_image FROM ${table}`).all()
    .map(({image,public_image,...row}) => ({...row,details:JSON.parse(row.details),image:public_image}));
}
const catalogDetailFields = new Set(['description','shortDescription','sku','barcode','brand','origin','packaging','weight','length','width','height','salePrice','saleStart','saleEnd','tags','shippingClass','purchaseNote','lowStock','attributes','sourceType','sourceParent','sourcePriceMissing','testImport','images','sourceArchived']);
function validate(table, input) {
  if (!input || typeof input.details !== 'object' || input.details === null || Array.isArray(input.details) || Object.entries(input.details).some(([key,value]) => !catalogDetailFields.has(key) || typeof value !== 'string' || value.length > 100000)) return false;
  if (typeof input?.name !== 'string' || !input.name.trim() || input.name.length > 160 || !(input.image === '' || assets.has(input.image) || /^https:\/\/(?:www\.)?fetisuti\.hu\//i.test(input.image) || decodeImage(input.image))) return false;
  return table === 'categories' || (
    typeof input.category === 'string' && db.prepare('SELECT 1 FROM categories WHERE id=?').get(input.category) &&
    [input.price,input.stock].every(value => Number.isSafeInteger(value) && value >= 0) && [0,1].includes(input.weekly)
  );
}
async function readJson(req, limit = 8192) {
  let size = 0;
  const chunks = [];
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new Error('Túl nagy kérés.');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks));
}
createServer(async (req,res) => {
  res.setHeader('X-Content-Type-Options','nosniff');
  const path = new URL(req.url,'http://localhost').pathname;
  const json = (status, data) => {
    res.writeHead(status, {'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store'});
    res.end(JSON.stringify(data));
  };
  try {
    if (path === '/api/catalog' && req.method === 'GET') {
      return json(200, { categories:catalogRows('categories'), products:catalogRows('products') });
    }
    const media = path.match(/^\/media\/(products|categories)\/([\w-]+)$/);
    if (media && req.method === 'GET') {
      const [,table,id] = media;
      const row = db.prepare(`SELECT image FROM ${table} WHERE id=?`).get(id);
      const image = decodeImage(row?.image);
      if (!image) return json(404,{error:'A kép nem található.'});
      res.writeHead(200,{'Content-Type':'image/'+image.type,'Cache-Control':'no-cache'});
      return res.end(image.bytes);
    }
    const session = (req.headers.cookie || '').match(/(?:^|;\s*)feti_admin=([a-f0-9]{64})(?:;|$)/)?.[1];
    const now = Date.now();
    for (const [key, {expiry}] of sessions) if (expiry <= now) sessions.delete(key);
    const customerKey = (req.headers.cookie || '').match(/(?:^|;\s*)feti_customer=([a-f0-9]{64})(?:;|$)/)?.[1];
    const customerToken = customerKey && tokenHash(customerKey);
    const customerSession = customerToken && db.prepare('SELECT * FROM customer_sessions WHERE token=? AND expiry>?').get(customerToken,now);
    const account = customerSession && customerLookup.get(customerSession.email);
    const customer = account?.salt === customerSession?.salt ? account : undefined;
    let guestCart = {};
    try {
      const cookie = (req.headers.cookie || '').match(/(?:^|;\s*)feti_cart=([^;]+)/)?.[1];
      if (cookie) guestCart = JSON.parse(Buffer.from(cookie,'base64url').toString('utf8'));
    } catch {}
    const profileRole=customer && db.prepare('SELECT 1 FROM profile_admins WHERE email=?').get(customer.email);
    const linkedAdmin = profileRole ? 'profile:'+customer.email : customer?.admin && allowedAdmins.get(customer.email) === customer.admin ? customer.admin : undefined;
    const directSession=sessions.get(session);
    const directUsername=directSession?.username;
    const directValid=directUsername && (!directUsername.startsWith('profile:') || (db.prepare('SELECT 1 FROM profile_admins WHERE email=?').get(directUsername.slice(8)) && customerLookup.get(directUsername.slice(8))?.salt===directSession.salt));
    const username = (directValid ? directUsername : undefined) ?? linkedAdmin;
    const canManageUsers = username==='hbazsi024' || username===masterEmail || username==='profile:'+masterEmail || (username?.startsWith('profile:') && allowedAdmins.get(username.slice(8))==='hbazsi024');
    const authenticated = Boolean(username);
    if ((path.startsWith('/api/admin/') || ['/api/profile','/api/cart'].includes(path)) && req.method !== 'GET') {
      if (req.headers['sec-fetch-site'] === 'cross-site' ||
          (req.headers.origin && req.headers.origin !== (publicOrigin || 'http://' + req.headers.host)) ||
          !/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) {
        return json(403,{error:'Érvénytelen kérés.'});
      }
    }
    const customerCookie = key => 'feti_customer='+key+'; Path=/; HttpOnly; SameSite=Strict; Max-Age='+
      (key ? customerSessionAge / 1000 : 0)+(publicOrigin.startsWith('https:') ? '; Secure' : '');
    const guestCartCookie = items => {
      const populated = Object.keys(items).length > 0;
      const value = populated ? Buffer.from(JSON.stringify(items)).toString('base64url') : '';
      return 'feti_cart='+value+'; Path=/; HttpOnly; SameSite=Strict; Max-Age='+
        (populated ? customerSessionAge / 1000 : 0)+(publicOrigin.startsWith('https:') ? '; Secure' : '');
    };
    if (path === '/api/cart') {
      if (req.method === 'GET') return json(200,{items:mergeCart(customer ? customerCart(customer.email) : guestCart)});
      if (req.method !== 'POST') return json(405,{error:'Nem támogatott művelet.'});
      const input = await readJson(req);
      let items = mergeCart(customer ? customerCart(customer.email) : guestCart);
      if (input?.legacy && typeof input.legacy === 'object') {
        for (const [id,quantity] of Object.entries(mergeCart(input.legacy))) {
          items = mergeCart(items,{[id]:Math.max(0,quantity-(items[id] ?? 0))});
        }
      } else if (typeof input?.id === 'string' && Number.isSafeInteger(input.step) && input.step !== 0) {
        const quantity = Math.max(0,(items[input.id] ?? 0)+input.step);
        if (quantity === 0) delete items[input.id];
        else items[input.id] = quantity;
        items = mergeCart(items);
      } else return json(400,{error:'Érvénytelen kosármódosítás.'});
      if (customer) saveCustomerCart(customer.email,items);
      else res.setHeader('Set-Cookie',guestCartCookie(items));
      return json(200,{items});
    }
    if (path === '/api/my-orders' && req.method === 'GET') {
      if (!customer) return json(401,{error:'Jelentkezz be.'});
      const rows = db.prepare('SELECT orders.*, done.id IS NOT NULL AS completed FROM orders LEFT JOIN completed_orders done USING(id) ORDER BY created DESC').all();
      return json(200,rows.flatMap(row => {
        const order = JSON.parse(row.details);
        if (order.customerEmail !== customer.email) return [];
        return [{id:row.id,created:row.created,lines:order.lines,total:order.total,delivery:order.delivery,
          status:order.cancelledAt ? 'cancelled' : row.completed ? 'completed' : order.dispatchedAt ? 'shipped' : order.status ?? 'new'}];
      }));
    }
    if (path === '/api/profile') {
      if (req.method === 'GET') return json(200,customer ? {
        email:customer.email,profile:JSON.parse(customer.profile),favorites:JSON.parse(customer.favorites),admin:Boolean(linkedAdmin),
      } : {admin:Boolean(username)});
      if (req.method !== 'POST') return json(405,{error:'Nem támogatott művelet.'});
      const input = await readJson(req);
      if (input?.action === 'logout') {
        if (customerToken) db.prepare('DELETE FROM customer_sessions WHERE token=?').run(customerToken);
        sessions.delete(session);
        res.setHeader('Set-Cookie',[customerCookie(''),'feti_admin=; Path=/api/admin; Max-Age=0; HttpOnly; SameSite=Strict']);
        return json(200,{});
      }
      if (input?.action === 'register' || input?.action === 'login') {
        const email = typeof input.email === 'string' ? input.email.trim().toLowerCase() : '';
        const password = input.password;
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254 ||
            typeof password !== 'string' || password.length < 8 || password.length > 256) {
          return json(400,{error:'Adj meg érvényes e-mail-címet és legalább 8 karakteres jelszót.'});
        }
        if (now < customerLoginAllowedAt) return json(429,{error:'Próbáld újra egy pillanat múlva.'});
        customerLoginAllowedAt = now + 500;
        const existing = customerLookup.get(email);
        if (input.action === 'register') {
          if (existing) return json(409,{error:'Ezzel a címmel már van fiók.'});
          const salt = randomBytes(16).toString('hex');
          db.prepare('INSERT INTO customer_accounts(email,salt,digest) VALUES (?,?,?)')
            .run(email,salt,scryptSync(password,salt,64).toString('hex'));
        } else if (!existing || !timingSafeEqual(scryptSync(password,existing.salt,64),Buffer.from(existing.digest,'hex'))) {
          return json(401,{error:'Hibás e-mail-cím vagy jelszó.'});
        }
        if (customerToken) db.prepare('DELETE FROM customer_sessions WHERE token=?').run(customerToken);
        const key = randomBytes(32).toString('hex');
        db.prepare('DELETE FROM customer_sessions WHERE expiry<=?').run(now);
        db.prepare('INSERT INTO customer_sessions VALUES (?,?,?,?)').run(tokenHash(key),email,customerLookup.get(email).salt,now+customerSessionAge);
        saveCustomerCart(email,mergeCart(customerCart(email),guestCart));
        res.setHeader('Set-Cookie',[customerCookie(key),guestCartCookie({})]);
        return json(200,{});
      }
      if (!customer) return json(401,{error:'Jelentkezz be.'});
      if (input?.action === 'link') {
        const admin = allowedAdmins.get(customer.email);
        if (now < loginAllowedAt) return json(429,{error:'Próbáld újra egy pillanat múlva.'});
        const activating = admin === masterEmail && masterPassword &&
          !db.prepare('SELECT 1 FROM admin_users WHERE username=?').get(masterEmail);
        const valid = activating
          ? typeof input.password === 'string' && input.password.length <= 256 &&
            timingSafeEqual(scryptSync(input.password,masterEmail,64),scryptSync(masterPassword,masterEmail,64))
          : admin && passwordMatches(admin,input.password);
        if (!valid) {
          loginAllowedAt = now + 1500;
          return json(403,{error:'Az adminfiók összekapcsolása sikertelen.'});
        }
        db.exec('BEGIN');
        try {
          if (activating) savePassword(masterEmail,input.password);
          db.prepare('UPDATE customer_accounts SET admin=? WHERE email=?').run(admin,customer.email);
          db.exec('COMMIT');
        } catch (error) {
          db.exec('ROLLBACK');
          throw error;
        }
        return json(200,{});
      }
      if (input?.action === 'save') {
        const fields = ['name','phone','postal','city','street'];
        if (!fields.every(field => typeof input.profile?.[field] === 'string' && input.profile[field].length <= 160) ||
            !/^(?:\d{4})?$/.test(input.profile.postal.trim())) return json(400,{error:'Ellenőrizd a profiladatokat.'});
        const profile = Object.fromEntries(fields.map(field => [field,input.profile[field].trim()]));
        db.prepare('UPDATE customer_accounts SET profile=? WHERE email=?').run(JSON.stringify(profile),customer.email);
        return json(200,{});
      }
      if (input?.action === 'favorite') {
        if (typeof input.id !== 'string' || typeof input.selected !== 'boolean' ||
            (input.selected && !db.prepare('SELECT 1 FROM products WHERE id=?').get(input.id))) {
          return json(400,{error:'A termék nem található.'});
        }
        const ids = new Set(JSON.parse(customerLookup.get(customer.email).favorites));
        if (input.selected && ids.size >= 100 && !ids.has(input.id)) return json(400,{error:'Legfeljebb 100 kedvenc menthető.'});
        if (input.selected) ids.add(input.id);
        else ids.delete(input.id);
        db.prepare('UPDATE customer_accounts SET favorites=? WHERE email=?').run(JSON.stringify([...ids]),customer.email);
        return json(200,{favorites:[...ids]});
      }
      return json(400,{error:'Érvénytelen művelet.'});
    }
    const setSession = key => res.setHeader('Set-Cookie',
      'feti_admin='+key+'; Path=/api/admin; HttpOnly; SameSite=Strict; Max-Age='+(key ? sessionAge / 1000 : 0)+(publicOrigin.startsWith('https:') ? '; Secure' : ''));
    if (path === '/api/admin/session' && req.method === 'GET') return json(200,{authenticated,username,canManageUsers});
    if (path === '/api/admin/login' && req.method === 'POST') {
      const input = await readJson(req);
      if (now < loginAllowedAt) return json(429,{error:'Próbáld újra egy pillanat múlva.'});
      const identifier = typeof input?.username === 'string' ? input.username.trim().toLowerCase() : '';
      const accountName = db.prepare('SELECT 1 FROM profile_admins WHERE email=?').get(identifier) ? 'profile:'+identifier : allowedAdmins.get(identifier) ?? identifier;
      if ((accountName.startsWith('profile:') && !db.prepare('SELECT 1 FROM profile_admins WHERE email=?').get(accountName.slice(8))) || !passwordMatches(accountName,input?.password)) {
        loginAllowedAt = now + 1500;
        return json(401,{error:'Hibás felhasználónév vagy jelszó.'});
      }
      sessions.delete(session);
      const key = randomBytes(32).toString('hex');
      sessions.set(key,{username:accountName,expiry:now + sessionAge,salt:accountName.startsWith('profile:') ? customerLookup.get(identifier)?.salt : undefined});
      setSession(key);
      return json(200,{authenticated:true});
    }
    if (path === '/api/admin/logout' && req.method === 'POST') {
      sessions.delete(session);
      if (customerToken) db.prepare('DELETE FROM customer_sessions WHERE token=?').run(customerToken);
      res.setHeader('Set-Cookie',['feti_admin=; Path=/api/admin; Max-Age=0; HttpOnly; SameSite=Strict',customerCookie('')]);
      return json(200,{});
    }
    if(path==='/api/admin/users'){
      if(!authenticated)return json(401,{error:'Jelentkezz be.'});
      if(!canManageUsers)return json(403,{error:'A felhasználókat csak a tulajdonosi admin kezelheti.'});
      if(req.method==='GET'){
        const users=db.prepare('SELECT email,profile,admin FROM customer_accounts ORDER BY email').all().map(row=>({email:row.email,profile:JSON.parse(row.profile),isAdmin:Boolean(db.prepare('SELECT 1 FROM profile_admins WHERE email=?').get(row.email) || (row.admin && allowedAdmins.get(row.email)===row.admin)),protected:row.email===masterEmail || row.admin==='hbazsi024' || allowedAdmins.get(row.email)==='hbazsi024',orderCount:db.prepare("SELECT COUNT(*) AS n FROM orders WHERE json_extract(details,'$.customerEmail')=?").get(row.email).n}));
        return json(200,{users,legacyFeri:Boolean(db.prepare("SELECT 1 FROM admin_users WHERE username='dferi'").get())});
      }
      if(req.method!=='POST')return json(405,{error:'Nem támogatott művelet.'});
      const input=await readJson(req);
      if(input?.action==='retireLegacyFeri'){
        if(!db.prepare('SELECT 1 FROM profile_admins').get())return json(409,{error:'Előbb adj adminjogot egy regisztrált fióknak, és ellenőrizzétek a belépést.'});
        db.exec('BEGIN');
        try{
          db.prepare("DELETE FROM admin_users WHERE username='dferi'").run();
          db.prepare("UPDATE customer_accounts SET admin=NULL WHERE admin='dferi'").run();
          db.prepare("INSERT OR IGNORE INTO settings VALUES ('legacy-dferi-retired')").run();
          db.exec('COMMIT');
        }catch(error){db.exec('ROLLBACK');throw error;}
        for(const [key,value] of sessions)if(value.username==='dferi')sessions.delete(key);
        for(const [email,admin] of allowedAdmins)if(admin==='dferi')allowedAdmins.delete(email);
        return json(200,{});
      }
      const email=typeof input?.email==='string'?input.email.trim().toLowerCase():'';
      const target=customerLookup.get(email);
      if(!target)return json(404,{error:'A felhasználó nem található.'});
      if(!['grant','revoke','delete'].includes(input.action))return json(400,{error:'Ismeretlen művelet.'});
      const protectedUser=email===masterEmail || target.admin==='hbazsi024' || allowedAdmins.get(email)==='hbazsi024' || customer?.email===email;
      if(protectedUser && input.action!=='grant')return json(409,{error:'A tulajdonosi vagy saját fiók nem törölhető, és a hozzáférése nem vonható vissza.'});
      db.exec('BEGIN');
      try{
        if(input.action==='grant')db.prepare('INSERT OR IGNORE INTO profile_admins VALUES (?)').run(email);
        else{
          db.prepare('DELETE FROM profile_admins WHERE email=?').run(email);
          db.prepare('UPDATE customer_accounts SET admin=NULL WHERE email=?').run(email);
          if(input.action==='delete')db.prepare('DELETE FROM customer_accounts WHERE email=?').run(email);
        }
        db.exec('COMMIT');
      }catch(error){db.exec('ROLLBACK');throw error;}
      if(input.action!=='grant')for(const [key,value] of sessions)if(value.username==='profile:'+email)sessions.delete(key);
      return json(200,{});
    }
    if (path === '/api/admin/password' && req.method === 'POST') {
      if (!authenticated) return json(401,{error:'Jelentkezz be.'});
      const input = await readJson(req);
      if (!passwordMatches(username,input?.current)) return json(400,{error:'A jelenlegi jelszó hibás.'});
      if (typeof input.next !== 'string' || input.next.length < 8 || input.next.length > 256) {
        return json(400,{error:'Az új jelszó 8–256 karakter lehet.'});
      }
      savePassword(username,input.next);
      for (const [key, active] of sessions) if (active.username === username) sessions.delete(key);
      if (customerToken) db.prepare('DELETE FROM customer_sessions WHERE token=?').run(customerToken);
      res.setHeader('Set-Cookie',['feti_admin=; Path=/api/admin; Max-Age=0; HttpOnly; SameSite=Strict',customerCookie('')]);
      return json(200,{});
    }

    if (path === '/api/site' && req.method === 'GET') {
      return json(200,db.prepare('SELECT text,enabled FROM storefront_notice WHERE id=1').get() ?? {text:'',enabled:0});
    }
    if (path === '/api/admin/notifications/test' && req.method === 'POST') {
      if (!authenticated) return json(401,{error:'Jelentkezz be.'});
      const mail = mailSettings();
      const to = recipients();
      if (!mail || !to.length) return json(400,{error:'Mentsd a küldő fiók adatait és legalább egy címzettet.'});
      try {
        await deliverMail(mail,{to,subject:'Feti-Süti · Próbaértesítés',text:'A rendelési értesítések próbaüzenete.'});
        return json(200,{});
      } catch (error) {
        const message = error.code === 'EAUTH' ? 'A Gmail elutasította a belépést. Ellenőrizd a címet és az alkalmazásjelszót.'
          : 'A levélküldés sikertelen. Ellenőrizd a fiókot és a hálózati kapcsolatot.';
        return json(502,{error:message});
      }
    }

    if (path === '/api/admin/notifications') {
      if (!authenticated) return json(401,{error:'Jelentkezz be.'});
      const mail = mailSettings();

      if (req.method === 'GET') return json(200,{recipients:recipients(),configured:Boolean(mail),gmailAddress:mail?.address ?? '',hasGmailPassword:Boolean(mail?.password)});
      if (req.method === 'POST') {
        const input = await readJson(req);
        if (!Array.isArray(input?.recipients) || input.recipients.length > 20 ||
          input.recipients.some(email => typeof email !== 'string' || email.length > 254 || !/^[^\s@,;]+@[^\s@,;]+\.[^\s@,;]+$/.test(email))) {
          return json(400,{error:'Adj meg legfeljebb 20 érvényes e-mail-címet.'});
        }
        const gmailAddress = input.gmailAddress ?? mail?.address ?? '';
        const gmailPassword = input.gmailPassword ?? '';
        if (typeof gmailAddress !== 'string' || typeof gmailPassword !== 'string' ||
            !/^[a-z0-9.]+@gmail\.com$/i.test(gmailAddress) ||
            (gmailPassword ? !/^[a-z]{16}$/i.test(gmailPassword) : mail?.address !== gmailAddress || !mail?.password)) {
          return json(400,{error:'Adj meg Gmail-címet és a hozzá tartozó 16 karakteres alkalmazásjelszót.'});
        }
        db.exec('BEGIN');
        try {
          db.prepare('INSERT OR REPLACE INTO gmail_sender VALUES (1,?,?)')
            .run(gmailAddress,gmailPassword || mail.password);
          db.prepare('UPDATE notification_settings SET recipients=? WHERE id=1').run(JSON.stringify([...new Set(input.recipients.map(email => email.toLowerCase()))]));
          db.exec('COMMIT');
        } catch (error) {
          db.exec('ROLLBACK');
          throw error;
        }
        void sendQueuedEmails();
        return json(200,{});
      }
    }

    if (path === '/api/admin/shipping' && req.method === 'POST') {
      if (!authenticated) return json(401,{error:'Jelentkezz be.'});
      const input = await readJson(req);
      const fees = ['courierFee','postFee','codFee'].map(key => input?.[key]);
      if (!fees.every(fee => fee === null || (Number.isInteger(fee) && fee >= 0 && fee <= 999999))) {
        return json(400,{error:'A díjakat 0 és 999 999 Ft közötti egész számként add meg.'});
      }
      db.prepare('INSERT OR REPLACE INTO shipping_fees VALUES (1,?,?,?)').run(...fees);
      return json(200,{});
    }
    if (path === '/api/admin/weekly' && req.method === 'POST') {
      if (!authenticated) return json(401,{error:'Jelentkezz be.'});
      const input = await readJson(req);
      if (!Array.isArray(input?.ids) || input.ids.length > 4 ||
        input.ids.some(id => typeof id !== 'string' || !db.prepare('SELECT 1 FROM products WHERE id=?').get(id))) {
        return json(400,{error:'Válassz a meglévő termékek közül.'});
      }
      db.exec('BEGIN');
      try {
        db.exec('UPDATE products SET weekly=0');
        for (const id of new Set(input.ids)) db.prepare('UPDATE products SET weekly=1 WHERE id=?').run(id);
        db.exec('COMMIT');
      } catch (error) { db.exec('ROLLBACK'); throw error; }
      return json(200,{});
    }
    if (path === '/api/admin/site' && req.method === 'POST') {
      if (!authenticated) return json(401,{error:'Jelentkezz be.'});
      const input = await readJson(req);
      if (typeof input?.text !== 'string' || input.text.length > 240 || typeof input.enabled !== 'boolean' || (input.enabled && !input.text.trim())) {
        return json(400,{error:'A bekapcsolt szalagcímhez adj meg legfeljebb 240 karaktert.'});
      }
      db.prepare('INSERT OR REPLACE INTO storefront_notice VALUES (1,?,?)').run(input.text.trim(),Number(input.enabled));
      return json(200,{});
    }
    if (path === '/api/admin/test-order' && req.method === 'POST') {
      if (!authenticated) return json(401,{error:'Jelentkezz be.'});
      const input = await readJson(req);
      const email = typeof input?.email === 'string' ? input.email.trim() : '';
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) return json(400,{error:'Adj meg érvényes tesztcímzettet.'});
      const lines = db.prepare('SELECT id,name,price,category FROM products LIMIT 2').all().map((product,index) => ({...product,quantity:index+1}));
      if (!lines.length) return json(400,{error:'Előbb hozz létre legalább egy terméket.'});
      const subtotal = lines.reduce((sum,line) => sum+line.price*line.quantity,0);
      const id = 'TESZT-'+randomUUID();
      const address = {name:'Teszt Vásárló',postal:'7500',city:'Nagyatád',street:'Minta utca 1.'};
      const details = {name:'Teszt Vásárló',email,phone:'+36 20 000 0000',billing:address,shipping:address,
        delivery:'courier',payment:'cod',note:'Próbarendelés. Ne teljesítsd.',lines,subtotal,discount:0,deliveryFee:0,paymentFee:0,total:subtotal,testOrder:true};
      db.prepare('INSERT INTO orders VALUES (?,?,?)').run(id,new Date().toISOString(),JSON.stringify(details));
      return json(201,{id});
    }
    const ordersRoute = path.match(/^\/api\/admin\/orders(?:\/([\w-]+))?$/);
    if (ordersRoute) {
      if (!authenticated) return json(401,{error:'Jelentkezz be.'});
      const id = ordersRoute[1];
      if (!id && req.method === 'GET') {
        const categories = new Map(db.prepare('SELECT id,category FROM products').all().map(row => [row.id,row.category]));
        return json(200,db.prepare('SELECT orders.*, done.id IS NOT NULL AS completed FROM orders LEFT JOIN completed_orders done USING(id) ORDER BY created DESC').all()
          .map(({id,created,details,completed}) => {
            const order = JSON.parse(details);
            return {...order,id,created,completed,status:order.cancelledAt ? 'cancelled' : completed ? 'completed' : order.dispatchedAt ? 'shipped' : order.status ?? 'new',lines:order.lines.map(line => ({...line,category:line.category ?? categories.get(line.id)}))};
          }));
      }
      if (id && req.method === 'DELETE') {
        const row = db.prepare('SELECT details FROM orders WHERE id=?').get(id);
        if (!row) return json(404,{error:'A rendelés nem található.'});
        const order = JSON.parse(row.details);
        if (!order.cancelledAt && !db.prepare('SELECT 1 FROM completed_orders WHERE id=?').get(id)) {
          return json(409,{error:'Csak lezárt rendelés törölhető.'});
        }
        db.exec('BEGIN');
        try {
          db.prepare('DELETE FROM completed_orders WHERE id=?').run(id);
          db.prepare('DELETE FROM order_email_queue WHERE id IN (?,?,?)').run(id,id+'-customer',id+'-dispatch');
          db.prepare('DELETE FROM orders WHERE id=?').run(id);
          db.exec('COMMIT');
        } catch (error) { db.exec('ROLLBACK'); throw error; }
        return json(200,{});
      }
      if (id && req.method === 'PUT') {
        const input = await readJson(req);
        if (input?.action === 'status') {
          if (!['new','preparing','shipped','completed'].includes(input.status)) return json(400,{error:'Érvénytelen állapot.'});
          const row = db.prepare('SELECT details FROM orders WHERE id=?').get(id);
          if (!row) return json(404,{error:'A rendelés nem található.'});
          const order = JSON.parse(row.details);
          if (order.cancelledAt) return json(409,{error:'Lemondott rendelés állapota nem módosítható.'});
          order.status = input.status;
          if (input.status === 'shipped') order.dispatchedAt ??= new Date().toISOString();
          if (['new','preparing'].includes(input.status)) delete order.dispatchedAt;
          db.exec('BEGIN');
          try {
            db.prepare('UPDATE orders SET details=? WHERE id=?').run(JSON.stringify(order),id);
            db.prepare(input.status === 'completed' ? 'INSERT OR IGNORE INTO completed_orders VALUES (?)' : 'DELETE FROM completed_orders WHERE id=?').run(id);
            db.exec('COMMIT');
          } catch (error) { db.exec('ROLLBACK'); throw error; }
          return json(200,{});
        }
        if (['cancel','dispatch'].includes(input?.action)) {
          const row = db.prepare('SELECT details FROM orders WHERE id=?').get(id);
          if (!row) return json(404,{error:'A rendelés nem található.'});
          const order = JSON.parse(row.details);
          if (input.action === 'dispatch' && (typeof input.message !== 'string' || !input.message.trim() || input.message.length > 4000)) return json(400,{error:'Írj 1–4000 karakteres üzenetet.'});
          if (input.action === 'dispatch' && order.cancelledAt) return json(409,{error:'Lemondott rendelés nem adható fel.'});
          if (input.action === 'cancel' && order.dispatchedAt) return json(409,{error:'Feladott rendelés nem mondható le.'});
          if (input.action === 'dispatch' && !mailSettings()) return json(400,{error:'Előbb állítsd be az e-mail-küldést.'});
          db.exec('BEGIN IMMEDIATE');
          try {
            if (input.action === 'cancel' && !order.cancelledAt) {
              if (!order.testOrder) for (const line of order.lines) db.prepare('UPDATE products SET stock=stock+? WHERE id=?').run(line.quantity,line.id);
              order.cancelledAt = new Date().toISOString();
              db.prepare('DELETE FROM completed_orders WHERE id=?').run(id);
            }
            if (input.action === 'dispatch' && !order.dispatchNotifiedAt) {
              order.dispatchedAt ??= new Date().toISOString();
              order.dispatchNotifiedAt = new Date().toISOString();
              db.prepare('INSERT INTO order_email_queue(id,payload) VALUES (?,?)').run(id+'-dispatch',JSON.stringify({
                to:[order.email],subject:'Feti-Süti · Rendelésedet feladtuk',
                text:['Kedves '+order.name+'!',input.message.trim(),'Rendelésazonosító: '+id,
                  ...order.lines.map(line => line.quantity+' × '+line.name),'Feti-Süti'].join('\n'),
              }));
            }
            db.prepare('UPDATE orders SET details=? WHERE id=?').run(JSON.stringify(order),id);
            db.exec('COMMIT');
          } catch (error) { db.exec('ROLLBACK'); throw error; }
          void sendQueuedEmails();
          return json(200,{});
        }
        if (typeof input?.completed !== 'boolean') return json(400,{error:'Érvénytelen állapot.'});
        if (!db.prepare('SELECT 1 FROM orders WHERE id=?').get(id)) return json(404,{error:'A rendelés nem található.'});
        const state = JSON.parse(db.prepare('SELECT details FROM orders WHERE id=?').get(id).details);
        if (state.cancelledAt) return json(409,{error:'A rendelés le lett mondva.'});
        db.exec('BEGIN');
        try {
          state.status = input.completed ? 'completed' : state.dispatchedAt ? 'shipped' : 'preparing';
          db.prepare('UPDATE orders SET details=? WHERE id=?').run(JSON.stringify(state),id);
          db.prepare(input.completed ? 'INSERT OR IGNORE INTO completed_orders VALUES (?)' : 'DELETE FROM completed_orders WHERE id=?').run(id);
          db.exec('COMMIT');
        } catch (error) { db.exec('ROLLBACK'); throw error; }
        return json(200,{});
      }
      return json(405,{error:'Nem támogatott művelet.'});
    }
    if (path === '/api/checkout' && req.method === 'GET') return json(200,{...shippingFees(),preview});
    if (path === '/api/orders' && req.method === 'POST') {
      if (preview) return json(503,{error:'A publikus előnézetben a rendelésleadás szünetel.'});
      const input = await readJson(req,24000);
      const {id,items,coupon,name,email,phone,note} = input ?? {};
      if (typeof id !== 'string' || !/^[a-f0-9-]{36}$/.test(id) ||
          !Array.isArray(items) || !items.length || items.length > 100 ||
          items.some(item => typeof item?.id !== 'string' || !Number.isSafeInteger(item.quantity) || item.quantity < 1) ||
          new Set(items.map(item => item.id)).size !== items.length ||
          ![name,email,phone].every(value => typeof value === 'string' && value.trim() && value.length <= 160) ||
          !/^\S+@[^\s@]+\.\S+$/.test(email.trim()) ||
          typeof note !== 'string' || note.length > 500 || typeof coupon !== 'string' || coupon.length > 32) {
        return json(400,{error:'Ellenőrizd a rendelési adatokat.'});
      }
      const billing = orderAddress(input.billing);
      const {courierFee,postFee,codFee} = shippingFees();
      const shippingFee = input.delivery === 'courier' ? courierFee : input.delivery === 'post' ? postFee : null;
      const delivery = shippingFee !== null && codFee !== null;
      const shipping = delivery ? orderAddress(input.shipping) : null;
      const taxNumber = typeof input.taxNumber === 'string' ? input.taxNumber.trim() : '';
      if (!billing || !delivery || (delivery && !shipping) ||
          input.payment !== 'cod' || taxNumber.length > 32 || input.accepted !== true) {
        return json(400,{error:'Ellenőrizd a számlázási és szállítási adatokat, valamint az elfogadást.'});
      }
      const previous = db.prepare('SELECT details FROM orders WHERE id=?').get(id);
      if (previous) return json(200,{id,total:JSON.parse(previous.details).total});
      const find = db.prepare('SELECT id,name,price,stock,category FROM products WHERE id=?');
      const lines = [];
      for (const item of items) {
        const product = find.get(item.id);
        if (!product || product.stock < item.quantity) return json(409,{error:'Változott a készlet. A kosár frissítése után próbáld újra.'});
        lines.push({id:product.id,name:product.name,price:product.price,category:product.category,quantity:item.quantity});
      }
      const subtotal = lines.reduce((sum,line) => sum + line.price * line.quantity,0);
      const offer = coupon && db.prepare('SELECT percent,scope,product FROM coupons WHERE code=?').get(coupon.trim().toUpperCase());
      if (coupon && !offer) return json(409,{error:'A kupon már nem érvényes. Távolítsd el a kosárból.'});
      const eligible = offer?.scope === 'product' ? lines.filter(line => line.id === offer.product).reduce((sum,line) => sum + line.price * line.quantity,0)
        : offer?.scope === 'highest' ? Math.max(...lines.map(line => line.price)) : subtotal;
      const discount = offer ? Math.round(eligible * offer.percent / 100) : 0;
      const deliveryFee = shippingFee;
      const paymentFee = delivery ? codFee : 0;
      const total = subtotal - discount + deliveryFee + paymentFee;
      if (input.expectedTotal !== total) return json(409,{error:'Változott a végösszeg. Ellenőrizd a frissített kosarat.'});
      const details = {customerEmail:customer?.email ?? null,name:name.trim(),email:email.trim(),phone:phone.trim(),note:note.trim(),lines,subtotal,discount,total,billing,shipping,taxNumber,delivery:input.delivery,payment:input.payment,deliveryFee,paymentFee,acceptedAt:new Date().toISOString()};
      db.exec('BEGIN');
      try {
        const reserve = db.prepare('UPDATE products SET stock=stock-? WHERE id=?');
        for (const line of lines) reserve.run(line.quantity,line.id);
        db.prepare('INSERT INTO orders VALUES (?,?,?)').run(id,new Date().toISOString(),JSON.stringify(details));
        const to = recipients();
        const mail = mailSettings();
        if (mail && to.length) {
          const text = ['Rendelés: '+id,...lines.map(line => line.quantity+' × '+line.name),
            'Átvétel: '+(input.delivery === 'post' ? 'MPL postán maradó' : 'MPL házhozszállítás'),
            'Fizetendő: '+total+' Ft',process.env.ORDER_ADMIN_URL || ''].filter(Boolean).join('\n');
          db.prepare('INSERT INTO order_email_queue (id,payload) VALUES (?,?)').run(id,JSON.stringify({to,subject:'Feti-Süti · Új rendelés',text}));
        }
        const address = [shipping.name,shipping.postal+' '+shipping.city,shipping.street].join(', ');
        const amounts = new Intl.NumberFormat('hu-HU',{style:'currency',currency:'HUF'});
        const confirmation = [
          'Kedves '+details.name+'!', '',
          'Rögzítettük a rendelésedet.', 'Rendelésazonosító: '+id, '',
          ...lines.map(line => line.quantity+' × '+line.name+' — '+amounts.format(line.quantity*line.price)),
          '', 'Termékek összege: '+amounts.format(subtotal),
          ...(discount ? ['Kedvezmény: '+amounts.format(-discount)] : []),
          'Szállítás: '+amounts.format(deliveryFee), 'Utánvétdíj: '+amounts.format(paymentFee),
          'Fizetendő átvételkor: '+amounts.format(total), '',
          'Átvétel: '+(details.delivery === 'post' ? 'MPL postán maradó' : 'MPL házhozszállítás'),
          'Átvételi cím: '+address, 'Fizetés: utánvét', '',
          'Feti-Süti',
        ].join('\n');
        db.prepare('INSERT INTO order_email_queue (id,payload) VALUES (?,?)')
          .run(id+'-customer',JSON.stringify({to:[details.email],subject:'Feti-Süti · Rendelés visszaigazolása',text:confirmation}));
        const pending = {...(customer ? customerCart(customer.email) : guestCart)};
        for (const line of lines) pending[line.id] = Math.max(0,(pending[line.id] ?? 0)-line.quantity);
        const remaining = mergeCart(pending);
        if (customer) saveCustomerCart(customer.email,remaining);
        else res.setHeader('Set-Cookie',guestCartCookie(remaining));
        db.exec('COMMIT');
      } catch (error) {
        db.exec('ROLLBACK');
        throw error;
      }
      void sendQueuedEmails();
      return json(201,{id,total});
    }
    if (path === '/api/coupon' && req.method === 'POST') {
      const input = await readJson(req);
      const code = typeof input?.code === 'string' ? input.code.trim().toUpperCase() : '';
      const coupon = db.prepare('SELECT percent,scope,product FROM coupons WHERE code=?').get(code);
      return coupon ? json(200,coupon) : json(404,{error:'Érvénytelen kuponkód.'});
    }
    const couponRoute = path.match(/^\/api\/admin\/coupons(?:\/([\w-]+))?$/);
    if (couponRoute) {
      if (!authenticated) return json(401,{error:'Jelentkezz be.'});
      const id = couponRoute[1];
      if (req.method === 'GET' && !id) return json(200,db.prepare('SELECT * FROM coupons ORDER BY code').all());
      if (req.method === 'DELETE' && id) {
        const result = db.prepare('DELETE FROM coupons WHERE id=?').run(id);
        return result.changes ? json(200,{}) : json(404,{error:'A kupon nem található.'});
      }
      if ((req.method === 'POST' && !id) || (req.method === 'PUT' && id)) {
        const input = await readJson(req);
        const code = typeof input?.code === 'string' ? input.code.trim().toUpperCase() : '';
        const {percent,scope,product} = input ?? {};
        if (!/^[A-Z0-9_-]{2,32}$/.test(code) || !Number.isInteger(percent) || percent < 1 || percent > 100 ||
            !['cart','product','highest'].includes(scope) ||
            (scope === 'product' && (typeof product !== 'string' || !db.prepare('SELECT 1 FROM products WHERE id=?').get(product)))) {
          return json(400,{error:'Ellenőrizd a kódot, a százalékot és a kiválasztott terméket.'});
        }
        if (db.prepare('SELECT 1 FROM coupons WHERE code=? AND id<>?').get(code,id ?? '')) return json(409,{error:'Ez a kód már létezik.'});
        const target = scope === 'product' ? product : null;
        if (id) {
          const result = db.prepare('UPDATE coupons SET code=?,percent=?,scope=?,product=? WHERE id=?').run(code,percent,scope,target,id);
          return result.changes ? json(200,{}) : json(404,{error:'A kupon nem található.'});
        }
        db.prepare('INSERT INTO coupons VALUES (?,?,?,?,?)').run(randomUUID(),code,percent,scope,target);
        return json(201,{});
      }
      return json(405,{error:'Nem támogatott művelet.'});
    }
    if (path === '/api/admin/chat') {
      if (!authenticated) return json(401,{error:'Jelentkezz be.'});
      if (req.method === 'GET') {
        const messages = db.prepare('SELECT * FROM admin_chat ORDER BY id DESC LIMIT 100').all().reverse();
        return json(200,{messages,username});
      }
      if (req.method === 'POST') {
        const input = await readJson(req,16000);
        const body = typeof input?.body === 'string' ? input.body.trim() : '';
        if (!body || body.length > 2000) return json(400,{error:'Az üzenet 1–2000 karakter lehet.'});
        db.prepare('INSERT INTO admin_chat(username,body,sent_at) VALUES (?,?,?)').run(username,body,new Date().toISOString());
        return json(201,{});
      }
      return json(405,{error:'Nem támogatott művelet.'});
    }
    const route = path.match(/^\/api\/admin\/(products|categories)(?:\/([\w-]+))?$/);
    if (route) {
      if (!authenticated) return json(401,{error:'Jelentkezz be.'});
      const [,table,id] = route;
      if (req.method === 'DELETE' && id) {
        if (table === 'categories' && db.prepare('SELECT 1 FROM categories WHERE parent=?').get(id)) return json(409,{error:'Előbb helyezd át vagy töröld az alkategóriákat.'});
        if (table === 'categories' && db.prepare('SELECT 1 FROM products WHERE category=?').get(id)) return json(409,{error:'Előbb helyezd át a kategória termékeit.'});
        const result = db.prepare(`DELETE FROM ${table} WHERE id=?`).run(id);
        return json(result.changes ? 200 : 404, {error:result.changes ? undefined : 'Az elem nem található.'});
      }
      if ((req.method === 'POST' && !id) || (req.method === 'PUT' && id)) {
        let input;
        try { input = await readJson(req, Math.ceil(imageLimit / 3) * 4 + 8192); }
        catch (error) {
          if (error.message === 'Túl nagy kérés.') return json(413,{error:'A kép legfeljebb 2 MB lehet.'});
          throw error;
        }
        if (id && input?.image === undefined) {
          const existing = db.prepare(`SELECT image FROM ${table} WHERE id=?`).get(id);
          if (!existing) return json(404,{error:'Az elem nem található.'});
          input.image = existing.image;
        }
        if (input && input.details === undefined) input.details = id ? JSON.parse(db.prepare('SELECT details FROM '+table+' WHERE id=?').get(id)?.details ?? '{}') : {};
        if(table==='products' && input?.variants!==undefined){
          if(!Array.isArray(input.variants)||input.variants.length>200||input.variants.some(v=>!v||typeof v.label!=='string'||!v.label.trim()||v.label.length>160||![v.price,v.stock].every(n=>Number.isSafeInteger(n)&&n>=0)|| (v.id!==undefined && (typeof v.id!=='string'||JSON.parse(db.prepare('SELECT details FROM products WHERE id=?').get(v.id)?.details || '{}').sourceParent!==id))))return json(400,{error:'Minden kiszereléshez adj meg nevet, érvényes árat és készletet.'});
          if(new Set(input.variants.map(v=>v.label.trim().toLocaleLowerCase('hu'))).size!==input.variants.length)return json(400,{error:'A kiszerelések neve legyen különböző.'});
          if(input.variants.length){input.details.sourceType='variable';input.details.sourcePriceMissing='0';}
          else if(input.details.sourceType==='variable')input.details.sourceType='simple';
        }
        if (!validate(table,input)) return json(400,{error:'Ellenőrizd a megadott mezőket.'});
        if (table === 'categories') {
          if(input.path !== undefined && (!Array.isArray(input.path) || !input.path.length || input.path.length>20 || input.path.some(name=>typeof name!=='string'||!name.trim()||name.length>160||/[>/]/.test(name)))) return json(400,{error:'Érvénytelen kategóriaútvonal.'});
          input.parent = input.parent || null;
          if (input.parent !== null && (typeof input.parent !== 'string' || !db.prepare('SELECT 1 FROM categories WHERE id=?').get(input.parent))) return json(400,{error:'A szülőkategória nem létezik.'});
          let ancestor=input.parent;
          while (ancestor) {
            if (ancestor === id) return json(400,{error:'A kategória nem helyezhető saját maga vagy alkategóriája alá.'});
            ancestor=db.prepare('SELECT parent FROM categories WHERE id=?').get(ancestor)?.parent;
          }
          if (!Array.isArray(input.children ?? []) || (input.children ?? []).length > 100 || (input.children ?? []).some(name=>typeof name!=='string'||!name.trim()||name.length>160||/[>/]/.test(name))) return json(400,{error:'Legfeljebb 100 alkategóriát adj meg, külön nevekkel.'});
          if (/[>/]/.test(input.name)) return json(400,{error:'Az alkategóriákat a külön mezőben add meg.'});
        }
        const fields = tables[table];
        let values = fields.map(field => field === 'name' ? input.name.trim() : field === 'details' ? JSON.stringify(input.details) : input[field]);
        let targetId=id || randomUUID();
        db.exec('BEGIN');
        try {
          if(table === 'categories' && input.path) {
            let parent=null;
            for(const name of input.path.slice(0,-1).map(name=>name.trim())) {
              let row=db.prepare('SELECT id FROM categories WHERE parent IS ? AND name=? COLLATE NOCASE').get(parent,name);
              if(row?.id===id) {db.exec('ROLLBACK');return json(400,{error:'A kategória nem kerülhet saját maga alá.'});}
              if(!row){row={id:randomUUID()};db.prepare('INSERT INTO categories(id,name,image,parent) VALUES (?,?,?,?)').run(row.id,name,'',parent);}
              let ancestor=row.id;
              while(ancestor){if(ancestor===id){db.exec('ROLLBACK');return json(400,{error:'A kategória nem kerülhet saját alkategóriája alá.'});}ancestor=db.prepare('SELECT parent FROM categories WHERE id=?').get(ancestor)?.parent;}
              parent=row.id;
            }
            input.parent=parent;
            const existing=db.prepare('SELECT id FROM categories WHERE parent IS ? AND name=? COLLATE NOCASE').get(parent,input.name.trim());
            if(existing && id && existing.id!==id){db.exec('ROLLBACK');return json(409,{error:'Ilyen kategória már létezik ezen a szinten.'});}
            if(existing && !id) targetId=existing.id;
            values=fields.map(field=>field==='name'?input.name.trim():field==='details'?JSON.stringify(input.details):input[field]);
          }
          if (id) {
            const result=db.prepare(`UPDATE ${table} SET ${fields.map(field=>field+'=?').join(',')} WHERE id=?`).run(...values,id);
            if (!result.changes) { db.exec('ROLLBACK'); return json(404,{error:'Az elem nem található.'}); }
          } else if (!db.prepare('SELECT id FROM '+table+' WHERE id=?').get(targetId)) db.prepare(`INSERT INTO ${table} (id,${fields.join(',')}) VALUES (?,${fields.map(()=>'?').join(',')})`).run(targetId,...values);
          if(table==='products' && input.variants){
            const previous=db.prepare("SELECT id,details FROM products WHERE json_extract(details,'$.sourceParent')=?").all(targetId);
            for(const row of previous)if(!input.variants.some(v=>v.id===row.id))db.prepare('UPDATE products SET details=?,stock=0 WHERE id=?').run(JSON.stringify({...JSON.parse(row.details),sourceArchived:'1'}),row.id);
            for(const variant of input.variants){
              const variantId=variant.id || randomUUID();
              const old=db.prepare('SELECT details FROM products WHERE id=?').get(variantId);
              const details={...(old?JSON.parse(old.details):{}),sourceType:'variation',sourceParent:targetId,sourceArchived:'0',sourcePriceMissing:'0',packaging:variant.label,attributes:JSON.stringify([{name:'Kiszerelés',value:variant.label}])};
              db.prepare('INSERT INTO products(id,name,category,price,stock,weekly,image,details) VALUES (?,?,?,?,?,0,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,category=excluded.category,price=excluded.price,stock=excluded.stock,image=excluded.image,details=excluded.details').run(variantId,input.name.trim()+' · '+variant.label,input.category,variant.price,variant.stock,input.image,JSON.stringify(details));
            }
          }
          if (table === 'categories') for (const name of new Set((input.children ?? []).map(name=>name.trim()))) {
            if (!db.prepare('SELECT 1 FROM categories WHERE parent=? AND name=?').get(targetId,name)) db.prepare('INSERT INTO categories(id,name,image,parent) VALUES (?,?,?,?)').run(randomUUID(),name,'',targetId);
          }
          db.exec('COMMIT');
        } catch(error) { db.exec('ROLLBACK'); throw error; }
        return json(id ? 200 : 201,{id:targetId});
      }
      return json(405,{error:'Nem támogatott művelet.'});
    }
    const file = ['/','/termekek','/tortakeszito'].includes(path) ? 'index.html' : path === '/admin' ? 'admin.html' : path.slice(1);
    if (req.method !== 'GET' || !staticPath.test(file)) return json(404,{error:'Az oldal nem található.'});
    let bytes = readFileSync(new URL('./public/'+file,import.meta.url));
    if (file === 'index.html') bytes = Buffer.from(bytes.toString('utf8').replace('<body>', '<body data-page="'+(path === '/termekek' ? 'catalog' : path === '/tortakeszito' ? 'designer' : 'home')+'">'));
    res.writeHead(200,{'Content-Type':mime[file.split('.').pop()] + (file.endsWith('.png') ? '' : '; charset=utf-8')});
    res.end(bytes);
  } catch (error) {
    if (error.code === 'ENOENT') return json(404,{error:'Az oldal nem található.'});
    if (error instanceof SyntaxError || error.message === 'Túl nagy kérés.') return json(400,{error:'Érvénytelen kérés.'});
    console.error(error);
    json(500,{error:'Váratlan hiba történt.'});
  }
}).listen(Number(process.env.PORT || 3000),process.env.HOST || '127.0.0.1',() => console.log('Local: http://127.0.0.1:'+(process.env.PORT || 3000)));
