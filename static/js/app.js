const API_BASE = '';

let currentDevice = null;
let currentPage = 1;
let perPage = 10;
let totalPages = 1;
let requestLock = {};
let currentNotificationPage = 1;
let currentReservationsPage = 1;
let currentUsersPage = 1;
let highRiskOnly = false;

document.addEventListener('DOMContentLoaded', () => {
    initNavigation();
    loadDevices();
    loadNotifications();
    initEventListeners();
    startPeriodicRefresh();
});

function startPeriodicRefresh() {
    setInterval(() => {
        if (!document.hidden) {
            loadNotifications(true);
        }
    }, 60000);
}

function initNavigation() {
    const tabs = document.querySelectorAll('.nav-tab');
    tabs.forEach(tab => {
        tab.addEventListener('click', () => {
            tabs.forEach(t => t.classList.remove('active'));
            tab.classList.add('active');
            
            const tabName = tab.dataset.tab;
            document.querySelectorAll('.section').forEach(section => {
                section.classList.remove('active');
            });
            document.getElementById(`${tabName}-section`).classList.add('active');
            
            switch (tabName) {
                case 'devices':
                    loadDevices();
                    break;
                case 'reservations':
                    loadReservations();
                    break;
                case 'overdue':
                    loadOverdueList();
                    break;
                case 'users':
                    loadUserStats();
                    break;
                case 'maintenance':
                    loadMaintenanceReminders();
                    break;
            }
        });
    });
}

function initEventListeners() {
    document.getElementById('device-search').addEventListener('input', debounce(handleSearch, 300));
    document.getElementById('add-device-form').addEventListener('submit', handleAddDevice);
    document.getElementById('search-by-id-btn').addEventListener('click', handleSearchById);
    document.getElementById('search-by-id-input').addEventListener('keypress', (e) => {
        if (e.key === 'Enter') handleSearchById();
    });
    
    document.querySelector('.modal-close').addEventListener('click', closeModal);
    document.getElementById('device-detail-modal').addEventListener('click', (e) => {
        if (e.target.id === 'device-detail-modal') closeModal();
    });
    
    document.getElementById('borrow-btn').addEventListener('click', handleBorrow);
    document.getElementById('return-btn').addEventListener('click', handleReturn);
    document.getElementById('download-qr-btn').addEventListener('click', downloadQRCode);
    document.getElementById('create-reservation-btn').addEventListener('click', handleCreateReservation);
    
    document.getElementById('borrower-name').addEventListener('input', updateExpectedReturnTime);
    
    document.querySelectorAll('.modal-tab').forEach(tab => {
        tab.addEventListener('click', handleModalTabClick);
    });
    
    document.getElementById('notification-btn').addEventListener('click', toggleNotificationPanel);
    document.getElementById('mark-all-read-btn').addEventListener('click', handleMarkAllRead);
    
    document.getElementById('high-risk-only').addEventListener('change', (e) => {
        highRiskOnly = e.target.checked;
        currentUsersPage = 1;
        loadUserStats();
    });
}

function debounce(func, wait) {
    let timeout;
    return function executedFunction(...args) {
        const later = () => {
            clearTimeout(timeout);
            func(...args);
        };
        clearTimeout(timeout);
        timeout = setTimeout(later, wait);
    };
}

function acquireLock(key) {
    if (requestLock[key]) {
        return false;
    }
    requestLock[key] = true;
    return true;
}

function releaseLock(key) {
    requestLock[key] = false;
}

function escapeHtml(text) {
    if (!text) return '';
    const div = document.createElement('div');
    div.textContent = text;
    return div.innerHTML;
}

function formatTime(isoString) {
    if (!isoString) return '未知时间';
    
    let date;
    if (isoString.endsWith('Z')) {
        date = new Date(isoString);
    } else {
        date = new Date(isoString + 'Z');
    }
    
    if (isNaN(date.getTime())) {
        return '未知时间';
    }
    
    return date.toLocaleString('zh-CN', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
        hour: '2-digit',
        minute: '2-digit'
    });
}

function formatDate(isoString) {
    if (!isoString) return '未知日期';
    
    let date;
    if (isoString.endsWith('Z')) {
        date = new Date(isoString);
    } else {
        date = new Date(isoString + 'Z');
    }
    
    if (isNaN(date.getTime())) {
        return '未知日期';
    }
    
    return date.toLocaleDateString('zh-CN', {
        year: 'numeric',
        month: '2-digit',
        day: '2-digit'
    });
}

function getRiskBadge(riskLevel) {
    const badges = {
        'low': '<span class="risk-badge risk-low">低风险</span>',
        'medium': '<span class="risk-badge risk-medium">中风险</span>',
        'high': '<span class="risk-badge risk-high">高风险</span>'
    };
    return badges[riskLevel] || '<span class="risk-badge risk-low">正常</span>';
}

function getTypeIcon(type) {
    const icons = {
        'overdue': '⚠️',
        'due_soon': '⏰',
        'maintenance': '🔧',
        'reservation': '📅'
    };
    return icons[type] || '📢';
}

