
// ---------- SESSION DAN AUTENTIKASI ----------
const session = JSON.parse(localStorage.getItem('session') || 'null');
const token = session?.token;
const user = session?.user;
// ---------- HELPER GLOBAL ----------
function escapeHTML(value) {
    return String(value ?? '').replace(/[&<>"']/g, char => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#039;'
    })[char]);
}

let redirectedForAuth = false;
function handleUnauthorized(response) {
    if (response.status === 401 && !redirectedForAuth) {
        redirectedForAuth = true;
        localStorage.removeItem('session');
        window.location.href = '/';
        return true;
    }
    return false;
}

function renderStatusBadge(status) {
    const labels = {
        active: 'Berjalan',
        finished: 'Selesai',
        cancelled: 'Dibatalkan',
        paid: 'Paid',
        refunded: 'Refunded'
    };
    const key = String(status || '').toLowerCase();
    const label = labels[key] || status || '-';
    return `<span class="status-badge ${escapeHTML(key)}">${escapeHTML(label)}</span>`;
}

function renderRoleBadge(role) {
    const key = String(role || '').toLowerCase();
    const label = key === 'admin' ? 'Admin' : 'Customer';
    return `<span class="role-badge ${escapeHTML(key)}">${label}</span>`;
}

function renderMethodBadge(method) {
    const text = String(method || '-').toUpperCase();
    return `<span class="method-badge">${escapeHTML(text)}</span>`;
}

