import { randomUUID } from 'node:crypto';
import { database } from '../db.mjs';
import { dashboardView, loadDemoSales, stockMovements, stockView } from '../operations.mjs';

const categories = new Set(['Sembako', 'Makanan', 'Minuman', 'Rumah tangga', 'Lainnya']);
const integer = (n, min, max) => Number.isInteger(n) && n >= min && n <= max;
const reply = (res, status, data) => {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(data));
};
const fail = (status, message) => Object.assign(new Error(message), { status });
const textField = value => typeof value === 'string' ? value.trim() : '';
const validId = id => integer(id, 1, Number.MAX_SAFE_INTEGER);
const now = () => new Date().toISOString();
const csvTime = new Intl.DateTimeFormat('id-ID', {
  dateStyle: 'short', timeStyle: 'medium', timeZone: 'Asia/Jakarta'
});

function csvCell(value) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'number') return String(value);
  const field = /^[\s\p{Cf}]*[=+\-@]|^[\t\r\n]/u.test(value) ? "'" + value : value;
  return `"${field.replaceAll('"', '""')}"`;
}

function csv(res, name, header, rows) {
  res.writeHead(200, {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': `attachment; filename="${name}"`,
    'Cache-Control': 'no-store'
  });
  res.end('\uFEFF' + [header, ...rows].map(row => row.map(csvCell).join(',')).join('\r\n') + '\r\n');
}

async function readBody(req) {
  if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) {
    throw fail(415, 'Kirim data dalam format JSON.');
  }
  let input = '';
  const parsed = req.body;
  if (parsed !== undefined) {
    input = typeof parsed === 'string' || Buffer.isBuffer(parsed) ? String(parsed) : JSON.stringify(parsed);
  } else {
    req.setEncoding('utf8');
    for await (const chunk of req) {
      input += chunk;
      if (Buffer.byteLength(input) > 32000) throw fail(413, 'Data terlalu besar.');
    }
  }
  if (Buffer.byteLength(input) > 32000) throw fail(413, 'Data terlalu besar.');
  try {
    const value = JSON.parse(input);
    if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error();
    return value;
  } catch {
    throw fail(400, 'Data JSON tidak valid.');
  }
}

async function saveProduct(query, body) {
  const { id, price, stock, category } = body;
  const name = typeof body.name === 'string' ? body.name.trim() : '';
  const sku = typeof body.sku === 'string' ? body.sku.trim().toUpperCase() : '';
  if (!/^[A-Z0-9-]{2,20}$/.test(sku) || name.length < 2 || name.length > 90 ||
      !categories.has(category) || !integer(price, 1, 100000000) ||
      (id === undefined ? !integer(stock, 0, 999999) : !validId(id))) {
    throw fail(400, 'Periksa SKU, nama, kategori, harga, dan stok.');
  }
  const values = [sku, name, category, price];
  const [product] = await (id
    ? query(`UPDATE products SET sku=?, name=?, category=?, price=?
       WHERE id=? AND active=1 RETURNING *`, [...values, id])
    : query('INSERT INTO products (sku, name, category, price, stock) VALUES (?, ?, ?, ?, ?) RETURNING *', [...values, stock]));
  if (!product) throw fail(404, 'Produk tidak ditemukan.');
  return product;
}

async function saveSupplier(query, body) {
  const { id } = body;
  const name = textField(body.name);
  const contact = textField(body.contact);
  if (!integer(name.length, 2, 90) || contact.length > 100 || (id !== undefined && !validId(id))) {
    throw fail(400, 'Periksa nama dan kontak supplier.');
  }
  const [supplier] = id === undefined
    ? await query('INSERT INTO suppliers (name, contact) VALUES (?, ?) RETURNING id, name, contact', [name, contact])
    : await query('UPDATE suppliers SET name=?, contact=? WHERE id=? RETURNING id, name, contact', [name, contact, id]);
  if (!supplier) throw fail(404, 'Supplier tidak ditemukan.');
  return supplier;
}

