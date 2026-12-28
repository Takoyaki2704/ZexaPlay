# ZexaPlay — Platform Sewa Game Cloud

Aplikasi web sistem penyewaan game cloud berbasis **Node.js**, **Express 5**, **MySQL**, dan frontend **HTML/CSS/JavaScript** murni.

## Fitur Utama

### Pelanggan
- Registrasi dan login berbasis JWT.
- Katalog game lengkap dengan **cover gambar**, pencarian, filter genre, harga per jam, dan indikator slot streaming real-time.
- Penyewaan game (1–24 jam) dengan transaksi database (`FOR UPDATE`) untuk mencegah bentrok slot.
- Riwayat transaksi dengan countdown sisa waktu, detail transaksi, **cetak invoice**, dan pembatalan sewa aktif.
- Notifikasi penyewaan, pembayaran, peringatan 10 & 5 menit sebelum berakhir, pembatalan, dan selesai.

### Administrator
- Dashboard statistik, grafik aktivitas penyewaan, status pembayaran, pendapatan bulanan (Chart.js), game terpopuler, dan aktivitas terbaru.
- Notifikasi aktivitas penyewaan & pembayaran dengan status baca tersimpan di database.
- CRUD katalog game lengkap dengan upload/preview/ganti cover gambar (JPG, PNG, WEBP, maks. 5 MB).
- Kelola pengguna, penyewaan (filter status, batalkan sewa aktif, export Excel), dan pembayaran (pencarian, filter status, export Excel).

## Kebutuhan
- Node.js >= 18
- MySQL 8+ / MariaDB

## Cara Menjalankan

1. **Install dependensi**
   ```bash
   npm install
   ```

2. **Import skema database**
   Jalankan file `schema.sql` pada MySQL untuk membuat database `zexaplay`, seluruh tabel, serta data awal game.

3. **Konfigurasi environment**
   Salin `.env.example` menjadi `.env`, lalu sesuaikan nilai koneksi database, `JWT_SECRET`, serta akun admin awal (`ADMIN_EMAIL` & `ADMIN_PASSWORD`).

4. **Jalankan server**
   ```bash
   npm start
   ```
   Atau mode pengembangan dengan auto-reload:
   ```bash
   npm run dev
   ```

5. **Akses aplikasi**
   - Halaman pelanggan: `http://localhost:3000`
   - Panel admin: `http://localhost:3000/admin.html` (otomatis diarahkan saat login sebagai admin)

## Deploy ke Railway (via GitHub, tanpa Apache/XAMPP)

Proyek ini siap langsung di-deploy dari GitHub ke **Railway** bersama database **MySQL** cloud — tidak memerlukan Apache, XAMPP, atau import SQL manual.

1. Buka [railway.com](https://railway.com) dan login menggunakan akun GitHub.
2. Buat proyek baru → **Deploy from GitHub repo** → pilih repositori **`ZexaPlay`**.
3. Di dalam proyek yang sama, klik **+ New** → **Database** → **Add MySQL**.
4. Pada service **ZexaPlay**, buka tab **Variables** dan tambahkan:
   - `MYSQL_URL` = `${{MySQL.MYSQL_URL}}`
   - `JWT_SECRET` = string acak yang kuat (minimal 32 karakter)
   - `ADMIN_EMAIL` = email admin pilihanmu
   - `ADMIN_PASSWORD` = password admin pilihanmu
5. Deploy ulang jika perlu. Saat server pertama kali menyala, `server.js` otomatis membuat seluruh tabel (`CREATE TABLE IF NOT EXISTS`), mengisi 17 data game awal, dan membuat akun admin.
6. Buka tab **Settings** → **Networking** → **Generate Domain** untuk mendapatkan URL publik `https://...up.railway.app`.
   *(Opsional: tambahkan Railway Volume yang di-mount ke `/app/public/uploads/games` agar cover game yang baru diunggah admin tidak hilang saat redeploy.)*

> Server juga menyediakan endpoint healthcheck `GET /api/health` (otomatis dipakai oleh `railway.json`) serta mendukung `DB_SSL=true` bila menggunakan provider MySQL cloud lain yang mewajibkan SSL.

## Struktur Folder
```text
ZexaPlay/
├── public/
│   ├── uploads/games/   # Cover game yang diunggah admin
│   ├── index.html       # Halaman autentikasi & katalog pelanggan
│   ├── style.css        # Gaya halaman pelanggan
│   ├── admin.html       # Halaman panel administrator
│   ├── admin.js         # Logika panel administrator
│   ├── admin.css        # Gaya panel administrator
│   ├── logo.png         # Logo ZexaPlay (256x256)
│   └── favicon.ico      # Favicon (32x32 & 64x64)
├── schema.sql           # Skema & seed awal database
├── server.js            # Server Express & REST API
├── .env.example         # Contoh konfigurasi environment
└── package.json
```
