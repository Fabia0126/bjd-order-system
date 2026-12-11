
const ADMIN_CFG = window.BJD_ADMIN_CONFIG;
let supabaseClient = null;
try {
    if (!ADMIN_CFG) {
        document.addEventListener('DOMContentLoaded', () => { const e = document.getElementById('loginError'); e.textContent = '这个地址没有配置数据库，已停止连接'; e.style.display = 'block'; });
        throw new Error('no config');
    }
    if (typeof supabase !== 'undefined' && supabase.createClient) {
        supabaseClient = supabase.createClient(ADMIN_CFG.url, ADMIN_CFG.anonKey);
    } else if (typeof window.supabase !== 'undefined') {
        supabaseClient = window.supabase.createClient(ADMIN_CFG.url, ADMIN_CFG.anonKey);
    } else {
        alert('Supabase库未加载！请刷新页面');
    }
} catch (e) {
    if (ADMIN_CFG) alert('Supabase初始化失败: ' + e.message);
}

// 订单状态
const STATUS = {
    pending: '待审核',
    approved: '等待中',
    working: '正在施工',
    packing: '已确认待打包',
    completed: '订单完成',
    rejected: '已拒绝'
};

// 状态流转
const STATUS_FLOW = {
    pending: ['approved', 'rejected'],
    approved: ['working'],
    working: ['packing'],
    packing: ['completed'],
    completed: [],
    rejected: []
};

let currentFilter = 'all';
let allOrders = [];      // 已转义，只给模板渲染用
let rawOrders = [];      // 原始数据，导出/比对用
const esc = (v) => window.BJDSecurity.escapeHTML(v);
function escOrder(o) {
    const out = {};
    for (const [k, v] of Object.entries(o)) {
        out[k] = Array.isArray(v) ? v.map(x => (typeof x === 'string' ? esc(x) : x))
               : typeof v === 'string' ? esc(v) : v;
    }
    out._raw = o;
    return out;
}
let lastFetchOk = true;
let consecutiveFetchFails = 0;

// 获取订单
async function fetchOrders() {
    const gen = authGen;
    try {
        const { data, error } = await supabaseClient
            .from('orders')
            .select('*')
            .order('submit_time', { ascending: false });

        if (error) throw error;
        if (gen !== authGen) return;
        rawOrders = data || [];
        allOrders = rawOrders.map(escOrder);
        renderOrders(currentFilter);
        updateStats();
        loadTriplePending();
        consecutiveFetchFails = 0;
        if (!lastFetchOk) {
            lastFetchOk = true;
            hideNetworkBanner();
        }
        updateLastSyncTime();
    } catch (error) {
        console.error('获取订单失败:', error);
        consecutiveFetchFails++;
        if (consecutiveFetchFails >= 2) {
            lastFetchOk = false;
            showNetworkBanner('数据同步失败，显示的可能不是最新状态');
        }
    }
}

function showNetworkBanner(msg) {
    let banner = document.getElementById('networkBanner');
    if (!banner) {
        banner = document.createElement('div');
        banner.id = 'networkBanner';
        banner.style.cssText = 'background:#fff3cd;border:1px solid #ffc107;border-radius:10px;padding:10px 16px;margin-bottom:12px;text-align:center;color:#856404;font-size:13px;display:flex;align-items:center;justify-content:center;gap:8px;';
        const container = document.querySelector('.container');
        const header = container.querySelector('header');
        header.after(banner);
    }
    banner.innerHTML = `⚠️ ${msg} <button onclick="manualRefresh()" style="padding:4px 12px;border:1px solid #856404;border-radius:6px;background:white;color:#856404;cursor:pointer;font-size:12px;">重新加载</button>`;
    banner.style.display = 'flex';
}

function hideNetworkBanner() {
    const banner = document.getElementById('networkBanner');
    if (banner) banner.style.display = 'none';
}

function updateLastSyncTime() {
    let el = document.getElementById('lastSyncTime');
    if (!el) {
        el = document.createElement('div');
        el.id = 'lastSyncTime';
        el.style.cssText = 'text-align:center;color:#aaa;font-size:11px;margin-top:8px;';
        document.getElementById('orderList').after(el);
    }
    const now = new Date();
    const p = CST_PARTS(now); el.textContent = `最后同步: ${p.hour}:${p.minute}:${p.second}`;
}

async function manualRefresh() {
    const bannerBtn = document.querySelector('#networkBanner button');
    if (bannerBtn) bannerBtn.textContent = '加载中...';
    const refreshBtn = document.querySelector('.btn-refresh');
    if (refreshBtn) {
        refreshBtn.disabled = true;
        refreshBtn.style.opacity = '0.5';
    }
    await fetchOrders();
    if (refreshBtn) {
        refreshBtn.disabled = false;
        refreshBtn.style.opacity = '1';
    }
}