async function loadDevices() {
    try {
        const search = document.getElementById('device-search').value.trim();
        const queryParams = new URLSearchParams({
            page: currentPage,
            per_page: perPage
        });
        if (search) {
            queryParams.append('search', search);
        }
        
        const response = await fetch(`${API_BASE}/api/devices?${queryParams.toString()}`);
        const data = await response.json();
        
        renderDevices(data.devices);
        updateStats(data.stats);
        updatePagination(data.pagination);
    } catch (error) {
        console.error('Error loading devices:', error);
        showToast('加载设备列表失败', 'error');
    }
}

function renderDevices(devices) {
    const container = document.getElementById('devices-list');
    
    if (!devices || devices.length === 0) {
        container.innerHTML = `
            <div class="empty-state" style="grid-column: 1 / -1;">
                <h3>暂无设备</h3>
                <p>点击"添加设备"来创建新设备</p>
            </div>
        `;
        return;
    }
    
    container.innerHTML = devices.map(device => {
        const maintenanceInfo = device.maintenance_cycle_days > 0 ? 
            `<div class="device-maintenance">保养周期: ${device.maintenance_cycle_days}天</div>` : '';
        
        return `
        <div class="device-card" data-id="${device.id}">
            <div class="device-card-header">
                <span class="device-id">${escapeHtml(device.device_id)}</span>
                <span class="device-status ${device.status}">
                    ${device.status === 'available' ? '在库' : '借出'}
                </span>
            </div>
            <div class="device-name">${escapeHtml(device.name)}</div>
            ${device.model ? `<div class="device-model">型号: ${escapeHtml(device.model)}</div>` : ''}
            ${maintenanceInfo}
            ${device.status === 'borrowed' && device.current_borrower ? 
                `<div class="device-borrower">当前借用人: ${escapeHtml(device.current_borrower)}</div>` : ''
            }
        </div>
    `}).join('');
    
    container.querySelectorAll('.device-card').forEach(card => {
        card.addEventListener('click', () => {
            const id = parseInt(card.dataset.id);
            openDeviceDetail(id);
        });
    });
}

function updateStats(stats) {
    document.getElementById('available-count').textContent = stats.available || 0;
    document.getElementById('borrowed-count').textContent = stats.borrowed || 0;
    document.getElementById('overdue-count').textContent = stats.overdue || 0;
}

function updatePagination(pagination) {
    currentPage = pagination.page;
    perPage = pagination.per_page;
    totalPages = pagination.total_pages;
    
    let paginationHtml = '';
    
    if (totalPages > 1) {
        paginationHtml = '<div class="pagination">';
        
        paginationHtml += `<button class="page-btn ${currentPage <= 1 ? 'disabled' : ''}" data-page="${currentPage - 1}">上一页</button>`;
        
        const startPage = Math.max(1, currentPage - 2);
        const endPage = Math.min(totalPages, currentPage + 2);
        
        if (startPage > 1) {
            paginationHtml += `<button class="page-btn" data-page="1">1</button>`;
            if (startPage > 2) {
                paginationHtml += '<span class="page-ellipsis">...</span>';
            }
        }
        
        for (let i = startPage; i <= endPage; i++) {
            paginationHtml += `<button class="page-btn ${i === currentPage ? 'active' : ''}" data-page="${i}">${i}</button>`;
        }
        
        if (endPage < totalPages) {
            if (endPage < totalPages - 1) {
                paginationHtml += '<span class="page-ellipsis">...</span>';
            }
            paginationHtml += `<button class="page-btn" data-page="${totalPages}">${totalPages}</button>`;
        }
        
        paginationHtml += `<button class="page-btn ${currentPage >= totalPages ? 'disabled' : ''}" data-page="${currentPage + 1}">下一页</button>`;
        
        paginationHtml += '</div>';
    }
    
    const container = document.getElementById('devices-list');
    const existingPagination = container.querySelector('.pagination');
    if (existingPagination) {
        existingPagination.remove();
    }
    
    if (paginationHtml) {
        container.insertAdjacentHTML('afterend', paginationHtml);
        
        document.querySelectorAll('.pagination .page-btn:not(.disabled)').forEach(btn => {
            btn.addEventListener('click', () => {
                const page = parseInt(btn.dataset.page);
                if (page >= 1 && page <= totalPages && page !== currentPage) {
                    currentPage = page;
                    loadDevices();
                }
            });
        });
    }
}

function handleSearch() {
    currentPage = 1;
    loadDevices();
}

