
require('dotenv').config();

const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const multer = require('multer');
const express = require('express');
const mysql = require('mysql2/promise');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');

const { JWT_SECRET } = process.env;
if (!JWT_SECRET) {
  throw new Error('JWT_SECRET wajib diisi di file .env atau environment variables.');
}

function buildDbConfig() {
  const dbUrl = process.env.MYSQL_URL || process.env.DATABASE_URL;
  const ssl = process.env.DB_SSL === 'true'
    ? { rejectUnauthorized: process.env.DB_SSL_REJECT_UNAUTHORIZED !== 'false' }
    : undefined;

  if (dbUrl) {
    const parsed = new URL(dbUrl);
    return {
      host: parsed.hostname,
      port: Number(parsed.port) || 3306,
      user: decodeURIComponent(parsed.username),
      password: decodeURIComponent(parsed.password),
      database: parsed.pathname.replace(/^\//, ''),
      connectionLimit: 10,
      ...(ssl ? { ssl } : {}),
    };
  }

  return {
    host: process.env.DB_HOST || process.env.MYSQLHOST || 'localhost',
    port: Number(process.env.DB_PORT || process.env.MYSQLPORT) || 3306,
    user: process.env.DB_USER || process.env.MYSQLUSER || 'root',
    password: process.env.DB_PASSWORD ?? process.env.MYSQLPASSWORD ?? '',
    database: process.env.DB_NAME || process.env.MYSQLDATABASE || 'zexaplay',
    connectionLimit: 10,
    ...(ssl ? { ssl } : {}),
  };
}

const pool = mysql.createPool(buildDbConfig());

const app = express();
// ---------- KONFIGURASI UPLOAD COVER GAME ----------

const uploadDir = path.join(__dirname, 'public', 'uploads', 'games');

if (!fs.existsSync(uploadDir)) {
    fs.mkdirSync(uploadDir, { recursive: true });
}

const fail = (status, message) =>
  Object.assign(new Error(message), { status });

const deleteCoverFile = (coverUrl) => {
    if (!coverUrl) return;
    const filename = path.basename(String(coverUrl));
    if (!filename || filename === '.' || filename === '..') return;
    const filePath = path.join(uploadDir, filename);
    if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
    }
};

const storage = multer.diskStorage({
    destination: (req, file, cb) => {
        cb(null, uploadDir);
    },

    filename: (req, file, cb) => {
        const extensions = {
            'image/jpeg': '.jpg',
            'image/png': '.png',
            'image/webp': '.webp'
        };

        const extension = extensions[file.mimetype];

        if (!extension) {
            return cb(fail(400, 'Format gambar tidak didukung.'));
        }

        cb(null, `${crypto.randomUUID()}${extension}`);
    }
});

const upload = multer({
    storage,

    limits: {
        fileSize: 5 * 1024 * 1024
    },

    fileFilter: (req, file, cb) => {
        const allowedTypes = [
            'image/jpeg',
            'image/png',
            'image/webp'
        ];

        if (!allowedTypes.includes(file.mimetype)) {
            return cb(fail(400, 'Format gambar harus JPG, PNG, atau WEBP.'));
        }

        cb(null, true);
    }
});

app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

app.get('/api/health', async (req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ status: 'ok' });
  } catch (err) {
    res.status(503).json({ status: 'error', message: 'Database unavailable.' });
  }
});

const PAYMENT_METHODS = ['qris', 'ewallet', 'transfer'];

const closeExpiredRentals = async (db = pool) => {

    // NOTIFIKASI 10 MENIT SEBELUM SEWA BERAKHIR
    await db.query(`
        INSERT IGNORE INTO notifications
            (user_id, rental_id, title, message, type)
        SELECT
            r.user_id,
            r.id,
            'Peringatan Penyewaan',
            CONCAT(
                'Masa penyewaan game ',
                g.title,
                ' akan berakhir dalam 10 menit.'
            ),
            'warning_10'
        FROM rentals r
        JOIN games g ON g.id = r.game_id
        WHERE r.status = 'active'
          AND r.end_time > NOW() + INTERVAL 5 MINUTE
          AND r.end_time <= NOW() + INTERVAL 10 MINUTE
          AND NOT EXISTS (
              SELECT 1
              FROM notifications n
              WHERE n.rental_id = r.id
                AND n.type = 'warning_10'
          )
    `);

    // NOTIFIKASI 5 MENIT SEBELUM SEWA BERAKHIR
    await db.query(`
        INSERT IGNORE INTO notifications
            (user_id, rental_id, title, message, type)
        SELECT
            r.user_id,
            r.id,
            'Peringatan Terakhir',
            CONCAT(
                'Masa penyewaan game ',
                g.title,
                ' akan berakhir dalam 5 menit. Segera selesaikan permainan.'
            ),
            'warning_5'
        FROM rentals r
        JOIN games g ON g.id = r.game_id
        WHERE r.status = 'active'
          AND r.end_time > NOW()
          AND r.end_time <= NOW() + INTERVAL 5 MINUTE
          AND NOT EXISTS (
              SELECT 1
              FROM notifications n
              WHERE n.rental_id = r.id
                AND n.type = 'warning_5'
          )
    `);

    // NOTIFIKASI PENYEWAAN SELESAI
    await db.query(`
        INSERT IGNORE INTO notifications
            (user_id, rental_id, title, message, type)
        SELECT
            r.user_id,
            r.id,
            'Masa Penyewaan Berakhir',
            CONCAT('Masa penyewaan game ', g.title, ' telah berakhir.'),
            'finished'
        FROM rentals r
        JOIN games g ON g.id = r.game_id
        WHERE r.status = 'active'
          AND r.end_time <= NOW()
          AND NOT EXISTS (
              SELECT 1
              FROM notifications n
              WHERE n.rental_id = r.id
                AND n.type = 'finished'
          )
    `);

    // UPDATE STATUS PENYEWAAN
    await db.query(`
        UPDATE rentals
        SET status = 'finished'
        WHERE status = 'active'
          AND end_time <= NOW()
    `);
};

const issueSession = (user) => ({
  token: jwt.sign(
    { id: user.id, name: user.name, role: user.role },
    JWT_SECRET,
    { expiresIn: '1d' }
  ),
  user: {
    id: user.id,
    name: user.name,
    email: user.email || null,
    role: user.role,
    created_at: user.created_at || null
  },
});

function requireAuth(...roles) {
  return (req, res, next) => {
    try {
      req.user = jwt.verify(
        (req.headers.authorization || '').replace('Bearer ', ''),
        JWT_SECRET
      );
    } catch {
      return next(fail(401, 'Silakan login terlebih dahulu.'));
    }

    if (roles.length && !roles.includes(req.user.role)) {
      return next(fail(403, 'Akses ditolak.'));
    }

    next();
  };
}


// ==================================================
// AUTENTIKASI
// ==================================================