// 获取设置
async function fetchSettings() {
    try {
        const { data, error } = await supabaseClient
            .from('settings')
            .select('*')
            .eq('id', 1)
            .single();

        if (error) throw error;
        return data;
    } catch (error) {
        console.error('获取设置失败:', error);
        return { normal_open: true, normal_limit: 0, normal_open_time: null, premium_open: true, premium_3x_open: true };
    }
}

// 生成订单编号（取当前最大编号+1，避免重复）
function generateOrderId() {
    const date = new Date();
    const dateStr = `${date.getFullYear()}${String(date.getMonth() + 1).padStart(2, '0')}`;
    const prefix = `BJD${dateStr}-`;

    let maxNum = 0;
    allOrders.forEach(o => {
        if (o.order_id && o.order_id.startsWith(prefix)) {
            const num = parseInt(o.order_id.replace(prefix, ''));
            if (num > maxNum) maxNum = num;
        }
    });

    return `${prefix}${String(maxNum + 1).padStart(3, '0')}`;
}

// 渲染订单列表
// ===== 三倍直送待审核（12/11 阿发要求从开奖台移回待审核） =====
let triplePending = [];
async function loadTriplePending() {
    try {
        const { data, error } = await supabaseClient.rpc('admin_triple');
        if (error) throw error;
        triplePending = (data || []).filter(r => r.status === 'reviewing');
    } catch (e) {
        console.error('三倍直送读取失败', e);
        triplePending = [];
    }
    renderTriplePending();
}

function renderTriplePending() {
    const box = document.getElementById('triplePending');
    if (!box) return;
    const show = triplePending.length > 0 && (currentFilter === 'all' || currentFilter === 'pending');
    box.hidden = !show;
    if (!show) { box.innerHTML = ''; return; }
    box.innerHTML = `
        <div class="order-card" style="cursor:default;border:1.5px solid #e8a855;">
            <div class="order-header">
                <span class="order-id">⚡ 三倍直送待审核</span>
                <span class="order-status status-pending">${triplePending.length} 单</span>
            </div>
            ${triplePending.map(r => {
                const p = r.payload || {};
                return `
                <div style="display:flex;align-items:center;gap:10px;padding:10px 0;border-top:1px dashed #eee;flex-wrap:wrap;">
                    <div style="flex:1;min-width:180px;font-size:14px;line-height:1.6;">
                        <b>${esc(r.xianyu_id)}</b> · ¥${esc(r.price)}<br>
                        <span style="color:#888;font-size:12px;">${esc(p.doll_info || '')} ${esc(p.size || '')} · ${r.received_at ? formatTime(r.received_at) : ''}</span>
                    </div>
                    <button class="btn-approve" style="padding:6px 14px;" onclick="approveTriple('${esc(r.entry_id)}', this)">✓ 通过</button>
                    <button class="btn-reject" style="padding:6px 14px;" onclick="rejectTriple('${esc(r.entry_id)}', this)">✗ 拒绝</button>
                </div>`;
            }).join('')}
        </div>`;
}

async function approveTriple(entryId, btn) {
    const r = triplePending.find(x => x.entry_id === entryId);
    if (!r || !confirm(`通过 ${r.xianyu_id} 的三倍直送？`)) return;
    btn.disabled = true;
    const { error } = await supabaseClient.rpc('approve_triple', { p_entry: entryId });
    if (error) { alert('通过失败：' + error.message); btn.disabled = false; return; }
    fetchOrders();
}

async function rejectTriple(entryId, btn) {
    const r = triplePending.find(x => x.entry_id === entryId);
    if (!r || !confirm(`拒绝 ${r.xianyu_id} 的三倍直送？`)) return;
    btn.disabled = true;
    const { error } = await supabaseClient.rpc('reject_entry', { p_entry: entryId, p_reason: '' });
    if (error) { alert('拒绝失败：' + error.message); btn.disabled = false; return; }
    loadTriplePending();
}