async function handleAddDevice(e) {
    e.preventDefault();
    
    const lockKey = 'add_device';
    if (!acquireLock(lockKey)) {
        showToast('请稍候，正在处理...', 'error');
        return;
    }
    
    const deviceId = document.getElementById('add-device-id').value.trim();
    const name = document.getElementById('add-device-name').value.trim();
    const model = document.getElementById('add-device-model').value.trim();
    const defaultDays = parseInt(document.getElementById('add-default-days').value);
    const maintenanceCycle = parseInt(document.getElementById('add-maintenance-cycle').value);
    const description = document.getElementById('add-device-desc').value.trim();
    
    if (!deviceId || !name) {
        releaseLock(lockKey);
        showToast('设备编号和名称不能为空', 'error');
        return;
    }
    
    try {
        const response = await fetch(`${API_BASE}/api/devices`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                device_id: deviceId,
                name: name,
                model: model,
                default_borrow_days: defaultDays,
                maintenance_cycle_days: maintenanceCycle,
                description: description
            })
        });
        
        releaseLock(lockKey);
        
        if (response.ok) {
            showToast('设备添加成功', 'success');
            document.getElementById('add-device-form').reset();
            document.getElementById('add-default-days').value = 3;
            document.getElementById('add-maintenance-cycle').value = 0;
            currentPage = 1;
            loadDevices();
            document.querySelector('[data-tab="devices"]').click();
        } else {
            const data = await response.json();
            showToast(data.error || '添加失败', 'error');
        }
    } catch (error) {
        releaseLock(lockKey);
        console.error('Error adding device:', error);
        showToast('添加设备失败', 'error');
    }
}

async function handleSearchById() {
    const deviceId = document.getElementById('search-by-id-input').value.trim();
    
    if (!deviceId) {
        showToast('请输入设备编号', 'error');
        return;
    }
    
    try {
        const queryParams = new URLSearchParams({
            device_id: deviceId
        });
        
        const response = await fetch(`${API_BASE}/api/devices/search?${queryParams.toString()}`);
        
        if (response.ok) {
            const data = await response.json();
            showDeviceDetail(data);
        } else {
            const error = await response.json();
            showToast(error.error || '设备不存在', 'error');
        }
    } catch (error) {
        console.error('Error searching device:', error);
        showToast('搜索失败', 'error');
    }
}

async function openDeviceDetail(id) {
    try {
        const response = await fetch(`${API_BASE}/api/devices/${id}`);
        
        if (response.ok) {
            const data = await response.json();
            showDeviceDetail(data);
        } else {
            showToast('获取设备详情失败', 'error');
        }
    } catch (error) {
        console.error('Error getting device detail:', error);
        showToast('获取设备详情失败', 'error');
    }
}

function showDeviceDetail(data) {
    currentDevice = data.device;
    const logs = data.logs;
    const reservations = data.reservations;
    const userStat = data.current_borrower_stat;
    
    document.getElementById('modal-device-name').textContent = escapeHtml(currentDevice.name);
    document.getElementById('modal-device-id').textContent = escapeHtml(currentDevice.device_id);
    document.getElementById('modal-device-model').textContent = escapeHtml(currentDevice.model) || '无';
    document.getElementById('modal-device-status').textContent = currentDevice.status === 'available' ? '在库' : '借出';
    document.getElementById('modal-device-desc').textContent = escapeHtml(currentDevice.description) || '无';
    document.getElementById('modal-default-days').textContent = `${currentDevice.default_borrow_days} 天`;
    
    const borrowerRow = document.getElementById('modal-borrower-row');
    const borrowerSpan = document.getElementById('modal-borrower');
    const riskRow = document.getElementById('modal-risk-row');
    const riskLevel = document.getElementById('modal-risk-level');
    
    if (currentDevice.status === 'borrowed' && currentDevice.current_borrower) {
        borrowerRow.style.display = 'flex';
        borrowerSpan.textContent = escapeHtml(currentDevice.current_borrower);
        
        if (userStat) {
            riskRow.style.display = 'flex';
            riskLevel.innerHTML = getRiskBadge(userStat.risk_level);
        } else {
            riskRow.style.display = 'none';
        }
    } else {
        borrowerRow.style.display = 'none';
        riskRow.style.display = 'none';
    }
    
    const maintenanceRow = document.getElementById('modal-maintenance-row');
    const nextMaintenanceRow = document.getElementById('modal-next-maintenance-row');
    
    if (currentDevice.maintenance_cycle_days > 0) {
        maintenanceRow.style.display = 'flex';
        document.getElementById('modal-maintenance-cycle').textContent = `${currentDevice.maintenance_cycle_days} 天`;
        
        if (currentDevice.next_maintenance_date) {
            nextMaintenanceRow.style.display = 'flex';
            document.getElementById('modal-next-maintenance').textContent = formatDate(currentDevice.next_maintenance_date);
        } else {
            nextMaintenanceRow.style.display = 'none';
        }
    } else {
        maintenanceRow.style.display = 'none';
        nextMaintenanceRow.style.display = 'none';
    }
    
    const borrowForm = document.getElementById('borrow-form');
    const returnForm = document.getElementById('return-form');
    const borrowBtn = document.getElementById('borrow-btn');
    const returnBtn = document.getElementById('return-btn');
    
    borrowBtn.disabled = false;
    returnBtn.disabled = false;
    borrowBtn.textContent = '借出设备';
    returnBtn.textContent = '归还设备';
    
    if (currentDevice.status === 'available') {
        borrowForm.style.display = 'block';
        returnForm.style.display = 'none';
        document.getElementById('borrower-name').value = '';
        document.getElementById('expected-return-info').style.display = 'none';
    } else {
        borrowForm.style.display = 'none';
        returnForm.style.display = 'block';
        
        if (logs && logs.length > 0) {
            const latestBorrow = logs.find(l => l.action === 'borrow');
            if (latestBorrow && latestBorrow.expected_return_time) {
                document.getElementById('current-expected-return-time').textContent = formatTime(latestBorrow.expected_return_time);
                document.getElementById('current-expected-return-info').style.display = 'flex';
            } else {
                document.getElementById('current-expected-return-info').style.display = 'none';
            }
        }
    }
    
    generateQRCode(currentDevice.device_id);
    renderModalReservations(reservations);
    renderModalLogs(logs);
    
    document.querySelectorAll('.modal-tab').forEach(tab => {
        tab.classList.remove('active');
        if (tab.dataset.modalTab === 'info') tab.classList.add('active');
    });
    document.querySelectorAll('.modal-tab-content').forEach(content => {
        content.classList.remove('active');
    });
    document.getElementById('modal-tab-info').classList.add('active');
    
    setDefaultReservationTimes();
    
    document.getElementById('device-detail-modal').classList.remove('hidden');
}