app.post('/api/auth/register', async (req, res) => {
  const name = String(req.body.name || '').trim();
  const email = String(req.body.email || '').trim().toLowerCase();
  const password = String(req.body.password || '');

  if (!name || !email || password.length < 6) {
    throw fail(400, 'Nama, email, dan password (minimal 6 karakter) wajib diisi.');
  }

  try {
    const hash = await bcrypt.hash(password, 10);

    const [result] = await pool.query(
      'INSERT INTO users (name, email, password_hash) VALUES (?, ?, ?)',
      [name, email, hash]
    );

    res.status(201).json(
      issueSession({
        id: result.insertId,
        name,
        email,
        role: 'customer',
        created_at: new Date().toISOString()
      })
    );
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') {
      throw fail(409, 'Email sudah terdaftar.');
    }

    throw err;
  }
});


app.post('/api/auth/login', async (req, res) => {
  const email = String(req.body.email || '').trim().toLowerCase();

  const [[user]] = await pool.query(
    'SELECT * FROM users WHERE email = ?',
    [email]
  );

  if (!user || !(await bcrypt.compare(
    String(req.body.password || ''),
    user.password_hash
  ))) {
    throw fail(401, 'Email atau password salah.');
  }

  res.json(issueSession(user));
});


// ==================================================
// AKUN PRIBADI
// ==================================================

app.get('/api/account/me', requireAuth(), async (req, res) => {
  await closeExpiredRentals();

  const [[user]] = await pool.query(
    `SELECT
       id,
       name,
       email,
       role,
       DATE_FORMAT(created_at, '%Y-%m-%d %H:%i:%s') AS created_at
     FROM users
     WHERE id = ?`,
    [req.user.id]
  );

  if (!user) {
    throw fail(404, 'Akun tidak ditemukan.');
  }

  const [[rentalStats]] = await pool.query(
    `SELECT
       COUNT(*) AS total_rentals,
       SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) AS active_rentals,
       SUM(CASE WHEN status = 'finished' THEN 1 ELSE 0 END) AS finished_rentals,
       SUM(CASE WHEN status = 'cancelled' THEN 1 ELSE 0 END) AS cancelled_rentals,
       COALESCE(SUM(
         CASE
           WHEN status <> 'cancelled'
           THEN TIMESTAMPDIFF(HOUR, start_time, end_time)
           ELSE 0
         END
       ), 0) AS total_hours
     FROM rentals
     WHERE user_id = ?`,
    [req.user.id]
  );

  const [[paymentStats]] = await pool.query(
    `SELECT
       COUNT(*) AS payment_count,
       COALESCE(SUM(CASE WHEN p.status = 'paid' THEN p.amount ELSE 0 END), 0) AS total_spent,
       COALESCE(SUM(CASE WHEN p.status = 'refunded' THEN p.amount ELSE 0 END), 0) AS total_refunded
     FROM payments p
     JOIN rentals r ON r.id = p.rental_id
     WHERE r.user_id = ?`,
    [req.user.id]
  );

  const [[favMethod]] = await pool.query(
    `SELECT p.method, COUNT(*) AS used_count
     FROM payments p
     JOIN rentals r ON r.id = p.rental_id
     WHERE r.user_id = ?
     GROUP BY p.method
     ORDER BY used_count DESC, p.method ASC
     LIMIT 1`,
    [req.user.id]
  );

  const [[notifStats]] = await pool.query(
    `SELECT COUNT(*) AS unread_count
     FROM notifications
     WHERE user_id = ? AND is_read = 0`,
    [req.user.id]
  );

  res.json({
    user,
    stats: {
      totalRentals: Number(rentalStats.total_rentals || 0),
      activeRentals: Number(rentalStats.active_rentals || 0),
      finishedRentals: Number(rentalStats.finished_rentals || 0),
      cancelledRentals: Number(rentalStats.cancelled_rentals || 0),
      totalHours: Number(rentalStats.total_hours || 0),
      paymentCount: Number(paymentStats.payment_count || 0),
      totalSpent: Number(paymentStats.total_spent || 0),
      totalRefunded: Number(paymentStats.total_refunded || 0),
      favoriteMethod: favMethod ? favMethod.method : null,
      unreadNotifications: Number(notifStats.unread_count || 0)
    }
  });
});

app.patch('/api/account/profile', requireAuth(), async (req, res) => {
  const name = String(req.body.name || '').trim();
  const email = String(req.body.email || '').trim().toLowerCase();

  if (!name || name.length > 100) {
    throw fail(400, 'Nama lengkap wajib diisi (maksimal 100 karakter).');
  }

  if (!email || email.length > 150 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw fail(400, 'Format email tidak valid.');
  }

  try {
    const [result] = await pool.query(
      'UPDATE users SET name = ?, email = ? WHERE id = ?',
      [name, email, req.user.id]
    );

    if (result.affectedRows === 0) {
      throw fail(404, 'Akun tidak ditemukan.');
    }

    const [[updatedUser]] = await pool.query(
      `SELECT
         id,
         name,
         email,
         role,
         DATE_FORMAT(created_at, '%Y-%m-%d %H:%i:%s') AS created_at
       FROM users
       WHERE id = ?`,
      [req.user.id]
    );

    res.json({
      message: 'Profil berhasil diperbarui.',
      ...issueSession(updatedUser)
    });
  } catch (err) {
    if (err.code === 'ER_DUP_ENTRY') {
      throw fail(409, 'Email sudah digunakan oleh akun lain.');
    }

    throw err;
  }
});

app.patch('/api/account/password', requireAuth(), async (req, res) => {
  const currentPassword = String(req.body.current_password || '');
  const newPassword = String(req.body.new_password || '');
  const confirmPassword = req.body.confirm_password !== undefined
    ? String(req.body.confirm_password)
    : newPassword;

  if (!currentPassword || !newPassword) {
    throw fail(400, 'Password saat ini dan password baru wajib diisi.');
  }

  if (newPassword.length < 6) {
    throw fail(400, 'Password baru minimal 6 karakter.');
  }

  if (newPassword !== confirmPassword) {
    throw fail(400, 'Konfirmasi password baru tidak cocok.');
  }

  if (currentPassword === newPassword) {
    throw fail(400, 'Password baru harus berbeda dari password saat ini.');
  }

  const [[user]] = await pool.query(
    'SELECT id, password_hash FROM users WHERE id = ?',
    [req.user.id]
  );

  if (!user) {
    throw fail(404, 'Akun tidak ditemukan.');
  }

  const valid = await bcrypt.compare(currentPassword, user.password_hash);
  if (!valid) {
    throw fail(400, 'Password saat ini salah.');
  }

  const hash = await bcrypt.hash(newPassword, 10);
  await pool.query(
    'UPDATE users SET password_hash = ? WHERE id = ?',
    [hash, req.user.id]
  );

  res.json({
    message: 'Password berhasil diperbarui.'
  });
});