function renderOrders(filter = 'all') {
    const orderList = document.getElementById('orderList');
    renderTriplePending();

    let filtered = allOrders;
    if (filter !== 'all') {
        filtered = allOrders.filter(o => o.status === filter);
    }

    // 排序：待审核优先
    filtered.sort((a, b) => {
        if (a.status === 'pending' && b.status !== 'pending') return -1;
        if (b.status === 'pending' && a.status !== 'pending') return 1;
        return new Date(b.submit_time) - new Date(a.submit_time);
    });

    if (filtered.length === 0) {
        orderList.innerHTML = `
            <div class="empty-state">
                <p>暂无${filter === 'all' ? '' : STATUS[filter]}订单</p>
                <p class="hint">客户提交小纸条后会显示在这里</p>
            </div>
        `;
        return;
    }

    orderList.innerHTML = filtered.map(order => `
        <div class="order-card" onclick="openOrder('${order.id}')" oncontextmenu="event.preventDefault();showDeleteMenu(event,'${order.id}')">
            <div class="order-header">
                <span class="order-id">
                    ${order.order_id || '<span class="pending">待生成编号</span>'}
                    ${order.addons && order.addons.includes('加急') ? '<span class="rush-tag">加急</span>' : ''}
                </span>
                <span class="order-status status-${order.status}">${STATUS[order.status]}</span>
            </div>
            <div class="order-info">
                <span>🎭 ${order.makeup_type}</span>
                <span>📏 ${order.size}</span>
                <span>🎪 ${(order.doll_info || '').substring(0, 15)}${(order.doll_info || '').length > 15 ? '...' : ''}</span>
                <span>👤 ${order.xianyu_id || order.receiver_name}</span>
            </div>
            <div class="order-price">
                <span class="price-value">${order.total_price}</span>
                <div class="payment-tags">
                    <span class="pay-tag ${order.deposit_paid ? 'paid' : 'unpaid'}" onclick="event.stopPropagation();togglePayment('${order.id}','deposit_paid',${!order.deposit_paid})">${order.deposit_paid ? '定金已付' : '定金未付'}</span>
                    <span class="pay-tag ${order.final_paid ? 'paid' : 'unpaid'}" onclick="event.stopPropagation();togglePayment('${order.id}','final_paid',${!order.final_paid})">${order.final_paid ? '尾款已付' : '尾款未付'}</span>
                </div>
                <span class="order-time">${formatTime(order.submit_time)}</span>
            </div>
        </div>
    `).join('');
}


// 所有时间一律按东八区显示，不看电脑时区
const CST_PARTS = (d) => Object.fromEntries(new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', year: 'numeric', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
    .formatToParts(d).filter(p => p.type !== 'literal').map(p => [p.type, p.value]));
const pad2 = (x) => String(x).padStart(2, '0');
const toCstInput = (d) => { const p = CST_PARTS(d); return `${p.year}-${pad2(p.month)}-${pad2(p.day)}T${p.hour}:${p.minute}`; };
const fromCstInput = (v) => new Date(v + (v.length === 16 ? ':00' : '') + '+08:00');
const cstFull = (d) => { const p = CST_PARTS(d); return `${p.year}/${p.month}/${p.day} ${p.hour}:${p.minute}:${p.second}`; };
function formatTime(timeStr) {
    if (!timeStr) return '';
    const p = CST_PARTS(new Date(timeStr));
    return `${p.month}/${p.day} ${p.hour}:${p.minute}`;
}

function updateStats() {
    document.getElementById('statPending').textContent = allOrders.filter(o => o.status === 'pending').length;
    document.getElementById('statApproved').textContent = allOrders.filter(o => o.status === 'approved').length;
    document.getElementById('statWorking').textContent = allOrders.filter(o => o.status === 'working').length;
    document.getElementById('statCompleted').textContent = allOrders.filter(o => o.status === 'completed').length;

    const normalCount = allOrders.filter(o => o.order_type === '普单' && o.status !== 'rejected').length;
    const countEl = document.getElementById('currentNormalCount');
    if (countEl) countEl.textContent = normalCount;
}