function setDefaultReservationTimes() {
    const now = new Date();
    now.setMinutes(now.getMinutes() - now.getMinutes() % 30 + 30);
    
    const startInput = document.getElementById('reservation-start');
    const endInput = document.getElementById('reservation-end');
    
    const formatLocal = (date) => {
        const year = date.getFullYear();
        const month = String(date.getMonth() + 1).padStart(2, '0');
        const day = String(date.getDate()).padStart(2, '0');
        const hours = String(date.getHours()).padStart(2, '0');
        const minutes = String(date.getMinutes()).padStart(2, '0');
        return `${year}-${month}-${day}T${hours}:${minutes}`;
    };
    
    const endTime = new Date(now.getTime() + 2 * 60 * 60 * 1000);
    
    startInput.value = formatLocal(now);
    endInput.value = formatLocal(endTime);
}

function updateExpectedReturnTime() {
    const borrower = document.getElementById('borrower-name').value.trim();
    const infoDiv = document.getElementById('expected-return-info');
    const timeSpan = document.getElementById('expected-return-time');
    
    if (borrower && currentDevice) {
        const now = new Date();
        const expectedTime = new Date(now.getTime() + currentDevice.default_borrow_days * 24 * 60 * 60 * 1000);
        timeSpan.textContent = expectedTime.toLocaleString('zh-CN');
        infoDiv.style.display = 'flex';
    } else {
        infoDiv.style.display = 'none';
    }
}

function generateQRCode(deviceId) {
    const canvas = document.getElementById('qr-canvas');
    const baseUrl = window.location.origin;
    const encodedDeviceId = encodeURIComponent(deviceId);
    const qrUrl = `${baseUrl}/#device-${encodedDeviceId}`;
    
    QRCode.toCanvas(canvas, qrUrl, {
        width: 200,
        margin: 2,
        color: {
            dark: '#000000',
            light: '#ffffff'
        }
    }, function(error) {
        if (error) {
            console.error('QR code generation error:', error);
        }
    });
}

function downloadQRCode() {
    if (!currentDevice) return;
    const canvas = document.getElementById('qr-canvas');
    const link = document.createElement('a');
    link.download = `设备二维码-${currentDevice.device_id.replace(/[\\/:*?"<>|]/g, '_')}.png`;
    link.href = canvas.toDataURL();
    link.click();
}

function handleModalTabClick(e) {
    const tab = e.target;
    const tabName = tab.dataset.modalTab;
    
    document.querySelectorAll('.modal-tab').forEach(t => t.classList.remove('active'));
    tab.classList.add('active');
    
    document.querySelectorAll('.modal-tab-content').forEach(content => {
        content.classList.remove('active');
    });
    document.getElementById(`modal-tab-${tabName}`).classList.add('active');
}

function renderModalReservations(reservations) {
    const container = document.getElementById('modal-reservations-list');
    
    if (!reservations || reservations.length === 0) {
        container.innerHTML = `
            <div class="empty-state" style="padding: 30px;">
                <h3>暂无预约记录</h3>
            </div>
        `;
        return;
    }
    
    container.innerHTML = reservations.map(res => `
        <div class="list-item">
            <div class="list-item-content">
                <div class="list-item-title">${escapeHtml(res.reserver)}</div>
                <div class="list-item-subtitle">
                    ${formatTime(res.start_time)} - ${formatTime(res.end_time)}
                </div>
            </div>
            <div class="list-item-actions">
                <span class="reservation-status ${res.status}">${getReservationStatusText(res.status)}</span>
                ${res.status === 'pending' ? `<button class="btn btn-danger btn-small cancel-reservation-btn" data-id="${res.id}">取消</button>` : ''}
            </div>
        </div>
    `).join('');
    
    container.querySelectorAll('.cancel-reservation-btn').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const id = parseInt(btn.dataset.id);
            handleCancelReservation(id);
        });
    });
}