app.get('/api/account/payments', requireAuth(), async (req, res) => {
  await closeExpiredRentals();

  const [rows] = await pool.query(
    `SELECT
       p.id,
       p.rental_id,
       g.title AS game_title,
       g.cover_image,
       p.method,
       p.amount,
       p.status,
       DATE_FORMAT(p.paid_at, '%Y-%m-%d %H:%i:%s') AS paid_at,
       r.status AS rental_status
     FROM payments p
     JOIN rentals r ON r.id = p.rental_id
     JOIN games g ON g.id = r.game_id
     WHERE r.user_id = ?
     ORDER BY p.paid_at DESC, p.id DESC`,
    [req.user.id]
  );

  res.json(rows);
});


// ==================================================
// ADMIN DASHBOARD
// ==================================================

app.get('/api/admin/stats', requireAuth('admin'), async (req, res) => {
  const [[games]] = await pool.query(
    'SELECT COUNT(*) AS total FROM games'
  );

  const [[users]] = await pool.query(
    "SELECT COUNT(*) AS total FROM users WHERE role = 'customer'"
  );

  const [[rentals]] = await pool.query(
    'SELECT COUNT(*) AS total FROM rentals'
  );

  const [[revenue]] = await pool.query(
    "SELECT COALESCE(SUM(amount), 0) AS total FROM payments WHERE status <> 'refunded'"
  );

  res.json({
    totalGames: games.total,
    totalUsers: users.total,
    totalRentals: rentals.total,
    totalRevenue: revenue.total
  });
});


// ==================================================
// DATA GRAFIK DASHBOARD
// ==================================================

app.get('/api/admin/charts', requireAuth('admin'), async (req, res) => {
  try {
    await closeExpiredRentals();

    const [rentals] = await pool.query(`
      SELECT status, COUNT(*) AS total
      FROM rentals
      GROUP BY status
    `);

    const [payments] = await pool.query(`
      SELECT status, COUNT(*) AS total
      FROM payments
      GROUP BY status
    `);

    const rentalData = {
      active: 0,
      finished: 0,
      cancelled: 0
    };

    rentals.forEach(item => {
      rentalData[item.status] = Number(item.total);
    });

    const paymentData = {
      paid: 0,
      refunded: 0
    };

    payments.forEach(item => {
      paymentData[item.status] = Number(item.total);
    });

    res.json({
      rentals: rentalData,
      payments: paymentData
    });

  } catch (error) {
    console.error('Gagal mengambil data grafik:', error);

    res.status(500).json({
      message: 'Gagal mengambil data grafik.'
    });
  }
});


// ==================================================
// GRAFIK PENDAPATAN BULANAN
// ==================================================

app.get('/api/admin/monthly-revenue', requireAuth('admin'), async (req, res) => {
  try {
    const year = new Date().getFullYear();

    const [rows] = await pool.query(`
      SELECT
        MONTH(p.paid_at) AS month,
        SUM(p.amount) AS total
      FROM payments p
      WHERE p.status = 'paid'
        AND p.paid_at IS NOT NULL
        AND YEAR(p.paid_at) = ?
      GROUP BY MONTH(p.paid_at)
      ORDER BY month
    `, [year]);

    const monthlyRevenue = Array(12).fill(0);

    rows.forEach(row => {
      monthlyRevenue[Number(row.month) - 1] = Number(row.total);
    });

    res.json({
      year,
      monthlyRevenue
    });

  } catch (error) {
    console.error('Gagal mengambil pendapatan bulanan:', error);

    res.status(500).json({
      message: 'Gagal mengambil data pendapatan bulanan.'
    });
  }
});


// ==================================================
// GAME TERPOPULER
// ==================================================

app.get('/api/admin/popular-games', requireAuth('admin'), async (req, res) => {
  try {
    const [games] = await pool.query(`
      SELECT
        g.id,
        g.title,
        COUNT(r.id) AS total_rentals
      FROM games g
      LEFT JOIN rentals r
        ON r.game_id = g.id
        AND r.status <> 'cancelled'
      GROUP BY g.id, g.title
      ORDER BY total_rentals DESC, g.title ASC
      LIMIT 5
    `);

    res.json(games);

  } catch (error) {
    console.error('Gagal mengambil game terpopuler:', error);

    res.status(500).json({
      message: 'Gagal mengambil data game terpopuler.'
    });
  }
});



 // ==================================================
 // AKTIVITAS PENYEWAAN TERBARU
 // ==================================================

app.get('/api/admin/recent-rentals', requireAuth('admin'), async (req, res) => {
    try {
        await closeExpiredRentals();

        const [rentals] = await pool.query(`
            SELECT
                r.id,
                u.name AS user_name,
                g.title AS game_title,
                r.start_time,
                r.total_price,
                r.status
            FROM rentals r
            JOIN users u ON r.user_id = u.id
            JOIN games g ON r.game_id = g.id
            ORDER BY r.created_at DESC
            LIMIT 5
        `);

        res.json(rentals);

    } catch (error) {
        console.error('Gagal mengambil aktivitas terbaru:', error);

        res.status(500).json({
            message: 'Gagal mengambil aktivitas terbaru.'
        });
    }
});



// ==========================================
// ADMIN NOTIFICATIONS
// ==========================================

// 1. AMBIL NOTIFIKASI BESERTA STATUS BACA
app.get('/api/admin/notifications', requireAuth('admin'), async (req, res) => {
    try {
        const adminId = req.user.id;

        const [rows] = await pool.query(`
            SELECT
                r.id AS id,
                u.name AS user_name,
                g.title AS game_title,
                r.status,
                r.created_at,
                CASE
                    WHEN nr.rental_id IS NOT NULL THEN 1
                    ELSE 0
                END AS is_read
            FROM rentals r
            JOIN users u ON r.user_id = u.id
            JOIN games g ON r.game_id = g.id
            LEFT JOIN admin_notification_reads nr
                ON nr.rental_id = r.id
                AND nr.admin_id = ?
            ORDER BY r.created_at DESC
            LIMIT 10
        `, [adminId]);

        const notifications = rows.map(row => ({
            id: row.id,
            userName: row.user_name,
            gameTitle: row.game_title,
            status: row.status,
            createdAt: row.created_at,
            isRead: Boolean(row.is_read)
        }));

        res.json(notifications);

    } catch (error) {
        console.error('Gagal memuat notifikasi:', error);
        res.status(500).json({
            message: 'Gagal mengambil notifikasi.'
        });
    }
});