// 打开订单详情
function openOrder(id) {
    const order = allOrders.find(o => o.id === id);
    if (!order) return;

    const modal = document.getElementById('orderModal');
    const detail = document.getElementById('orderDetail');
    const actions = document.getElementById('orderActions');

    detail.innerHTML = `
        <div class="detail-section">
            <h3>订单信息</h3>
            <div class="detail-content">
                <div class="detail-row"><span class="detail-label">订单编号</span><span class="detail-value">${order.order_id || '待生成'}</span></div>
                <div class="detail-row"><span class="detail-label">订单类别</span><span class="detail-value">${order.order_type}</span></div>
                <div class="detail-row"><span class="detail-label">尺寸</span><span class="detail-value">${order.size}</span></div>
                <div class="detail-row"><span class="detail-label">妆面类别</span><span class="detail-value">${order.makeup_type}</span></div>
            </div>
        </div>
        <div class="detail-section">
            <h3>娃头信息</h3>
            <div class="detail-content">
                <div class="detail-row"><span class="detail-label">娃社+官名+肤色</span><span class="detail-value">${order.doll_info}</span></div>
                <div class="detail-row"><span class="detail-label">属性</span><span class="detail-value">${order.attribute}</span></div>
                <div class="detail-row"><span class="detail-label">性别</span><span class="detail-value">${order.gender}</span></div>
            </div>
        </div>
        <div class="detail-section">
            <h3>妆面要求</h3>
            <div class="detail-content">
                <div class="detail-row"><span class="detail-label">色系</span><span class="detail-value">${order.color_scheme}</span></div>
                ${order.taboos && order.taboos.length > 0 ? `<div class="detail-row"><span class="detail-label">禁忌</span><span class="detail-value">${order.taboos.join('、')}</span></div>` : ''}
                ${order.requirements && order.requirements.length > 0 ? `<div class="detail-row"><span class="detail-label">要求</span><span class="detail-value">${order.requirements.join('、')}</span></div>` : ''}
                ${order.reference_images && order.reference_images.length > 0 ? `<div class="detail-row" style="flex-direction:column;align-items:flex-start;"><span class="detail-label" style="margin-bottom:8px;">参考图（${order.reference_images.length}张）</span><div id="refImages" style="display:flex;flex-wrap:wrap;gap:8px;">加载中…</div></div>` : ''}
            </div>
        </div>
        <div class="detail-section">
            <h3>加购 & 免费项</h3>
            <div class="detail-content">
                <div class="detail-row"><span class="detail-label">加购项</span><span class="detail-value">${order.addons && order.addons.length > 0 ? order.addons.join('、') : '无'}</span></div>
                <div class="detail-row"><span class="detail-label">免费项</span><span class="detail-value">${order.free_items && order.free_items.length > 0 ? order.free_items.join('、') : '自由发挥'}</span></div>
                <div class="detail-row"><span class="detail-label">闪粉</span><span class="detail-value">${order.glitter}</span></div>
            </div>
        </div>
        <div class="detail-section">
            <h3>物流信息</h3>
            <div class="detail-content">
                <div class="detail-row"><span class="detail-label">随箱物品</span><span class="detail-value">${order.accessories || '无'}</span></div>
                <div class="detail-row"><span class="detail-label">闲鱼ID</span><span class="detail-value">${order.xianyu_id}</span></div>
                <div class="detail-row"><span class="detail-label">收件人</span><span class="detail-value">${order.receiver_name}</span></div>
                <div class="detail-row"><span class="detail-label">联系方式</span><span class="detail-value">${order.contact1} / ${order.contact2}</span></div>
                <div class="detail-row"><span class="detail-label">快递</span><span class="detail-value">${order.shipping}</span></div>
            </div>
        </div>
        <div class="detail-section">
            <h3>时间</h3>
            <div class="detail-content">
                <div class="detail-row"><span class="detail-label">提交时间</span><span class="detail-value">${order.submit_time ? formatTime(order.submit_time) : '-'}</span></div>
                <div class="detail-row"><span class="detail-label">开始施工</span><span class="detail-value">${order.work_start_time ? formatTime(order.work_start_time) : '-'} <button onclick="editWorkStartTime('${order.id}', '${order.work_start_time || ''}')" style="margin-left:8px;padding:2px 8px;font-size:12px;border:1px solid #e8e0eb;border-radius:6px;background:white;color:#d485a8;cursor:pointer;">修改</button></span></div>
            </div>
        </div>
        <div class="detail-section">
            <h3>价格</h3>
            <div class="detail-content">
                <div class="detail-row"><span class="detail-label">总价</span><span class="detail-value" style="color: #d485a8; font-size: 18px;">${order.total_price}</span></div>
            </div>
        </div>
        ${order.order_id ? `
        <div class="detail-section">
            <h3>查询凭据</h3>
            <div class="detail-content">
                <p style="margin:0 0 8px;font-size:13px;color:#888;line-height:1.6;">原凭据只存了加密指纹，无法找回。买家丢了凭据时点下面的按钮换一串新的发给他，旧的会立即失效。</p>
                <button onclick="reissueToken('${order.order_id}')" style="padding:6px 14px;font-size:13px;border:1px solid #d485a8;border-radius:8px;background:white;color:#d485a8;cursor:pointer;">重新生成查询凭据</button>
                <div id="reissueBox" style="display:none;margin-top:10px;">
                    <textarea id="reissueToken" readonly style="width:100%;box-sizing:border-box;padding:10px;border:1.5px solid #e8e0eb;border-radius:8px;font-family:monospace;font-size:13px;resize:none;" rows="2"></textarea>
                    <button onclick="copyReissuedToken()" style="margin-top:6px;padding:6px 14px;font-size:13px;border:none;border-radius:8px;background:#d485a8;color:white;cursor:pointer;">复制凭据</button>
                </div>
            </div>
        </div>` : ''}
    `;

    const nextStatuses = STATUS_FLOW[order.status] || [];
    if (order.status === 'pending') {
        actions.innerHTML = `
            <button class="btn-approve" onclick="updateOrderStatus('${order.id}', 'approved')">✓ 通过并生成编号</button>
            <button class="btn-reject" onclick="showRejectDialog('${order.id}')">✗ 拒绝</button>
        `;
    } else if (nextStatuses.length > 0) {
        actions.innerHTML = nextStatuses.map(status => `
            <button class="btn-status" onclick="updateOrderStatus('${order.id}', '${status}')">${STATUS[status]}</button>
        `).join('');
    } else {
        actions.innerHTML = '<p style="color: #888; text-align: center; width: 100%;">该订单已完成/已拒绝</p>';
    }

    modal.classList.add('show');
    hydrateRefImages(detail, order);
    window.currentOrderId = id;
}