function renderModalLogs(logs) {
    const container = document.getElementById('modal-logs-list');
    
    if (!logs || logs.length === 0) {
        container.innerHTML = `
            <div class="empty-state" style="padding: 30px;">
                <h3>暂无借用记录</h3>
            </div>
        `;
        return;
    }
    
    container.innerHTML = logs.map(log => `
        <div class="list-item">
            <div class="list-item-content">
                <div class="list-item-title">
                    ${escapeHtml(log.borrower)}
                    ${log.is_overdue ? '<span class="overdue-badge">逾期</span>' : ''}
                </div>
                <div class="list-item-subtitle">
                    ${formatTime(log.timestamp)}
                    ${log.expected_return_time ? ` | 预计归还: ${formatTime(log.expected_return_time)}` : ''}
                    ${log.is_overdue ? ` | 逾期 ${log.overdue_hours.toFixed(1)} 小时` : ''}
                </div>
            </div>
            <div class="list-item-actions">
                <span class="log-action ${log.action}">
                    ${log.action === 'borrow' ? '借出' : '归还'}
                </span>
            </div>
        </div>
    `).join('');
}

function getReservationStatusText(status) {
    const texts = {
        'pending': '待确认',
        'confirmed': '已确认',
        'cancelled': '已取消',
        'completed': '已完成'
    };
    return texts[status] || status;
}

async function handleCreateReservation() {
    if (!currentDevice) return;
    
    const lockKey = `reservation_${currentDevice.id}`;
    if (!acquireLock(lockKey)) {
        showToast('请稍候，正在处理...', 'error');
        return;
    }
    
    const reserver = document.getElementById('reservation-name').value.trim();
    const startVal = document.getElementById('reservation-start').value;
    const endVal = document.getElementById('reservation-end').value;
    
    if (!reserver) {
        releaseLock(lockKey);
        showToast('请输入预约人姓名', 'error');
        return;
    }
    
    if (!startVal || !endVal) {
        releaseLock(lockKey);
        showToast('请选择预约时间', 'error');
        return;
    }
    
    const startTime = new Date(startVal);
    const endTime = new Date(endVal);
    
    if (endTime <= startTime) {
        releaseLock(lockKey);
        showToast('结束时间必须晚于开始时间', 'error');
        return;
    }
    
    try {
        const response = await fetch(`${API_BASE}/api/reservations`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                device_id: currentDevice.device_id,
                reserver: reserver,
                start_time: startTime.toISOString(),
                end_time: endTime.toISOString()
            })
        });
        
        releaseLock(lockKey);
        
        if (response.ok) {
            showToast('预约成功', 'success');
            document.getElementById('reservation-name').value = '';
            openDeviceDetail(currentDevice.id);
        } else {
            const data = await response.json();
            showToast(data.error || '预约失败', 'error');
        }
    } catch (error) {
        releaseLock(lockKey);
        console.error('Error creating reservation:', error);
        showToast('预约失败', 'error');
    }
}

async function handleCancelReservation(id) {
    if (!confirm('确定要取消这个预约吗？')) return;
    
    try {
        const response = await fetch(`${API_BASE}/api/reservations/${id}`, {
            method: 'DELETE'
        });
        
        if (response.ok) {
            showToast('预约已取消', 'success');
            if (currentDevice) {
                openDeviceDetail(currentDevice.id);
            }
        } else {
            const data = await response.json();
            showToast(data.error || '取消失败', 'error');
        }
    } catch (error) {
        console.error('Error cancelling reservation:', error);
        showToast('取消失败', 'error');
    }
}

async function handleBorrow() {
    if (!currentDevice) return;
    
    const lockKey = `borrow_${currentDevice.id}`;
    if (!acquireLock(lockKey)) {
        showToast('请稍候，正在处理...', 'error');
        return;
    }
    
    const borrowBtn = document.getElementById('borrow-btn');
    borrowBtn.disabled = true;
    borrowBtn.textContent = '处理中...';
    
    const borrower = document.getElementById('borrower-name').value.trim();
    
    if (!borrower) {
        releaseLock(lockKey);
        borrowBtn.disabled = false;
        borrowBtn.textContent = '借出设备';
        showToast('请输入借用人姓名', 'error');
        return;
    }
    
    try {
        const response = await fetch(`${API_BASE}/api/borrow/${currentDevice.id}`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            },
            body: JSON.stringify({
                borrower: borrower
            })
        });
        
        releaseLock(lockKey);
        borrowBtn.disabled = false;
        borrowBtn.textContent = '借出设备';
        
        if (response.ok) {
            const data = await response.json();
            showToast(`设备借出成功，预计归还时间: ${formatTime(data.expected_return_time)}`, 'success');
            currentPage = 1;
            loadDevices();
            loadNotifications();
            openDeviceDetail(currentDevice.id);
        } else {
            const data = await response.json();
            showToast(data.error || '借出失败', 'error');
        }
    } catch (error) {
        releaseLock(lockKey);
        borrowBtn.disabled = false;
        borrowBtn.textContent = '借出设备';
        console.error('Error borrowing device:', error);
        showToast('借出失败', 'error');
    }
}