if (!token || !user || user.role !== 'admin') {
    alert('Akses khusus administrator!');
    window.location.href = '/';
} else {

    let editingGameId = null;
let allGames = [];
let allUsers = [];
let allRentals = [];
let allPayments = [];

let currentPage = 'dashboard';
let dashboardLoading = false;
// ---------- CHART DASHBOARD ----------
let rentalChartInstance = null;
let paymentChartInstance = null;
let revenueChartInstance = null;


    // ---------- LOAD DASHBOARD ----------
async function loadDashboard() {
    if (dashboardLoading) return;

    dashboardLoading = true;

    try {
        await Promise.all([
            loadDashboardStats(),
            loadCharts(),
            loadRevenueChart(),
            loadPopularGames(),
            loadRecentRentals(),
            loadAdminNotifications(),
            loadPaymentNotifications()
        ]);
    } catch (error) {
        console.error('Gagal memuat dashboard:', error);
    } finally {
        dashboardLoading = false;
    }
}

// ---------- LOAD STATISTIK DASHBOARD ----------
async function loadDashboardStats() {
    try {
        const response = await fetch('/api/admin/stats', {
            headers: {
                Authorization: `Bearer ${token}`
            }
        });

        if (handleUnauthorized(response)) return;

        const data = await response.json();

        if (!response.ok) {
            throw new Error(
                data.message || data.error || 'Gagal memuat dashboard'
            );
        }

        document.getElementById('totalGames').textContent = data.totalGames;
        document.getElementById('totalUsers').textContent = data.totalUsers;
        document.getElementById('totalRentals').textContent = data.totalRentals;

        document.getElementById('totalRevenue').textContent =
            `Rp ${Number(data.totalRevenue).toLocaleString('id-ID')}`;

    } catch (error) {
        console.error('Gagal memuat statistik:', error);
    }
}

    // ---------- LOAD GRAFIK DASHBOARD ----------
    async function loadCharts() {
        try {
            const response = await fetch('/api/admin/charts', {
                headers: { Authorization: `Bearer ${token}` }
            });

            if (handleUnauthorized(response)) return;

            const data = await response.json();

            if (!response.ok) {
                throw new Error(data.message || data.error || 'Gagal memuat grafik.');
            }

            if (rentalChartInstance) rentalChartInstance.destroy();
            if (paymentChartInstance) paymentChartInstance.destroy();

            // Grafik penyewaan
            const rentalCanvas = document.getElementById('rentalChart');

            if (rentalCanvas) {
                rentalChartInstance = new Chart(rentalCanvas, {
                    type: 'doughnut',
                    data: {
                        labels: ['Berjalan', 'Selesai', 'Dibatalkan'],
                        datasets: [{
                            data: [
                                data.rentals.active,
                                data.rentals.finished,
                                data.rentals.cancelled
                            ],
                            backgroundColor: ['#8b5cf6', '#22c55e', '#ef4444'],
                            borderWidth: 0,
                            hoverOffset: 8
                        }]
                    },
                    options: {
                        responsive: true,
                        maintainAspectRatio: false,
                        plugins: {
                            legend: {
                                position: 'bottom',
                                labels: {
                                    color: '#cbd5e1',
                                    padding: 20,
                                    usePointStyle: true
                                }
                            }
                        },
                        cutout: '65%'
                    }
                });
            }

            // Grafik pembayaran
            const paymentCanvas = document.getElementById('paymentChart');

            if (paymentCanvas) {
                paymentChartInstance = new Chart(paymentCanvas, {
                    type: 'doughnut',
                    data: {
                        labels: ['Paid', 'Refunded'],
                        datasets: [{
                            data: [
                                data.payments.paid,
                                data.payments.refunded
                            ],
                            backgroundColor: ['#22c55e', '#f97316'],
                            borderWidth: 0,
                            hoverOffset: 8
                        }]
                    },
                    options: {
                        responsive: true,
                        maintainAspectRatio: false,
                        plugins: {
                            legend: {
                                position: 'bottom',
                                labels: {
                                    color: '#cbd5e1',
                                    padding: 20,
                                    usePointStyle: true
                                }
                            }
                        },
                        cutout: '65%'
                    }
                });
            }

        } catch (error) {
            console.error('Gagal memuat grafik:', error);
        }
    }

    // ---------- GRAFIK PENDAPATAN BULANAN ----------
    async function loadRevenueChart() {
        try {
            const response = await fetch('/api/admin/monthly-revenue', {
                headers: { Authorization: `Bearer ${token}` }
            });

            if (handleUnauthorized(response)) return;

            const data = await response.json();

            if (!response.ok) {
                throw new Error(data.message || 'Gagal memuat pendapatan.');
            }

            const canvas = document.getElementById('revenueChart');
            if (!canvas) return;

            if (revenueChartInstance) {
                revenueChartInstance.destroy();
            }

            const monthNames = [
                'Januari', 'Februari', 'Maret',
                'April', 'Mei', 'Juni',
                'Juli', 'Agustus', 'September',
                'Oktober', 'November', 'Desember'
            ];

            revenueChartInstance = new Chart(canvas, {
                type: 'line',
                data: {
                    labels: monthNames,
                    datasets: [{
                        label: `Pendapatan ${data.year}`,
                        data: data.monthlyRevenue,
                        borderColor: '#a78bfa',
                        backgroundColor: 'rgba(139, 92, 246, 0.15)',
                        borderWidth: 3,
                        fill: true,
                        tension: 0.4,
                        pointRadius: 5,
                        pointHoverRadius: 8
                    }]
                },
                options: {
                    responsive: true,
                    maintainAspectRatio: false,
                    interaction: {
                        intersect: false,
                        mode: 'index'
                    },
                    plugins: {
                        legend: {
                            labels: { color: '#cbd5e1' }
                        },
                        tooltip: {
                            callbacks: {
                                label: function(context) {
                                    return 'Pendapatan: Rp ' +
                                        Number(context.raw).toLocaleString('id-ID');
                                }
                            }
                        }
                    },
                    scales: {
                        x: {
                            ticks: { color: '#cbd5e1' },
                            grid: { display: false }
                        },
                        y: {
                            beginAtZero: true,
                            ticks: {
                                color: '#cbd5e1',
                                callback: function(value) {
                                    return 'Rp ' +
                                        Number(value).toLocaleString('id-ID');
                                }
                            },
                            grid: {
                                color: 'rgba(255,255,255,0.08)'
                            }
                        }
                    }
                }
            });

        } catch (error) {
            console.error('Gagal memuat grafik pendapatan:', error);
        }
    }


       
    // ==================================================
    // LOAD NOTIFIKASI ADMIN
    // ==================================================

    


async function loadAdminNotifications() {
    const container = document.getElementById('adminNotifications');
    const badge = document.getElementById('rentalNotificationBadge');

    if (!container) return;

    try {
        const response = await fetch('/api/admin/notifications', {
            headers: {
                Authorization: `Bearer ${token}`
            }
        });

        if (handleUnauthorized(response)) return;

        const notifications = await response.json();

        if (!response.ok || !Array.isArray(notifications)) {
            throw new Error(
                notifications.message || 'Gagal memuat notifikasi.'
            );
        }

        // HITUNG NOTIFIKASI BELUM DIBACA DARI DATABASE
        const unreadCount = notifications.filter(
            item => !item.isRead
        ).length;

        if (badge) {
            badge.textContent = unreadCount;
            badge.style.display = unreadCount > 0
                ? 'inline-flex'
                : 'none';
        }

        if (notifications.length === 0) {
            container.innerHTML = `
                <div class="notification-empty">
                    <i class="fa-solid fa-inbox"></i>
                    <p>Belum ada aktivitas penyewaan.</p>
                </div>
            `;
            return;
        }

        container.innerHTML = notifications.map(item => {
            const isRead = item.isRead;

            let icon = 'fa-gamepad';
            let statusText = 'Penyewaan';

            if (item.status === 'active') {
                icon = 'fa-play';
                statusText = 'Penyewaan Berjalan';
            } else if (item.status === 'finished') {
                icon = 'fa-check';
                statusText = 'Penyewaan Selesai';
            } else if (item.status === 'cancelled') {
                icon = 'fa-xmark';
                statusText = 'Penyewaan Dibatalkan';
            }

            const date = item.createdAt
                ? new Date(item.createdAt).toLocaleString('id-ID')
                : '-';

            return `
                <div class="notification-item ${isRead ? 'is-read' : 'is-unread'}"
                     data-rental-id="${escapeHTML(item.id)}">

                    <div class="notification-icon">
                        <i class="fa-solid ${icon}"></i>
                    </div>

                    <div class="notification-info">
                        <p>
                            <strong>${escapeHTML(item.userName || '-')}</strong>
                            menyewa
                            <strong>${escapeHTML(item.gameTitle || '-')}</strong>
                        </p>

                        <small>
                            ${escapeHTML(statusText)} • ${escapeHTML(date)}
                        </small>

                        <small class="notification-read-label">
                            ${isRead ? 'Sudah dibaca' : 'Belum dibaca • Klik untuk membaca'}
                        </small>
                    </div>

                    <div class="notification-status-dot"></div>
                </div>
            `;
        }).join('');

        // KLIK NOTIFIKASI UNTUK MENYIMPAN STATUS BACA KE MYSQL
        container.querySelectorAll('.notification-item').forEach(item => {
            item.addEventListener('click', async () => {
                if (item.classList.contains('is-read')) return;

                const rentalId = item.dataset.rentalId;

                try {
                    const readResponse = await fetch(
                        `/api/admin/notifications/${encodeURIComponent(rentalId)}/read`,
                        {
                            method: 'POST',
                            headers: {
                                Authorization: `Bearer ${token}`
                            }
                        }
                    );

                    const result = await readResponse.json();

                    if (!readResponse.ok) {
                        throw new Error(
                            result.message || 'Gagal menandai notifikasi.'
                        );
                    }

                    item.classList.remove('is-unread');
                    item.classList.add('is-read');

                    const label = item.querySelector(
                        '.notification-read-label'
                    );

                    if (label) {
                        label.textContent = 'Sudah dibaca';
                    }

                    const remainingUnread = container.querySelectorAll(
                        '.notification-item.is-unread'
                    ).length;

                    if (badge) {
                        badge.textContent = remainingUnread;
                        badge.style.display = remainingUnread > 0
                            ? 'inline-flex'
                            : 'none';
                    }

                } catch (error) {
                    console.error('Gagal membaca notifikasi:', error);
                    alert(error.message);
                }
            });
        });

    } catch (error) {
        console.error('Gagal memuat notifikasi:', error);

        container.innerHTML = `
            <div class="notification-empty">
                Gagal memuat notifikasi.
            </div>
        `;
    }
}

// ==========================================
// NOTIFIKASI PEMBAYARAN
// ==========================================

async function loadPaymentNotifications() {
    const container = document.getElementById('paymentNotificationList');
    const badge = document.getElementById('paymentNotificationBadge');

    if (!container) return;

    try {
        const response = await fetch('/api/admin/payment-notifications', {
            headers: {
                Authorization: `Bearer ${token}`
            }
        });

        if (handleUnauthorized(response)) return;

        const notifications = await response.json();

        if (!response.ok || !Array.isArray(notifications)) {
            throw new Error(
                notifications.message || 'Gagal memuat notifikasi pembayaran.'
            );
        }

        const unreadCount = notifications.filter(
            item => !item.isRead
        ).length;

        if (badge) {
            badge.textContent = unreadCount;
            badge.style.display = unreadCount > 0 ? 'inline-flex' : 'none';
        }

        if (notifications.length === 0) {
            container.innerHTML = `
                <div class="notification-empty">
                    <i class="fa-solid fa-inbox"></i>
                    <p>Belum ada aktivitas pembayaran.</p>
                </div>
            `;
            return;
        }

        container.innerHTML = notifications.map(item => {
            const isRead = item.isRead;

            const isRefunded = item.status === 'refunded';

            const icon = isRefunded ? 'fa-rotate-left' : 'fa-circle-check';

            const statusText = isRefunded
                ? 'Pembayaran Dikembalikan'
                : 'Pembayaran Berhasil';

            const amount = Number(item.amount || 0).toLocaleString('id-ID', {
                style: 'currency',
                currency: 'IDR',
                maximumFractionDigits: 0
            });

            const date = item.paidAt
                ? new Date(item.paidAt).toLocaleString('id-ID')
                : '-';

            return `
                <div class="notification-item ${isRead ? 'is-read' : 'is-unread'}"
                     data-payment-id="${escapeHTML(item.id)}">

                    <div class="notification-icon">
                        <i class="fa-solid ${icon}"></i>
                    </div>

                    <div class="notification-info">
                        <p>
                            <strong>${escapeHTML(item.userName || '-')}</strong>
                            ${isRefunded ? 'mendapat pengembalian pembayaran untuk' : 'membayar penyewaan'}
                            <strong>${escapeHTML(item.gameTitle || '-')}</strong>
                        </p>

                        <small>
                            ${escapeHTML(statusText)} • ${escapeHTML(date)}
                        </small>

                        <small>
                            ${escapeHTML(amount)} • Metode: ${escapeHTML(item.method || '-')}
                        </small>

                        <small class="notification-read-label">
                            ${isRead ? 'Sudah dibaca' : 'Belum dibaca • Klik untuk membaca'}
                        </small>
                    </div>

                    <div class="notification-status-dot"></div>
                </div>
            `;
        }).join('');

        // KLIK NOTIFIKASI PEMBAYARAN
container.onclick = async function(event) {
    const item = event.target.closest(
        '.notification-item[data-payment-id]'
    );

    if (!item || !container.contains(item)) return;
    if (item.classList.contains('is-read')) return;
    if (item.dataset.processing === 'true') return;

    const paymentId = item.dataset.paymentId;
    item.dataset.processing = 'true';

    try {
        const response = await fetch(
            `/api/admin/payment-notifications/${encodeURIComponent(paymentId)}/read`,
            {
                method: 'POST',
                headers: {
                    Authorization: `Bearer ${token}`
                }
            }
        );

        const result = await response.json();

        if (!response.ok) {
            throw new Error(
                result.message || 'Gagal menandai pembayaran sebagai dibaca.'
            );
        }

        // Ubah tampilan notifikasi
        item.classList.remove('is-unread');
        item.classList.add('is-read');

        const label = item.querySelector('.notification-read-label');

        if (label) {
            label.textContent = 'Sudah dibaca';
        }

        // Perbarui angka notifikasi
        const remainingUnread = container.querySelectorAll(
            '.notification-item.is-unread'
        ).length;

        if (badge) {
            badge.textContent = remainingUnread;
            badge.style.display = remainingUnread > 0
                ? 'inline-flex'
                : 'none';
        }

    } catch (error) {
        console.error('Gagal membaca notifikasi pembayaran:', error);
        alert(error.message);

    } finally {
        delete item.dataset.processing;
    }
};

    } catch (error) {
        console.error('Gagal memuat notifikasi pembayaran:', error);

        container.innerHTML = `
            <div class="notification-empty">
                Gagal memuat notifikasi pembayaran.
            </div>
        `;
    }
}





    
    // ---------- LOAD DAFTAR GAME ----------
    async function loadGames() {
        const table = document.getElementById('gamesTable');

        try {
            const response = await fetch('/api/games', {
                headers: { Authorization: `Bearer ${token}` }
            });

            if (handleUnauthorized(response)) return;

            const games = await response.json();

            if (!response.ok) {
                throw new Error(games.message || games.error || 'Gagal mengambil data game');
            }

            allGames = games;
            renderGames(allGames);

        } catch (error) {
            console.error('Gagal memuat game:', error);
            table.innerHTML = '<tr><td colspan="6">Gagal memuat data game.</td></tr>';
        }
    }

    // ---------- TAMPILKAN GAME ----------
function renderGames(games) {
    const table = document.getElementById('gamesTable');

    if (!table) return;

    if (!games.length) {
        table.innerHTML = `
            <tr>
                <td colspan="7" class="empty-game">
                    <i class="fa-solid fa-gamepad"></i>
                    <p>Game tidak ditemukan.</p>
                </td>
            </tr>
        `;
        return;
    }

    table.innerHTML = games.map((game, index) => {
        const basePrice = Number(game.price_per_hour || 0);
        const discount = Math.max(0, Math.min(90, Number(game.discount_percent || 0)));
        const finalPrice = game.discounted_price !== undefined
            ? Number(game.discounted_price)
            : Math.round((basePrice * (100 - discount)) / 100);
        const priceHtml = discount > 0
            ? `<div class="admin-price-stack">
                 <span class="admin-price-original">Rp ${basePrice.toLocaleString('id-ID')}</span>
                 <div><strong class="game-price is-promo">Rp ${finalPrice.toLocaleString('id-ID')}</strong> <small class="price-unit">/ jam</small></div>
               </div>`
            : `<strong class="game-price">Rp ${basePrice.toLocaleString('id-ID')}</strong> <small class="price-unit">/ jam</small>`;
        const discountHtml = discount > 0
            ? `<span class="admin-discount-badge"><i class="fa-solid fa-fire"></i> -${discount}%</span>`
            : `<span class="muted-dash">-</span>`;

        return `
        <tr>
            <td>
                <span class="game-number">${index + 1}</span>
            </td>

            <td>
                <div class="game-title-cell">
                    ${
                        game.cover_image
                        ? `<img
                            src="${escapeHTML(game.cover_image)}"
                            alt="${escapeHTML(game.title)}"
                            class="game-cover-thumbnail"
                            onerror="this.style.display='none'"
                          >`
                        : `<div class="game-icon">
                            <i class="fa-solid fa-gamepad"></i>
                          </div>`
                    }

                    <strong>${escapeHTML(game.title)}</strong>
                </div>
            </td>

            <td>
                <span class="game-genre">
                    ${escapeHTML(game.genre)}
                </span>
            </td>

            <td>${priceHtml}</td>

            <td>${discountHtml}</td>

            <td>
                <span class="game-slots">
                    <i class="fa-solid fa-users"></i>
                    ${escapeHTML(game.stream_slots)}
                </span>
            </td>

            <td>
                <div class="game-actions">
                    <button
                        type="button"
                        class="btn-edit"
                        onclick="editGame(${Number(game.id)})">
                        <i class="fa-solid fa-pen"></i>
                        Edit
                    </button>

                    <button
                        type="button"
                        class="btn-delete"
                        onclick="deleteGame(${Number(game.id)})">
                        <i class="fa-solid fa-trash"></i>
                        Hapus
                    </button>
                </div>
            </td>
        </tr>
    `;
    }).join('');
}


    // ---------- LOAD DAFTAR PENGGUNA ----------
    async function loadUsers() {
    try {
        const response = await fetch('/api/admin/users', {
            headers: {
                Authorization: `Bearer ${token}`
            }
        });

        if (handleUnauthorized(response)) return;

        if (!response.ok) {
            throw new Error('Gagal mengambil data pengguna');
        }

        const users = await response.json();

        allUsers = users;
        const keyword = (document.getElementById('userSearch')?.value || '').toLowerCase().trim();
        renderUsers(keyword
            ? allUsers.filter(u =>
                String(u.name || '').toLowerCase().includes(keyword) ||
                String(u.email || '').toLowerCase().includes(keyword))
            : allUsers);

    } catch (error) {
        console.error(error);
        alert('Gagal memuat data pengguna');
    }
}
function renderUsers(users) {
    const table = document.getElementById('usersTable');

    table.innerHTML = users.map((user, index) => `
        <tr>
            <td><span class="game-number">${index + 1}</span></td>
            <td><strong>${escapeHTML(user.name)}</strong></td>
            <td>${escapeHTML(user.email)}</td>
            <td>${renderRoleBadge(user.role)}</td>
            <td>${formatDate(user.created_at)}</td>
        </tr>
    `).join('');

    if (users.length === 0) {
        table.innerHTML = `
            <tr>
                <td colspan="5">Pengguna tidak ditemukan.</td>
            </tr>
        `;
    }
}
    // ---------- LOAD DATA PENYEWAAN ----------
    async function loadRentals() {
    try {
        const response = await fetch('/api/admin/rentals', {
            headers: {
                Authorization: `Bearer ${token}`
            }
        });

        if (handleUnauthorized(response)) return;

        if (!response.ok) {
            throw new Error('Gagal mengambil data penyewaan');
        }

        const rentals = await response.json();

        allRentals = rentals;
        const selectedStatus = document.getElementById('rentalStatusFilter')?.value || 'all';
        renderRentals(selectedStatus === 'all'
            ? allRentals
            : allRentals.filter(r => r.status === selectedStatus));

    } catch (error) {
        console.error(error);
        alert('Gagal memuat data penyewaan');
    }
}

function renderRentals(rentals) {
    const table = document.getElementById('rentalsTable');

    // Pastikan elemen tabel tersedia
    if (!table) {
        console.error('Elemen #rentalsTable tidak ditemukan di HTML.');
        return;
    }

    if (!Array.isArray(rentals) || rentals.length === 0) {
        table.innerHTML = `
            <tr>
                <td colspan="9">Data penyewaan tidak ditemukan.</td>
            </tr>
        `;
        return;
    }

    table.innerHTML = rentals.map(rental => `
        <tr>
            <td><strong>#${escapeHTML(rental.id)}</strong></td>
            <td>${escapeHTML(rental.user_name)}</td>
            <td>${escapeHTML(rental.user_email)}</td>
            <td>${escapeHTML(rental.game_title)}</td>
            <td>${formatDate(rental.start_time)}</td>
            <td>${formatDate(rental.end_time)}</td>
            <td><strong class="game-price">Rp ${Number(rental.total_price).toLocaleString('id-ID')}</strong></td>
            <td>${renderStatusBadge(rental.status)}</td>
            <td>
                ${rental.status === 'active'
                    ? `<button type="button" class="btn-cancel-rental" data-cancel-rental="${Number(rental.id)}">
                         <i class="fa-solid fa-ban"></i> Batalkan
                       </button>`
                    : `<span class="muted-dash">-</span>`}
            </td>
        </tr>
    `).join('');
}
    // ---------- BATALKAN SEWA DARI PANEL ADMIN ----------
    document.getElementById('rentalsTable')?.addEventListener('click', async (event) => {
        const button = event.target.closest('[data-cancel-rental]');
        if (!button) return;

        const rentalId = Number(button.dataset.cancelRental);
        if (!confirm(`Batalkan penyewaan #${rentalId} dan tandai pembayaran sebagai refunded?`)) return;

        button.disabled = true;

        try {
            const response = await fetch(`/api/rentals/${rentalId}/cancel`, {
                method: 'POST',
                headers: { Authorization: `Bearer ${token}` }
            });

            if (handleUnauthorized(response)) return;

            const result = await response.json();

            if (!response.ok) {
                throw new Error(result.error || result.message || 'Gagal membatalkan penyewaan.');
            }

            alert(result.message || 'Penyewaan berhasil dibatalkan.');
            await Promise.all([loadRentals(), loadDashboardStats(), loadAdminNotifications(), loadPaymentNotifications()]);
        } catch (error) {
            console.error('Gagal membatalkan penyewaan:', error);
            alert(error.message);
            button.disabled = false;
        }
    });

    // ---------- LOAD DATA PEMBAYARAN ----------
    async function loadPayments() {
    try {
        const response = await fetch('/api/admin/payments', {
            headers: {
                Authorization: `Bearer ${token}`
            }
        });

        if (handleUnauthorized(response)) return;

        if (!response.ok) {
            throw new Error('Gagal mengambil data pembayaran');
        }

        const payments = await response.json();

        allPayments = payments;
        filterPayments();

    } catch (error) {
        console.error(error);
        alert('Gagal memuat data pembayaran');
    }
}

function renderPayments(payments) {
    const table = document.getElementById('paymentsTable');

    if (payments.length === 0) {
        table.innerHTML = `
            <tr>
                <td colspan="8">Data pembayaran tidak ditemukan.</td>
            </tr>
        `;
        return;
    }

    table.innerHTML = payments.map(payment => `
        <tr>
            <td><strong>#${escapeHTML(payment.id)}</strong></td>
            <td>#${escapeHTML(payment.rental_id)}</td>
            <td>${escapeHTML(payment.user_name)}</td>
            <td>${escapeHTML(payment.game_title)}</td>
            <td>${renderMethodBadge(payment.method)}</td>
            <td><strong class="game-price">Rp ${Number(payment.amount).toLocaleString('id-ID')}</strong></td>
            <td>${renderStatusBadge(payment.status)}</td>
            <td>${formatDate(payment.paid_at)}</td>
        </tr>
    `).join('');
}

    // ---------- FORMAT DATA ----------
    function formatDate(date) {
        if (!date) return '-';

        const value = new Date(date);

        if (Number.isNaN(value.getTime())) return '-';

        return value.toLocaleString('id-ID', {
            day: '2-digit',
            month: 'short',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit'
        });
    }



// ---------- PENCARIAN GAME ----------
const gameSearch = document.getElementById('gameSearch');

gameSearch.addEventListener('input', () => {
    const keyword = gameSearch.value.toLowerCase().trim();

    const filteredGames = allGames.filter(game =>
        game.title.toLowerCase().includes(keyword) ||
        game.genre.toLowerCase().includes(keyword)
    );

    renderGames(filteredGames);
});

// ---------- SEARCH PENGGUNA ----------
document.getElementById('userSearch').addEventListener('input', function () {
    const keyword = this.value.toLowerCase();

    const filteredUsers = allUsers.filter(user =>
        String(user.name || '').toLowerCase().includes(keyword) ||
        String(user.email || '').toLowerCase().includes(keyword)
    );

    renderUsers(filteredUsers);
});

// ---------- FILTER STATUS PENYEWAAN ----------
const rentalStatusFilter = document.getElementById('rentalStatusFilter');

if (rentalStatusFilter) {
    rentalStatusFilter.addEventListener('change', function () {
        const selectedStatus = this.value;

        const filteredRentals = selectedStatus === 'all'
            ? allRentals
            : allRentals.filter(rental => rental.status === selectedStatus);

        renderRentals(filteredRentals);
    });
}

// ---------- PENCARIAN DAN FILTER PEMBAYARAN ----------
function filterPayments() {
    const keyword = document.getElementById('paymentSearch').value
        .toLowerCase()
        .trim();

    const selectedStatus = document.getElementById('paymentStatusFilter').value;

    const filteredPayments = allPayments.filter(payment => {
        const matchesSearch =
            String(payment.user_name || '').toLowerCase().includes(keyword) ||
            String(payment.game_title || '').toLowerCase().includes(keyword);

        const matchesStatus =
            selectedStatus === 'all' ||
            payment.status === selectedStatus;

        return matchesSearch && matchesStatus;
    });

    renderPayments(filteredPayments);
}

document.getElementById('paymentSearch').addEventListener('input', filterPayments);

document.getElementById('paymentStatusFilter').addEventListener('change', filterPayments);
   // ---------- FORM GAME ----------

const addGameBtn = document.getElementById('addGameBtn');
const gameFormContainer = document.getElementById('gameFormContainer');
const cancelGameBtn = document.getElementById('cancelGameBtn');
const gameForm = document.getElementById('gameForm');

const gameCoverInput = document.getElementById('gameCover');
const gameCoverPreview = document.getElementById('gameCoverPreview');
const coverPreviewContainer = document.getElementById('coverPreviewContainer');

// RESET PREVIEW
function resetCoverPreview() {
    if (gameCoverInput) gameCoverInput.value = '';

    if (gameCoverPreview) {
        gameCoverPreview.src = '';
    }

    if (coverPreviewContainer) {
        coverPreviewContainer.classList.remove('show');
    }
}

// TAMPILKAN COVER
function showCoverPreview(imageUrl) {
    if (!imageUrl || !gameCoverPreview || !coverPreviewContainer) {
        resetCoverPreview();
        return;
    }

    gameCoverPreview.src = imageUrl;
    coverPreviewContainer.classList.add('show');
}

// PREVIEW SAAT MEMILIH FILE
if (gameCoverInput) {
    gameCoverInput.addEventListener('change', function () {
        const file = this.files[0];

        if (!file) return;

        const allowedTypes = [
            'image/jpeg',
            'image/png',
            'image/webp'
        ];

        if (!allowedTypes.includes(file.type)) {
            alert('Format gambar harus JPG, PNG, atau WEBP!');
            this.value = '';
            return;
        }

        if (file.size > 5 * 1024 * 1024) {
            alert('Ukuran gambar maksimal 5 MB!');
            this.value = '';
            return;
        }

        const reader = new FileReader();

        reader.onload = function (event) {
            showCoverPreview(event.target.result);
        };

        reader.readAsDataURL(file);
    });
}

// TOMBOL TAMBAH GAME
addGameBtn.addEventListener('click', () => {
    editingGameId = null;

    gameForm.reset();
    document.getElementById('gameDiscount').value = 0;
    resetCoverPreview();

    document.getElementById('gameFormTitle').textContent =
        'Tambah Game Baru';

    gameFormContainer.hidden = false;
});

// TOMBOL BATAL
cancelGameBtn.addEventListener('click', () => {
    editingGameId = null;

    gameForm.reset();
    document.getElementById('gameDiscount').value = 0;
    resetCoverPreview();

    gameFormContainer.hidden = true;
});

// ---------- EDIT GAME ----------

window.editGame = async function(id) {
    try {
        let game = allGames.find(
            item => Number(item.id) === Number(id)
        );

        if (!game) {
            const response = await fetch('/api/games', {
                headers: {
                    Authorization: `Bearer ${token}`
                }
            });

            if (handleUnauthorized(response)) return;

            const games = await response.json();

            if (!response.ok) {
                throw new Error(
                    games.message || games.error || 'Gagal mengambil data game.'
                );
            }

            allGames = games;
            game = games.find(
                item => Number(item.id) === Number(id)
            );
        }

        if (!game) {
            throw new Error('Game tidak ditemukan.');
        }

        editingGameId = id;

        gameForm.reset();
        resetCoverPreview();

        document.getElementById('gameTitle').value = game.title;
        document.getElementById('gameGenre').value = game.genre;
        document.getElementById('gameDescription').value =
            game.description || '';

        document.getElementById('gamePrice').value =
            game.price_per_hour;

        document.getElementById('gameDiscount').value =
            Number(game.discount_percent || 0);

        document.getElementById('gameSlots').value =
            game.stream_slots;

        // TAMPILKAN COVER LAMA
        if (game.cover_image) {
            showCoverPreview(game.cover_image);
        }

        document.getElementById('gameFormTitle').textContent =
            'Edit Game';

        gameFormContainer.hidden = false;

    } catch (error) {
        console.error(error);
        alert(error.message);
    }
};

// ---------- HAPUS GAME ----------

window.deleteGame = async function(id) {
    const confirmation = confirm(
        'Apakah kamu yakin ingin menghapus game ini?'
    );

    if (!confirmation) return;

    try {
        const response = await fetch(`/api/games/${id}`, {
            method: 'DELETE',
            headers: {
                Authorization: `Bearer ${token}`
            }
        });

        const result = await response.json();

        if (!response.ok) {
            throw new Error(
                result.message || result.error || 'Gagal menghapus game.'
            );
        }

        alert('Game berhasil dihapus!');

        await loadGames();

    } catch (error) {
        console.error('Gagal menghapus game:', error);
        alert(error.message);
    }
};

// ---------- SIMPAN GAME ----------

gameForm.addEventListener('submit', async (e) => {
    e.preventDefault();

    const isEditing = editingGameId !== null;

    const formData = new FormData();

    formData.append(
        'title',
        document.getElementById('gameTitle').value.trim()
    );

    formData.append(
        'genre',
        document.getElementById('gameGenre').value.trim()
    );

    formData.append(
        'description',
        document.getElementById('gameDescription').value.trim()
    );

    formData.append(
        'price_per_hour',
        document.getElementById('gamePrice').value
    );

    formData.append(
        'discount_percent',
        document.getElementById('gameDiscount').value || '0'
    );

    formData.append(
        'stream_slots',
        document.getElementById('gameSlots').value
    );

    // TAMBAHKAN GAMBAR JIKA DIPILIH
    if (gameCoverInput.files.length > 0) {
        formData.append('cover', gameCoverInput.files[0]);
    }

    const submitButton = gameForm.querySelector(
        'button[type="submit"]'
    );

    try {
        if (submitButton) submitButton.disabled = true;

        const response = await fetch(
            isEditing
                ? `/api/games/${editingGameId}`
                : '/api/games',
            {
                method: isEditing ? 'PUT' : 'POST',

                headers: {
                    Authorization: `Bearer ${token}`
                },

                body: formData
            }
        );

        const result = await response.json();

        if (!response.ok) {
            throw new Error(
                result.message ||
                result.error ||
                'Gagal menyimpan game.'
            );
        }

        alert(
            isEditing
                ? 'Game berhasil diperbarui!'
                : 'Game berhasil ditambahkan!'
        );

        editingGameId = null;

        gameForm.reset();
        resetCoverPreview();

        gameFormContainer.hidden = true;

        await loadGames();

    } catch (error) {
        console.error('Gagal menyimpan game:', error);
        alert(error.message);

    } finally {
        if (submitButton) submitButton.disabled = false;
    }
});
    // ---------- LOGOUT ----------
    document.getElementById('logoutBtn').addEventListener('click', () => {
        localStorage.removeItem('session');
        window.location.href = '/';
    });

    // ---------- NAVIGASI ADMIN ----------
const navLinks = document.querySelectorAll('[data-page]');

const sections = {
    dashboard: document.getElementById('dashboardSection'),
    games: document.getElementById('gamesSection'),
    users: document.getElementById('usersSection'),
    rentals: document.getElementById('rentalsSection'),
    payments: document.getElementById('paymentsSection')
};

navLinks.forEach(link => {
    link.addEventListener('click', function(e) {
        e.preventDefault();

        const page = this.dataset.page;

        if (!sections[page]) return;

        currentPage = page;

        // Sembunyikan seluruh halaman
        Object.values(sections).forEach(section => {
            if (section) section.hidden = true;
        });

        // Tampilkan halaman yang dipilih
        sections[page].hidden = false;

        // Perbarui menu aktif
        navLinks.forEach(item => {
            item.classList.remove('active');
        });

        this.classList.add('active');

        // Muat data sesuai halaman
        switch (page) {
            case 'dashboard':
                loadDashboard();
                break;

            case 'games':
                loadGames();
                break;

            case 'users':
                loadUsers();
                break;

            case 'rentals':
                loadRentals();
                break;

            case 'payments':
                loadPayments();
                break;
        }
    });
});
    // ---------- JALANKAN DASHBOARD ----------
    loadDashboard();
    // ---------- AUTO REFRESH NOTIFIKASI ----------
setInterval(() => {
    // Jangan melakukan request jika admin sedang membuka halaman lain
    if (currentPage !== 'dashboard') return;

    loadAdminNotifications();
    loadPaymentNotifications();

}, 30000);

    // TANDAI SEMUA NOTIFIKASI SUDAH DIBACA

const markAllBtn = document.getElementById('markAllNotificationsRead');

if (markAllBtn) {
    markAllBtn.addEventListener('click', async () => {
        try {
            markAllBtn.disabled = true;

            const response = await fetch(
                '/api/admin/notifications/read-all',
                {
                    method: 'POST',
                    headers: {
                        Authorization: `Bearer ${token}`
                    }
                }
            );

            const result = await response.json();

            if (!response.ok) {
                throw new Error(
                    result.message || 'Gagal menandai semua notifikasi.'
                );
            }

            await loadAdminNotifications();

        } catch (error) {
            console.error(error);
            alert(error.message);

        } finally {
            markAllBtn.disabled = false;
        }
    });
}

// TANDAI SEMUA NOTIFIKASI PEMBAYARAN SUDAH DIBACA
const markAllPaymentBtn = document.getElementById(
    'markAllPaymentNotificationsRead'
);

if (markAllPaymentBtn) {
    markAllPaymentBtn.addEventListener('click', async () => {
        try {
            markAllPaymentBtn.disabled = true;

            const response = await fetch(
                '/api/admin/payment-notifications/read-all',
                {
                    method: 'POST',
                    headers: {
                        Authorization: `Bearer ${token}`
                    }
                }
            );

            const result = await response.json();

            if (!response.ok) {
                throw new Error(
                    result.message || 'Gagal menandai semua pembayaran.'
                );
            }

            await loadPaymentNotifications();

        } catch (error) {
            console.error(error);
            alert(error.message);

        } finally {
            markAllPaymentBtn.disabled = false;
        }
    });
}


}