// 2. TANDAI SATU NOTIFIKASI SUDAH DIBACA
app.post('/api/admin/notifications/:rentalId/read', requireAuth('admin'), async (req, res) => {
    try {
        const adminId = req.user.id;
        const rentalId = Number(req.params.rentalId);

        if (!Number.isInteger(rentalId) || rentalId <= 0) {
            return res.status(400).json({
                message: 'ID penyewaan tidak valid.'
            });
        }

        const [result] = await pool.query(`
            INSERT IGNORE INTO admin_notification_reads
                (admin_id, rental_id)
            SELECT ?, id
            FROM rentals
            WHERE id = ?
        `, [adminId, rentalId]);

        if (result.affectedRows === 0) {
            const [existing] = await pool.query(`
                SELECT rental_id
                FROM admin_notification_reads
                WHERE admin_id = ? AND rental_id = ?
            `, [adminId, rentalId]);

            if (existing.length === 0) {
                return res.status(404).json({
                    message: 'Data penyewaan tidak ditemukan.'
                });
            }
        }

        res.json({
            message: 'Notifikasi berhasil ditandai sudah dibaca.'
        });

    } catch (error) {
        console.error('Gagal menandai notifikasi:', error);
        res.status(500).json({
            message: 'Gagal menandai notifikasi.'
        });
    }
});


// 3. TANDAI SEMUA 10 NOTIFIKASI TERBARU SUDAH DIBACA
app.post('/api/admin/notifications/read-all', requireAuth('admin'), async (req, res) => {
    try {
        const adminId = req.user.id;

        await pool.query(`
            INSERT IGNORE INTO admin_notification_reads
                (admin_id, rental_id)
            SELECT ?, r.id
            FROM rentals r
            ORDER BY r.created_at DESC
            LIMIT 10
        `, [adminId]);

        res.json({
            message: 'Semua notifikasi berhasil ditandai sudah dibaca.'
        });

    } catch (error) {
        console.error('Gagal menandai semua notifikasi:', error);
        res.status(500).json({
            message: 'Gagal menandai semua notifikasi.'
        });
    }
});



// ==================================================
// ADMIN KELOLA PENGGUNA
// ==================================================

app.get('/api/admin/users', requireAuth('admin'), async (req, res) => {
  const [users] = await pool.query(`
    SELECT id, name, email, role, created_at
    FROM users
    ORDER BY created_at DESC
  `);

  res.json(users);
});


// ==================================================
// ADMIN KELOLA PENYEWAAN
// ==================================================

app.get('/api/admin/rentals', requireAuth('admin'), async (req, res) => {
  await closeExpiredRentals();

  const [rentals] = await pool.query(`
    SELECT
      r.id,
      u.name AS user_name,
      u.email AS user_email,
      g.title AS game_title,
      r.start_time,
      r.end_time,
      r.total_price,
      r.status
    FROM rentals r
    JOIN users u ON r.user_id = u.id
    JOIN games g ON r.game_id = g.id
    ORDER BY r.created_at DESC
  `);

  res.json(rentals);
});


// ==================================================
// ADMIN KELOLA PEMBAYARAN
// ==================================================

app.get('/api/admin/payments', requireAuth('admin'), async (req, res) => {
  const [payments] = await pool.query(`
    SELECT
      p.id,
      p.rental_id,
      u.name AS user_name,
      g.title AS game_title,
      p.method,
      p.amount,
      p.status,
      p.paid_at
    FROM payments p
    JOIN rentals r ON p.rental_id = r.id
    JOIN users u ON r.user_id = u.id
    JOIN games g ON r.game_id = g.id
    ORDER BY p.paid_at DESC
  `);

  res.json(payments);
});

// ==========================================
// ADMIN PAYMENT NOTIFICATIONS
// ==========================================

// 1. AMBIL NOTIFIKASI PEMBAYARAN
app.get('/api/admin/payment-notifications', requireAuth('admin'), async (req, res) => {
    try {
        const adminId = req.user.id;

        const [rows] = await pool.query(`
            SELECT
                p.id,
                p.rental_id,
                u.name AS user_name,
                g.title AS game_title,
                p.method,
                p.amount,
                p.status,
                p.paid_at,
                CASE
                    WHEN nr.payment_id IS NOT NULL THEN 1
                    ELSE 0
                END AS is_read
            FROM payments p
            JOIN rentals r ON p.rental_id = r.id
            JOIN users u ON r.user_id = u.id
            JOIN games g ON r.game_id = g.id
            LEFT JOIN payment_notification_reads nr
                ON nr.payment_id = p.id
                AND nr.admin_id = ?
            ORDER BY p.paid_at DESC, p.id DESC
            LIMIT 10
        `, [adminId]);

        res.json(rows.map(row => ({
            id: row.id,
            rentalId: row.rental_id,
            userName: row.user_name,
            gameTitle: row.game_title,
            method: row.method,
            amount: Number(row.amount),
            status: row.status,
            paidAt: row.paid_at,
            isRead: Boolean(row.is_read)
        })));

    } catch (error) {
        console.error('Gagal mengambil notifikasi pembayaran:', error);

        res.status(500).json({
            message: 'Gagal mengambil notifikasi pembayaran.'
        });
    }
});


// 2. TANDAI SATU NOTIFIKASI PEMBAYARAN SUDAH DIBACA
app.post('/api/admin/payment-notifications/:paymentId/read', requireAuth('admin'), async (req, res) => {
    try {
        const adminId = req.user.id;
        const paymentId = Number(req.params.paymentId);

        if (!Number.isInteger(paymentId) || paymentId <= 0) {
            return res.status(400).json({
                message: 'ID pembayaran tidak valid.'
            });
        }

        const [result] = await pool.query(`
            INSERT IGNORE INTO payment_notification_reads
                (admin_id, payment_id)
            SELECT ?, id
            FROM payments
            WHERE id = ?
        `, [adminId, paymentId]);

        if (result.affectedRows === 0) {
            const [existing] = await pool.query(`
                SELECT payment_id
                FROM payment_notification_reads
                WHERE admin_id = ? AND payment_id = ?
            `, [adminId, paymentId]);

            if (existing.length === 0) {
                return res.status(404).json({
                    message: 'Pembayaran tidak ditemukan.'
                });
            }
        }

        res.json({
            message: 'Notifikasi pembayaran berhasil dibaca.'
        });

    } catch (error) {
        console.error('Gagal membaca notifikasi pembayaran:', error);

        res.status(500).json({
            message: 'Gagal menandai notifikasi pembayaran.'
        });
    }
});


// 3. TANDAI SEMUA NOTIFIKASI PEMBAYARAN SUDAH DIBACA
app.post('/api/admin/payment-notifications/read-all', requireAuth('admin'), async (req, res) => {
    try {
        const adminId = req.user.id;

        await pool.query(`
            INSERT IGNORE INTO payment_notification_reads
                (admin_id, payment_id)
            SELECT ?, p.id
            FROM payments p
            ORDER BY p.paid_at DESC, p.id DESC
            LIMIT 10
        `, [adminId]);

        res.json({
            message: 'Semua notifikasi pembayaran berhasil dibaca.'
        });

    } catch (error) {
        console.error('Gagal membaca semua notifikasi pembayaran:', error);

        res.status(500).json({
            message: 'Gagal menandai semua notifikasi pembayaran.'
        });
    }
});