async function handleReturn() {
    if (!currentDevice) return;
    
    const lockKey = `return_${currentDevice.id}`;
    if (!acquireLock(lockKey)) {
        showToast('请稍候，正在处理...', 'error');
        return;
    }
    
    const returnBtn = document.getElementById('return-btn');
    returnBtn.disabled = true;
    returnBtn.textContent = '处理中...';
    
    try {
        const response = await fetch(`${API_BASE}/api/return/${currentDevice.id}`, {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json'
            }
        });
        
        releaseLock(lockKey);
        returnBtn.disabled = false;
        returnBtn.textContent = '归还设备';
        
        if (response.ok) {
            const data = await response.json();
            if (data.is_overdue) {
                showToast(`设备归还成功，逾期 ${data.overdue_hours} 小时`, 'warning');
            } else {
                showToast('设备归还成功', 'success');
            }
            currentPage = 1;
            loadDevices();
            loadNotifications();
            openDeviceDetail(currentDevice.id);
        } else {
            const data = await response.json();
            showToast(data.error || '归还失败', 'error');
        }
    } catch (error) {
        releaseLock(lockKey);
        returnBtn.disabled = false;
        returnBtn.textContent = '归还设备';
        console.error('Error returning device:', error);
        showToast('归还失败', 'error');
    }
}

function closeModal() {
    document.getElementById('device-detail-modal').classList.add('hidden');
    currentDevice = null;
}

async function loadNotifications(silent = false) {
    try {
        const queryParams = new URLSearchParams({
            page: currentNotificationPage,
            per_page: 50,
            unread_only: 'false',
            not_dismissed: 'true'
        });
        
        const response = await fetch(`${API_BASE}/api/notifications?${queryParams.toString()}`);
        const data = await response.json();
        
        updateNotificationBadge(data.unread_count);
        renderNotifications(data.notifications);
    } catch (error) {
        if (!silent) {
            console.error('Error loading notifications:', error);
        }
    }
}

function updateNotificationBadge(count) {
    const badge = document.getElementById('notification-badge');
    if (count > 0) {
        badge.textContent = count > 99 ? '99+' : count;
        badge.style.display = 'inline-flex';
    } else {
        badge.style.display = 'none';
    }
}

function renderNotifications(notifications) {
    const container = document.getElementById('notification-list');
    
    if (!notifications || notifications.length === 0) {
        container.innerHTML = `
            <div class="empty-state" style="padding: 20px;">
                <h3>暂无通知</h3>
            </div>
        `;
        return;
    }
    
    container.innerHTML = notifications.map(notif => `
        <div class="notification-item ${notif.is_read ? '' : 'unread'}" data-id="${notif.id}">
            <div class="notification-icon">${getTypeIcon(notif.type)}</div>
            <div class="notification-content">
                <div class="notification-title">${escapeHtml(notif.title)}</div>
                <div class="notification-message">${escapeHtml(notif.message)}</div>
                <div class="notification-time">${formatTime(notif.created_at)}</div>
            </div>
            <div class="notification-actions">
                <button class="btn-small dismiss-notification" data-id="${notif.id}">×</button>
            </div>
        </div>
    `).join('');
    
    container.querySelectorAll('.notification-item').forEach(item => {
        item.addEventListener('click', (e) => {
            if (e.target.classList.contains('dismiss-notification')) return;
            const id = parseInt(item.dataset.id);
            markNotificationRead(id);
        });
    });
    
    container.querySelectorAll('.dismiss-notification').forEach(btn => {
        btn.addEventListener('click', (e) => {
            e.stopPropagation();
            const id = parseInt(btn.dataset.id);
            dismissNotification(id);
        });
    });
}

async function markNotificationRead(id) {
    try {
        await fetch(`${API_BASE}/api/notifications/${id}/read`, {
            method: 'POST'
        });
        loadNotifications();
    } catch (error) {
        console.error('Error marking notification read:', error);
    }
}

async function dismissNotification(id) {
    try {
        await fetch(`${API_BASE}/api/notifications/${id}/dismiss`, {
            method: 'POST'
        });
        loadNotifications();
    } catch (error) {
        console.error('Error dismissing notification:', error);
    }
}

async function handleMarkAllRead() {
    try {
        await fetch(`${API_BASE}/api/notifications/read-all`, {
            method: 'POST'
        });
        showToast('已全部标记为已读', 'success');
        loadNotifications();
    } catch (error) {
        console.error('Error marking all read:', error);
        showToast('操作失败', 'error');
    }
}

function toggleNotificationPanel() {
    const panel = document.getElementById('notification-panel');
    panel.classList.toggle('hidden');
}

async function loadReservations() {
    try {
        const queryParams = new URLSearchParams({
            page: currentReservationsPage,
            per_page: 50
        });
        
        const response = await fetch(`${API_BASE}/api/reservations?${queryParams.toString()}`);
        const data = await response.json();
        
        renderReservations(data.reservations);
    } catch (error) {
        console.error('Error loading reservations:', error);
        showToast('加载预约列表失败', 'error');
    }
}