async function restock(query, body) {
  const { supplierId, items } = body;
  const invoice = textField(body.invoice);
  const note = textField(body.note);
  if (!validId(supplierId) || !integer(invoice.length, 1, 60) || note.length > 200 ||
      !Array.isArray(items) || !integer(items.length, 1, 50)) {
    throw fail(400, 'Pilih supplier, isi nomor nota, dan masukkan barang yang diterima.');
  }
  const seen = new Set();
  const basket = items.map(item => {
    if (!item || !validId(item.id) || !integer(item.qty, 1, 999999) || seen.has(item.id)) {
      throw fail(400, 'Pilih produk yang berbeda dan isi jumlah masuk di setiap baris.');
    }
    seen.add(item.id);
    return { id: item.id, qty: item.qty };
  });
  const [saved] = await query(`INSERT INTO restocks (id, supplier_id, supplier_name, invoice, created_at, note, basket)
    SELECT ?, id, name, ?, ?, ?, ? FROM suppliers WHERE id=? RETURNING id, invoice`,
    [randomUUID(), invoice, now(), note, JSON.stringify(basket), supplierId]);
  if (!saved) throw fail(404, 'Supplier tidak ditemukan.');
  return saved;
}

async function correctStock(query, body) {
  const { id, stock, expectedStock } = body;
  const reason = textField(body.reason);
  if (!validId(id) || !integer(stock, 0, 999999) || !integer(expectedStock, 0, 999999) ||
      stock === expectedStock || !integer(reason.length, 3, 160)) {
    throw fail(400, 'Isi stok hasil hitung yang berbeda dan alasan koreksi.');
  }
  const [saved] = await query(`INSERT INTO stock_corrections
      (id, product_id, sku, name, created_at, reason, stock_before, stock_after)
    SELECT ?, id, sku, name, ?, ?, stock, ? FROM products WHERE id=? AND active=1 AND stock=?
    RETURNING id, stock_after`, [randomUUID(), now(), reason, stock, id, expectedStock]);
  if (!saved) throw fail(409, 'Stok sudah berubah atau produk diarsipkan. Muat ulang sebelum mengoreksi.');
  return saved;
}

async function checkout(query, body) {
  const { items, payment } = body;
  if (!Array.isArray(items) || !items.length || items.length > 50 || !integer(payment, 0, 10000000000000)) {
    throw fail(400, 'Cek isi keranjang dan jumlah uang tunai.');
  }
  const basket = new Map();
  for (const item of items) {
    if (!item || !integer(item.id, 1, Number.MAX_SAFE_INTEGER) || !integer(item.qty, 1, 999) || basket.has(item.id)) {
      throw fail(400, 'Jumlah produk tidak valid.');
    }
    basket.set(item.id, item.qty);
  }
  const order = [...basket].map(([id, qty]) => ({ id, qty }));
  // Hitung harga dari database di dalam perintah yang juga memicu pengurangan stok.
  const basketJson = JSON.stringify(order);
  const [sale] = await query(`INSERT INTO sales (id, created_at, total, payment, basket)
    VALUES (?, ?, (SELECT COALESCE(SUM(p.price * json_extract(j.value, '$.qty')), 0)
      FROM json_each(?) j JOIN products p ON p.id = json_extract(j.value, '$.id')), ?, ?)
    RETURNING id, created_at, total, payment`,
    [randomUUID(), now(), basketJson, payment, basketJson]);
  return sale;
}