// ==================================================
// GAME
// ==================================================

// GET SEMUA GAME

app.get('/api/games', async (req, res) => {
  await closeExpiredRentals();

  const [games] = await pool.query(`
    SELECT
        g.id,
        g.title,
        g.genre,
        g.description,
        g.cover_image,
        g.price_per_hour,
        g.discount_percent,
        ROUND(g.price_per_hour * (100 - g.discount_percent) / 100) AS discounted_price,
        g.stream_slots,
        g.stream_slots - COUNT(r.id) AS slots_free
    FROM games g
    LEFT JOIN rentals r
        ON r.game_id = g.id
        AND r.status = 'active'
    GROUP BY g.id
    ORDER BY g.title
`);

  res.json(games);
});


// TAMBAH GAME
app.post('/api/games', requireAuth('admin'), upload.single('cover'), async (req, res) => {
    const title = String(req.body.title || '').trim();
    const genre = String(req.body.genre || '').trim();
    const price = Number(req.body.price_per_hour);
    const discountPercent = req.body.discount_percent === undefined || req.body.discount_percent === ''
        ? 0
        : Number(req.body.discount_percent);
    const slots = Number(req.body.stream_slots || 1);
    const description = String(req.body.description || '').trim();

    if (
        !title ||
        !genre ||
        !(price > 0) ||
        !Number.isInteger(discountPercent) ||
        discountPercent < 0 ||
        discountPercent > 90 ||
        !Number.isInteger(slots) ||
        slots < 1
    ) {
        if (req.file) fs.unlinkSync(req.file.path);

        throw fail(400, 'Judul, genre, harga, diskon (0–90%), dan jumlah slot wajib diisi dengan benar.');
    }

    const coverImage = req.file
        ? `/uploads/games/${req.file.filename}`
        : null;

    try {
        const [result] = await pool.query(
            `INSERT INTO games
                (title, genre, description, cover_image, price_per_hour, discount_percent, stream_slots)
             VALUES (?, ?, ?, ?, ?, ?, ?)`,
            [title, genre, description, coverImage, price, discountPercent, slots]
        );

        res.status(201).json({
            message: 'Game berhasil ditambahkan.',
            id: result.insertId
        });
    } catch (error) {
        if (req.file && fs.existsSync(req.file.path)) {
            fs.unlinkSync(req.file.path);
        }

        throw error;
    }
});

// UPDATE GAME
app.put('/api/games/:id', requireAuth('admin'), upload.single('cover'), async (req, res) => {
    const id = Number(req.params.id);
    const title = String(req.body.title || '').trim();
    const genre = String(req.body.genre || '').trim();
    const price = Number(req.body.price_per_hour);
    const discountPercent = req.body.discount_percent === undefined || req.body.discount_percent === ''
        ? 0
        : Number(req.body.discount_percent);
    const slots = Number(req.body.stream_slots);
    const description = String(req.body.description || '').trim();

    if (
        !Number.isInteger(id) ||
        id < 1 ||
        !title ||
        !genre ||
        !(price > 0) ||
        !Number.isInteger(discountPercent) ||
        discountPercent < 0 ||
        discountPercent > 90 ||
        !Number.isInteger(slots) ||
        slots < 1
    ) {
        if (req.file) fs.unlinkSync(req.file.path);

        throw fail(400, 'Data game tidak valid (diskon harus 0–90%).');
    }

    const [games] = await pool.query(
        'SELECT cover_image FROM games WHERE id = ?',
        [id]
    );

    if (games.length === 0) {
        if (req.file) fs.unlinkSync(req.file.path);

        return res.status(404).json({
            message: 'Game tidak ditemukan.'
        });
    }

    const oldCover = games[0].cover_image;

    const newCover = req.file
        ? `/uploads/games/${req.file.filename}`
        : oldCover;

    try {
        await pool.query(
            `UPDATE games
             SET title = ?,
                 genre = ?,
                 description = ?,
                 cover_image = ?,
                 price_per_hour = ?,
                 discount_percent = ?,
                 stream_slots = ?
             WHERE id = ?`,
            [title, genre, description, newCover, price, discountPercent, slots, id]
        );

        // Hapus cover lama jika diganti dengan gambar baru
        if (req.file && oldCover) {
            deleteCoverFile(oldCover);
        }

        res.json({
            message: 'Game berhasil diperbarui.'
        });
    } catch (error) {
        if (req.file && fs.existsSync(req.file.path)) {
            fs.unlinkSync(req.file.path);
        }

        throw error;
    }
});


// HAPUS GAME

app.delete('/api/games/:id', requireAuth('admin'), async (req, res) => {
  try {
    const id = Number(req.params.id);

    if (!Number.isInteger(id) || id < 1) {
      return res.status(400).json({
        message: 'ID game tidak valid.'
      });
    }

    const [existingGames] = await pool.query(
      'SELECT cover_image FROM games WHERE id = ?',
      [id]
    );

    if (existingGames.length === 0) {
      return res.status(404).json({
        message: 'Game tidak ditemukan.'
      });
    }

    const [rentals] = await pool.query(
      'SELECT id FROM rentals WHERE game_id = ? LIMIT 1',
      [id]
    );

    if (rentals.length > 0) {
      return res.status(400).json({
        message: 'Game tidak bisa dihapus karena memiliki riwayat penyewaan.'
      });
    }

    const [result] = await pool.query(
      'DELETE FROM games WHERE id = ?',
      [id]
    );

    if (result.affectedRows === 0) {
      return res.status(404).json({
        message: 'Game tidak ditemukan.'
      });
    }

    deleteCoverFile(existingGames[0].cover_image);

    res.json({
      message: 'Game berhasil dihapus.'
    });

  } catch (error) {
    console.error('Gagal menghapus game:', error);

    res.status(500).json({
      message: 'Terjadi kesalahan saat menghapus game.'
    });
  }
});


// ==================================================
// SEWA
// ==================================================