function renderReservations(reservations) {
    const container = document.getElementById('reservations-list');
    
    if (!reservations || reservations.length === 0) {
        container.innerHTML = `
            <div class="empty-state" style="grid-column: 1 / -1;">
                <h3>暂无预约</h3>
                <p>在设备详情页可以创建新预约</p>
            </div>
        `;
        return;
    }
    
    container.innerHTML = reservations.map(res => `
        <div class="card">
            <div class="card-header">
                <span class="card-title">${escapeHtml(res.device_name)}</span>
                <span class="reservation-status ${res.status}">${getReservationStatusText(res.status)}</span>
            </div>
            <div class="card-content">
                <div class="info-row">
                    <span class="info-label">设备编号：</span>
                    <span class="info-value">${escapeHtml(res.device_id)}</span>
                </div>
                <div class="info-row">
                    <span class="info-label">预约人：</span>
                    <span class="info-value">${escapeHtml(res.reserver)}</span>
                </div>
                <div class="info-row">
                    <span class="info-label">预约时间：</span>
                    <span class="info-value">${formatTime(res.start_time)} - ${formatTime(res.end_time)}</span>
                </div>
            </div>
            <div class="card-actions">
                ${res.status === 'pending' ? `
                    <button class="btn btn-danger btn-small cancel-reservation-card-btn" data-id="${res.id}">取消预约</button>
                ` : ''}
            </div>
        </div>
    `).join('');
    
    container.querySelectorAll('.cancel-reservation-card-btn').forEach(btn => {
        btn.addEventListener('click', () => {
            const id = parseInt(btn.dataset.id);
            handleCancelReservation(id);
        });
    });
}

async function loadOverdueList() {
    try {
        const response = await fetch(`${API_BASE}/api/overdue-list`);
        const data = await response.json();
        
        renderOverdueList(data.overdue_list);
    } catch (error) {
        console.error('Error loading overdue list:', error);
        showToast('加载逾期列表失败', 'error');
    }
}

function renderOverdueList(overdueList) {
    const container = document.getElementById('overdue-list');
    
    if (!overdueList || overdueList.length === 0) {
        container.innerHTML = `
            <div class="empty-state" style="grid-column: 1 / -1;">
                <h3>暂无逾期设备</h3>
                <p>所有借出设备均按时归还</p>
            </div>
        `;
        return;
    }
    
    container.innerHTML = overdueList.map(item => `
        <div class="card card-warning">
            <div class="card-header">
                <span class="card-title">${escapeHtml(item.device_name)}</span>
                <span class="overdue-badge-large">逾期 ${item.overdue_days} 天</span>
            </div>
            <div class="card-content">
                <div class="info-row">
                    <span class="info-label">设备编号：</span>
                    <span class="info-value">${escapeHtml(item.device_id)}</span>
                </div>
                <div class="info-row">
                    <span class="info-label">借用人：</span>
                    <span class="info-value">
                        ${escapeHtml(item.borrower)}
                        ${getRiskBadge(item.user_risk)}
                    </span>
                </div>
                <div class="info-row">
                    <span class="info-label">借出时间：</span>
                    <span class="info-value">${formatTime(item.borrow_time)}</span>
                </div>
                <div class="info-row">
                    <span class="info-label">预计归还：</span>
                    <span class="info-value">${formatTime(item.expected_return_time)}</span>
                </div>
                <div class="info-row">
                    <span class="info-label">逾期时长：</span>
                    <span class="info-value overdue-text">${item.overdue_days} 天 ${(item.overdue_hours % 24).toFixed(1)} 小时</span>
                </div>
                <div class="info-row">
                    <span class="info-label">历史逾期：</span>
                    <span class="info-value">${item.user_overdue_count} 次</span>
                </div>
            </div>
        </div>
    `).join('');
}

async function loadUserStats() {
    try {
        const queryParams = new URLSearchParams({
            page: currentUsersPage,
            per_page: 50,
            high_risk_only: highRiskOnly.toString()
        });
        
        const response = await fetch(`${API_BASE}/api/user-stats?${queryParams.toString()}`);
        const data = await response.json();
        
        renderUserStats(data.user_stats);
    } catch (error) {
        console.error('Error loading user stats:', error);
        showToast('加载用户统计失败', 'error');
    }
}