// ---------- LOAD GAME TERPOPULER ----------

async function loadPopularGames() {
    const table = document.getElementById('popularGamesTable');

    if (!table) return;

    try {
        const response = await fetch('/api/admin/popular-games', {
            headers: {
                Authorization: `Bearer ${token}`
            }
        });

        if (handleUnauthorized(response)) return;

        const games = await response.json();

        if (!response.ok) {
            throw new Error(games.message || 'Gagal memuat game terpopuler.');
        }

        if (games.length === 0) {
            table.innerHTML = `
                <tr>
                    <td colspan="3">Belum ada data game.</td>
                </tr>
            `;
            return;
        }

        table.innerHTML = games.map((game, index) => `
            <tr>
                <td>
                    <strong>${index + 1}</strong>
                </td>
                <td>${escapeHTML(game.title)}</td>
                <td>
                    <strong>${Number(game.total_rentals)}</strong> kali
                </td>
            </tr>
        `).join('');

    } catch (error) {
        console.error('Gagal memuat game terpopuler:', error);

        table.innerHTML = `
            <tr>
                <td colspan="3">Gagal memuat data game.</td>
            </tr>
        `;
    }
}

// ---------- LOAD AKTIVITAS PENYEWAAN TERBARU ----------

async function loadRecentRentals() {
    const table = document.getElementById('recentRentalsTable');

    if (!table) return;

    try {
        const response = await fetch('/api/admin/recent-rentals', {
            headers: {
                Authorization: `Bearer ${token}`
            }
        });

        if (handleUnauthorized(response)) return;

        const rentals = await response.json();

        if (!response.ok) {
            throw new Error(
                rentals.message || rentals.error || 'Gagal memuat aktivitas terbaru.'
            );
        }

        if (rentals.length === 0) {
            table.innerHTML = `
                <tr>
                    <td colspan="6">Belum ada aktivitas penyewaan.</td>
                </tr>
            `;
            return;
        }

        table.innerHTML = rentals.map(rental => `
                <tr>
                    <td><strong>#${escapeHTML(rental.id)}</strong></td>
                    <td>${escapeHTML(rental.user_name)}</td>
                    <td>${escapeHTML(rental.game_title)}</td>
                    <td>${formatDate(rental.start_time)}</td>
                    <td><strong class="game-price">Rp ${Number(rental.total_price).toLocaleString('id-ID')}</strong></td>
                    <td>${renderStatusBadge(rental.status)}</td>
                </tr>
            `).join('');

    } catch (error) {
        console.error('Gagal memuat aktivitas terbaru:', error);

        table.innerHTML = `
            <tr>
                <td colspan="6">Gagal memuat aktivitas terbaru.</td>
            </tr>
        `;
    }
}
// ---------- EXPORT EXCEL GLOBAL ----------

