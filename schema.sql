CREATE DATABASE IF NOT EXISTS zexaplay CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
USE zexaplay;

DROP TABLE IF EXISTS payment_notification_reads, admin_notification_reads, notifications, payments, rentals, games, users;

CREATE TABLE users (
  id            INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  name          VARCHAR(100) NOT NULL,
  email         VARCHAR(150) NOT NULL UNIQUE,
  password_hash VARCHAR(255) NOT NULL,
  role          ENUM('customer', 'admin') NOT NULL DEFAULT 'customer',
  created_at    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE games (
  id               INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  title            VARCHAR(150) NOT NULL,
  genre            VARCHAR(60) NOT NULL,
  description      TEXT,
  cover_image      VARCHAR(255) DEFAULT NULL,
  price_per_hour   DECIMAL(10,2) NOT NULL,
  discount_percent TINYINT UNSIGNED NOT NULL DEFAULT 0,
  stream_slots     TINYINT UNSIGNED NOT NULL DEFAULT 1, -- jumlah sesi streaming yang bisa berjalan bersamaan
  created_at       TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
);

CREATE TABLE rentals (
  id          INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id     INT UNSIGNED NOT NULL,
  game_id     INT UNSIGNED NOT NULL,
  start_time  DATETIME NOT NULL,
  end_time    DATETIME NOT NULL,
  total_price DECIMAL(10,2) NOT NULL,
  status      ENUM('active', 'finished', 'cancelled') NOT NULL DEFAULT 'active',
  created_at  TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (game_id) REFERENCES games(id) ON DELETE CASCADE,
  INDEX idx_rentals_game_status (game_id, status)
);

CREATE TABLE payments (
  id        INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  rental_id INT UNSIGNED NOT NULL UNIQUE,
  amount    DECIMAL(10,2) NOT NULL,
  method    ENUM('qris', 'ewallet', 'transfer') NOT NULL,
  status    ENUM('paid', 'refunded') NOT NULL DEFAULT 'paid',
  paid_at   TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (rental_id) REFERENCES rentals(id) ON DELETE CASCADE
);

CREATE TABLE notifications (
  id         INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
  user_id    INT UNSIGNED NOT NULL,
  rental_id  INT UNSIGNED DEFAULT NULL,
  title      VARCHAR(150) NOT NULL,
  message    TEXT NOT NULL,
  type       ENUM('rental', 'payment', 'cancel', 'finished', 'warning_10', 'warning_5') NOT NULL,
  is_read    TINYINT(1) NOT NULL DEFAULT 0,
  created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (rental_id) REFERENCES rentals(id) ON DELETE SET NULL,
  UNIQUE KEY uq_notifications_rental_type (rental_id, type),
  INDEX idx_notifications_user (user_id),
  INDEX idx_notifications_rental (rental_id)
);

CREATE TABLE admin_notification_reads (
  admin_id  INT UNSIGNED NOT NULL,
  rental_id INT UNSIGNED NOT NULL,
  read_at   TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (admin_id, rental_id),
  INDEX idx_notification_rental (rental_id),
  FOREIGN KEY (admin_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (rental_id) REFERENCES rentals(id) ON DELETE CASCADE
);

CREATE TABLE payment_notification_reads (
  admin_id   INT UNSIGNED NOT NULL,
  payment_id INT UNSIGNED NOT NULL,
  read_at    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (admin_id, payment_id),
  INDEX idx_payment_notification (payment_id),
  FOREIGN KEY (admin_id) REFERENCES users(id) ON DELETE CASCADE,
  FOREIGN KEY (payment_id) REFERENCES payments(id) ON DELETE CASCADE
);

INSERT INTO games (title, genre, description, cover_image, price_per_hour, discount_percent, stream_slots) VALUES
  ('Forza Horizon 6', 'Racing, Simulation, Sports', 'Jelajahi lanskap Jepang yang memukau dengan lebih dari 550 mobil dunia nyata dan jadilah legenda balap dalam petualangan berkendara dunia terbuka terbesar dari Forza Horizon.', '/uploads/games/8f260ad0-ab88-4e3f-96b0-aa679f853162.png', 50000, 0, 3),
  ('Resident Evil 9 Requiem', 'Action, Adventure', 'Requiem bagi yang telah tiada, mimpi buruk bagi yang masih hidup. Bersiaplah lolos dari maut dalam pengalaman mencekam yang akan membuat bulu kudukmu berdiri.', '/uploads/games/2fc2011c-cfc1-4e1f-bf20-a0ab84cf6807.png', 90000, 0, 2),
  ('EA27', 'Simulation, Sports', 'Selamat datang di The World''s Game dalam EA SPORTS FC™ 27. Masuki The Grounds untuk merasakan arena sepak bola tempat jalanan bertemu stadion, dan nikmati kendali lebih baik di setiap mode berkat inovasi komunitas yang menghadirkan permainan semakin autentik.', '/uploads/games/4509ae32-bafb-427c-8795-846a679b0272.jpg', 90000, 0, 4),
  ('GTA VI', 'Action, Adventure', 'Vice City, Amerika Serikat. Jason dan Lucia selalu tahu keadaan tidak berpihak pada mereka. Namun saat rencana mudah berujung kacau, keduanya terseret ke sisi tergelap tempat paling cerah di Amerika—terjebak konspirasi kriminal di seluruh negara bagian Leonida dan harus saling mengandalkan untuk bertahan hidup.', '/uploads/games/074cfc12-3329-4359-9312-5a01eca24125.jpg', 75000, 20, 3),
  ('Phantom Blade Zero', 'Action, RPG', 'S-GAME menghadirkan Phantom Blade Zero, perpaduan kisah Wuxia klasik dan aksi memukau bertenaga Unreal Engine 5. Bermainlah sebagai Soul, pendekar yang hanya memiliki enam puluh enam hari tersisa untuk hidup. Hadapi para pembunuh, ungkap konspirasi penghancur dunia, dan pertahankan prinsipmu dengan nyawa.', '/uploads/games/8ad8b854-cb02-4eff-8d27-77167c3fabfe.jpg', 85000, 0, 3),
  ('The Blood of Dawnwalker', 'Action, Adventure, RPG', 'The Blood of Dawnwalker adalah RPG aksi fantasi gelap dunia terbuka berlatar Eropa abad ke-14. Bermainlah sebagai Coen, manusia di siang hari dan vampir di malam hari, yang berjuang menyelamatkan keluarganya dalam kisah yang ditentukan oleh tindakan serta rahasia yang kamu ungkap.', '/uploads/games/8a79638a-648b-4b79-a532-26b2fec7d14b.jpg', 80000, 0, 3),
  ('007 First Light', 'Action, Adventure', 'Raih nomor itu. 007 First Light adalah game aksi-petualangan spionase menegangkan dari IO Interactive. Ikuti James Bond sebagai rekrutan muda yang cerdas dan terkadang nekat dalam program pelatihan MI6, serta temukan kisah asal-usul mata-mata paling terkenal di dunia.', '/uploads/games/8c22e3b5-9d94-4491-a4ab-09cc7d9deef1.jpg', 85000, 0, 3),
  ('Pragmata', 'Action, Adventure', 'Pragmata adalah game aksi-petualangan fiksi ilmiah unik dari Capcom. Ikuti Hugh, anggota tim investigasi yang bernasib malang, bersama Diana, seorang android muda, saat mereka menjelajahi fasilitas Bulan yang dikuasai AI liar untuk mencari jalan pulang ke Bumi.', '/uploads/games/cb74988d-6b71-40ef-9c23-41a0cf342496.jpg', 75000, 0, 3),
  ('Ghost of Yōtei', 'Action, Adventure', 'Kisah seorang tentara bayaran penyendiri bernama Atsu yang dibayangi masa lalu. Haus akan balas dendam, ia menjelajahi lanskap indah nan keras di Jepang utara untuk memburu enam penjahat yang membantai keluarganya 16 tahun lalu. Dalam perjalanannya melintasi Ezo, ia justru menemukan sekutu tak terduga dan ikatan yang jauh melampaui sekadar dendam.', '/uploads/games/16a73f55-2bf0-4a13-9e26-62b0cc5c4ce6.png', 80000, 0, 2),
  ('Death Stranding 2: On the Beach', 'Action, Adventure', 'Sam—bersama para rekannya—memulai perjalanan baru untuk menyelamatkan umat manusia dari kepunahan. Bergabunglah dengan mereka melintasi dunia yang dipenuhi musuh gaib, berbagai rintangan, serta satu pertanyaan menghantui: haruskah kita terhubung?', '/uploads/games/b1cde4ce-89f4-4c51-b19e-ab1127c24eeb.jpg', 75000, 0, 2),
  ('DOOM: The Dark Ages', 'Action', 'DOOM: The Dark Ages adalah prekuel dari DOOM (2016) & DOOM Eternal yang banyak dipuji para kritikus dan menyajikan sinematik epik tentang awal mula amarah DOOM Slayer. Pemain memainkan DOOM Slayer melawan Hell di dunia zaman pertengahan yang benar-benar baru, gelap, dan menegangkan.', '/uploads/games/9be201f7-fb3f-47cf-bcd3-f1f3ac683309.jpg', 65000, 30, 4),
  ('Monster Hunter Wilds', 'Action, Adventure, RPG', 'Kekuatan alam yang liar dan tak terkendali mengamuk tanpa henti, membuat lingkungan berubah drastis dari waktu ke waktu. Inilah kisah tentang monster dan manusia serta perjuangan mereka untuk hidup berdampingan dalam dunia penuh dualitas.', '/uploads/games/8c74db82-1624-45c8-9c95-0172c7783b26.jpg', 70000, 0, 4),
  ('Clair Obscur: Expedition 33', 'Action, RPG', 'Pimpin para anggota Expedition 33 dalam misi menghancurkan sang Paintress agar ia tak pernah lagi melukis kematian. Jelajahi dunia menakjubkan yang terinspirasi Prancis era Belle Époque dan hadapi musuh unik dalam RPG berbasis giliran dengan mekanisme waktu nyata.', '/uploads/games/6a540d05-f007-4195-8aa9-64704ceee415.jpg', 75000, 0, 3),
  ('Kingdom Come: Deliverance II', 'Action, Adventure, RPG', 'RPG aksi penuh cerita dengan dunia terbuka luas berlatar Eropa abad pertengahan abad ke-15. Rasakan petualangan abad pertengahan sejati lewat sudut pandang Henry muda dalam perjalanan epik yang sarat pilihan dan konsekuensi.', '/uploads/games/1b65e618-c145-4161-9aa9-a2736ed0d692.jpg', 70000, 0, 3),
  ('Assassin''s Creed Shadows', 'Action, Adventure, RPG', 'Rasakan kisah aksi-petualangan epik berlatar Jepang feodal. Jadilah pembunuh shinobi mematikan sekaligus samurai legendaris saat menjelajahi dunia terbuka yang indah di tengah era kekacauan.', '/uploads/games/f8c0b6ce-3953-4f4e-8ab0-7e069bbbc33c.jpg', 75000, 0, 3),
  ('ELDEN RING NIGHTREIGN', 'Action, RPG', 'ELDEN RING NIGHTREIGN adalah petualangan mandiri di semesta ELDEN RING yang dirancang untuk menghadirkan pengalaman bermain baru dengan merombak desain inti permainannya.', '/uploads/games/4eeb9995-aaa3-4dde-ae25-c150b9fb9be6.jpg', 80000, 0, 3),
  ('Borderlands 4', 'Action, Adventure, RPG', 'Borderlands 4 adalah looter shooter penuh kekacauan dengan miliaran pilihan senjata, musuh mematikan, dan aksi co-op intens. Bebaskan dirimu dari planet tersembunyi yang berbahaya sebagai salah satu dari empat Vault Hunter baru.', '/uploads/games/1115bb6c-e3aa-4633-b865-b2cdebbd36ac.jpg', 70000, 0, 4);