function renderUserStats(userStats) {
    const container = document.getElementById('users-list');
    
    if (!userStats || userStats.length === 0) {
        container.innerHTML = `
            <div class="empty-state" style="grid-column: 1 / -1;">
                <h3>暂无用户数据</h3>
                <p>还没有用户借用过设备</p>
            </div>
        `;
        return;
    }
    
    container.innerHTML = userStats.map(stat => `
        <div class="card ${stat.is_high_risk ? 'card-warning' : ''}">
            <div class="card-header">
                <span class="card-title">${escapeHtml(stat.name)}</span>
                ${getRiskBadge(stat.risk_level)}
            </div>
            <div class="card-content">
                <div class="stat-row">
                    <div class="stat-item">
                        <div class="stat-number">${stat.total_borrows}</div>
                        <div class="stat-label">总借用</div>
                    </div>
                    <div class="stat-item">
                        <div class="stat-number">${stat.total_returns}</div>
                        <div class="stat-label">已归还</div>
                    </div>
                    <div class="stat-item">
                        <div class="stat-number ${stat.overdue_count > 0 ? 'overdue-text' : ''}">${stat.overdue_count}</div>
                        <div class="stat-label">逾期次数</div>
                    </div>
                </div>
                <div class="info-row">
                    <span class="info-label">逾期率：</span>
                    <span class="info-value ${stat.overdue_rate > 0.3 ? 'overdue-text' : ''}">${(stat.overdue_rate * 100).toFixed(1)}%</span>
                </div>
                ${stat.last_overdue_at ? `
                    <div class="info-row">
                        <span class="info-label">上次逾期：</span>
                        <span class="info-value">${formatDate(stat.last_overdue_at)}</span>
                    </div>
                ` : ''}
            </div>
        </div>
    `).join('');
}

async function loadMaintenanceReminders() {
    try {
        const response = await fetch(`${API_BASE}/api/maintenance-reminders`);
        const data = await response.json();
        
        renderMaintenanceReminders(data.reminders);
    } catch (error) {
        console.error('Error loading maintenance reminders:', error);
        showToast('加载保养提醒失败', 'error');
    }
}

function renderMaintenanceReminders(reminders) {
    const container = document.getElementById('maintenance-list');
    
    if (!reminders || reminders.length === 0) {
        container.innerHTML = `
            <div class="empty-state" style="grid-column: 1 / -1;">
                <h3>暂无保养提醒</h3>
                <p>所有设备保养状态正常</p>
            </div>
        `;
        return;
    }
    
    container.innerHTML = reminders.map(item => {
        let cardClass = 'card';
        let statusText = '';
        let statusClass = '';
        
        if (item.is_overdue) {
            cardClass = 'card card-danger';
            statusText = `已逾期 ${item.days_overdue} 天`;
            statusClass = 'maintenance-overdue';
        } else if (item.days_until <= 1) {
            cardClass = 'card card-warning';
            statusText = `即将到期`;
            statusClass = 'maintenance-soon';
        } else {
            statusText = `${item.days_until} 天后`;
            statusClass = 'maintenance-normal';
        }
        
        return `
        <div class="card ${cardClass}">
            <div class="card-header">
                <span class="card-title">${escapeHtml(item.device_name)}</span>
                <span class="maintenance-status ${statusClass}">${statusText}</span>
            </div>
            <div class="card-content">
                <div class="info-row">
                    <span class="info-label">设备编号：</span>
                    <span class="info-value">${escapeHtml(item.device_id)}</span>
                </div>
                ${item.model ? `
                    <div class="info-row">
                        <span class="info-label">型号：</span>
                        <span class="info-value">${escapeHtml(item.model)}</span>
                    </div>
                ` : ''}
                <div class="info-row">
                    <span class="info-label">保养周期：</span>
                    <span class="info-value">${item.maintenance_cycle_days} 天</span>
                </div>
                <div class="info-row">
                    <span class="info-label">下次保养日期：</span>
                    <span class="info-value">${formatDate(item.next_maintenance_date)}</span>
                </div>
                ${item.last_maintenance_date ? `
                    <div class="info-row">
                        <span class="info-label">上次保养日期：</span>
                        <span class="info-value">${formatDate(item.last_maintenance_date)}</span>
                    </div>
                ` : ''}
            </div>
        </div>
    `}).join('');
}

function showToast(message, type = 'success') {
    const toast = document.getElementById('toast');
    toast.textContent = message;
    toast.className = `toast ${type}`;
    
    setTimeout(() => {
        toast.classList.add('hidden');
    }, 3000);
}

window.addEventListener('hashchange', () => {
    const hash = window.location.hash;
    if (hash.startsWith('#device-')) {
        const encodedDeviceId = hash.replace('#device-', '');
        const deviceId = decodeURIComponent(encodedDeviceId);
        
        const queryParams = new URLSearchParams({
            device_id: deviceId
        });
        
        fetch(`${API_BASE}/api/devices/search?${queryParams.toString()}`)
            .then(response => response.json())
            .then(data => {
                if (data.device) {
                    showDeviceDetail(data);
                }
            })
            .catch(err => console.error('Error loading device from hash:', err));
    }
});

if (window.location.hash && window.location.hash.startsWith('#device-')) {
    const encodedDeviceId = window.location.hash.replace('#device-', '');
    const deviceId = decodeURIComponent(encodedDeviceId);
    
    const queryParams = new URLSearchParams({
        device_id: deviceId
    });
    
    fetch(`${API_BASE}/api/devices/search?${queryParams.toString()}`)
        .then(response => response.json())
        .then(data => {
            if (data.device) {
                showDeviceDetail(data);
            }
        })
        .catch(err => console.error('Error loading device from hash:', err));
}