function closeModal() {
    document.getElementById('orderModal').classList.remove('show');
}

function showRejectDialog(id) {
    const existingDialog = document.querySelector('.reject-dialog-overlay');
    if (existingDialog) existingDialog.remove();

    const overlay = document.createElement('div');
    overlay.className = 'reject-dialog-overlay';
    overlay.style.cssText = 'position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(0,0,0,0.4);z-index:2000;display:flex;align-items:center;justify-content:center;padding:20px;';
    overlay.innerHTML = `
        <div style="background:white;border-radius:16px;padding:24px;max-width:400px;width:100%;">
            <h3 style="color:#d485a8;margin-bottom:16px;">拒绝理由</h3>
            <textarea id="rejectReasonInput" placeholder="请填写拒绝理由，客户查询时可以看到" style="width:100%;min-height:100px;padding:12px;border:1.5px solid #e8e0eb;border-radius:10px;font-size:14px;resize:vertical;box-sizing:border-box;"></textarea>
            <div style="display:flex;gap:10px;margin-top:16px;">
                <button onclick="confirmReject('${id}')" style="flex:1;padding:12px;background:linear-gradient(135deg,#dc3545,#c82333);color:white;border:none;border-radius:10px;font-size:15px;cursor:pointer;">确认拒绝</button>
                <button onclick="this.closest('.reject-dialog-overlay').remove()" style="flex:1;padding:12px;background:#f0f0f0;color:#666;border:none;border-radius:10px;font-size:15px;cursor:pointer;">取消</button>
            </div>
        </div>
    `;
    document.body.appendChild(overlay);
    document.getElementById('rejectReasonInput').focus();
}

async function confirmReject(id) {
    const reason = document.getElementById('rejectReasonInput').value.trim();
    const overlay = document.querySelector('.reject-dialog-overlay');
    if (overlay) overlay.remove();
    await updateOrderStatus(id, 'rejected', reason);
}

// 重新生成查询凭据（买家丢了凭据时用；旧凭据立即失效）
async function reissueToken(orderId) {
    if (!confirm(`确定给 ${orderId} 重新生成查询凭据吗？\n\n旧凭据会立即失效，新凭据只显示这一次，请马上复制发给买家。`)) return;
    const { data, error } = await supabaseClient.rpc('admin_reissue_token', { p_order_id: orderId });
    if (error) {
        const msg = String(error.message || '');
        if (msg.includes('no_entry')) alert('这一单是 11/28 以前的旧订单，没有查询凭据，请让买家用手机号查询。');
        else if (msg.includes('forbidden')) alert('没有管理员权限，请重新登录。');
        else if (msg.includes('Could not find') || error.code === 'PGRST202') alert('这个功能数据库那边还没装好，等陆循装完再用。');
        else alert('生成失败：' + msg);
        return;
    }
    const box = document.getElementById('reissueBox');
    const ta = document.getElementById('reissueToken');
    if (!box || !ta) return;
    ta.value = data;
    box.style.display = 'block';
    ta.focus(); ta.select();
}

async function copyReissuedToken() {
    const ta = document.getElementById('reissueToken');
    if (!ta || !ta.value) return;
    try { await navigator.clipboard.writeText(ta.value); }
    catch (e) { ta.select(); document.execCommand('copy'); }
    alert('已复制，发给买家吧');
}

function editWorkStartTime(id, currentTime) {
    const existingDialog = document.querySelector('.date-edit-overlay');
    if (existingDialog) existingDialog.remove();

    const defaultVal = toCstInput(currentTime ? new Date(currentTime) : new Date());

    const overlay = document.createElement('div');
    overlay.className = 'date-edit-overlay';
    overlay.style.cssText = 'position:fixed;top:0;left:0;right:0;bottom:0;background:rgba(0,0,0,0.4);z-index:2000;display:flex;align-items:center;justify-content:center;padding:20px;';
    overlay.innerHTML = `
        <div style="background:white;border-radius:16px;padding:24px;max-width:360px;width:100%;">
            <h3 style="color:#d485a8;margin-bottom:16px;">修改施工开始时间</h3>
            <input type="datetime-local" id="workStartTimeInput" value="${defaultVal}" style="width:100%;padding:12px;border:1.5px solid #e8e0eb;border-radius:10px;font-size:14px;box-sizing:border-box;">
            <div style="display:flex;gap:10px;margin-top:16px;">
                <button onclick="confirmWorkStartTime('${id}')" style="flex:1;padding:12px;background:linear-gradient(135deg,#d485a8,#b8699a);color:white;border:none;border-radius:10px;font-size:15px;cursor:pointer;">确认</button>
                <button onclick="this.closest('.date-edit-overlay').remove()" style="flex:1;padding:12px;background:#f0f0f0;color:#666;border:none;border-radius:10px;font-size:15px;cursor:pointer;">取消</button>
            </div>
        </div>
    `;
    document.body.appendChild(overlay);
}