window.exportRentalsExcel = function () {
    if (typeof XLSX === 'undefined') {
        alert('Library Excel belum dimuat!');
        return;
    }

    const tbody = document.getElementById('rentalsTable');
    const table = tbody?.closest('table');
    const rows = tbody?.querySelectorAll('tr') || [];
    const hasData = rows.length > 0 && !(rows.length === 1 && rows[0].querySelector('td[colspan]'));

    if (!table || !hasData) {
        alert('Tidak ada data penyewaan untuk diekspor.');
        return;
    }

    const clonedTable = table.cloneNode(true);
    const headerCells = clonedTable.querySelectorAll('thead th');
    const actionColIndex = Array.from(headerCells).findIndex(
        th => th.textContent.trim().toLowerCase() === 'aksi'
    );
    if (actionColIndex !== -1) {
        clonedTable.querySelectorAll('tr').forEach(tr => {
            const cell = tr.children[actionColIndex];
            if (cell) cell.remove();
        });
    }

    const workbook = XLSX.utils.table_to_book(clonedTable, {
        sheet: 'Data Penyewaan'
    });

    XLSX.writeFile(workbook, 'Laporan_Penyewaan_ZexaPlay.xlsx');
};

window.exportPaymentsExcel = function () {
    if (typeof XLSX === 'undefined') {
        alert('Library Excel belum dimuat!');
        return;
    }

    const tbody = document.getElementById('paymentsTable');
    const table = tbody?.closest('table');
    const rows = tbody?.querySelectorAll('tr') || [];
    const hasData = rows.length > 0 && !(rows.length === 1 && rows[0].querySelector('td[colspan]'));

    if (!table || !hasData) {
        alert('Tidak ada data pembayaran untuk diekspor.');
        return;
    }

    const workbook = XLSX.utils.table_to_book(table, {
        sheet: 'Data Pembayaran'
    });

    XLSX.writeFile(workbook, 'Laporan_Pembayaran_ZexaPlay.xlsx');
};