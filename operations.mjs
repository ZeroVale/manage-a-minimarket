export const operationsSchema = [
  `CREATE TABLE IF NOT EXISTS suppliers (
    id INTEGER PRIMARY KEY, name TEXT NOT NULL COLLATE NOCASE UNIQUE, contact TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS restocks (
    id TEXT PRIMARY KEY, supplier_id INTEGER NOT NULL REFERENCES suppliers(id),
    supplier_name TEXT NOT NULL, invoice TEXT NOT NULL COLLATE NOCASE, created_at TEXT NOT NULL,
    note TEXT NOT NULL, basket TEXT NOT NULL, UNIQUE (supplier_id, invoice)
  )`,
  `CREATE TABLE IF NOT EXISTS restock_items (
    restock_id TEXT NOT NULL REFERENCES restocks(id), product_id INTEGER NOT NULL REFERENCES products(id),
    sku TEXT NOT NULL, name TEXT NOT NULL, qty INTEGER NOT NULL CHECK (qty > 0),
    stock_before INTEGER NOT NULL, stock_after INTEGER NOT NULL, PRIMARY KEY(restock_id, product_id)
  )`,
  `CREATE TABLE IF NOT EXISTS stock_corrections (
    id TEXT PRIMARY KEY, product_id INTEGER NOT NULL REFERENCES products(id),
    sku TEXT NOT NULL, name TEXT NOT NULL, created_at TEXT NOT NULL, reason TEXT NOT NULL,
    stock_before INTEGER NOT NULL, stock_after INTEGER NOT NULL CHECK (stock_after BETWEEN 0 AND 999999),
    CHECK (stock_before <> stock_after)
  )`,
  `CREATE TABLE IF NOT EXISTS sale_stock (
    sale_id TEXT NOT NULL, product_id INTEGER NOT NULL, stock_before INTEGER NOT NULL, stock_after INTEGER NOT NULL,
    PRIMARY KEY (sale_id, product_id), FOREIGN KEY (sale_id, product_id) REFERENCES sale_items(sale_id, product_id)
  )`,
  `CREATE INDEX IF NOT EXISTS sales_by_date ON sales(created_at DESC, id DESC)`,
  `CREATE INDEX IF NOT EXISTS restocks_by_date ON restocks(created_at DESC, id DESC)`,
  `CREATE INDEX IF NOT EXISTS corrections_by_date ON stock_corrections(created_at DESC, id DESC)`,
  `CREATE TRIGGER IF NOT EXISTS snapshot_sale_stock AFTER INSERT ON sale_items BEGIN
    INSERT INTO sale_stock (sale_id, product_id, stock_before, stock_after)
      SELECT NEW.sale_id, NEW.product_id, stock, stock - NEW.qty FROM products WHERE id = NEW.product_id;
  END`,
  `CREATE TRIGGER IF NOT EXISTS record_restock AFTER INSERT ON restocks BEGIN
    SELECT RAISE(ABORT, 'RESTOCK_STOCK_LIMIT') WHERE EXISTS (
      SELECT 1 FROM json_each(NEW.basket) j
      LEFT JOIN products p ON p.id = json_extract(j.value, '$.id')
      WHERE p.id IS NULL OR p.active = 0 OR p.stock + json_extract(j.value, '$.qty') > 999999
    );
    INSERT INTO restock_items (restock_id, product_id, sku, name, qty, stock_before, stock_after)
      SELECT NEW.id, p.id, p.sku, p.name, json_extract(j.value, '$.qty'),
        p.stock, p.stock + json_extract(j.value, '$.qty')
      FROM json_each(NEW.basket) j JOIN products p ON p.id = json_extract(j.value, '$.id');
    UPDATE products SET stock = (
      SELECT stock_after FROM restock_items WHERE restock_id = NEW.id AND product_id = products.id
    ) WHERE id IN (SELECT product_id FROM restock_items WHERE restock_id = NEW.id);
  END`,
  `CREATE TRIGGER IF NOT EXISTS record_correction AFTER INSERT ON stock_corrections BEGIN
    UPDATE products SET stock = NEW.stock_after WHERE id = NEW.product_id;
  END`
];

// Penjualan lama punya jumlah keluar, tetapi tidak menyimpan saldo sebelum/sesudah.
const movements = `
  SELECT 'sale' AS kind, s.id AS reference, s.created_at, i.product_id, i.sku, i.name,
    -i.qty AS delta, b.stock_before, b.stock_after, '' AS note
    FROM sales s JOIN sale_items i ON i.sale_id = s.id
    LEFT JOIN sale_stock b ON b.sale_id = i.sale_id AND b.product_id = i.product_id
  UNION ALL
  SELECT 'restock', r.invoice, r.created_at, i.product_id, i.sku, i.name,
    i.qty, i.stock_before, i.stock_after, r.supplier_name
    FROM restocks r JOIN restock_items i ON i.restock_id = r.id
  UNION ALL
  SELECT 'correction', id, created_at, product_id, sku, name,
    stock_after - stock_before, stock_before, stock_after, reason
    FROM stock_corrections`;