export default async function handler(req, res) {
  try {
    const query = await database();
    if (req.method === 'GET') {
      const filters = new URL(req.url, 'http://localhost').searchParams;
      const exportCsv = filters.get('format') === 'csv';
      if (filters.get('view') === 'dashboard') {
        const days = filters.get('days') === '30' ? 30 : 7;
        const result = await dashboardView(query, days);
        if (exportCsv) return csv(res, `penjualan-${days}-hari.csv`, ['Tanggal WIB', 'Omzet (Rp)', 'Transaksi'],
          result.series.map(row => [row.day, row.revenue, row.transactions]));
        return reply(res, 200, result);
      }
      if (filters.get('view') === 'stock') {
        const kind = filters.get('kind');
        const term = (filters.get('q') || '').slice(0, 90).trim().toLowerCase().replace(/[\\%_]/g, '\\$&');
        const stockFilters = {
          kind: ['sale', 'restock', 'correction'].includes(kind) ? kind : '', term: `%${term}%`
        };
        if (exportCsv) {
          const labels = { sale: 'Penjualan', restock: 'Restok', correction: 'Koreksi' };
          const rows = await stockMovements(query, stockFilters, true);
          return csv(res, 'riwayat-stok.csv',
            ['Waktu WIB', 'SKU', 'Produk', 'Jenis', 'Referensi', 'Perubahan', 'Sebelum', 'Sesudah', 'Keterangan'],
            rows.map(row => [csvTime.format(new Date(row.created_at)), row.sku, row.name, labels[row.kind],
              row.reference, row.delta, row.stock_before, row.stock_after, row.note]));
        }
        return reply(res, 200, await stockView(query, stockFilters));
      }
      const [products, sales, items] = await Promise.all([
        query('SELECT id, sku, name, category, price, stock FROM products WHERE active=1 ORDER BY sku'),
        query('SELECT id, created_at, total, payment FROM sales ORDER BY created_at DESC, id DESC LIMIT 30'),
        query(`SELECT i.sale_id, i.sku, i.name, i.price, i.qty FROM sale_items i
          WHERE i.sale_id IN (SELECT id FROM sales ORDER BY created_at DESC, id DESC LIMIT 30)
          ORDER BY i.product_id`)
      ]);
      return reply(res, 200, { products, sales: sales.map(sale => ({
        ...sale, items: items.filter(item => item.sale_id === sale.id)
      })) });
    }
    if (req.method !== 'POST') {
      res.setHeader('Allow', 'GET, POST');
      return reply(res, 405, { error: 'Metode ini tidak tersedia.' });
    }
    const body = await readBody(req);
    if (body.action === 'save') return reply(res, body.id ? 200 : 201, await saveProduct(query, body));
    if (body.action === 'checkout') return reply(res, 201, await checkout(query, body));
    if (body.action === 'supplier') return reply(res, body.id ? 200 : 201, await saveSupplier(query, body));
    if (body.action === 'restock') return reply(res, 201, await restock(query, body));
    if (body.action === 'correct') return reply(res, 201, await correctStock(query, body));
    if (body.action === 'demo-sales') return reply(res, 200, await loadDemoSales(query));
    if (body.action === 'archive' && integer(body.id, 1, Number.MAX_SAFE_INTEGER)) {
      const [row] = await query('UPDATE products SET active=0 WHERE id=? AND active=1 RETURNING id', [body.id]);
      if (!row) throw fail(404, 'Produk tidak ditemukan.');
      return reply(res, 200, row);
    }
    throw fail(400, 'Aksi tidak dikenal.');
  } catch (error) {
    if (error.status) return reply(res, error.status, { error: error.message });
    if (error.message.includes('STOCK_CHANGED')) return reply(res, 409, { error: 'Stok berubah atau produk sudah habis. Muat ulang data dan periksa keranjang.' });
    if (error.message.includes('payment >= total')) return reply(res, 400, { error: 'Uang tunai kurang dari total belanja.' });
    if (error.message.includes('UNIQUE constraint failed: products.sku')) {
      return reply(res, 409, { error: 'SKU sudah pernah digunakan.' });
    }
    if (error.message.includes('UNIQUE constraint failed: suppliers.name')) {
      return reply(res, 409, { error: 'Nama supplier sudah dipakai.' });
    }
    if (error.message.includes('UNIQUE constraint failed: restocks.supplier_id')) {
      return reply(res, 409, { error: 'Nomor nota ini sudah tercatat untuk supplier tersebut.' });
    }
    if (error.message.includes('RESTOCK_STOCK_LIMIT')) {
      return reply(res, 409, { error: 'Produk sudah diarsipkan atau stok melebihi batas 999.999 unit.' });
    }
    console.error(error.message);
    return reply(res, 503, { error: 'Database belum dapat diakses. Coba muat ulang.' });
  }
}
