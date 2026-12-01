# Rak Minimarket

Aplikasi latihan untuk mengelola persediaan minimarket, menerima barang dari supplier, mencatat transaksi tunai, dan melihat grafik penjualan. Backend memakai Node.js dan SQL, tampilan memakai HTML, CSS, dan JavaScript.

## Menjalankan di komputer

1. Pasang Node.js 24.
2. Buka terminal di folder ini dan jalankan `npm start` atau `node server.mjs`.
3. Buka [http://127.0.0.1:3000](http://127.0.0.1:3000).

SQLite lokal dibuat otomatis di `data/minimarket.sqlite`. Aplikasi mengisi sembilan produk awal dan menambahkan dua supplier contoh jika daftar supplier kosong. Saat memperbarui versi, hentikan server dengan `Ctrl+C` dan jalankan kembali `npm start`. Database lama tetap dipakai.

## Cara mencoba

1. Buka **Restok → Isi contoh restok**. Periksa supplier, nomor nota dan barang yang sudah terisi, lalu klik **Simpan restok**. Kamu juga bisa mengisi sendiri atau membuat supplier baru dari bagian **Supplier**.
2. Periksa **Riwayat pergerakan stok** atau buka rincian di **Nota restok**. Pilih filter dan klik **Terapkan** sebelum mengunduh CSV stok.
3. Di **Stok & kasir**, masukkan satu Air Mineral ke keranjang. Klik **Bayar pas** untuk mengisi uang tunai sebesar total, atau isi manual untuk melihat kembalian. Klik **Simpan transaksi**.
4. Di **Dashboard**, pilih **Muat transaksi contoh** jika ingin melihat pola beberapa hari. Aplikasi menambahkan sembilan transaksi contoh satu kali per database dengan SKU khusus. Transaksi contoh akan tampil di riwayat, grafik, dan CSV. Pilih periode 7 atau 30 hari, lalu arahkan kursor, ketuk grafik, atau pakai tombol panah pada grafik untuk melihat satu tanggal.
5. Jika hitungan fisik berbeda, pilih produk pada **Koreksi stok** dan isi stok hasil hitung serta alasannya. Edit produk dipakai untuk SKU, nama, kategori, dan harga.
6. Klik **Mode gelap** di header untuk mengganti tampilan. Pilihan disimpan di browser.

## Database

| Tabel | Isi |
| --- | --- |
| `products` | SKU unik, nama, kategori, harga, stok, status arsip |
| `sales` | ID transaksi, waktu, total, uang tunai, isi keranjang yang dikirim |
| `sale_items` | Produk, nama dan harga saat transaksi, serta jumlah yang terjual |
| `suppliers` | Nama dan kontak pemasok |
| `restocks` | Supplier, nomor nota, waktu, dan catatan penerimaan |
| `restock_items` | Produk pada setiap nota, jumlah masuk, dan saldo sebelum serta sesudah |
| `stock_corrections` | Perubahan jumlah persediaan dari hitung fisik beserta alasan |
| `sale_stock` | Saldo stok sebelum dan sesudah tiap penjualan sejak versi 1.1 |

Satu transaksi atau nota dapat memuat banyak produk. Pemicu SQLite menyimpan detail dan memperbarui stok dalam operasi SQL yang sama. Jika satu baris gagal, seluruh operasi dibatalkan. Nomor nota unik per supplier. Riwayat stok juga menampilkan penjualan versi 1.0, dengan tanda kosong untuk saldo sebelum dan sesudah yang belum direkam saat itu.

Dashboard mengelompokkan transaksi per tanggal WIB. Omzet memakai total belanja, jumlah transaksi dihitung dari nota penjualan, dan produk terlaris diurutkan berdasarkan unit yang terjual pada periode yang dipilih.

## API Node.js

| Permintaan | Hasil |
| --- | --- |
| `GET /api/data` | Katalog aktif dan 30 transaksi terbaru |
| `GET /api/data?view=stock` | Supplier, nota restok, dan pergerakan stok. Filter `kind` dan `q` bersifat opsional. |
| `GET /api/data?view=dashboard&days=30` | Grafik 30 hari, produk terlaris, dan stok menipis |
| `GET /api/data?view=dashboard&days=30&format=csv` | Unduhan ringkasan penjualan harian. Tambahkan `format=csv` pada tampilan stok untuk mengunduh pergerakan stok yang sesuai filter. |
| `POST /api/data` | JSON dengan `action` seperti `checkout`, `supplier`, `restock`, atau `correct` |

Tampilan membaca dan menyimpan data lewat API ini. Server mengunduh CSV dari hasil query database yang sama. Untuk angka laporan yang hanya berisi transaksi sendiri, gunakan database yang belum kamu isi lewat **Muat transaksi contoh**.

## GitHub dan Vercel

1. Buat repository publik dari akun kelompok. Masukkan isi folder `minimarket` ke akar repo, termasuk `.gitignore`, `.env.example`, dan `vercel.json`. Folder bukti dan laporan berada di luar source aplikasi.
2. Commit dan push, misalnya dengan pesan `Tambahkan aplikasi Rak Minimarket`.
3. Masuk ke [Vercel](https://vercel.com/new) menggunakan akun perwakilan, lalu pilih **Import** pada repo GitHub tersebut.
4. Buat database kosong di [Turso](https://turso.tech/) atau sambungkan [Turso Cloud dari Vercel Marketplace](https://vercel.com/marketplace/tursocloud/database). Di pengaturan environment variables Vercel, pastikan kedua nama dari `.env.example` terisi untuk Production:
   - `TURSO_DATABASE_URL` untuk URL database, misalnya `libsql://nama-db-organisasi.turso.io`.
   - `TURSO_AUTH_TOKEN` untuk token database yang mengizinkan penulisan.
5. Gunakan **Other** sebagai framework preset jika diminta. Gunakan pengaturan Node.js 24 dari `package.json` dan biarkan Vercel membaca direktori statis `public` dari `vercel.json`. Klik **Deploy**. Jika variabel baru ditambahkan setelah deploy pertama, lakukan redeploy.
6. Buka URL hasil deploy. Tambahkan produk atau catat transaksi kecil, muat ulang halaman, lalu pastikan data masih ada. Simpan URL dan tangkapan layar untuk laporan.

Versi cloud menyimpan data di Turso lewat HTTPS. Simpan token hanya di pengaturan environment. Deployment publik ini merupakan demo tanpa login dengan katalog yang dapat diubah pengunjung. Gunakan data contoh.

Tampilan mengacu pada tema Dose dari Hallmark, dengan tabel stok sebagai area kerja dan keranjang di sisinya.