async function confirmWorkStartTime(id) {
    const input = document.getElementById('workStartTimeInput');
    const overlay = document.querySelector('.date-edit-overlay');
    if (!input.value) { alert('请选择时间'); return; }

    try {
        const { error } = await supabaseClient
            .from('orders')
            .update({ work_start_time: fromCstInput(input.value).toISOString(), last_update: new Date().toISOString() })
            .eq('id', id);
        if (error) throw error;
        if (overlay) overlay.remove();
        closeModal();
        await fetchOrders();
    } catch (e) {
        alert('更新失败: ' + e.message);
    }
}

// 更新订单状态
async function updateOrderStatus(id, newStatus, rejectReason) {
    const actionBtns = document.querySelectorAll('#orderActions button');
    actionBtns.forEach(btn => {
        btn.disabled = true;
        btn.style.opacity = '0.6';
    });
    const activeBtn = event?.target;
    const originalText = activeBtn?.textContent;
    if (activeBtn) activeBtn.textContent = '处理中...';

    try {
        const updateData = {
            status: newStatus,
            last_update: new Date().toISOString()
        };

        if (newStatus === 'approved') {
            const { error: apErr } = await supabaseClient.rpc('admin_approve_order', { p_id: id });
            if (apErr) throw apErr;
            delete updateData.status;            // 状态和编号已由服务端写好
        }

        if (newStatus === 'working') {
            updateData.work_start_time = new Date().toISOString();
        }

        if (newStatus === 'rejected' && rejectReason) {
            updateData.reject_reason = rejectReason;
        }

        const timeoutPromise = new Promise((_, reject) =>
            setTimeout(() => reject(new Error('操作超时，请检查网络后重试')), 15000)
        );

        const updatePromise = supabaseClient
            .from('orders')
            .update(updateData)
            .eq('id', id);

        const { error } = await Promise.race([updatePromise, timeoutPromise]);

        if (error) throw error;

        closeModal();
        await fetchOrders();
    } catch (error) {
        console.error('更新失败:', error);
        alert('更新失败: ' + (error.message || '未知错误'));
        actionBtns.forEach(btn => {
            btn.disabled = false;
            btn.style.opacity = '1';
        });
        if (activeBtn) activeBtn.textContent = originalText;
    }
}

// 接单设置
async function openSettings() {
    document.getElementById('settingsModal').classList.add('show');

    const normalCount = allOrders.filter(o => o.order_type === '普单' && o.status !== 'rejected').length;
    const premiumCount = allOrders.filter(o => o.order_type === '钞能力单' && o.status !== 'rejected').length;
    const premium3xCount = allOrders.filter(o => o.order_type === '三倍超' && o.status !== 'rejected').length;
    document.getElementById('currentNormalCount').textContent = normalCount;
    document.getElementById('currentPremiumCount').textContent = premiumCount;
    document.getElementById('currentPremium3xCount').textContent = premium3xCount;

    const settings = await fetchSettings();

    const premiumOpen = settings.premium_open !== false;
    document.getElementById('premiumOn').classList.toggle('active', premiumOpen);
    document.getElementById('premiumOff').classList.toggle('active', !premiumOpen);

    const premium3xOpen = settings.premium_3x_open !== false;
    document.getElementById('premium3xOn').classList.toggle('active', premium3xOpen);
    document.getElementById('premium3xOff').classList.toggle('active', !premium3xOpen);

    document.getElementById('normalOn').classList.toggle('active', settings.normal_open);
    document.getElementById('normalOff').classList.toggle('active', !settings.normal_open);
    document.getElementById('normalLimit').value = settings.normal_limit || 0;

    if (settings.normal_open_time) {
        const dt = new Date(settings.normal_open_time);
        document.getElementById('normalOpenTime').value = toCstInput(dt);
    } else {
        document.getElementById('normalOpenTime').value = '';
    }

    updateTimerStatus();
}

function setPremiumStatus(isOpen) {
    document.getElementById('premiumOn').classList.toggle('active', isOpen);
    document.getElementById('premiumOff').classList.toggle('active', !isOpen);
    saveSettings();
}

function set3xStatus(isOpen) {
    document.getElementById('premium3xOn').classList.toggle('active', isOpen);
    document.getElementById('premium3xOff').classList.toggle('active', !isOpen);
    saveSettings();
}

