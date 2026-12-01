'use strict';

function setupOperations({ request, get, money, dateFormat, safe, message, refresh, params }) {
  const restockForm = get('restock-form');
  const supplierForm = get('supplier-form');
  const supplierDialog = get('supplier-dialog');
  const correctionForm = get('correction-form');
  const correctionSelect = get('correction-product');
  const filterForm = get('movement-filters');
  const dayFormat = new Intl.DateTimeFormat('id-ID', { day: 'numeric', month: 'short', timeZone: 'UTC' });
  const number = new Intl.NumberFormat('id-ID');
  const dayLabel = day => dayFormat.format(new Date(`${day}T00:00:00Z`));
  const timeLabel = time => `${dateFormat.format(new Date(time))} WIB`;
  const movementTypes = { sale: 'Penjualan', restock: 'Restok', correction: 'Koreksi' };
  const lineList = get('restock-lines');
  const inFlight = new Set();
  let catalog = [];
  let catalogReady = false;
  let suppliers = [];
  let stockReady = false;
  let stockRequest = 0;
  let dashboardRequest = 0;
  let supplierId;
  let correctionBalance;
  let activeTab;
  let nextLine = 0;

  function fillSelect(select, list, placeholder, title) {
    const selected = select.value;
    select.replaceChildren(new Option(placeholder, ''), ...list.map(entry => new Option(title(entry), entry.id)));
    if (list.some(entry => String(entry.id) === selected)) select.value = selected;
  }

  function productOptions(select) {
    fillSelect(select, catalog, 'Pilih produk', p => `${p.name} (${p.sku})`);
  }

  function controls() {
    const ready = catalogReady && stockReady;
    const canPickProducts = catalogReady && catalog.length > 0;
    const canRestock = canPickProducts && stockReady && suppliers.length > 0;
    get('add-supplier').disabled = !stockReady;
    get('restock-supplier').disabled = !stockReady || !suppliers.length;
    get('save-restock').disabled = !canRestock || inFlight.has(restockForm);
    get('fill-restock').disabled = !canRestock || inFlight.has(restockForm) || !catalog.some(p => p.stock < 999999);
    get('add-line').disabled = !canPickProducts || lineList.children.length >= Math.min(50, catalog.length);
    get('correction-product').disabled = !ready || catalog.length === 0 || inFlight.has(correctionForm);
    get('save-correction').disabled = !ready || correctionBalance === undefined || inFlight.has(correctionForm);
    for (const line of lineList.children) {
      line.querySelector('select').disabled = !canPickProducts;
      line.querySelector('button').disabled = lineList.children.length === 1;
    }
    message('restock-hint', ready && !suppliers.length ? 'Tambahkan supplier sebelum mencatat barang masuk.' :
      ready && !catalog.length ? 'Tambahkan produk lewat Stok & kasir terlebih dahulu.' : '');
  }

  function addLine(focus = false) {
    const row = document.createElement('div');
    const sequence = ++nextLine;
    row.className = 'restock-line';
    row.innerHTML = `
      <label class="filter"><span id="line-label-${sequence}">Produk</span><select name="item"
        aria-labelledby="line-label-${sequence}" required></select></label>
      <label class="filter"><span>Jumlah masuk</span><input name="qty" type="number" min="1" max="999999" step="1" value="1" required></label>
      <button type="button" aria-label="Hapus baris barang ${sequence}">Hapus</button>`;
    const select = row.querySelector('select');
    productOptions(select);
    row.querySelector('button').addEventListener('click', () => {
      row.remove();
      controls();
      get('add-line').focus();
    });
    lineList.append(row);
    controls();
    if (focus) select.focus();
    return row;
  }

  function fillRestock() {
    const preferred = ['BRG-007', 'BRG-008'];
    const sorted = [...catalog].sort((a, b) => Number(preferred.includes(b.sku)) - Number(preferred.includes(a.sku)));
    const sample = sorted.filter(product => product.stock < 999999).slice(0, 2);
    const supplier = suppliers.find(s => s.name.endsWith('(Contoh)')) ?? suppliers[0];
    if (!supplier || !sample.length) return;
    get('restock-supplier').value = String(supplier.id);
    restockForm.elements.namedItem('invoice').value = `DEMO-${Date.now().toString(36).toUpperCase()}`;
    restockForm.elements.namedItem('note').value = 'Contoh pengiriman';
    lineList.replaceChildren();
    sample.forEach((product, index) => {
      const row = addLine();
      row.querySelector('select').value = String(product.id);
      row.querySelector('input').value = Math.min(index ? 6 : 12, 999999 - product.stock);
    });
    message('restock-error');
    get('save-restock').focus();
  }

  function selectCorrection() {
    const product = catalog.find(p => p.id === Number(correctionSelect.value));
    correctionBalance = product?.stock;
    get('correction-current').textContent = product ? `Stok saat ini ${number.format(product.stock)} unit.` :
      'Pilih produk untuk melihat stok saat ini.';
    controls();
  }

  function setProducts(products, ready) {
    catalog = products;
    catalogReady = ready;
    for (const select of lineList.querySelectorAll('select')) productOptions(select);
    productOptions(correctionSelect);
    selectCorrection();
  }

  function renderSuppliers() {
    fillSelect(get('restock-supplier'), suppliers, 'Pilih supplier', supplier => supplier.name);
    get('supplier-list').innerHTML = suppliers.length ? `<ul class="supplier-list">${suppliers.map(s => `
      <li><div><strong>${safe(s.name)}</strong>
        ${s.contact ? `<small>${safe(s.contact)}</small>` : ''}</div>
        <button type="button" data-supplier="${s.id}" aria-label="Edit supplier ${safe(s.name)}">Edit</button></li>`).join('')}</ul>` :
      '<p class="hint">Belum ada supplier.</p>';
  }

  function renderMovements(rows) {
    const quantity = value => value === null ? '—' : number.format(value);
    get('movement-caption').textContent = 'Hingga 100 perubahan terbaru. Tanda — berarti saldo transaksi lama tidak tercatat.';
    get('movement-list').innerHTML = rows.length ? rows.map(row => `
      <tr><td class="date-cell">${timeLabel(row.created_at)}</td>
        <td><strong>${safe(row.name)}</strong><span class="sku">${safe(row.sku)}</span></td>
        <td>${movementTypes[row.kind]}${row.kind === 'restock' ? ` ${safe(row.reference)}` : ''}
          ${row.note ? `<span class="sku">${safe(row.note)}</span>` :
            `<span class="sku">#${safe(row.reference.startsWith('demo-rak-') ? row.reference : row.reference.slice(0, 8))}</span>`}</td>
        <td class="number ${row.delta > 0 ? 'positive' : ''}">${row.delta > 0 ? '+' : ''}${number.format(row.delta)}</td>
        <td class="number">${quantity(row.stock_before)}</td><td class="number">${quantity(row.stock_after)}</td></tr>`).join('') :
      '<tr><td colspan="6" class="empty">Belum ada pergerakan stok yang cocok.</td></tr>';
  }

  function renderRestocks(rows) {
    get('restock-history').innerHTML = rows.length ? rows.map(row => `
      <details><summary><strong>${safe(row.invoice)}</strong> <span class="restock-source">${safe(row.supplier_name)}</span>
        <span class="sale-total">${timeLabel(row.created_at)}</span></summary>
        <ul class="sale-lines">${row.lines.map(line => `
          <li><span>${safe(line.name)} <small class="hint">(${safe(line.sku)})</small></span>
          <span>${number.format(line.qty)} unit</span></li>`).join('')}</ul>
        ${row.note ? `<p class="sale-payment">Catatan: ${safe(row.note)}</p>` : ''}</details>`).join('') :
      '<p class="empty">Belum ada nota restok.</p>';
  }

  function loadError(error, retry) {
    return `${safe(error.message)} <button type="button" data-operations-retry="${retry}">Muat ulang</button>`;
  }

  async function loadStock() {
    const revision = ++stockRequest;
    const filters = { view: 'stock', kind: params.get('gerak') || '', q: params.get('barang') || '' };
    get('stock-export').href = `/api/data?${new URLSearchParams({ ...filters, format: 'csv' })}`;
    get('movement-list').innerHTML = '<tr><td colspan="6" class="empty">Memuat perubahan stok…</td></tr>';
    try {
      const data = await request(undefined, filters);
      if (revision !== stockRequest) return;
      suppliers = data.suppliers;
      stockReady = true;
      renderSuppliers();
      renderMovements(data.movements);
      renderRestocks(data.restocks);
    } catch (error) {
      if (revision !== stockRequest) return;
      stockReady = false;
      get('supplier-list').innerHTML = '<p class="hint">Supplier gagal dimuat.</p>';
      get('restock-history').innerHTML = '<p class="empty">Nota restok gagal dimuat.</p>';
      get('movement-list').innerHTML = `<tr><td colspan="6" class="empty">${loadError(error, 'stock')}</td></tr>`;
    }
    controls();
  }

  function showSupplier(supplier) {
    supplierId = supplier?.id;
    supplierForm.reset();
    supplierForm.elements.namedItem('name').value = supplier?.name ?? '';
    supplierForm.elements.namedItem('contact').value = supplier?.contact ?? '';
    get('supplier-form-title').textContent = supplier ? 'Edit supplier' : 'Tambah supplier';
    message('supplier-error');
    supplierDialog.showModal();
  }

  async function submit(form, errorId, data, onSuccess) {
    if (inFlight.has(form)) return;
    inFlight.add(form);
    const button = form.querySelector('button[type=submit]');
    const caption = button.textContent;
    button.disabled = true;
    button.textContent = 'Menyimpan…';
    message(errorId);
    if (form !== supplierForm) message('movement-status');
    try {
      const saved = await request(data);
      await onSuccess(saved);
    } catch (error) {
      message(errorId, error.message);
    } finally {
      inFlight.delete(form);
      button.textContent = caption;
      button.disabled = false;
      controls();
    }
  }

  async function refreshStock(notice) {
    const result = await refresh();
    await loadStock();
    message('movement-status', notice + (result.changed ? ' Keranjang disesuaikan dengan stok.' : '') +
      (!result.ok || !stockReady ? ' Sebagian data gagal dimuat ulang.' : ''));
  }

  restockForm.addEventListener('submit', event => {
    event.preventDefault();
    const values = new FormData(restockForm);
    const items = [...lineList.children].map(row => ({
      id: Number(row.querySelector('select').value), qty: row.querySelector('input').valueAsNumber
    }));
    submit(restockForm, 'restock-error', {
      action: 'restock', supplierId: Number(values.get('supplier')),
      invoice: values.get('invoice'), note: values.get('note'), items
    }, async saved => {
      restockForm.reset();
      lineList.replaceChildren();
      addLine();
      await refreshStock(`Nota ${saved.invoice} tersimpan. Stok bertambah.`);
    });
  });

  correctionForm.addEventListener('submit', event => {
    event.preventDefault();
    const values = new FormData(correctionForm);
    submit(correctionForm, 'correction-error', {
      action: 'correct', id: Number(values.get('product')), stock: Number(values.get('stock')),
      expectedStock: correctionBalance, reason: values.get('reason')
    }, async () => {
      correctionForm.reset();
      await refreshStock('Koreksi stok tersimpan.');
    });
  });

  supplierForm.addEventListener('submit', event => {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(supplierForm));
    const editing = Boolean(supplierId);
    submit(supplierForm, 'supplier-error', {
      ...values, action: 'supplier', id: supplierId
    }, async saved => {
      supplierDialog.close();
      await loadStock();
      if (!editing) get('restock-supplier').value = String(saved.id);
      message('movement-status', !stockReady ? 'Supplier tersimpan. Muat ulang daftar supplier.' :
        editing ? 'Supplier diperbarui.' : 'Supplier ditambahkan.');
    });
  });

  function saveParam(key, value) {
    if (value) params.set(key, value);
    else params.delete(key);
  }

  filterForm.addEventListener('submit', event => {
    event.preventDefault();
    const form = new FormData(filterForm);
    saveParam('barang', form.get('q').trim());
    saveParam('gerak', form.get('kind'));
    history.replaceState(null, '', `/?${params}`);
    loadStock();
  });

  function chart(series, field, title, format) {
    const max = Math.max(1, ...series.map(row => row[field]));
    const step = (field === 'transactions' && max < 4) ? 1 : Math.ceil(max / 3);
    const ceiling = step * 3;
    const x = index => 92 + (index / (series.length - 1)) * 576;
    const y = value => 130 - (value / ceiling) * 112;
    const line = series.map((row, index) => `${x(index)},${y(row[field])}`).join(' ');
    const ticks = [0, step, step * 2, ceiling];
    const xTicks = series.length === 7 ? [0, 1, 2, 3, 4, 5, 6] : [0, 5, 11, 17, 23, 29];
    const last = series.length - 1;
    return `<div class="sales-chart" data-chart="${field}">
      <div class="chart-head"><h3>${title}</h3><span class="chart-readout"></span></div>
      <div class="chart-scroll"><svg viewBox="0 0 700 155" role="slider" tabindex="0" aria-label="${title}, pilih tanggal"
        aria-valuemin="1" aria-valuemax="${series.length}">
      ${ticks.map(value => `
        <line class="chart-grid" x1="92" x2="668" y1="${y(value)}" y2="${y(value)}"/>
        <text class="chart-label" x="82" y="${y(value) + 4}" text-anchor="end">${format(value)}</text>`).join('')}
      <polyline class="chart-line" points="${line}"/>
      <line class="chart-guide" x1="${x(last)}" x2="${x(last)}" y1="18" y2="130"/>
      <circle class="chart-point" cx="${x(last)}" cy="${y(series[last][field])}" r="4"/>
      ${xTicks.map(index => `<text class="chart-label" x="${x(index)}" y="150" text-anchor="middle">${dayLabel(series[index].day)}</text>`).join('')}
    </svg></div></div>`;
  }

  function connectChart(series, field, format) {
    const host = get('dashboard-content').querySelector(`[data-chart="${field}"]`);
    const svg = host.querySelector('svg');
    const point = host.querySelector('.chart-point');
    const guide = host.querySelector('.chart-guide');
    const readout = host.querySelector('.chart-readout');
    const points = host.querySelector('polyline').points;
    const last = series.length - 1;
    let index = last;
    function select(next) {
      index = Math.min(last, Math.max(0, next));
      const item = series[index];
      const value = `${dayLabel(item.day)}: ${format(item[field])}`;
      readout.textContent = value;
      svg.setAttribute('aria-valuenow', index + 1);
      svg.setAttribute('aria-valuetext', value);
      const { x, y } = points.getItem(index);
      point.setAttribute('cx', x);
      point.setAttribute('cy', y);
      guide.setAttribute('x1', x);
      guide.setAttribute('x2', x);
    }
    function selectPointer(event) {
      const matrix = svg.getScreenCTM();
      if (!matrix) return;
      const { x } = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse());
      select(Math.round((x - 92) / 576 * last));
    }
    svg.addEventListener('pointermove', event => { if (event.pointerType === 'mouse') selectPointer(event); });
    svg.addEventListener('pointerup', selectPointer);
    svg.addEventListener('keydown', event => {
      const targets = { ArrowRight: index + 1, ArrowUp: index + 1, ArrowLeft: index - 1, ArrowDown: index - 1, Home: 0, End: last };
      if (Object.hasOwn(targets, event.key)) {
        event.preventDefault();
        select(targets[event.key]);
      }
    });
    select(last);
  }

  function renderDashboard({ series, top, low, lowCount, demoLoaded }) {
    const today = series.at(-1);
    get('dashboard-demo').hidden = demoLoaded;
    const dates = `${dayLabel(series[0].day)} – ${dayLabel(today.day)} (WIB)`;
    const dailyRows = series.map(row => `
      <tr><td>${dayLabel(row.day)}</td><td class="number">${money(row.revenue)}</td>
        <td class="number">${number.format(row.transactions)}</td></tr>`).join('');
    const ranking = top.length ? `<ol class="dashboard-ranking">${top.map(row => `
      <li><span>${safe(row.name)} <small class="sku">${safe(row.sku)}</small></span>
        <strong>${number.format(row.units)} unit</strong></li>`).join('')}</ol>` :
      '<p class="hint">Belum ada produk terjual di periode ini.</p>';
    const shortages = low.length ? `<ul class="dashboard-ranking">${low.map(row => `
      <li><span>${safe(row.name)} <small class="sku">${safe(row.sku)}</small></span>
        <strong class="${row.stock ? 'warning-text' : ''}">${row.stock ? `${row.stock} unit` : 'Habis'}</strong></li>`).join('')}</ul>` :
      '<p class="hint">Semua produk aktif punya stok di atas 5 unit.</p>';
    get('dashboard-content').innerHTML = `
      <dl class="surface dashboard-stats">
        <div><dt>Omzet hari ini</dt><dd>${money(today.revenue)}</dd></div>
        <div><dt>Transaksi hari ini</dt><dd>${number.format(today.transactions)}</dd></div>
        <div><dt>Produk dengan stok ≤ 5</dt><dd>${number.format(lowCount)}</dd></div>
      </dl>
      <div class="operation-grid">
        <section class="surface operation dashboard-plots" aria-label="Grafik penjualan harian">
          <div><h2>Penjualan harian</h2><p class="hint">${dates}</p></div>
          ${series.every(row => row.transactions === 0) ? '<p class="hint">Belum ada transaksi di periode ini.</p>' : ''}
          ${chart(series, 'revenue', 'Omzet per hari', money)}
          ${chart(series, 'transactions', 'Transaksi per hari', number.format)}
          <details class="daily-details"><summary>Lihat angka per hari</summary>
            <table><caption class="visually-hidden">Data grafik penjualan harian</caption>
              <thead><tr><th scope="col">Tanggal</th><th scope="col" class="number">Omzet</th>
              <th scope="col" class="number">Transaksi</th></tr></thead>
              <tbody>${dailyRows}</tbody></table></details>
        </section>
        <aside class="operation-side">
          <section class="surface operation"><h2>Produk terlaris</h2><p class="hint">Menurut unit terjual pada periode grafik.</p>${ranking}</section>
          <section class="surface operation"><h2>Stok menipis</h2><p class="hint">Persediaan saat ini, 5 unit atau kurang.</p>${shortages}
            ${lowCount > low.length ? '<p class="hint">Lihat sisanya lewat filter stok di menu Stok &amp; kasir.</p>' : ''}</section>
        </aside>
      </div>`;
    connectChart(series, 'revenue', money);
    connectChart(series, 'transactions', number.format);
  }

  async function loadDashboard() {
    const revision = ++dashboardRequest;
    const filters = { view: 'dashboard', days: get('dashboard-days').value };
    get('dashboard-export').href = `/api/data?${new URLSearchParams({ ...filters, format: 'csv' })}`;
    get('dashboard-content').innerHTML = '<p class="surface empty">Memuat ringkasan…</p>';
    try {
      const data = await request(undefined, filters);
      if (revision === dashboardRequest) renderDashboard(data);
    } catch (error) {
      if (revision === dashboardRequest) {
        get('dashboard-content').innerHTML = `<p class="surface empty">${loadError(error, 'dashboard')}</p>`;
      }
    }
  }

  get('dashboard-days').addEventListener('change', () => {
    saveParam('hari', get('dashboard-days').value === '30' ? '30' : '');
    history.replaceState(null, '', `/?${params}`);
    loadDashboard();
  });
  get('load-demo-sales').addEventListener('click', async () => {
    const button = get('load-demo-sales');
    button.disabled = true;
    message('dashboard-error');
    try {
      const result = await request({ action: 'demo-sales' });
      await Promise.all([refresh(), loadDashboard()]);
      message('dashboard-status', result.added ? `${result.added} transaksi contoh dimuat.` : 'Transaksi contoh sudah ada.');
    } catch (error) {
      message('dashboard-error', error.message);
    } finally {
      button.disabled = false;
    }
  });
  get('add-line').addEventListener('click', () => addLine(true));
  get('fill-restock').addEventListener('click', fillRestock);
  get('add-supplier').addEventListener('click', () => showSupplier());
  get('cancel-supplier').addEventListener('click', () => {
    if (!inFlight.has(supplierForm)) supplierDialog.close();
  });
  supplierDialog.addEventListener('cancel', event => {
    if (inFlight.has(supplierForm)) event.preventDefault();
  });
  correctionSelect.addEventListener('change', selectCorrection);
  document.addEventListener('click', async event => {
    const button = event.target.closest('button');
    if (button?.dataset.supplier) showSupplier(suppliers.find(s => s.id === Number(button.dataset.supplier)));
    if (button?.dataset.operationsRetry === 'stock') {
      if (!catalogReady) await refresh();
      await loadStock();
    }
    if (button?.dataset.operationsRetry === 'dashboard') await loadDashboard();
  });

  addLine();
  return {
    setProducts,
    route(tab) {
      if (tab === 'restok') {
        filterForm.elements.namedItem('q').value = params.get('barang') || '';
        filterForm.elements.namedItem('kind').value = params.get('gerak') || '';
        loadStock();
        if (activeTab !== undefined && !catalogReady) refresh();
      }
      if (tab === 'dashboard') {
        get('dashboard-days').value = params.get('hari') === '30' ? '30' : '7';
        loadDashboard();
      }
      activeTab = tab;
    }
  };
}
