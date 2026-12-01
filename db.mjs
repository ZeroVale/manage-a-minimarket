import { mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { operationsSchema } from './operations.mjs';

const schema = [
  `CREATE TABLE IF NOT EXISTS products (
    id INTEGER PRIMARY KEY, sku TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
    category TEXT NOT NULL, price INTEGER NOT NULL CHECK (price > 0),
    stock INTEGER NOT NULL CHECK (stock >= 0), active INTEGER NOT NULL DEFAULT 1
  )`,
  `CREATE TABLE IF NOT EXISTS sales (
    id TEXT PRIMARY KEY, created_at TEXT NOT NULL, total INTEGER NOT NULL,
    payment INTEGER NOT NULL CHECK (payment >= total), basket TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS sale_items (
    sale_id TEXT NOT NULL REFERENCES sales(id), product_id INTEGER NOT NULL REFERENCES products(id),
    sku TEXT NOT NULL, name TEXT NOT NULL, price INTEGER NOT NULL,
    qty INTEGER NOT NULL CHECK (qty > 0), PRIMARY KEY (sale_id, product_id)
  )`,
  `CREATE TRIGGER IF NOT EXISTS record_sale AFTER INSERT ON sales BEGIN
    SELECT RAISE(ABORT, 'STOCK_CHANGED') WHERE EXISTS (
      SELECT 1 FROM json_each(NEW.basket) j
      LEFT JOIN products p ON p.id = json_extract(j.value, '$.id')
      WHERE p.id IS NULL OR p.active = 0 OR p.stock < json_extract(j.value, '$.qty')
    );
    INSERT INTO sale_items (sale_id, product_id, sku, name, price, qty)
      SELECT NEW.id, p.id, p.sku, p.name, p.price, json_extract(j.value, '$.qty')
      FROM json_each(NEW.basket) j JOIN products p ON p.id = json_extract(j.value, '$.id');
    UPDATE products SET stock = stock - (
      SELECT qty FROM sale_items WHERE sale_id = NEW.id AND product_id = products.id
    ) WHERE id IN (SELECT product_id FROM sale_items WHERE sale_id = NEW.id);
  END`,
  ...operationsSchema
];

const samples = [
  ['BRG-001', 'Beras Pandan Wangi 5 kg', 'Sembako', 76000, 22],
  ['BRG-002', 'Gula Pasir 1 kg', 'Sembako', 17500, 14],
  ['BRG-003', 'Minyak Goreng 1 L', 'Sembako', 19000, 8],
  ['BRG-004', 'Mi Goreng 85 g', 'Makanan', 3500, 48],
  ['BRG-005', 'Biskuit Kelapa 120 g', 'Makanan', 8500, 4],
  ['BRG-006', 'Roti Cokelat 60 g', 'Makanan', 6500, 0],
  ['BRG-007', 'Air Mineral 600 mL', 'Minuman', 3500, 36],
  ['BRG-008', 'Susu UHT Cokelat 200 mL', 'Minuman', 7000, 16],
  ['BRG-009', 'Teh Melati 350 mL', 'Minuman', 5500, 12]
];

function localDatabase() {
  const file = resolve(process.env.SQLITE_PATH || 'data/minimarket.sqlite');
  mkdirSync(dirname(file), { recursive: true });
  const db = new DatabaseSync(file);
  db.exec('PRAGMA journal_mode = WAL; PRAGMA busy_timeout = 5000;');
  return (sql, args = []) => db.prepare(sql).all(...args);
}

function remoteDatabase(url, token) {
  const endpoint = new URL('/v2/pipeline', url.replace(/^libsql:/, 'https:'));
  if (endpoint.protocol !== 'https:') throw new Error('Turso memerlukan URL HTTPS.');
  return async (sql, args = []) => {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(12000),
      body: JSON.stringify({ requests: [
        { type: 'execute', stmt: { sql, args: args.map(value => typeof value === 'number'
          ? { type: 'integer', value: String(value) } : { type: 'text', value }), want_rows: true } },
        { type: 'close' }
      ] })
    });
    if (!response.ok) throw new Error(`Turso HTTP ${response.status}`);
    const { results } = await response.json();
    const reply = results[0];
    if (reply.type === 'error') throw new Error(reply.error.message);
    const { cols, rows } = reply.response.result;
    return rows.map(row => Object.fromEntries(cols.map(({ name }, index) => {
      const cell = row[index];
      const value = ['integer', 'float'].includes(cell.type) ? Number(cell.value) : cell.value ?? null;
      return [name, value];
    })));
  };
}

let pending;
export function database() {
  pending ??= (async () => {
    const url = process.env.TURSO_DATABASE_URL;
    const token = process.env.TURSO_AUTH_TOKEN;
    if ((url || token || process.env.VERCEL) && !(url && token)) {
      throw new Error('TURSO_DATABASE_URL dan TURSO_AUTH_TOKEN perlu diisi.');
    }
    const query = url ? remoteDatabase(url, token) : localDatabase();
    for (const sql of schema) await query(sql);
    const placeholders = samples.map(() => '(?, ?, ?, ?, ?)').join(', ');
    await query(`INSERT INTO products (sku, name, category, price, stock)
      VALUES ${placeholders} ON CONFLICT (sku) DO NOTHING`, samples.flat());
    await query(`INSERT INTO suppliers (name, contact)
      SELECT name, '' FROM (SELECT 'Distribusi Sumber Pangan (Contoh)' AS name
        UNION ALL SELECT 'Grosir Tunas Niaga (Contoh)')
      WHERE NOT EXISTS (SELECT 1 FROM suppliers) ON CONFLICT (name) DO NOTHING`);
    return query;
  })().catch(error => {
    pending = undefined;
    throw error;
  });
  return pending;
}