function closeSettings() {
    saveSettings();
    document.getElementById('settingsModal').classList.remove('show');
}

function setNormalStatus(isOpen) {
    document.getElementById('normalOn').classList.toggle('active', isOpen);
    document.getElementById('normalOff').classList.toggle('active', !isOpen);
    if (isOpen) {
        document.getElementById('normalOpenTime').value = '';
        updateTimerStatus();
    }
    saveSettings();
}

function clearOpenTime() {
    document.getElementById('normalOpenTime').value = '';
    updateTimerStatus();
    saveSettings();
}

function updateTimerStatus() {
    const timeVal = document.getElementById('normalOpenTime').value;
    const statusEl = document.getElementById('timerStatus');
    const isOpen = document.getElementById('normalOn').classList.contains('active');
    if (!statusEl) return;

    if (isOpen) {
        statusEl.textContent = '当前状态：手动开放中';
        statusEl.style.color = '#28a745';
    } else if (timeVal) {
        const dt = new Date(timeVal);
        const now = new Date();
        if (dt > now) {
            statusEl.textContent = '当前状态：已关闭，将于 ' + cstFull(dt) + ' 自动开放';
            statusEl.style.color = '#996600';
        } else {
            statusEl.textContent = '定时已过期，请更新时间或手动开放';
            statusEl.style.color = '#dc3545';
        }
    } else {
        statusEl.textContent = '当前状态：已关闭（纯手动模式）';
        statusEl.style.color = '#888';
    }
}

async function saveSettings() {
    const timeVal = document.getElementById('normalOpenTime').value;
    const settings = {
        normal_open: document.getElementById('normalOn').classList.contains('active'),
        normal_limit: parseInt(document.getElementById('normalLimit').value) || 0,
        normal_open_time: timeVal ? fromCstInput(timeVal).toISOString() : null,
        premium_open: document.getElementById('premiumOn').classList.contains('active'),
        premium_3x_open: document.getElementById('premium3xOn').classList.contains('active'),
        updated_at: new Date().toISOString()
    };

    try {
        const { error } = await supabaseClient
            .from('settings')
            .update(settings)
            .eq('id', 1);

        if (error) throw error;
        updateTimerStatus();
    } catch (error) {
        console.error('保存设置失败:', error);
    }
}