app.post('/api/rentals', requireAuth(), async (req, res) => {
    const gameId = Number(req.body.game_id);
    const hours = Number(req.body.hours);
    const method = req.body.method;

    if (!Number.isInteger(gameId) || gameId < 1) {
        throw fail(400, 'ID game tidak valid.');
    }

    if (!Number.isInteger(hours) || hours < 1 || hours > 24) {
        throw fail(400, 'Durasi sewa harus 1 sampai 24 jam.');
    }

    if (!PAYMENT_METHODS.includes(method)) {
        throw fail(400, 'Metode pembayaran tidak valid.');
    }

    const conn = await pool.getConnection();

    try {
        await conn.beginTransaction();
        await closeExpiredRentals(conn);

        // AMBIL DATA GAME
        const [[game]] = await conn.query(
            'SELECT * FROM games WHERE id = ? FOR UPDATE',
            [gameId]
        );

        if (!game) {
            throw fail(404, 'Game tidak ditemukan.');
        }

        // CEK SEWA AKTIF
        const [[existing]] = await conn.query(
            `SELECT id FROM rentals
             WHERE user_id = ? AND game_id = ? AND status = 'active'`,
            [req.user.id, gameId]
        );

        if (existing) {
            throw fail(409, 'Anda masih memiliki sewa aktif untuk game ini.');
        }

        // CEK SLOT STREAMING
        const [[{ used }]] = await conn.query(
            `SELECT COUNT(*) AS used
             FROM rentals
             WHERE game_id = ? AND status = 'active'`,
            [gameId]
        );

        if (used >= game.stream_slots) {
            throw fail(409, 'Semua slot streaming untuk game ini sedang terpakai.');
        }

        // HITUNG TOTAL PEMBAYARAN (TERMASUK DISKON)
        const basePrice = Number(game.price_per_hour);
        const discountPercent = Math.max(0, Math.min(90, Number(game.discount_percent) || 0));
        const finalHourlyPrice = Math.round((basePrice * (100 - discountPercent)) / 100);
        const total = finalHourlyPrice * hours;

        // SIMPAN DATA PENYEWAAN
        const [rental] = await conn.query(
            `INSERT INTO rentals
                (user_id, game_id, start_time, end_time, total_price)
             VALUES (?, ?, NOW(), DATE_ADD(NOW(), INTERVAL ? HOUR), ?)`,
            [req.user.id, gameId, hours, total]
        );

        // SIMPAN DATA PEMBAYARAN
        await conn.query(
            `INSERT INTO payments (rental_id, amount, method)
             VALUES (?, ?, ?)`,
            [rental.insertId, total, method]
        );

        // NOTIFIKASI PENYEWAAN
        const discountNote = discountPercent > 0 ? ` (hemat diskon ${discountPercent}%)` : '';
        await conn.query(
            `INSERT IGNORE INTO notifications
                (user_id, rental_id, title, message, type)
             VALUES (?, ?, ?, ?, ?)`,
            [
                req.user.id,
                rental.insertId,
                'Penyewaan Berhasil',
                `Penyewaan game ${game.title} berhasil dibuat selama ${hours} jam${discountNote}.`,
                'rental'
            ]
        );

        // NOTIFIKASI PEMBAYARAN
        await conn.query(
            `INSERT IGNORE INTO notifications
                (user_id, rental_id, title, message, type)
             VALUES (?, ?, ?, ?, ?)`,
            [
                req.user.id,
                rental.insertId,
                'Pembayaran Berhasil',
                `Pembayaran sebesar Rp${total.toLocaleString('id-ID')} menggunakan ${method.toUpperCase()} berhasil dicatat.`,
                'payment'
            ]
        );

        await conn.commit();

        res.status(201).json({
            id: rental.insertId,
            total_price: total
        });

    } catch (err) {
        await conn.rollback();
        throw err;

    } finally {
        conn.release();
    }
});



// RIWAYAT SEWA PENGGUNA


app.get('/api/rentals/mine', requireAuth(), async (req, res) => {
    await closeExpiredRentals();

    const [rows] = await pool.query(
        `SELECT
            r.id,
            g.title,
            g.cover_image,
            r.status,
            r.total_price,
            TIMESTAMPDIFF(HOUR, r.start_time, r.end_time) AS duration,
            DATE_FORMAT(r.start_time, '%Y-%m-%d %H:%i:%s') AS start_time,
            DATE_FORMAT(r.end_time, '%Y-%m-%d %H:%i:%s') AS end_time,
            p.method AS payment_method,
            p.status AS payment_status
         FROM rentals r
         JOIN games g ON g.id = r.game_id
         LEFT JOIN payments p ON p.rental_id = r.id
         WHERE r.user_id = ?
         ORDER BY r.id DESC`,
        [req.user.id]
    );

    res.json(rows);
});


// ===== NOTIFIKASI PENGGUNA =====

// Ambil daftar notifikasi
app.get('/api/notifications', requireAuth(), async (req, res) => {
    // Periksa penyewaan yang hampir berakhir atau sudah berakhir
    await closeExpiredRentals();

    const [rows] = await pool.query(
        `SELECT
            id,
            rental_id,
            title,
            message,
            type,
            is_read,
            DATE_FORMAT(created_at, '%Y-%m-%d %H:%i:%s') AS created_at
         FROM notifications
         WHERE user_id = ?
         ORDER BY id DESC
         LIMIT 50`,
        [req.user.id]
    );

    res.json(rows);
});

// Tandai satu notifikasi sudah dibaca
app.patch('/api/notifications/:id/read', requireAuth(), async (req, res) => {
    const notificationId = Number(req.params.id);

    if (!Number.isInteger(notificationId) || notificationId < 1) {
        return res.status(400).json({
            error: 'ID notifikasi tidak valid.'
        });
    }

    const [result] = await pool.query(
        `UPDATE notifications
         SET is_read = 1
         WHERE id = ? AND user_id = ?`,
        [notificationId, req.user.id]
    );

    if (result.affectedRows === 0) {
        return res.status(404).json({
            error: 'Notifikasi tidak ditemukan.'
        });
    }

    res.json({
        message: 'Notifikasi berhasil dibaca.'
    });
});

// Tandai semua notifikasi sudah dibaca
app.patch('/api/notifications/read-all', requireAuth(), async (req, res) => {
    await pool.query(
        `UPDATE notifications
         SET is_read = 1
         WHERE user_id = ? AND is_read = 0`,
        [req.user.id]
    );

    res.json({
        message: 'Semua notifikasi berhasil dibaca.'
    });
});


// BATALKAN SEWA

