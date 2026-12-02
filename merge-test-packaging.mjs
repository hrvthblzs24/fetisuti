import {join} from 'node:path';
const dataDir=process.env.DATA_DIR || 'data';
import {DatabaseSync,backup} from 'node:sqlite';import {createHash} from 'node:crypto';
const db=new DatabaseSync(join(dataDir,'shop.sqlite'));db.exec('PRAGMA foreign_keys=ON;PRAGMA busy_timeout=10000');await backup(db,join(dataDir,'backups','before-packaging-merge-'+Date.now()+'.sqlite'));
const rows=db.prepare("SELECT * FROM products WHERE id LIKE 'woo-test-%'").all().map(row=>({...row,details:JSON.parse(row.details)}));
const base=name=>name.replace(/\s*[-–·]?\s*\d+(?:[.,]\d+)?\s*(?:kg|g|gr|ml|l|liter|db|darab)\s*$/i,'').trim().replace(/\s+/g,' ');
const groups=new Map();for(const row of rows.filter(r=>r.details.sourceType!=='variation'&&r.details.sourceArchived!=='1')){const key=base(row.name).toLocaleLowerCase('hu');if(!groups.has(key))groups.set(key,[]);groups.get(key).push(row);}
let merged=0;db.exec('BEGIN IMMEDIATE');
try{
for(const group of groups.values()){
 if(group.length<2||!group.some(row=>row.details.packaging||row.details.sourceType==='variable'))continue;
 const existing=group.find(row=>row.details.sourceType==='variable');const first=existing||group[0];const id=existing?.id || 'woo-test-group-'+createHash('sha256').update(base(first.name).toLowerCase()).digest('hex').slice(0,16);
 const details={...first.details,sourceType:'variable',sourceParent:'',sourceArchived:'0'};
 db.prepare('INSERT INTO products(id,name,category,price,stock,weekly,image,details) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,details=excluded.details').run(id,base(first.name),first.category,first.price,first.stock,first.weekly,first.image,JSON.stringify(details));
 const labels=new Set();
 for(const row of group){
  const children=row.details.sourceType==='variable' ? rows.filter(child=>child.details.sourceParent===row.id) : [row];
  for(const child of children){
   const attrs=JSON.parse(child.details.attributes||'[]');let pack=child.details.packaging || row.details.packaging;
   if(row.details.sourceType==='variable'&&group.some(g=>g.details.packaging!==row.details.packaging)&&row.details.packaging&&!attrs.some(a=>/tömeg|mennyiség|kiszerelés/i.test(a.name)))attrs.unshift({name:'Kiszerelés',value:row.details.packaging});
   const label=attrs.map(a=>a.value).join(' · ') || pack || child.name;const duplicate=labels.has(label);labels.add(label);
   db.prepare('UPDATE products SET details=? WHERE id=?').run(JSON.stringify({...child.details,sourceType:'variation',sourceParent:id,sourceArchived:duplicate?'1':'0',attributes:JSON.stringify(attrs)}),child.id);
  }
  if(row.details.sourceType==='variable'&&row.id!==id)db.prepare('UPDATE products SET details=? WHERE id=?').run(JSON.stringify({...row.details,sourceArchived:'1'}),row.id);
 }
 merged++;
}
const stock=db.prepare('UPDATE products SET stock=MAX(stock,1)');stock.run();
if(db.prepare('PRAGMA foreign_key_check').all().length)throw new Error('Foreign keys');db.exec('COMMIT');console.log(JSON.stringify({mergedGroups:merged,productsWithStock:db.prepare('SELECT COUNT(*) AS n FROM products WHERE stock>=1').get().n}));
}catch(error){db.exec('ROLLBACK');throw error;}finally{db.close();}
