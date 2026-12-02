import {spawn} from 'node:child_process';
import {mkdtempSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {scryptSync} from 'node:crypto';
import {DatabaseSync} from 'node:sqlite';
import assert from 'node:assert/strict';
const dir=mkdtempSync(join(tmpdir(),'feti-users-'));
const db=new DatabaseSync(join(dir,'shop.sqlite'));
db.exec("CREATE TABLE settings(key TEXT PRIMARY KEY);INSERT INTO settings VALUES ('woo-test-deployed-2026-12-02')");
const base='http://127.0.0.1:3098';
const env={...process.env,PORT:'3098',HOST:'127.0.0.1',PUBLIC_ORIGIN:base,DATA_DIR:dir,ADMIN_INITIAL_PASSWORD:'OwnerTestPassword123!',DFERI_INITIAL_PASSWORD:'LegacyTestPassword123!'};
delete env.DFERI_PASSWORD_RESET_VERSION;
let child;
async function start(){child=spawn(process.execPath,['server.mjs'],{env,stdio:['ignore','pipe','pipe']});await new Promise((resolve,reject)=>{let output='';child.stdout.on('data',data=>{output+=data;if(output.includes('Local:'))resolve()});child.on('exit',code=>reject(new Error('Exit '+code)));setTimeout(()=>reject(new Error('Timeout')),15000).unref();});}
async function stop(){child.kill();await new Promise(resolve=>child.once('exit',resolve));}
async function request(path,data,cookie){const response=await fetch(base+path,{method:data?'POST':'GET',headers:{'Content-Type':'application/json',Origin:base,...(cookie?{Cookie:cookie}:{})},body:data?JSON.stringify(data):undefined});return {status:response.status,data:await response.json(),cookie:response.headers.getSetCookie().map(s=>s.split(';')[0]).join('; ')};}
try{
 await start();
 const owner=await request('/api/admin/login',{username:'hbazsi024',password:env.ADMIN_INITIAL_PASSWORD});assert.equal(owner.status,200);
 assert.equal((await request('/api/admin/users',null,null)).status,401);
 assert.equal((await request('/api/admin/users',{action:'retireLegacyFeri'},owner.cookie)).status,409);
 const email='feri-test@example.com',password='CustomerTestPassword123!';
 db.prepare('INSERT INTO customer_accounts(email,salt,digest,profile) VALUES (?,?,?,?)').run(email,'test-salt',scryptSync(password,'test-salt',64).toString('hex'),JSON.stringify({name:'Teszt Feri',phone:'123',postal:'7500',city:'Nagyatád',street:'Teszt utca'}));
 db.prepare('INSERT INTO customer_accounts(email,salt,digest,profile) VALUES (?,?,?,?)').run('hrvthblzs24@icloud.com','owner-salt',scryptSync(password,'owner-salt',64).toString('hex'),'{}');
 const customer=await request('/api/profile',{action:'login',email,password});assert.equal(customer.status,200);
 assert.equal((await request('/api/admin/session',null,customer.cookie)).data.authenticated,false);
 assert.equal((await request('/api/admin/users',{action:'grant',email},owner.cookie)).status,200);
 assert.equal((await request('/api/admin/session',null,customer.cookie)).data.authenticated,true);
 assert.equal((await request('/api/admin/users',null,customer.cookie)).status,403);
 const listing=await request('/api/admin/users',null,owner.cookie);assert.equal(listing.data.users.find(u=>u.email===email).profile.city,'Nagyatád');assert(!JSON.stringify(listing.data).includes('digest'));
 const direct=await request('/api/admin/login',{username:email,password});assert.equal(direct.status,200);
 assert.equal((await request('/api/admin/users',{action:'revoke',email},owner.cookie)).status,200);
 assert.equal((await request('/api/admin/session',null,customer.cookie)).data.authenticated,false);
 assert.equal((await request('/api/admin/session',null,direct.cookie)).data.authenticated,false);
 assert.equal((await request('/api/admin/users',{action:'grant',email},owner.cookie)).status,200);
 assert.equal((await request('/api/admin/password',{current:password,next:'ChangedCustomerPassword456!'},customer.cookie)).status,200);
 assert.equal((await request('/api/admin/session',null,customer.cookie)).data.authenticated,false);
 await new Promise(resolve=>setTimeout(resolve,550));
 const newLogin=await request('/api/profile',{action:'login',email,password:'ChangedCustomerPassword456!'});assert.equal(newLogin.status,200);
 assert.equal((await request('/api/admin/users',{action:'retireLegacyFeri'},owner.cookie)).status,200);
 assert.equal((await request('/api/admin/users',{action:'delete',email:'hrvthblzs24@icloud.com'},owner.cookie)).status,409);
 db.prepare('INSERT INTO orders VALUES (?,?,?)').run('retained-order',new Date().toISOString(),JSON.stringify({customerEmail:email}));
 db.prepare('INSERT OR REPLACE INTO customer_carts VALUES (?,?)').run(email,'{}');
 assert.equal((await request('/api/admin/users',{action:'delete',email},owner.cookie)).status,200);
 assert(!db.prepare('SELECT 1 FROM customer_accounts WHERE email=?').get(email));assert(!db.prepare('SELECT 1 FROM customer_carts WHERE email=?').get(email));assert(!db.prepare('SELECT 1 FROM profile_admins WHERE email=?').get(email));assert(db.prepare("SELECT 1 FROM orders WHERE id='retained-order'").get());
 assert.equal((await request('/api/admin/session',null,newLogin.cookie)).data.authenticated,false);
 await stop();await start();assert(!db.prepare("SELECT 1 FROM admin_users WHERE username='dferi'").get());
 console.log('PASS: permissions, saved profiles, grant/revoke, shared password, protected owner, account deletion, retained orders, permanent legacy retirement.');
}finally{if(child?.exitCode===null)await stop();db.close();}