// 导出订单
function exportOrders() {
    if (allOrders.length === 0) {
        alert('暂无订单可导出');
        return;
    }

    const headers = [
        '订单编号', '状态', '订单类别', '尺寸', '妆面类别',
        '娃社+官名+肤色', '属性', '性别', '色系',
        '禁忌', '要求', '加购项', '免费项', '闪粉',
        '随箱物品', '闲鱼ID', '收件人', '联系方式1', '联系方式2',
        '快递', '总价', '定金', '尾款', '提交时间'
    ];

    const rows = rawOrders.map(o => [
        o.order_id || '待生成',
        STATUS[o.status] || o.status,
        o.order_type,
        o.size,
        o.makeup_type,
        o.doll_info,
        o.attribute,
        o.gender,
        o.color_scheme,
        (o.taboos || []).join('；'),
        (o.requirements || []).join('；'),
        (o.addons || []).join('；'),
        (o.free_items || []).join('；'),
        o.glitter,
        o.accessories || '',
        o.xianyu_id,
        o.receiver_name,
        o.contact1,
        o.contact2,
        o.shipping,
        o.total_price,
        o.deposit_paid ? '已付' : '未付',
        o.final_paid ? '已付' : '未付',
        o.submit_time ? cstFull(new Date(o.submit_time)) : ''
    ]);

    const csvContent = window.BJDSecurity.csvDocument(headers, rows);

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `BJD订单_${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
}

// 切换付款状态
async function togglePayment(id, field, value) {
    try {
        const { error } = await supabaseClient
            .from('orders')
            .update({ [field]: value })
            .eq('id', id);
        if (error) throw error;
        const order = allOrders.find(o => o.id === id);
        if (order) order[field] = value;
        renderOrders(currentFilter);
    } catch (error) {
        alert('更新失败: ' + (error.message || '未知错误'));
    }
}

// 右键删除菜单
function showDeleteMenu(e, id) {
    if (!/^[0-9a-f-]{36}$/i.test(id)) return;
    const old = document.getElementById('ctxMenu');
    if (old) old.remove();

    const menu = document.createElement('div');
    menu.id = 'ctxMenu';
    menu.style.cssText = `position:fixed;left:${e.clientX}px;top:${e.clientY}px;background:white;border-radius:10px;box-shadow:0 4px 20px rgba(0,0,0,0.15);padding:6px 0;z-index:9999;min-width:140px;`;
    menu.innerHTML = `<div onclick="deleteOrder('${id}')" style="padding:10px 16px;cursor:pointer;color:#dc3545;font-size:14px;display:flex;align-items:center;gap:6px;" onmouseover="this.style.background='#fff5f5'" onmouseout="this.style.background='white'">🗑 删除订单</div>`;
    document.body.appendChild(menu);

    const dismiss = (ev) => { if (!menu.contains(ev.target)) { menu.remove(); document.removeEventListener('click', dismiss); } };
    setTimeout(() => document.addEventListener('click', dismiss), 0);
}

async function deleteOrder(id) {
    const o = rawOrders.find(x => x.id === id);
    const name = o ? (o.order_id || o.receiver_name || '') : '';
    const old = document.getElementById('ctxMenu');
    if (old) old.remove();

    if (!confirm(`确定删除「${name}」？删除后不可恢复`)) return;

    try {
        const { error } = await supabaseClient
            .from('orders')
            .delete()
            .eq('id', id);
        if (error) throw error;
        await fetchOrders();
    } catch (error) {
        alert('删除失败: ' + (error.message || '未知错误'));
    }
}

// 筛选标签
document.querySelectorAll('.tab').forEach(tab => {
    tab.addEventListener('click', () => {
        document.querySelectorAll('.tab').forEach(t => t.classList.remove('active'));
        tab.classList.add('active');
        currentFilter = tab.dataset.filter;
        renderOrders(currentFilter);
    });
});

// 初始化
document.addEventListener('DOMContentLoaded', () => {
    adminBoot();
});


// ===== 管理员登录（Supabase Auth），登录且是管理员才加载订单 =====
let pollTimer = null;
let authGen = 0;    // 每次退出 +1，迟到的旧结果直接丢掉
async function adminBoot() {
    const overlay = document.getElementById('loginOverlay');
    const err = document.getElementById('loginError');
    if (!ADMIN_CFG || !supabaseClient) { overlay.style.display = 'flex'; err.textContent = '这个地址没有配置数据库，已停止连接'; err.style.display = 'block'; return; }
    try {
        const { data: { session } } = await supabaseClient.auth.getSession();
        if (session) {
            const { data: isAdmin } = await supabaseClient.rpc('is_admin');
            if (isAdmin) {
                overlay.style.display = 'none';
                fetchOrders();
                if (!pollTimer) pollTimer = setInterval(fetchOrders, 10000);
                return;
            }
            await supabaseClient.auth.signOut();
            err.textContent = '这个账号不是管理员'; err.style.display = 'block';
        }
    } catch (e) {
        err.textContent = '加载失败，请刷新'; err.style.display = 'block';
    }
    overlay.style.display = 'flex';
}
async function adminLogin() {
    const err = document.getElementById('loginError');
    const email = document.getElementById('adminEmail').value.trim();
    const pw = document.getElementById('adminPassword');
    const { error } = await supabaseClient.auth.signInWithPassword({ email, password: pw.value });
    pw.value = '';
    if (error) { err.textContent = '邮箱或密码不对'; err.style.display = 'block'; return; }
    err.style.display = 'none';
    adminBoot();
}
async function adminLogout() {
    authGen++;
    if (pollTimer) { clearInterval(pollTimer); pollTimer = null; }
    allOrders = []; rawOrders = [];
    ['orderList', 'orderDetail', 'orderActions'].forEach(id => { const n = document.getElementById(id); if (n) n.replaceChildren(); });
    try { closeModal(); } catch (e) {}
    document.getElementById('loginOverlay').style.display = 'flex';
    try { await supabaseClient.auth.signOut(); } finally { location.reload(); }
}

// 参考图：桶已私有，旧单存的是公开地址，统一换成 10 分钟签名地址
function refPath(v) {
    const s = String(v || '');
    const m = s.match(/\/object\/(?:public|sign|authenticated)\/reference-images\/([^?]+)/);
    return m ? decodeURIComponent(m[1]) : (/^entries\//.test(s) || /^[\w.-]+(\/[\w.-]+)*$/.test(s) ? s : null);
}
async function hydrateRefImages(container, order) {
    const paths = (order._raw.reference_images || []).map(refPath).filter(Boolean);
    const box = container.querySelector('#refImages');
    if (!box || !paths.length) return;
    const { data, error } = await supabaseClient.storage.from('reference-images').createSignedUrls(paths, 600);
    if (error) { box.textContent = '参考图加载失败'; return; }
    box.replaceChildren();
    (data || []).forEach(d => {
        if (!d.signedUrl) return;
        const a = document.createElement('a'); a.href = d.signedUrl; a.target = '_blank'; a.rel = 'noopener';
        const img = document.createElement('img'); img.src = d.signedUrl;
        img.style.cssText = 'max-width:150px;max-height:150px;border-radius:8px;object-fit:cover;border:1px solid #e8e0eb;';
        a.append(img); box.append(a);
    });
}
