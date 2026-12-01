'use strict';

const get = id => document.getElementById(id);
const moneyFormat = new Intl.NumberFormat('id-ID', {
  style: 'currency', currency: 'IDR', maximumFractionDigits: 0
});
const money = amount => moneyFormat.format(amount);
const dateFormat = new Intl.DateTimeFormat('id-ID', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Jakarta'
});
const escaped = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const safe = value => String(value).replace(/[&<>"']/g, char => escaped[char]);
const basket = new Map();
let products = [];
let sales = [];
let editing;
let loading = true;
let loadError = '';
let checkingOut = false;
let saving = false;
const themeButton = get('theme-toggle');
const systemMode = matchMedia('(prefers-color-scheme: dark)');
function darkMode() {
  return (document.documentElement.dataset.mode || (systemMode.matches ? 'dark' : 'light')) === 'dark';
}
function showThemeMode() {
  themeButton.setAttribute('aria-pressed', String(darkMode()));
}
themeButton.addEventListener('click', () => {
  const mode = darkMode() ? 'light' : 'dark';
  document.documentElement.dataset.mode = mode;
  try { localStorage.setItem('rak-mode', mode); } catch {}
  showThemeMode();
});
systemMode.addEventListener('change', showThemeMode);
showThemeMode();

async function request(body, filters) {
  const url = filters ? `/api/data?${new URLSearchParams(filters)}` : '/api/data';
  const response = await fetch(url, body ? {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body)
  } : undefined);
  const data = await response.json();
  if (!response.ok) throw new Error(data.error || 'Permintaan gagal.');
  return data;
}

function message(id, text = '') {
  get(id).textContent = text;
  get(id).hidden = !text;
}

async function refresh() {
  let changed = false;
  try {
    ({ products, sales } = await request());
    loadError = '';
    for (const [id, qty] of basket) {
      const stock = products.find(product => product.id === id)?.stock || 0;
      if (!stock) basket.delete(id);
      else if (stock < qty) basket.set(id, stock);
      if (stock < qty) changed = true;
    }
  } catch (error) {
    loadError = error.message || 'Data tidak dapat dimuat.';
  }
  loading = false;
  renderProducts();
  renderCart();
  renderSales();
  operations.setProducts(products, !loadError);
  return { ok: !loadError, changed };
}

function appendNotice(text, refreshResult) {
  if (refreshResult.changed) text += ' Jumlah di keranjang disesuaikan dengan stok.';
  if (!refreshResult.ok) text += ' Muat ulang data untuk melihat perubahan.';
  message('status', text);
}

function retryMarkup() {
  return `${safe(loadError)} <button type="button" data-retry>Muat ulang</button>`;
}

function rowNote(text) {
  return `<tr><td class="empty" colspan="5">${text}</td></tr>`;
}

function renderProducts() {
  const term = get('search').value.trim().toLowerCase();
  const category = get('category').value;
  const list = products.filter(product => (
    (!category || product.category === category) &&
    (!get('low').checked || product.stock <= 5) &&
    `${product.name} ${product.sku}`.toLowerCase().includes(term)
  ));
  const count = `${list.length} produk`;
  get('product-count').textContent = loading ? 'Memuat daftar…' : loadError ? 'Data belum tersedia' :
    list.length === products.length ? count : `${count} dari ${products.length}`;
  get('add-product').disabled = loading || Boolean(loadError);
  if (loadError) {
    get('products').innerHTML = rowNote(retryMarkup());
    return;
  }
  if (loading || !list.length) {
    get('products').innerHTML = rowNote(loading ? 'Memuat produk…' :
      products.length ? 'Tidak ada produk yang cocok.' : 'Belum ada produk. Tambahkan produk pertama.');
    return;
  }
  get('products').innerHTML = list.map(p => {
    const state = p.stock === 0 ? 'stock-none' : p.stock <= 5 ? 'stock-low' : '';
    const addDisabled = (basket.get(p.id) || 0) >= p.stock;
    return `<tr>
      <td><strong>${safe(p.name)}</strong><span class="sku">${safe(p.sku)}</span></td>
      <td>${safe(p.category)}</td><td class="number">${money(p.price)}</td>
      <td class="number"><span class="stock ${state}">${p.stock || 'Habis'}</span></td>
      <td><div class="actions">
        <button class="buy" data-add="${p.id}" aria-label="Tambah ${safe(p.name)} ke keranjang" ${addDisabled ? 'disabled' : ''}>Tambah</button>
        <button data-edit="${p.id}" aria-label="Edit ${safe(p.name)}">Edit</button>
      </div></td></tr>`;
  }).join('');
}

function cartItems() {
  return [...basket].map(([id, qty]) => ({ ...products.find(p => p.id === id), qty }));
}

function cartTotal() {
  return cartItems().reduce((sum, { price, qty }) => sum + price * qty, 0);
}

function updateTotal() {
  const total = cartTotal();
  const payment = get('payment').valueAsNumber;
  get('total').textContent = money(total);
  get('change').textContent = money(Math.max(0, (payment || 0) - total));
  get('pay-button').disabled = checkingOut || Boolean(loadError) || !basket.size ||
    !get('payment').validity.valid || payment < total;
  get('exact-cash').disabled = checkingOut || Boolean(loadError) || !basket.size;
}

function renderCart() {
  const items = cartItems();
  get('cart-count').textContent = `${items.reduce((sum, line) => sum + line.qty, 0)} barang`;
  get('cart-list').innerHTML = items.length ? items.map(p => `
    <div class="cart-item">
      <div><strong>${safe(p.name)}</strong><small>${money(p.price * p.qty)}</small></div>
      <div class="qty">
        <button data-less="${p.id}" aria-label="Kurangi ${safe(p.name)}">−</button>
        <span>${p.qty}</span>
        <button data-add="${p.id}" aria-label="Tambah ${safe(p.name)}" ${p.qty >= p.stock ? 'disabled' : ''}>+</button>
      </div>
    </div>`).join('') : '<p class="empty">Pilih produk dari daftar untuk mulai.</p>';
  updateTotal();
}

function renderSales() {
  const list = get('sales-list');
  if (loadError || loading || !sales.length) {
    list.innerHTML = `<p class="empty">${loadError ? retryMarkup() : loading ? 'Memuat riwayat…' :
      'Belum ada transaksi. Penjualan yang disimpan akan muncul di sini.'}</p>`;
    return;
  }
  list.innerHTML = sales.map(sale => `
    <details>
      <summary><strong>${dateFormat.format(new Date(sale.created_at))} WIB</strong>
        <strong class="sale-total">${money(sale.total)}</strong></summary>
      <p class="sale-id">Transaksi #${safe(sale.id.startsWith('demo-rak-') ? sale.id : sale.id.slice(0, 8))}</p>
      <ul class="sale-lines">${sale.items.map(item => `
        <li><span>${safe(item.name)} × ${item.qty}</span><span>${money(item.price * item.qty)}</span></li>`).join('')}</ul>
      <p class="sale-payment">Tunai ${money(sale.payment)} &nbsp; Kembalian ${money(sale.payment - sale.total)}</p>
    </details>`).join('');
}

const params = new URLSearchParams(location.search);
const tabs = [...document.querySelectorAll('nav [data-tab]')];
const operations = setupOperations({ request, get, money, dateFormat, safe, message, refresh, params });
const relativeUrl = query => query.size ? `/?${query}` : '/';
function syncUrl() {
  const tab = tabs.find(link => link.dataset.tab === params.get('tab'))?.dataset.tab ?? '';
  for (const link of tabs) {
    const query = new URLSearchParams(params);
    if (link.dataset.tab) query.set('tab', link.dataset.tab);
    else query.delete('tab');
    link.href = relativeUrl(query);
    link.setAttribute('aria-current', link.dataset.tab === tab ? 'page' : 'false');
    get(link.dataset.screen).hidden = link.dataset.tab !== tab;
  }
  if (tab === 'restok' || tab === 'dashboard') message('status');
  operations.route(tab);
}
get('search').value = params.get('q') || '';
get('category').value = params.get('kategori') || '';
get('low').checked = params.get('stok') === 'rendah';
function filtersChanged() {
  for (const [key, value] of [['q', get('search').value], ['kategori', get('category').value], ['stok', get('low').checked ? 'rendah' : '']]) {
    if (value) params.set(key, value);
    else params.delete(key);
  }
  history.replaceState(null, '', relativeUrl(params));
  syncUrl();
  renderProducts();
}
get('search').addEventListener('input', filtersChanged);
get('category').addEventListener('change', filtersChanged);
get('low').addEventListener('change', filtersChanged);
get('payment').addEventListener('input', () => { message('checkout-error'); updateTotal(); });
get('exact-cash').addEventListener('click', () => {
  get('payment').value = cartTotal();
  message('checkout-error');
  updateTotal();
});

for (const link of tabs) {
  link.addEventListener('click', event => {
    if (event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (link.dataset.tab) params.set('tab', link.dataset.tab);
    else params.delete('tab');
    history.pushState(null, '', relativeUrl(params));
    syncUrl();
    get(link.dataset.screen).querySelector('h1').scrollIntoView({ block: 'nearest' });
  });
}
window.addEventListener('popstate', () => {
  for (const key of [...params.keys()]) params.delete(key);
  for (const [key, value] of new URLSearchParams(location.search)) params.set(key, value);
  get('search').value = params.get('q') || '';
  get('category').value = params.get('kategori') || '';
  get('low').checked = params.get('stok') === 'rendah';
  syncUrl();
  renderProducts();
});

const dialog = get('product-dialog');
const productForm = get('product-form');
function showProduct(product) {
  editing = product;
  productForm.reset();
  message('form-error');
  get('form-title').textContent = product ? 'Edit produk' : 'Tambah produk';
  get('archive').hidden = !product;
  get('initial-stock').hidden = Boolean(product);
  get('edit-stock-hint').hidden = !product;
  productForm.elements.namedItem('stock').disabled = Boolean(product);
  if (product) {
    for (const name of ['sku', 'name', 'category', 'price']) {
      productForm.elements.namedItem(name).value = product[name];
    }
  }
  dialog.showModal();
}
get('add-product').addEventListener('click', () => showProduct());
get('cancel-product').addEventListener('click', () => dialog.close());
dialog.addEventListener('cancel', event => { if (saving) event.preventDefault(); });

document.addEventListener('click', async event => {
  const button = event.target.closest('button');
  if (!button) return;
  if ('retry' in button.dataset) {
    button.disabled = true;
    await refresh();
    return;
  }
  if ('edit' in button.dataset) {
    showProduct(products.find(p => p.id === Number(button.dataset.edit)));
    return;
  }
  const { add, less } = button.dataset;
  if ((!add && !less) || checkingOut) return;
  const fromCart = get('cart-list').contains(button);
  const id = Number(add || less);
  const product = products.find(p => p.id === id);
  const qty = (basket.get(id) || 0) + (add ? 1 : -1);
  if (!product || qty > product.stock || qty > 999 || (qty === 1 && add && basket.size >= 50)) return;
  if (qty > 0) basket.set(id, qty);
  else basket.delete(id);
  renderProducts();
  renderCart();
  message('checkout-error');
  const group = get(fromCart ? 'cart-list' : 'products');
  const replacement = group.querySelector(`[data-${add ? 'add' : 'less'}="${id}"]:not(:disabled)`);
  if (replacement) replacement.focus({ preventScroll: true });
});

async function submitProduct(payload, notice) {
  if (saving) return;
  saving = true;
  for (const button of dialog.querySelectorAll('button')) button.disabled = true;
  message('form-error');
  try {
    await request(payload);
    dialog.close();
    appendNotice(notice, await refresh());
  } catch (error) {
    message('form-error', error.message);
  } finally {
    saving = false;
    for (const button of dialog.querySelectorAll('button')) button.disabled = false;
  }
}
productForm.addEventListener('submit', event => {
  event.preventDefault();
  const form = Object.fromEntries(new FormData(productForm));
  submitProduct({
    ...form, action: 'save', id: editing?.id, price: Number(form.price),
    ...(editing ? {} : { stock: Number(form.stock) })
  }, editing ? 'Produk diperbarui.' : 'Produk ditambahkan.');
});
get('archive').addEventListener('click', () => {
  if (editing && confirm(`Arsipkan ${editing.name} dari daftar produk?`)) {
    submitProduct({ action: 'archive', id: editing.id }, 'Produk diarsipkan.');
  }
});

get('checkout').addEventListener('submit', async event => {
  event.preventDefault();
  if (get('pay-button').disabled) return;
  const payment = get('payment').valueAsNumber;
  const items = [...basket].map(([id, qty]) => ({ id, qty }));
  checkingOut = true;
  message('checkout-error');
  updateTotal();
  try {
    const sale = await request({ action: 'checkout', payment, items });
    basket.clear();
    get('payment').value = '';
    appendNotice(`Transaksi #${sale.id.slice(0, 8)} tersimpan. Kembalian ${money(sale.payment - sale.total)}.`, await refresh());
  } catch (error) {
    const result = await refresh();
    message('checkout-error', error.message + (result.changed ? ' Jumlah sudah disesuaikan dengan stok.' : ''));
  } finally {
    checkingOut = false;
    updateTotal();
  }
});

syncUrl();
refresh();