app.post('/api/rentals/:id/cancel', requireAuth(), async (req, res) => {
  const conn = await pool.getConnection();

  try {
    await conn.beginTransaction();
    await closeExpiredRentals(conn);

    const [[rental]] = await conn.query(
      `SELECT r.id, r.user_id, r.status, g.title AS game_title, r.end_time > NOW() AS running
       FROM rentals r
       JOIN games g ON g.id = r.game_id
       WHERE r.id = ?
       FOR UPDATE`,
      [req.params.id]
    );

    if (
      !rental ||
      (rental.user_id !== req.user.id && req.user.role !== 'admin')
    ) {
      throw fail(404, 'Sewa tidak ditemukan.');
    }

    if (rental.status !== 'active' || !rental.running) {
      throw fail(409, 'Hanya sewa yang masih berjalan yang bisa dibatalkan.');
    }

    await conn.query(
      "UPDATE rentals SET status = 'cancelled' WHERE id = ?",
      [rental.id]
    );

    await conn.query(
      "UPDATE payments SET status = 'refunded' WHERE rental_id = ?",
      [rental.id]
    );

    await conn.query(
      `INSERT IGNORE INTO notifications
        (user_id, rental_id, title, message, type)
       VALUES (?, ?, ?, ?, 'cancel')`,
      [
        rental.user_id,
        rental.id,
        'Penyewaan Dibatalkan',
        `Penyewaan game ${rental.game_title} telah dibatalkan. Pembayaran ditandai untuk dikembalikan.`
      ]
    );

    await conn.commit();

    res.json({
      message: 'Sewa dibatalkan. Pembayaran ditandai untuk dikembalikan.'
    });

  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
});


// ==================================================
// PENANGANAN ERROR
// ==================================================

app.use((err, req, res, next) => {
  if (err instanceof multer.MulterError) {
    const message = err.code === 'LIMIT_FILE_SIZE'
      ? 'Ukuran gambar maksimal 5 MB.'
      : 'Gagal mengunggah gambar.';

    return res.status(400).json({ error: message });
  }

  const status = err.status || 500;

  if (status === 500) console.error(err);

  res.status(status).json({
    error: status === 500
      ? 'Terjadi kesalahan pada server.'
      : err.message
  });
});


// ==================================================
// INISIALISASI SKEMA & SEED AWAL (AMAN / IDEMPOTENT)
// ==================================================

const SEED_GAMES = [
  ['Forza Horizon 6', 'Racing, Simulation, Sports', 'Jelajahi lanskap Jepang yang memukau dengan lebih dari 550 mobil dunia nyata dan jadilah legenda balap dalam petualangan berkendara dunia terbuka terbesar dari Forza Horizon.', '/uploads/games/8f260ad0-ab88-4e3f-96b0-aa679f853162.png', 50000, 0, 3],
  ['Resident Evil 9 Requiem', 'Action, Adventure', 'Requiem bagi yang telah tiada, mimpi buruk bagi yang masih hidup. Bersiaplah lolos dari maut dalam pengalaman mencekam yang akan membuat bulu kudukmu berdiri.', '/uploads/games/2fc2011c-cfc1-4e1f-bf20-a0ab84cf6807.png', 90000, 0, 2],
  ['EA27', 'Simulation, Sports', "Selamat datang di The World's Game dalam EA SPORTS FC™ 27. Masuki The Grounds untuk merasakan arena sepak bola tempat jalanan bertemu stadion, dan nikmati kendali lebih baik di setiap mode berkat inovasi komunitas yang menghadirkan permainan semakin autentik.", '/uploads/games/4509ae32-bafb-427c-8795-846a679b0272.jpg', 90000, 0, 4],
  ['GTA VI', 'Action, Adventure', 'Vice City, Amerika Serikat. Jason dan Lucia selalu tahu keadaan tidak berpihak pada mereka. Namun saat rencana mudah berujung kacau, keduanya terseret ke sisi tergelap tempat paling cerah di Amerika—terjebak konspirasi kriminal di seluruh negara bagian Leonida dan harus saling mengandalkan untuk bertahan hidup.', '/uploads/games/074cfc12-3329-4359-9312-5a01eca24125.jpg', 75000, 20, 3],
  ['Phantom Blade Zero', 'Action, RPG', 'S-GAME menghadirkan Phantom Blade Zero, perpaduan kisah Wuxia klasik dan aksi memukau bertenaga Unreal Engine 5. Bermainlah sebagai Soul, pendekar yang hanya memiliki enam puluh enam hari tersisa untuk hidup. Hadapi para pembunuh, ungkap konspirasi penghancur dunia, dan pertahankan prinsipmu dengan nyawa.', '/uploads/games/8ad8b854-cb02-4eff-8d27-77167c3fabfe.jpg', 85000, 0, 3],
  ['The Blood of Dawnwalker', 'Action, Adventure, RPG', 'The Blood of Dawnwalker adalah RPG aksi fantasi gelap dunia terbuka berlatar Eropa abad ke-14. Bermainlah sebagai Coen, manusia di siang hari dan vampir di malam hari, yang berjuang menyelamatkan keluarganya dalam kisah yang ditentukan oleh tindakan serta rahasia yang kamu ungkap.', '/uploads/games/8a79638a-648b-4b79-a532-26b2fec7d14b.jpg', 80000, 0, 3],
  ['007 First Light', 'Action, Adventure', 'Raih nomor itu. 007 First Light adalah game aksi-petualangan spionase menegangkan dari IO Interactive. Ikuti James Bond sebagai rekrutan muda yang cerdas dan terkadang nekat dalam program pelatihan MI6, serta temukan kisah asal-usul mata-mata paling terkenal di dunia.', '/uploads/games/8c22e3b5-9d94-4491-a4ab-09cc7d9deef1.jpg', 85000, 0, 3],
  ['Pragmata', 'Action, Adventure', 'Pragmata adalah game aksi-petualangan fiksi ilmiah unik dari Capcom. Ikuti Hugh, anggota tim investigasi yang bernasib malang, bersama Diana, seorang android muda, saat mereka menjelajahi fasilitas Bulan yang dikuasai AI liar untuk mencari jalan pulang ke Bumi.', '/uploads/games/cb74988d-6b71-40ef-9c23-41a0cf342496.jpg', 75000, 0, 3],
  ['Ghost of Yōtei', 'Action, Adventure', 'Kisah seorang tentara bayaran penyendiri bernama Atsu yang dibayangi masa lalu. Haus akan balas dendam, ia menjelajahi lanskap indah nan keras di Jepang utara untuk memburu enam penjahat yang membantai keluarganya 16 tahun lalu. Dalam perjalanannya melintasi Ezo, ia justru menemukan sekutu tak terduga dan ikatan yang jauh melampaui sekadar dendam.', '/uploads/games/16a73f55-2bf0-4a13-9e26-62b0cc5c4ce6.png', 80000, 0, 2],
  ['Death Stranding 2: On the Beach', 'Action, Adventure', 'Sam—bersama para rekannya—memulai perjalanan baru untuk menyelamatkan umat manusia dari kepunahan. Bergabunglah dengan mereka melintasi dunia yang dipenuhi musuh gaib, berbagai rintangan, serta satu pertanyaan menghantui: haruskah kita terhubung?', '/uploads/games/b1cde4ce-89f4-4c51-b19e-ab1127c24eeb.jpg', 75000, 0, 2],
  ['DOOM: The Dark Ages', 'Action', 'DOOM: The Dark Ages adalah prekuel dari DOOM (2016) & DOOM Eternal yang banyak dipuji para kritikus dan menyajikan sinematik epik tentang awal mula amarah DOOM Slayer. Pemain memainkan DOOM Slayer melawan Hell di dunia zaman pertengahan yang benar-benar baru, gelap, dan menegangkan.', '/uploads/games/9be201f7-fb3f-47cf-bcd3-f1f3ac683309.jpg', 65000, 30, 4],
  ['Monster Hunter Wilds', 'Action, Adventure, RPG', 'Kekuatan alam yang liar dan tak terkendali mengamuk tanpa henti, membuat lingkungan berubah drastis dari waktu ke waktu. Inilah kisah tentang monster dan manusia serta perjuangan mereka untuk hidup berdampingan dalam dunia penuh dualitas.', '/uploads/games/8c74db82-1624-45c8-9c95-0172c7783b26.jpg', 70000, 0, 4],
  ['Clair Obscur: Expedition 33', 'Action, RPG', 'Pimpin para anggota Expedition 33 dalam misi menghancurkan sang Paintress agar ia tak pernah lagi melukis kematian. Jelajahi dunia menakjubkan yang terinspirasi Prancis era Belle Époque dan hadapi musuh unik dalam RPG berbasis giliran dengan mekanisme waktu nyata.', '/uploads/games/6a540d05-f007-4195-8aa9-64704ceee415.jpg', 75000, 0, 3],
  ['Kingdom Come: Deliverance II', 'Action, Adventure, RPG', 'RPG aksi penuh cerita dengan dunia terbuka luas berlatar Eropa abad pertengahan abad ke-15. Rasakan petualangan abad pertengahan sejati lewat sudut pandang Henry muda dalam perjalanan epik yang sarat pilihan dan konsekuensi.', '/uploads/games/1b65e618-c145-4161-9aa9-a2736ed0d692.jpg', 70000, 0, 3],
  ["Assassin's Creed Shadows", 'Action, Adventure, RPG', 'Rasakan kisah aksi-petualangan epik berlatar Jepang feodal. Jadilah pembunuh shinobi mematikan sekaligus samurai legendaris saat menjelajahi dunia terbuka yang indah di tengah era kekacauan.', '/uploads/games/f8c0b6ce-3953-4f4e-8ab0-7e069bbbc33c.jpg', 75000, 0, 3],
  ['ELDEN RING NIGHTREIGN', 'Action, RPG', 'ELDEN RING NIGHTREIGN adalah petualangan mandiri di semesta ELDEN RING yang dirancang untuk menghadirkan pengalaman bermain baru dengan merombak desain inti permainannya.', '/uploads/games/4eeb9995-aaa3-4dde-ae25-c150b9fb9be6.jpg', 80000, 0, 3],
  ['Borderlands 4', 'Action, Adventure, RPG', 'Borderlands 4 adalah looter shooter penuh kekacauan dengan miliaran pilihan senjata, musuh mematikan, dan aksi co-op intens. Bebaskan dirimu dari planet tersembunyi yang berbahaya sebagai salah satu dari empat Vault Hunter baru.', '/uploads/games/1115bb6c-e3aa-4633-b865-b2cdebbd36ac.jpg', 70000, 0, 4]
];

async function ensureSchema() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS users (
      id            INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      name          VARCHAR(100) NOT NULL,
      email         VARCHAR(150) NOT NULL UNIQUE,
      password_hash VARCHAR(255) NOT NULL,
      role          ENUM('customer', 'admin') NOT NULL DEFAULT 'customer',
      created_at    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS games (
      id               INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      title            VARCHAR(150) NOT NULL,
      genre            VARCHAR(60) NOT NULL,
      description      TEXT,
      cover_image      VARCHAR(255) DEFAULT NULL,
      price_per_hour   DECIMAL(10,2) NOT NULL,
      discount_percent TINYINT UNSIGNED NOT NULL DEFAULT 0,
      stream_slots     TINYINT UNSIGNED NOT NULL DEFAULT 1,
      created_at       TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS rentals (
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
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS payments (
      id        INT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
      rental_id INT UNSIGNED NOT NULL UNIQUE,
      amount    DECIMAL(10,2) NOT NULL,
      method    ENUM('qris', 'ewallet', 'transfer') NOT NULL,
      status    ENUM('paid', 'refunded') NOT NULL DEFAULT 'paid',
      paid_at   TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      FOREIGN KEY (rental_id) REFERENCES rentals(id) ON DELETE CASCADE
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS notifications (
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
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS admin_notification_reads (
      admin_id  INT UNSIGNED NOT NULL,
      rental_id INT UNSIGNED NOT NULL,
      read_at   TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (admin_id, rental_id),
      INDEX idx_notification_rental (rental_id),
      FOREIGN KEY (admin_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (rental_id) REFERENCES rentals(id) ON DELETE CASCADE
    )
  `);

  await pool.query(`
    CREATE TABLE IF NOT EXISTS payment_notification_reads (
      admin_id   INT UNSIGNED NOT NULL,
      payment_id INT UNSIGNED NOT NULL,
      read_at    TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP,
      PRIMARY KEY (admin_id, payment_id),
      INDEX idx_payment_notification (payment_id),
      FOREIGN KEY (admin_id) REFERENCES users(id) ON DELETE CASCADE,
      FOREIGN KEY (payment_id) REFERENCES payments(id) ON DELETE CASCADE
    )
  `);

  const [[{ total }]] = await pool.query('SELECT COUNT(*) AS total FROM games');
  if (Number(total) === 0) {
    await pool.query(
      `INSERT INTO games
        (title, genre, description, cover_image, price_per_hour, discount_percent, stream_slots)
       VALUES ?`,
      [SEED_GAMES]
    );
    console.log(`Seed awal selesai: ${SEED_GAMES.length} game ditambahkan.`);
  }
}

// ==================================================
// AKUN ADMIN AWAL
// ==================================================

async function ensureAdmin() {
  const { ADMIN_EMAIL, ADMIN_PASSWORD } = process.env;

  if (!ADMIN_EMAIL || !ADMIN_PASSWORD) return;

  const [[admin]] = await pool.query(
    "SELECT id FROM users WHERE role = 'admin' LIMIT 1"
  );

  if (admin) return;

  const hash = await bcrypt.hash(ADMIN_PASSWORD, 10);

  await pool.query(
    `INSERT INTO users (name, email, password_hash, role)
     VALUES ('Administrator', ?, ?, 'admin')`,
    [ADMIN_EMAIL.toLowerCase(), hash]
  );

  console.log(`Akun admin dibuat: ${ADMIN_EMAIL}`);
}


// ==================================================
// JALANKAN SERVER
// ==================================================

const PORT = Number(process.env.PORT) || 3000;

ensureSchema()
  .then(() => ensureAdmin())
  .then(() => {
    // Periksa masa sewa & notifikasi peringatan setiap 60 detik
    const expiryTimer = setInterval(() => {
      closeExpiredRentals().catch((err) => {
        console.error('Gagal memeriksa penyewaan berakhir:', err.message);
      });
    }, 60 * 1000);
    if (expiryTimer.unref) expiryTimer.unref();

    app.listen(PORT, '0.0.0.0', () => {
      console.log(`ZexaPlay berjalan di http://localhost:${PORT}`);
    });
  })
  .catch((err) => {
    console.error('Gagal terhubung ke database:', err.message);
    process.exit(1);
  });
