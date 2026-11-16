import { fileURLToPath } from 'node:url';
import { randomBytes, scryptSync } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';

const email = 'hrvthblzs24@icloud.com';
const password = process.env.FETI_NEW_PROFILE_PASSWORD;
if (!password || password.length < 8 || password.length > 256) {
  throw new Error('A jelszó 8–256 karakter lehet.');
}
const db = new DatabaseSync(fileURLToPath(new URL('./data/shop.sqlite', import.meta.url)));
try {
  const salt = randomBytes(16).toString('hex');
  const digest = scryptSync(password,salt,64).toString('hex');
  const result = db.prepare('UPDATE customer_accounts SET salt=?,digest=? WHERE email=?').run(salt,digest,email);
  if (result.changes !== 1) throw new Error('A helyi profil nem található.');
  console.log('A helyi profil jelszava módosult.');
} finally {
  db.close();
}