export function stockMovements(query, filters, forExport = false) {
  return query(`SELECT * FROM (${movements})
    WHERE kind LIKE ? AND (lower(sku) LIKE ? ESCAPE '\\' OR lower(name) LIKE ? ESCAPE '\\')
    ORDER BY created_at DESC, reference DESC, sku ${forExport ? '' : 'LIMIT 100'}`,
    [filters.kind || '%', filters.term, filters.term]);
}

export async function stockView(query, filters) {
  const [suppliers, restocks, rows] = await Promise.all([
    query('SELECT id, name, contact FROM suppliers ORDER BY name, id'),
    query(`SELECT id, supplier_name, invoice, created_at, note,
      (SELECT json_group_array(json_object('sku', sku, 'name', name, 'qty', qty))
        FROM (SELECT sku, name, qty FROM restock_items WHERE restock_id = r.id ORDER BY sku)) AS lines
      FROM restocks r ORDER BY created_at DESC, id DESC LIMIT 20`),
    stockMovements(query, filters)
  ]);
  return { suppliers, restocks: restocks.map(row => ({ ...row, lines: JSON.parse(row.lines) })), movements: rows };
}

const DAY = 86400000;
const dateKey = time => new Date(time).toISOString().slice(0, 10);

export async function dashboardView(query, days) {
  const shiftedNow = Date.now() + 7 * 3600000;
  const today = Math.floor(shiftedNow / DAY) * DAY;
  const start = today - (days - 1) * DAY;
  const range = [
    new Date(start - 7 * 3600000).toISOString(),
    new Date(today + DAY - 7 * 3600000).toISOString()
  ];
  const [sales, top, low, demo] = await Promise.all([
    query(`SELECT date(created_at, '+7 hours') AS day, sum(total) AS revenue, count(*) AS transactions
      FROM sales WHERE created_at >= ? AND created_at < ? GROUP BY day ORDER BY day`, range),
    query(`SELECT p.sku, p.name, sum(i.qty) AS units
      FROM sales s JOIN sale_items i ON i.sale_id = s.id JOIN products p ON p.id = i.product_id
      WHERE s.created_at >= ? AND s.created_at < ?
      GROUP BY p.id, p.sku, p.name ORDER BY units DESC, p.sku LIMIT 5`, range),
    query(`SELECT id, sku, name, stock, count(*) OVER () AS total
      FROM products WHERE active=1 AND stock <= 5 ORDER BY stock, sku LIMIT 8`),
    query("SELECT 1 AS loaded FROM sales WHERE id = 'demo-rak-01'")
  ]);
  const values = new Map(sales.map(row => [row.day, row]));
  const series = Array.from({ length: days }, (_, index) => {
    const day = dateKey(start + index * DAY);
    return values.get(day) || { day, revenue: 0, transactions: 0 };
  });
  return { series, top, low, lowCount: low[0]?.total ?? 0, demoLoaded: Boolean(demo.length) };
}

export async function loadDemoSales(query) {
  if ((await query("SELECT 1 FROM sales WHERE id = 'demo-rak-01'")).length) return { added: 0 };

  // SKU khusus ini memisahkan stok contoh dari produk yang sudah dipakai.
  const sku = 'DEMO-TEH';
  await query(`INSERT INTO products (sku, name, category, price, stock)
    VALUES (?, 'Teh Kotak 250 mL (Contoh)', 'Minuman', 6000, 80)
    ON CONFLICT (sku) DO NOTHING`, [sku]);

  const todayAtWib = Math.floor((Date.now() + 7 * 3600000) / DAY) * DAY - 7 * 3600000;
  const times = [[24, 4], [16, 6], [9, 3], [6, 4], [5, 2], [3, 7], [2, 4], [1, 5], [0, 3]];
  const args = times.flatMap(([daysAgo, qty], index) => [
    `demo-rak-${String(index + 1).padStart(2, '0')}`,
    new Date(daysAgo ? todayAtWib - daysAgo * DAY + 10 * 3600000 : Date.now()).toISOString(),
    qty
  ]);
  const rows = await query(`WITH samples(id, stamp, qty) AS (VALUES ${times.map(() => '(?, ?, ?)').join(', ')})
    INSERT INTO sales (id, created_at, total, payment, basket)
    SELECT s.id, s.stamp, p.price * s.qty, p.price * s.qty, json_array(json_object('id', p.id, 'qty', s.qty))
    FROM samples s JOIN products p ON p.sku=? ORDER BY s.stamp
    ON CONFLICT(id) DO NOTHING RETURNING id`, [...args, sku]);
  return { added: rows.length };
}
