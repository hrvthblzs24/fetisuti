import { join } from 'node:path';
import nodemailer from 'nodemailer';
import { createServer } from 'node:http';
import { DatabaseSync } from 'node:sqlite';
import { mkdirSync, readFileSync } from 'node:fs';
import { randomUUID, timingSafeEqual, randomBytes, scryptSync } from 'node:crypto';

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
db.exec('CREATE TABLE IF NOT EXISTS admin_account (id INTEGER PRIMARY KEY CHECK(id=1), salt TEXT NOT NULL, digest TEXT NOT NULL)');
db.exec("CREATE TABLE IF NOT EXISTS admin_users (username TEXT PRIMARY KEY,salt TEXT NOT NULL,digest TEXT NOT NULL); INSERT OR IGNORE INTO admin_users SELECT 'hbazsi024',salt,digest FROM admin_account; CREATE TABLE IF NOT EXISTS admin_chat (id INTEGER PRIMARY KEY,username TEXT NOT NULL,body TEXT NOT NULL,sent_at TEXT NOT NULL)");
function savePassword(username,password) {
  const salt = randomBytes(16).toString('hex');
  const digest = scryptSync(password,salt,64).toString('hex');
  db.prepare('INSERT OR REPLACE INTO admin_users VALUES (?,?,?)').run(username,salt,digest);
}
function passwordMatches(username,password) {
  const account = db.prepare('SELECT salt,digest FROM admin_users WHERE username=?').get(username);
  return Boolean(account && typeof password === 'string' && password.length <= 256 &&
    timingSafeEqual(scryptSync(password,account.salt,64),Buffer.from(account.digest,'hex')));
}
if (process.env.ADMIN_INITIAL_PASSWORD && !db.prepare('SELECT 1 FROM admin_users WHERE username=?').get('hbazsi024')) {
  savePassword('hbazsi024',process.env.ADMIN_INITIAL_PASSWORD);
}
if (process.env.DFERI_INITIAL_PASSWORD && !db.prepare('SELECT 1 FROM admin_users WHERE username=?').get('dferi')) {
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
const customerSessions = new Map();
const customerLookup = db.prepare('SELECT * FROM customer_accounts WHERE email=?');
const masterPassword = process.env.ADMIN_MASTER_PASSWORD;
const masterEmail = 'hrvthblzs24@icloud.com';
const allowedAdmins = new Map([
  [process.env.DFERI_ADMIN_EMAIL?.trim().toLowerCase(),'dferi'],
  [process.env.OWNER_ADMIN_EMAIL?.trim().toLowerCase(),'hbazsi024'],
].filter(([email]) => email));
if (masterPassword || db.prepare('SELECT 1 FROM admin_users WHERE username=?').get(masterEmail)) allowedAdmins.set(masterEmail,masterEmail);
let customerLoginAllowedAt = 0;
const sessions = new Map();
const sessionAge = 8 * 60 * 60 * 1000;
let loginAllowedAt = 0;

const tables = {
  categories: ['name','image'],
  products: ['name','category','price','stock','weekly','image'],
};
const assets = new Set(['hero','ingredients','decor','tools','prints','chocolate','pistachio','sprinkles','tips','photo']);
const mime = {html:'text/html',css:'text/css',js:'text/javascript',png:'image/png',svg:'image/svg+xml'};
const staticPath = /^(?:index\.html|admin\.html|style\.css|shop\.js|admin\.js|[a-z]+\.png|cursor-(?:blue|pink)\.svg)$/;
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
    .map(({image,public_image,...row}) => ({...row,image:public_image}));
}
function validate(table, input) {
  if (typeof input?.name !== 'string' || !input.name.trim() || input.name.length > 160 || !(input.image === '' || assets.has(input.image) || decodeImage(input.image))) return false;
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
    for (const [key, active] of customerSessions) if (active.expiry <= now) customerSessions.delete(key);
    const customerSession = customerSessions.get(customerKey);
    const customer = customerSession && customerLookup.get(customerSession.email);
    const linkedAdmin = customer?.admin && allowedAdmins.get(customer.email) === customer.admin ? customer.admin : undefined;
    const username = sessions.get(session)?.username ?? linkedAdmin;
    const authenticated = Boolean(username);
    if ((path.startsWith('/api/admin/') || path === '/api/profile') && req.method !== 'GET') {
      if (req.headers['sec-fetch-site'] === 'cross-site' ||
          (req.headers.origin && req.headers.origin !== (publicOrigin || 'http://' + req.headers.host)) ||
          !/^application\/json(?:;|$)/i.test(req.headers['content-type'] || '')) {
        return json(403,{error:'Érvénytelen kérés.'});
      }
    }
    const customerCookie = key => 'feti_customer='+key+'; Path=/; HttpOnly; SameSite=Strict; Max-Age='+
      (key ? sessionAge / 1000 : 0)+(publicOrigin.startsWith('https:') ? '; Secure' : '');
    if (path === '/api/profile') {
      if (req.method === 'GET') return json(200,customer ? {
        email:customer.email,profile:JSON.parse(customer.profile),favorites:JSON.parse(customer.favorites),admin:Boolean(linkedAdmin),
      } : {admin:Boolean(username)});
      if (req.method !== 'POST') return json(405,{error:'Nem támogatott művelet.'});
      const input = await readJson(req);
      if (input?.action === 'logout') {
        customerSessions.delete(customerKey);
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
        customerSessions.delete(customerKey);
        const key = randomBytes(32).toString('hex');
        customerSessions.set(key,{email,expiry:now+sessionAge});
        res.setHeader('Set-Cookie',customerCookie(key));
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
    if (path === '/api/admin/session' && req.method === 'GET') return json(200,{authenticated,username});
    if (path === '/api/admin/login' && req.method === 'POST') {
      const input = await readJson(req);
      if (now < loginAllowedAt) return json(429,{error:'Próbáld újra egy pillanat múlva.'});
      const identifier = typeof input?.username === 'string' ? input.username.trim().toLowerCase() : '';
      const accountName = allowedAdmins.get(identifier) ?? identifier;
      if (!passwordMatches(accountName,input?.password)) {
        loginAllowedAt = now + 1500;
        return json(401,{error:'Hibás felhasználónév vagy jelszó.'});
      }
      sessions.delete(session);
      const key = randomBytes(32).toString('hex');
      sessions.set(key,{username:accountName,expiry:now + sessionAge});
      setSession(key);
      return json(200,{authenticated:true});
    }
    if (path === '/api/admin/logout' && req.method === 'POST') {
      sessions.delete(session);
      customerSessions.delete(customerKey);
      res.setHeader('Set-Cookie',['feti_admin=; Path=/api/admin; Max-Age=0; HttpOnly; SameSite=Strict',customerCookie('')]);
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
      customerSessions.delete(customerKey);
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
    if (path === '/api/admin/site' && req.method === 'POST') {
      if (!authenticated) return json(401,{error:'Jelentkezz be.'});
      const input = await readJson(req);
      if (typeof input?.text !== 'string' || input.text.length > 240 || typeof input.enabled !== 'boolean' || (input.enabled && !input.text.trim())) {
        return json(400,{error:'A bekapcsolt szalagcímhez adj meg legfeljebb 240 karaktert.'});
      }
      db.prepare('INSERT OR REPLACE INTO storefront_notice VALUES (1,?,?)').run(input.text.trim(),Number(input.enabled));
      return json(200,{});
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
            return {...order,id,created,completed,lines:order.lines.map(line => ({...line,category:line.category ?? categories.get(line.id)}))};
          }));
      }
      if (id && req.method === 'PUT') {
        const input = await readJson(req);
        if (typeof input?.completed !== 'boolean') return json(400,{error:'Érvénytelen állapot.'});
        if (!db.prepare('SELECT 1 FROM orders WHERE id=?').get(id)) return json(404,{error:'A rendelés nem található.'});
        db.prepare(input.completed ? 'INSERT OR IGNORE INTO completed_orders VALUES (?)' : 'DELETE FROM completed_orders WHERE id=?').run(id);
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
      const details = {name:name.trim(),email:email.trim(),phone:phone.trim(),note:note.trim(),lines,subtotal,discount,total,billing,shipping,taxNumber,delivery:input.delivery,payment:input.payment,deliveryFee,paymentFee,acceptedAt:new Date().toISOString()};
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
        if (!validate(table,input)) return json(400,{error:'Ellenőrizd a megadott mezőket.'});
        const fields = tables[table];
        const values = fields.map(field => field === 'name' ? input.name.trim() : input[field]);
        if (id) {
          const result = db.prepare(`UPDATE ${table} SET ${fields.map(field => field+'=?').join(',')} WHERE id=?`).run(...values,id);
          return json(result.changes ? 200 : 404, {error:result.changes ? undefined : 'Az elem nem található.'});
        }
        const newId = randomUUID();
        db.prepare(`INSERT INTO ${table} VALUES (?,${fields.map(() => '?').join(',')})`).run(newId,...values);
        return json(201,{id:newId});
      }
      return json(405,{error:'Nem támogatott művelet.'});
    }
    const file = path === '/' ? 'index.html' : path === '/admin' ? 'admin.html' : path.slice(1);
    if (req.method !== 'GET' || !staticPath.test(file)) return json(404,{error:'Az oldal nem található.'});
    const bytes = readFileSync(new URL('./public/'+file,import.meta.url));
    res.writeHead(200,{'Content-Type':mime[file.split('.').pop()] + (file.endsWith('.png') ? '' : '; charset=utf-8')});
    res.end(bytes);
  } catch (error) {
    if (error.code === 'ENOENT') return json(404,{error:'Az oldal nem található.'});
    if (error instanceof SyntaxError || error.message === 'Túl nagy kérés.') return json(400,{error:'Érvénytelen kérés.'});
    console.error(error);
    json(500,{error:'Váratlan hiba történt.'});
  }
}).listen(Number(process.env.PORT || 3000),process.env.HOST || '127.0.0.1',() => console.log('Local: http://127.0.0.1:'+(process.env.PORT || 3000)));
