import {gunzipSync} from 'node:zlib';
import {readFileSync,writeFileSync,mkdirSync} from 'node:fs';
import {join,basename} from 'node:path';
import {DatabaseSync,backup} from 'node:sqlite';
const dataDir=process.env.DATA_DIR || 'data';
const source=process.argv[2];
if(!source)throw new Error('Add meg a WooCommerce CSV elérési útját.');
function parseCSV(text){
  const rows=[];let row=[],value='',quoted=false;
  for(let i=0;i<text.length;i++) {const c=text[i];
    if(c==='"'){if(quoted && text[i+1]==='"'){value+='"';i++;}else quoted=!quoted;}
    else if(c===','&&!quoted){row.push(value);value='';}
    else if((c==='\n'||c==='\r')&&!quoted){if(c==='\r'&&text[i+1]==='\n')i++;row.push(value);if(row.some(Boolean))rows.push(row);row=[];value='';}
    else value+=c;
  }
  if(value||row.length){row.push(value);rows.push(row);}if(quoted)throw new Error('Lezáratlan CSV idézőjel.');
  const headers=rows.shift();return rows.map(values=>Object.fromEntries(headers.map((key,i)=>[key,values[i]??''])));
}
const rows=source.endsWith('.json.gz') ? JSON.parse(gunzipSync(readFileSync(source)).toString('utf8').replace(/^\uFEFF/,'')) : parseCSV(readFileSync(source,'utf8').replace(/^\uFEFF/,''));
const byId=new Map(rows.map(row=>[row['Azonosító'],row]));
const names=new Map(Object.entries({
'Csokoládék, bevonók, transzferfóliák':'Csokoládék','Aszalt, liofilizált, kandírozott gyümölcsök':'Gyümölcsök','Cukrászpaszták, zselék, glazúrok':'Paszták','Cukrok, édesítők':'Édesítők','Lisztek, lisztkeverékek, alapok':'Lisztek','Szószok, öntetek':'Szószok','Ételfestékek, aromák':'Ízesítés','Gyertyák, oldalszalagok, tortatüllök':'Kiegészítők','Oldalszalagok, tortatüllök':'Tortaszalagok','Kakaóporok, fűszerek':'Fűszerezés','Kész tészták, tésztaporok, lisztek, reggeliző pehely, ostyatörmelék':'Sütés','Könvyek, utalványok':'Ajándékok','Lekvárok, Ízek, konzervek, öntetek':'Töltelékek','Tejipari termékek, növényi habalapok, margarinok, vajak':'Krémalapok'}));
const db=new DatabaseSync(join(dataDir,'shop.sqlite'));db.exec('PRAGMA foreign_keys=ON; PRAGMA busy_timeout=10000');
mkdirSync(join(dataDir,'backups'),{recursive:true});
const backupFile=join(dataDir,'backups','before-woo-test-'+Date.now()+'.sqlite');await backup(db,backupFile);
db.exec('CREATE TABLE IF NOT EXISTS test_product_imports(product_id TEXT PRIMARY KEY REFERENCES products(id) ON DELETE CASCADE, batch TEXT NOT NULL, source_id TEXT NOT NULL, raw TEXT NOT NULL)');
const batch='woo-test-2026-12-02';let added=0,updated=0,missingPrice=0,createdCategories=0;
const number=value=>value.trim()===''?null:Number(value.replace(',','.'));
const text=value=>(value||'').replace(/\r?\\n/g,'\n');
function categoryFor(value){
 const paths=value.split(/(?<!\\),/).map(s=>s.trim().replace(/\\,/g,',')).filter(Boolean).map(s=>s.split(/\s*>\s*/).map(n=>names.get(n)||n)).sort((a,b)=>b.length-a.length);
 let parent=null;
 for(const name of paths[0] || ['Egyéb']){let row=db.prepare('SELECT id FROM categories WHERE parent IS ? AND name=?').get(parent,name);if(!row){row={id:'woo-cat-'+Date.now()+'-'+createdCategories++};db.prepare('INSERT INTO categories(id,name,image,parent) VALUES (?,?,?,?)').run(row.id,name,'',parent);}parent=row.id;}
 return parent;
}
try{db.exec('BEGIN IMMEDIATE');
 for(const row of rows){
  if(!row['Azonosító']||!row['Név'])throw new Error('Hiányzó azonosító vagy név.');
  const id='woo-test-'+row['Azonosító'];if(process.argv.includes('--keep-existing') && db.prepare('SELECT 1 FROM products WHERE id=?').get(id))continue;const parent=byId.get(row['Szülő'].replace(/^id:/,''));
  const attrs=[1,2].filter(i=>row['Tulajdonság neve '+i]).map(i=>({name:row['Tulajdonság neve '+i],value:row['Tulajdonság ('+i+') értéke(i)']}));
  const packs=attrs.filter(a=>/tömeg|mennyiség|töltőtömeg|darabszám|űrtartalom|űrliter/i.test(a.name)).flatMap(a=>a.value.split(',').map(s=>s.trim()));
  const normal=number(row['Normál ár']),sale=number(row['Akciós ár']);
  const details={description:text(row['Leírás']||parent?.['Leírás']),shortDescription:text(row['Rövid leírás']||parent?.['Rövid leírás']),sku:row['Cikkszám'],barcode:row['GTIN, UPC, EAN, or ISBN'],brand:row['Márkák']||parent?.['Márkák']||'',origin:'',packaging:[...new Set(packs)].join('\n'),weight:row['Tömeg (g)'],length:row['Hosszúság (cm)'],width:row['Szélesség (cm)'],height:row['Magasság (cm)'],salePrice:row['Akciós ár'],saleStart:row['Akciós ár első napja'],saleEnd:row['Akciós ár utolsó napja'],tags:row['Címkék'],shippingClass:row['Szállítási osztály'],purchaseNote:text(row['Vásárlási megjegyzés']),lowStock:row['Alacsony készlet mennyiség'],attributes:JSON.stringify(attrs),sourceType:row['Típus'],sourceParent:parent?'woo-test-'+parent['Azonosító']:'',sourcePriceMissing:normal===null&&sale===null?'1':'0',testImport:batch,images:JSON.stringify((row['Képek']||parent?.['Képek']||'').split(',').map(s=>s.trim()).filter(Boolean))};
  const price=Math.round(normal??sale??0);if(details.sourcePriceMissing==='1')missingPrice++;
  const stock=row['Raktáron?']==='1' ? Math.max(0,Math.floor(number(row['Készlet'])??1)):0;
  const image=JSON.parse(details.images)[0]||'';
  const category=categoryFor(row['Kategória']||parent?.['Kategória']||'');
  const existing=db.prepare('SELECT 1 FROM products WHERE id=?').get(id);if(existing)updated++;else added++;
  db.prepare('INSERT INTO products(id,name,category,price,stock,weekly,image,details) VALUES (?,?,?,?,?,0,?,?) ON CONFLICT(id) DO UPDATE SET name=excluded.name,category=excluded.category,price=excluded.price,stock=excluded.stock,image=excluded.image,details=excluded.details').run(id,row['Név'],category,price,stock,image,JSON.stringify(details));
  db.prepare('INSERT OR REPLACE INTO test_product_imports VALUES (?,?,?,?)').run(id,batch,row['Azonosító'],JSON.stringify(row));
 }
 if(db.prepare('PRAGMA foreign_key_check').all().length)throw new Error('Hibás kategóriahivatkozás.');
 db.exec('COMMIT');
 const report={batch,rows:rows.length,added,updated,missingPrice,createdCategories,backupFile,source:basename(source)};
 writeFileSync(join(dataDir,'woo-test-import-report.json'),JSON.stringify(report,null,2));console.log(JSON.stringify(report));
}catch(error){if(db.isTransaction)db.exec('ROLLBACK');throw error;}finally{db.close();}
