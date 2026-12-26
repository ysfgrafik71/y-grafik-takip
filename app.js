/* ==========================================================================
   Y Grafik — İşler & Ödeme Takip (v2 Apple PWA)
   Core state, daily/weekly G/V tracking, unified payments, PIN lock, sync.
   ========================================================================== */

const STORAGE_KEY = 'ygrafik_pro_state_v2';
const PREFS_KEY = 'ygrafik_pro_prefs_v2';
const PIN_KEY = 'ygrafik_pin_lock_v2';
const LAST_ACTIVE_KEY = 'ygrafik_last_active_v2';

const DAY_NAMES_SHORT = ['Pzt', 'Sal', 'Çar', 'Per', 'Cum', 'Cmt', 'Paz'];
const DAY_NAMES_FULL = ['Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi', 'Pazar'];
const MONTH_NAMES = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
const STATUS_CYCLE = ['', 'done', 'pending', 'missed'];

/* Neutral demo dataset shown ONLY on first local visit (zero private client data inside deployable app) */
function buildDemoData() {
  const todayMon = getMondayOf(new Date());
  const wPrev = addDays(todayMon, -7);
  const wNext = addDays(todayMon, 7);
  const mkWeek = (d) => {
    const start = toLocalISODate(d);
    return { id: 'w_' + start, start, label: formatWeekLabel(start) };
  };
  const w1 = mkWeek(wPrev);
  const w2 = mkWeek(todayMon);
  const w3 = mkWeek(wNext);
  const ym = toMonthKey(new Date());

  const clients = [
    { id: 'd1', name: 'Mavi Kafe', agreedFee: 15000, partnerShare: 0, partnerName: '', netFee: 15000, payDay: 5, agreementDate: '05.09.2026', status: 'active', note: 'Haftalık 3 görsel, 1 reels' },
    { id: 'd2', name: 'Atölye Mobilya', agreedFee: 20000, partnerShare: 10000, partnerName: 'Ortak A', netFee: 10000, payDay: 10, agreementDate: '10.10.2026', status: 'active', note: 'Ortak anlaşma (%50)' },
    { id: 'd3', name: 'Vela Butik', agreedFee: 12500, partnerShare: 2500, partnerName: 'Ortak B', netFee: 10000, payDay: 18, agreementDate: '18.08.2026', status: 'active', note: 'Ödeme her ayın 18\'inde' },
    { id: 'd4', name: 'Pera Klinik', agreedFee: 18000, partnerShare: 0, partnerName: '', netFee: 18000, payDay: 28, agreementDate: '28.07.2026', status: 'active', note: 'Aylık düzenli paket' },
    { id: 'd5', name: 'Kuzey Akademi', agreedFee: 10000, partnerShare: 0, partnerName: '', netFee: 10000, payDay: null, agreementDate: '01.11.2026', status: 'active', note: 'Esnek ödeme günü' },
    { id: 'd6', name: 'Güneş Pastane', agreedFee: 14000, partnerShare: 4000, partnerName: 'Ortak B', netFee: 10000, payDay: 14, agreementDate: '14.06.2026', status: 'paused', note: '1 ay ara verildi' }
  ];

  const todayIdx = getTodayDayIndex();
  const tasks = {};
  const setT = (weekId, cid, idx, type, status, count = 1, note = '') => {
    tasks[taskKey(weekId, cid, idx, type)] = { status, count, note };
  };
  setT(w2.id, 'd1', Math.max(0, todayIdx - 2), 'G', 'done', 2, 'Hafta sonu kampanya postu');
  setT(w2.id, 'd1', Math.max(0, todayIdx - 1), 'V', 'done', 1, 'Kahve reels');
  setT(w2.id, 'd2', Math.max(0, todayIdx - 1), 'G', 'done', 1);
  setT(w2.id, 'd2', todayIdx, 'V', 'pending', 1, 'Kurgu onayında');
  setT(w2.id, 'd3', todayIdx, 'G', 'done', 1);
  setT(w2.id, 'd4', Math.max(0, todayIdx - 3), 'G', 'missed', 1, 'Görsel çekim ertelendi');

  const payments = {};
  payments[ym] = {
    d1: { paid: true, paidAt: toLocalISODate(new Date()), partnerPaid: false, note: '' },
    d2: { paid: true, paidAt: toLocalISODate(new Date()), partnerPaid: false, note: '' },
    d3: { paid: false, paidAt: null, partnerPaid: false, note: '' }
  };

  return {
    schemaVersion: 2,
    weeks: [w1, w2, w3],
    clients,
    tasks,
    payments,
    updatedAt: new Date().toISOString()
  };
}

/* ==========================================================================
   Runtime State & Preferences
   ========================================================================== */
let appData = {
  schemaVersion: 2,
  weeks: [],
  clients: [],
  tasks: {},     // key: `${weekId}__${clientId}__${dayIdx}__${G|V}` -> { status, count, note }
  payments: {},  // key: `YYYY-MM` -> { [clientId]: { paid, paidAt, partnerPaid, partnerPaidAt, note, agreedSnapshot, shareSnapshot, netSnapshot, partnerNameSnapshot } }
  updatedAt: null
};

let ui = {
  tab: 'tasks',
  selectedWeekId: null,
  selectedDayIdx: getTodayDayIndex(),
  selectedMonth: toMonthKey(new Date()),
  taskViewMode: window.innerWidth >= 900 ? 'weekly' : 'daily',
  taskFilter: 'all',
  paymentFilter: 'all',
  clientFilter: 'active',
  theme: 'auto'
};

let confirmCallback = null;
let editingTaskCtx = null;
let editingPaymentClientId = null;

/* PIN Lock State */
let pinState = {
  mode: 'unlock', // 'unlock' | 'create' | 'confirm' | 'change_verify'
  buffer: '',
  pendingNewPin: ''
};

/* ==========================================================================
   Local Date Helpers (Fixes UTC+3 1-day-back bug!)
   ========================================================================== */
function pad2(n) { return String(n).padStart(2, '0'); }

function toLocalISODate(d) {
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

function parseLocalDate(isoStr) {
  const [y, m, d] = String(isoStr).split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 0, 0, 0, 0);
}

function addDays(dateObj, days) {
  const d = new Date(dateObj.getFullYear(), dateObj.getMonth(), dateObj.getDate());
  d.setDate(d.getDate() + days);
  return d;
}

function getMondayOf(dateObj) {
  const d = new Date(dateObj.getFullYear(), dateObj.getMonth(), dateObj.getDate());
  const jsDay = d.getDay(); // 0=Sun..6=Sat
  const diff = jsDay === 0 ? -6 : 1 - jsDay;
  d.setDate(d.getDate() + diff);
  return d;
}

function getTodayDayIndex() {
  const jsDay = new Date().getDay();
  return jsDay === 0 ? 6 : jsDay - 1; // 0=Mon..6=Sun
}

function toMonthKey(dateObj) {
  return `${dateObj.getFullYear()}-${pad2(dateObj.getMonth() + 1)}`;
}

function formatMonthLabel(ym) {
  const [y, m] = String(ym).split('-').map(Number);
  return `${MONTH_NAMES[(m || 1) - 1]} ${y}`;
}

function shiftMonthKey(ym, delta) {
  const [y, m] = String(ym).split('-').map(Number);
  const d = new Date(y, (m || 1) - 1 + delta, 1);
  return toMonthKey(d);
}

function formatWeekLabel(startIso) {
  const s = parseLocalDate(startIso);
  const e = addDays(s, 6);
  const sDay = pad2(s.getDate());
  const eDay = pad2(e.getDate());
  if (s.getFullYear() !== e.getFullYear()) {
    return `${sDay} ${MONTH_NAMES[s.getMonth()]} ${s.getFullYear()} – ${eDay} ${MONTH_NAMES[e.getMonth()]} ${e.getFullYear()}`;
  }
  if (s.getMonth() !== e.getMonth()) {
    return `${sDay} ${MONTH_NAMES[s.getMonth()]} – ${eDay} ${MONTH_NAMES[e.getMonth()]} ${e.getFullYear()}`;
  }
  return `${sDay} – ${eDay} ${MONTH_NAMES[e.getMonth()]} ${e.getFullYear()}`;
}

function getWeekDays(startIso) {
  const base = parseLocalDate(startIso);
  const todayIso = toLocalISODate(new Date());
  const list = [];
  for (let i = 0; i < 7; i++) {
    const d = addDays(base, i);
    const iso = toLocalISODate(d);
    list.push({
      idx: i,
      iso,
      dayName: DAY_NAMES_SHORT[i],
      dayFull: DAY_NAMES_FULL[i],
      dayNum: pad2(d.getDate()),
      monthShort: MONTH_NAMES[d.getMonth()].slice(0, 3),
      isToday: iso === todayIso
    });
  }
  return list;
}

function taskKey(weekId, clientId, dayIdx, type) {
  return `${weekId}__${clientId}__${dayIdx}__${type}`;
}

/* ==========================================================================
   Formatting & Safety Helpers
   ========================================================================== */
function formatCurrency(val) {
  return (Math.round(Number(val) || 0)).toLocaleString('tr-TR') + ' ₺';
}

function formatTurkishDay(day) {
  const n = Number(day);
  if (!n) return '';
  const map = {
    1: "'i", 2: "'si", 3: "'ü", 4: "'ü", 5: "'i", 6: "'sı", 7: "'si", 8: "'i", 9: "'u",
    10: "'u", 20: "'si", 30: "'u"
  };
  if (map[n]) return n + map[n];
  const last = n % 10;
  return n + (map[last] || "'i");
}

function escapeHtml(str) {
  return String(str ?? '').replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
  }[c]));
}

function csvSafeCell(val) {
  let s = String(val ?? '').replace(/\r?\n/g, ' ');
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return `"${s.replace(/"/g, '""')}"`;
}

function showToast(msg) {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.remove('hidden');
  clearTimeout(window._ygToastTimer);
  window._ygToastTimer = setTimeout(() => el.classList.add('hidden'), 2400);
}

function computeNet(agreed, share) {
  const a = Math.max(0, Number(agreed) || 0);
  const s = Math.max(0, Number(share) || 0);
  return Math.max(0, a - s);
}

/* ==========================================================================
   Normalization (supports v2 & old v1 backup JSON imports cleanly!)
   ========================================================================== */
function normalizeTaskEntry(val) {
  if (!val) return null;
  if (typeof val === 'string') {
    return STATUS_CYCLE.includes(val) && val !== '' ? { status: val, count: 1, note: '' } : null;
  }
  if (typeof val === 'object') {
    const status = STATUS_CYCLE.includes(val.status) ? val.status : '';
    const count = Math.max(1, Math.min(99, Number(val.count) || 1));
    const note = String(val.note || '').trim();
    if (!status && !note) return null;
    return { status, count, note };
  }
  return null;
}

function normalizeClient(raw) {
  const agreed = raw.agreedFee !== undefined ? Number(raw.agreedFee) || 0 : Number(raw.fee) || 0;
  const share = Number(raw.partnerShare) || 0;
  const net = raw.netFee !== undefined ? Number(raw.netFee) || 0 : computeNet(agreed, share);
  const status = ['active', 'paused', 'passive'].includes(raw.status) ? raw.status : 'active';
  const payDayRaw = raw.payDay;
  const payDay = (payDayRaw !== null && payDayRaw !== undefined && payDayRaw !== '')
    ? Math.min(31, Math.max(1, Number(payDayRaw) || 1))
    : null;

  return {
    id: String(raw.id || ('c_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6))),
    name: String(raw.name || 'Adsız Firma').trim(),
    agreedFee: Math.max(0, agreed),
    partnerShare: Math.max(0, share),
    partnerName: String(raw.partnerName || '').trim(),
    netFee: Math.max(0, net),
    payDay,
    agreementDate: String(raw.agreementDate || '').trim(),
    status,
    note: String(raw.note || '').trim()
  };
}

function normalizeWorkspace(raw) {
  const weeks = Array.isArray(raw.weeks)
    ? raw.weeks
        .filter((w) => w && w.id && w.start)
        .map((w) => {
          const mon = toLocalISODate(getMondayOf(parseLocalDate(w.start)));
          return { id: String(w.id), start: mon, label: formatWeekLabel(mon) };
        })
    : [];

  // Deduplicate by start date & sort chronologically
  const seenStart = new Set();
  const uniqueWeeks = [];
  weeks.sort((a, b) => a.start.localeCompare(b.start)).forEach((w) => {
    if (!seenStart.has(w.start)) {
      seenStart.add(w.start);
      uniqueWeeks.push(w);
    }
  });

  if (uniqueWeeks.length === 0) {
    const mon = toLocalISODate(getMondayOf(new Date()));
    uniqueWeeks.push({ id: 'w_' + mon, start: mon, label: formatWeekLabel(mon) });
  }

  const clients = Array.isArray(raw.clients) ? raw.clients.map(normalizeClient) : [];
  const tasks = {};
  if (raw.tasks && typeof raw.tasks === 'object') {
    Object.entries(raw.tasks).forEach(([k, v]) => {
      // Support old v1 single-underscore key format `${w}_${c}_${d}_${t}` on import
      let normalizedKey = k;
      if (!k.includes('__')) {
        const m = k.match(/^(.+)_([^_]+)_([0-6])_(G|V)$/);
        if (m) normalizedKey = taskKey(m[1], m[2], m[3], m[4]);
      }
      const entry = normalizeTaskEntry(v);
      if (entry) tasks[normalizedKey] = entry;
    });
  }

  const payments = {};
  if (raw.payments && typeof raw.payments === 'object') {
    Object.entries(raw.payments).forEach(([ym, monthObj]) => {
      if (monthObj && typeof monthObj === 'object') {
        payments[ym] = {};
        Object.entries(monthObj).forEach(([cid, p]) => {
          if (p && typeof p === 'object') {
            payments[ym][cid] = {
              paid: Boolean(p.paid),
              paidAt: p.paidAt || null,
              partnerPaid: Boolean(p.partnerPaid),
              partnerPaidAt: p.partnerPaidAt || null,
              note: String(p.note || ''),
              agreedSnapshot: p.agreedSnapshot !== undefined ? Number(p.agreedSnapshot) : undefined,
              shareSnapshot: p.shareSnapshot !== undefined ? Number(p.shareSnapshot) : undefined,
              netSnapshot: p.netSnapshot !== undefined ? Number(p.netSnapshot) : undefined,
              partnerNameSnapshot: p.partnerNameSnapshot !== undefined ? String(p.partnerNameSnapshot) : undefined
            };
          }
        });
      }
    });
  } else if (Array.isArray(raw.clients)) {
    // Migrate v1 boolean client.paid into current month
    const ym = toMonthKey(new Date());
    payments[ym] = {};
    raw.clients.forEach((c) => {
      if (c && c.paid) {
        payments[ym][c.id] = { paid: true, paidAt: toLocalISODate(new Date()), partnerPaid: false, partnerPaidAt: null, note: '' };
      }
    });
  }

  return {
    schemaVersion: 2,
    weeks: uniqueWeeks,
    clients,
    tasks,
    payments,
    updatedAt: raw.updatedAt || new Date().toISOString()
  };
}

/* ==========================================================================
   Persistence & Cloud Sync Integration
   ========================================================================== */
function loadPrefs() {
  try {
    const p = JSON.parse(localStorage.getItem(PREFS_KEY) || '{}');
    if (p.theme) ui.theme = p.theme;
    if (p.taskViewMode) ui.taskViewMode = p.taskViewMode;
    if (p.selectedWeekId) ui.selectedWeekId = p.selectedWeekId;
  } catch { /* ignore */ }
  applyTheme(ui.theme);
}

function savePrefs() {
  try {
    localStorage.setItem(PREFS_KEY, JSON.stringify({
      theme: ui.theme,
      taskViewMode: ui.taskViewMode,
      selectedWeekId: ui.selectedWeekId
    }));
  } catch { /* ignore */ }
}

function loadLocalData() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) {
      appData = normalizeWorkspace(JSON.parse(raw));
      ensureValidWeekSelection();
      return;
    }
  } catch (err) {
    console.error('Veri okuma hatası:', err);
  }
  // Respect intentional empty state: only seed demo data if STORAGE_KEY never existed
  appData = normalizeWorkspace(buildDemoData());
  saveLocalOnly();
  ensureValidWeekSelection();
}

function saveLocalOnly() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(appData));
  } catch (err) {
    console.error('Yerel kayıt hatası:', err);
    showToast('Depolama alanı dolu!');
  }
}

function commitChange(skipSync = false) {
  appData.updatedAt = new Date().toISOString();
  saveLocalOnly();
  if (!skipSync && window.YGSync && YGSync.isAuthenticated()) {
    YGSync.schedulePush(() => appData);
  }
}

function ensureValidWeekSelection() {
  if (!appData.weeks.length) {
    const mon = toLocalISODate(getMondayOf(new Date()));
    appData.weeks = [{ id: 'w_' + mon, start: mon, label: formatWeekLabel(mon) }];
  }
  if (!ui.selectedWeekId || !appData.weeks.some((w) => w.id === ui.selectedWeekId)) {
    const todayMon = toLocalISODate(getMondayOf(new Date()));
    const exact = appData.weeks.find((w) => w.start === todayMon);
    ui.selectedWeekId = exact ? exact.id : appData.weeks[appData.weeks.length - 1].id;
  }
}

function getSelectedWeek() {
  ensureValidWeekSelection();
  return appData.weeks.find((w) => w.id === ui.selectedWeekId) || appData.weeks[0];
}

/* Sync UI Updates */
function updateSyncUI(status, text) {
  const pills = [
    document.getElementById('sidebar-sync-pill'),
    document.getElementById('mobile-sync-pill')
  ];
  pills.forEach((p) => {
    if (!p) return;
    p.className = 'sync-pill ' + (status || 'local');
    const txt = p.querySelector('.sync-text');
    if (txt) {
      txt.textContent = p.id === 'mobile-sync-pill'
        ? (status === 'synced' ? 'Senkron' : status === 'syncing' ? 'Eşit...' : status === 'offline' ? 'Çevrimdışı' : status === 'error' ? 'Hata' : 'Yerel')
        : (text || 'Yerel Mod');
    }
  });

  const badge = document.getElementById('settings-cloud-badge');
  const discPanel = document.getElementById('cloud-disconnected-panel');
  const connPanel = document.getElementById('cloud-connected-panel');
  const emailEl = document.getElementById('cloud-user-email');
  const lastSyncEl = document.getElementById('cloud-last-sync');
  const authOverlay = document.getElementById('auth-overlay');

  if (window.YGSync && YGSync.isAuthenticated()) {
    badge.className = 'pill ' + (status === 'synced' ? 'pill-green' : status === 'error' ? 'pill-red' : 'pill-amber');
    badge.textContent = status === 'synced' ? 'Senkronize' : status === 'syncing' ? 'Eşitleniyor...' : status === 'offline' ? 'Çevrimdışı' : 'Sorun Var';
    discPanel.classList.add('hidden');
    connPanel.classList.remove('hidden');
    emailEl.textContent = YGSync.getUserEmail();
    const t = YGSync.getLastSyncTime();
    lastSyncEl.textContent = t ? t.toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit', second: '2-digit' }) : 'Henüz yapılmadı';
    authOverlay.classList.add('hidden');
  } else if (window.YGSync && YGSync.isConfigured()) {
    badge.className = 'pill pill-amber';
    badge.textContent = 'Giriş Bekleniyor';
    discPanel.classList.remove('hidden');
    connPanel.classList.add('hidden');
    const cfg = YGSync.getConfig();
    if (cfg) {
      document.getElementById('sb-url').value = cfg.url;
      document.getElementById('sb-key').value = cfg.anonKey;
    }
    authOverlay.classList.remove('hidden');
  } else {
    badge.className = 'pill pill-neutral';
    badge.textContent = 'Bağlı Değil (Yerel Mod)';
    discPanel.classList.remove('hidden');
    connPanel.classList.add('hidden');
    authOverlay.classList.add('hidden');
  }
}

async function connectAndSignIn() {
  const url = document.getElementById('sb-url').value.trim();
  const key = document.getElementById('sb-key').value.trim();
  const email = document.getElementById('sb-email').value.trim();
  const pass = document.getElementById('sb-pass').value;
  if (!url || !key || !email || !pass) {
    showToast('Tüm Supabase bilgilerini doldur.');
    return;
  }
  try {
    YGSync.saveConfig(url, key);
    await YGSync.signIn(email, pass);
    const res = await YGSync.pull();
    if (res.status === 'empty') {
      showToast('Giriş yapıldı! "Yerel Veriyi Buluta Aktar" diyebilirsin.');
    } else if (res.status === 'updated') {
      showToast('Bulut verileri senkronize edildi!');
    } else {
      showToast('Bulut bağlantısı kuruldu.');
    }
    updateSyncUI('synced', 'Senkronize');
    renderAll();
  } catch (err) {
    showToast(err.message || 'Bağlantı hatası!');
  }
}

async function connectAndSignUp() {
  const url = document.getElementById('sb-url').value.trim();
  const key = document.getElementById('sb-key').value.trim();
  const email = document.getElementById('sb-email').value.trim();
  const pass = document.getElementById('sb-pass').value;
  if (!url || !key || !email || !pass) {
    showToast('Tüm alanları doldur.');
    return;
  }
  try {
    YGSync.saveConfig(url, key);
    const data = await YGSync.signUp(email, pass);
    if (data.access_token) {
      await YGSync.push(appData);
      showToast('Hesap oluşturuldu ve veriler buluta aktarıldı!');
      updateSyncUI('synced', 'Senkronize');
    } else {
      showToast('Doğrulama e-postanı kontrol et, sonra giriş yap.');
    }
  } catch (err) {
    showToast(err.message || 'Kayıt oluşturulamadı.');
  }
}

async function handleAuthOverlayLogin(e) {
  e.preventDefault();
  const email = document.getElementById('auth-email').value.trim();
  const pass = document.getElementById('auth-password').value;
  try {
    await YGSync.signIn(email, pass);
    document.getElementById('auth-password').value = '';
    const res = await YGSync.pull();
    if (res.status === 'empty') {
      await YGSync.push(appData);
    }
    updateSyncUI('synced', 'Senkronize');
    renderAll();
    showToast('Hoş geldin! Veriler eşitlendi.');
  } catch (err) {
    showToast(err.message || 'Giriş yapılamadı.');
  }
}

async function handleAuthOverlaySignUp() {
  const email = document.getElementById('auth-email').value.trim();
  const pass = document.getElementById('auth-password').value;
  if (!email || !pass) {
    showToast('E-posta ve en az 6 karakterli şifre gir.');
    return;
  }
  try {
    const data = await YGSync.signUp(email, pass);
    if (data.access_token) {
      document.getElementById('auth-password').value = '';
      const res = await YGSync.pull();
      if (res.status === 'empty') {
        await YGSync.push(appData);
      }
      updateSyncUI('synced', 'Senkronize');
      renderAll();
      showToast('Hesabın oluşturuldu ve senkronizasyon başladı!');
    } else {
      showToast('Doğrulama e-postanı kontrol et, sonra Giriş Yap.');
    }
  } catch (err) {
    showToast(err.message || 'Hesap oluşturulamadı.');
  }
}

function switchToLocalModeFromAuth() {
  openConfirmModal(
    'Yerel Moda Geç',
    'Bulut bağlantısı bu cihazdan kaldırılacak. Verilerin silinmez, daha sonra Ayarlar\'dan tekrar bağlanabilirsin.',
    () => {
      YGSync.clearAll();
      updateSyncUI('local', 'Yerel Mod');
    }
  );
}

async function manualCloudSync() {
  if (!YGSync.isAuthenticated()) return;
  const res = YGSync.hasDirtyChanges() ? await YGSync.push(appData) : await YGSync.pull();
  if (res.status === 'ok' || res.status === 'updated' || res.status === 'unchanged') {
    showToast('Eşitleme tamamlandı.');
  } else if (res.status === 'empty') {
    await YGSync.push(appData);
    showToast('Bulut alanı başlatıldı.');
  } else {
    showToast('Eşitleme başarısız oldu.');
  }
}

async function pushLocalToCloud() {
  if (!YGSync.isAuthenticated()) return;
  openConfirmModal(
    'Yerel Veriyi Buluta Aktar',
    'Bu cihazdaki mevcut firmalar, işler ve ödemeler bulut verisinin üzerine yazılacak. Onaylıyor musun?',
    async () => {
      const res = await YGSync.push(appData);
      if (res.status === 'ok') showToast('Yerel veriler buluta aktarıldı!');
      else showToast('Aktarım başarısız.');
    }
  );
}

async function signOutCloud() {
  openConfirmModal(
    'Bulut Hesabından Çık',
    'Çıkış yaptığında bu cihazda tekrar e-posta/şifre ile giriş yapman gerekecek.',
    async () => {
      await YGSync.signOut();
      updateSyncUI('error', 'Giriş Gerekli');
    }
  );
}

/* ==========================================================================
   Theme Management (System / Light / Dark)
   ========================================================================== */
function setTheme(theme) {
  ui.theme = theme;
  applyTheme(theme);
  savePrefs();
}

function applyTheme(theme) {
  document.documentElement.setAttribute('data-theme', theme);
  document.querySelectorAll('[data-theme-opt]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.themeOpt === theme);
  });
}

/* ==========================================================================
   PIN Lock System (iOS-style 4-digit passcode, SHA-256 salted)
   ========================================================================== */
function getPinConfig() {
  try {
    return JSON.parse(localStorage.getItem(PIN_KEY) || 'null');
  } catch { return null; }
}

async function hashPin(pin, salt) {
  const data = new TextEncoder().encode(`${salt}::${pin}::ygrafik`);
  if (window.crypto && window.crypto.subtle) {
    const buf = await window.crypto.subtle.digest('SHA-256', data);
    return Array.from(new Uint8Array(buf)).map((b) => b.toString(16).padStart(2, '0')).join('');
  }
  // Fallback simple hash for non-HTTPS local testing
  let h = 2166136261;
  for (let i = 0; i < data.length; i++) {
    h ^= data[i];
    h = Math.imul(h, 16777619);
  }
  return 'fb_' + (h >>> 0).toString(16);
}

function updatePinSettingsUI() {
  const cfg = getPinConfig();
  const badge = document.getElementById('pin-status-badge');
  const off = document.getElementById('pin-off-actions');
  const on = document.getElementById('pin-on-actions');
  const sideLock = document.getElementById('sidebar-lock-btn');
  const mobLock = document.getElementById('mobile-lock-btn');
  const timeoutSel = document.getElementById('pin-timeout-select');

  if (cfg && cfg.hash) {
    badge.className = 'pill pill-green';
    badge.textContent = 'Aktif';
    off.classList.add('hidden');
    on.classList.remove('hidden');
    sideLock.classList.remove('hidden');
    mobLock.classList.remove('hidden');
    timeoutSel.value = String(cfg.timeout !== undefined ? cfg.timeout : '0');
  } else {
    badge.className = 'pill pill-neutral';
    badge.textContent = 'Kapalı';
    off.classList.remove('hidden');
    on.classList.add('hidden');
    sideLock.classList.add('hidden');
    mobLock.classList.add('hidden');
  }
}

function updatePinTimeout(val) {
  const cfg = getPinConfig();
  if (!cfg) return;
  cfg.timeout = val;
  localStorage.setItem(PIN_KEY, JSON.stringify(cfg));
  showToast('Kilitleme süresi güncellendi.');
}

function showPinOverlay(mode) {
  pinState.mode = mode;
  pinState.buffer = '';
  if (mode !== 'confirm') pinState.pendingNewPin = '';
  const overlay = document.getElementById('pin-overlay');
  const title = document.getElementById('pin-title');
  const sub = document.getElementById('pin-subtitle');
  const cancelBtn = document.getElementById('pin-cancel-btn');
  const forgotBtn = document.getElementById('pin-forgot-btn');

  if (mode === 'unlock') {
    title.textContent = 'Y Grafik Kilitli';
    sub.textContent = 'Devam etmek için 4 haneli şifreni gir';
    cancelBtn.style.visibility = 'hidden';
    forgotBtn.classList.remove('hidden');
  } else if (mode === 'change_verify') {
    title.textContent = 'Mevcut PIN';
    sub.textContent = 'Önce şu anki şifreni gir';
    cancelBtn.style.visibility = 'visible';
    forgotBtn.classList.add('hidden');
  } else if (mode === 'create') {
    title.textContent = 'Yeni PIN Belirle';
    sub.textContent = '4 haneli bir şifre seç';
    cancelBtn.style.visibility = 'visible';
    forgotBtn.classList.add('hidden');
  } else if (mode === 'confirm') {
    title.textContent = 'PIN\'i Doğrula';
    sub.textContent = 'Aynı 4 haneli şifreyi tekrar gir';
    cancelBtn.style.visibility = 'visible';
    forgotBtn.classList.add('hidden');
  }

  renderPinDots();
  overlay.classList.remove('hidden');
}

function openPinSetupModal(type) {
  if (type === 'change' && getPinConfig()) {
    showPinOverlay('change_verify');
  } else {
    showPinOverlay('create');
  }
}

function lockAppNow() {
  if (!getPinConfig()) return;
  showPinOverlay('unlock');
}

function pinCancelSetup() {
  if (pinState.mode === 'unlock') return;
  document.getElementById('pin-overlay').classList.add('hidden');
  pinState.buffer = '';
}

function renderPinDots() {
  const dots = document.querySelectorAll('#pin-dots .pin-dot');
  dots.forEach((d, idx) => d.classList.toggle('filled', idx < pinState.buffer.length));
}

function shakePinDots() {
  const wrap = document.getElementById('pin-dots');
  wrap.classList.remove('shake');
  void wrap.offsetWidth;
  wrap.classList.add('shake');
}

function pinBackspace() {
  pinState.buffer = pinState.buffer.slice(0, -1);
  renderPinDots();
}

async function pinPress(digit) {
  if (pinState.buffer.length >= 4) return;
  pinState.buffer += digit;
  renderPinDots();
  if (pinState.buffer.length < 4) return;

  const entered = pinState.buffer;
  const sub = document.getElementById('pin-subtitle');

  if (pinState.mode === 'create') {
    pinState.pendingNewPin = entered;
    setTimeout(() => showPinOverlay('confirm'), 140);
    return;
  }

  if (pinState.mode === 'confirm') {
    if (entered === pinState.pendingNewPin) {
      const salt = Math.random().toString(36).slice(2, 12) + Date.now().toString(36);
      const hash = await hashPin(entered, salt);
      const old = getPinConfig();
      localStorage.setItem(PIN_KEY, JSON.stringify({
        salt,
        hash,
        timeout: old && old.timeout !== undefined ? old.timeout : '0'
      }));
      document.getElementById('pin-overlay').classList.add('hidden');
      updatePinSettingsUI();
      showToast('4 haneli şifre kilidi aktif edildi!');
    } else {
      shakePinDots();
      sub.textContent = 'Şifreler eşleşmedi, tekrar dene';
      setTimeout(() => showPinOverlay('create'), 500);
    }
    return;
  }

  const cfg = getPinConfig();
  if (!cfg) {
    document.getElementById('pin-overlay').classList.add('hidden');
    return;
  }
  const hashed = await hashPin(entered, cfg.salt);
  if (hashed === cfg.hash) {
    if (pinState.mode === 'change_verify') {
      setTimeout(() => showPinOverlay('create'), 120);
    } else {
      document.getElementById('pin-overlay').classList.add('hidden');
      localStorage.setItem(LAST_ACTIVE_KEY, String(Date.now()));
    }
  } else {
    shakePinDots();
    sub.textContent = 'Hatalı PIN, tekrar dene';
    setTimeout(() => {
      pinState.buffer = '';
      renderPinDots();
    }, 340);
  }
}

function confirmRemovePin() {
  openConfirmModal('PIN Kilidini Kaldır', 'Uygulama artık açılışta 4 haneli şifre sormayacak.', () => {
    localStorage.removeItem(PIN_KEY);
    updatePinSettingsUI();
    showToast('PIN kilidi kaldırıldı.');
  });
}

function forgotPinAction() {
  const isCloud = window.YGSync && YGSync.isAuthenticated();
  if (isCloud) {
    openConfirmModal(
      'PIN Sıfırlama',
      'PIN kilidini sıfırlamak için bulut hesabından çıkış yapılacak. Tekrar e-posta ve şifrenle girip yeni PIN belirleyebilirsin.',
      async () => {
        localStorage.removeItem(PIN_KEY);
        updatePinSettingsUI();
        document.getElementById('pin-overlay').classList.add('hidden');
        await YGSync.signOut();
        updateSyncUI('error', 'Giriş Gerekli');
      }
    );
  } else {
    openConfirmModal(
      'Yerel PIN Sıfırlama',
      'Şu an yerel moddasın. PIN kilidini bu cihazdan kaldırmak istiyor musun?',
      () => {
        localStorage.removeItem(PIN_KEY);
        updatePinSettingsUI();
        document.getElementById('pin-overlay').classList.add('hidden');
        showToast('PIN kilidi kaldırıldı.');
      }
    );
  }
}

/* Auto-lock on return from background */
function setupAutoLock() {
  document.addEventListener('visibilitychange', () => {
    const cfg = getPinConfig();
    if (!cfg || !cfg.hash) return;
    if (document.visibilityState === 'hidden') {
      localStorage.setItem(LAST_ACTIVE_KEY, String(Date.now()));
    } else if (document.visibilityState === 'visible') {
      if (cfg.timeout === 'manual') return;
      const last = Number(localStorage.getItem(LAST_ACTIVE_KEY) || 0);
      const elapsedSec = (Date.now() - last) / 1000;
      const limit = Number(cfg.timeout || 0);
      if (elapsedSec >= limit) {
        showPinOverlay('unlock');
      }
    }
  });

  // Keyboard support for Mac when PIN screen is open
  document.addEventListener('keydown', (e) => {
    const overlay = document.getElementById('pin-overlay');
    if (!overlay || overlay.classList.contains('hidden')) return;
    if (/^[0-9]$/.test(e.key)) pinPress(e.key);
    else if (e.key === 'Backspace') pinBackspace();
    else if (e.key === 'Escape' && pinState.mode !== 'unlock') pinCancelSetup();
  });
}

/* ==========================================================================
   Navigation & Global Keyboard/Modal Helpers
   ========================================================================== */
function switchTab(tab) {
  ui.tab = tab;
  ['tasks', 'payments', 'clients', 'settings'].forEach((t) => {
    document.getElementById('view-' + t).classList.toggle('hidden', t !== tab);
  });
  document.querySelectorAll('[data-nav]').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.nav === tab);
  });
  const subMap = {
    tasks: 'Günlük Plan',
    payments: 'Ödemeler',
    clients: 'Firmalar',
    settings: 'Ayarlar'
  };
  document.getElementById('mobile-header-sub').textContent = subMap[tab] || 'İşler Takip';
  renderCurrentTab();
  window.scrollTo({ top: 0, behavior: 'smooth' });
}

function renderCurrentTab() {
  if (ui.tab === 'tasks') renderTasks();
  else if (ui.tab === 'payments') renderPayments();
  else if (ui.tab === 'clients') renderClients();
  else if (ui.tab === 'settings') {
    updatePinSettingsUI();
    applyTheme(ui.theme);
  }
  updateSidebarPendingBadge();
}

function renderAll() {
  renderTasks();
  renderPayments();
  renderClients();
  updatePinSettingsUI();
  updateSidebarPendingBadge();
}

function closeModal(id) {
  const el = document.getElementById(id);
  if (el) el.classList.add('hidden');
}

function handleBackdropClick(event, id) {
  if (event.target.id === id) closeModal(id);
}

function openConfirmModal(title, desc, onOk) {
  document.getElementById('confirm-title').textContent = title;
  document.getElementById('confirm-desc').textContent = desc;
  confirmCallback = onOk;
  document.getElementById('confirm-modal').classList.remove('hidden');
}

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  ['confirm-modal', 'task-detail-modal', 'client-modal', 'weeks-modal', 'payment-edit-modal'].forEach((id) => {
    const el = document.getElementById(id);
    if (el && !el.classList.contains('hidden')) el.classList.add('hidden');
  });
});

/* ==========================================================================
   TAB 1: İŞ TAKİBİ (Daily & Weekly Görsel / Video + Count + Notes)
   ========================================================================== */
function setTaskViewMode(mode) {
  ui.taskViewMode = mode;
  savePrefs();
  renderTasks();
}

function setTaskFilter(filter) {
  ui.taskFilter = filter;
  document.querySelectorAll('#task-filter-chips .chip').forEach((c) => {
    c.classList.toggle('active', c.dataset.tfilter === filter);
  });
  renderTasks();
}

function shiftWeek(delta) {
  ensureValidWeekSelection();
  const idx = appData.weeks.findIndex((w) => w.id === ui.selectedWeekId);
  const nextIdx = idx + delta;
  if (nextIdx >= 0 && nextIdx < appData.weeks.length) {
    ui.selectedWeekId = appData.weeks[nextIdx].id;
  } else {
    // Automatically create the adjacent week seamlessly!
    const current = appData.weeks[idx];
    const targetMon = toLocalISODate(addDays(parseLocalDate(current.start), delta * 7));
    const existing = appData.weeks.find((w) => w.start === targetMon);
    if (existing) {
      ui.selectedWeekId = existing.id;
    } else {
      const nw = { id: 'w_' + targetMon, start: targetMon, label: formatWeekLabel(targetMon) };
      appData.weeks.push(nw);
      appData.weeks.sort((a, b) => a.start.localeCompare(b.start));
      ui.selectedWeekId = nw.id;
      commitChange();
    }
  }
  savePrefs();
  renderTasks();
}

function jumpToCurrentWeek() {
  const todayMon = toLocalISODate(getMondayOf(new Date()));
  let w = appData.weeks.find((x) => x.start === todayMon);
  if (!w) {
    w = { id: 'w_' + todayMon, start: todayMon, label: formatWeekLabel(todayMon) };
    appData.weeks.push(w);
    appData.weeks.sort((a, b) => a.start.localeCompare(b.start));
    commitChange();
  }
  ui.selectedWeekId = w.id;
  ui.selectedDayIdx = getTodayDayIndex();
  savePrefs();
  renderTasks();
}

function selectDay(idx) {
  ui.selectedDayIdx = idx;
  renderTasks();
}

function getTaskEntry(weekId, clientId, dayIdx, type) {
  return appData.tasks[taskKey(weekId, clientId, dayIdx, type)] || { status: '', count: 1, note: '' };
}

function cycleTask(clientId, dayIdx, type) {
  const week = getSelectedWeek();
  const k = taskKey(week.id, clientId, dayIdx, type);
  const current = appData.tasks[k] || { status: '', count: 1, note: '' };
  const nextStatus = STATUS_CYCLE[(STATUS_CYCLE.indexOf(current.status || '') + 1) % STATUS_CYCLE.length];

  if (!nextStatus && !current.note) {
    delete appData.tasks[k];
  } else {
    appData.tasks[k] = {
      status: nextStatus,
      count: Math.max(1, current.count || 1),
      note: current.note || ''
    };
  }
  commitChange();
  renderTasks();
}

function openTaskDetailModal(clientId, dayIdx, type) {
  const week = getSelectedWeek();
  const client = appData.clients.find((c) => c.id === clientId);
  const days = getWeekDays(week.start);
  const day = days[dayIdx];
  if (!client || !day) return;

  const entry = getTaskEntry(week.id, clientId, dayIdx, type);
  editingTaskCtx = { weekId: week.id, clientId, dayIdx, type, status: entry.status || '', count: entry.count || 1 };

  document.getElementById('td-title').textContent = `${client.name} — ${type === 'G' ? 'Görsel' : 'Video'}`;
  document.getElementById('td-subtitle').textContent = `${day.dayFull}, ${day.dayNum} ${day.monthShort}`;
  document.getElementById('td-count-val').textContent = String(editingTaskCtx.count);
  document.getElementById('td-note').value = entry.note || '';
  selectTdStatus(editingTaskCtx.status);
  document.getElementById('task-detail-modal').classList.remove('hidden');
}

function selectTdStatus(st) {
  if (!editingTaskCtx) return;
  editingTaskCtx.status = st;
  document.querySelectorAll('#td-status-picker .status-pick-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.st === st);
  });
}

function adjustTdCount(delta) {
  if (!editingTaskCtx) return;
  editingTaskCtx.count = Math.max(1, Math.min(30, editingTaskCtx.count + delta));
  document.getElementById('td-count-val').textContent = String(editingTaskCtx.count);
}

function saveTaskDetail() {
  if (!editingTaskCtx) return;
  const note = document.getElementById('td-note').value.trim();
  const k = taskKey(editingTaskCtx.weekId, editingTaskCtx.clientId, editingTaskCtx.dayIdx, editingTaskCtx.type);
  if (!editingTaskCtx.status && !note) {
    delete appData.tasks[k];
  } else {
    appData.tasks[k] = {
      status: editingTaskCtx.status,
      count: editingTaskCtx.count,
      note
    };
  }
  commitChange();
  closeModal('task-detail-modal');
  renderTasks();
  showToast('Paylaşım güncellendi.');
}

function mediaButtonHtml(clientId, dayIdx, type, entry, compact) {
  const stClass = entry.status === 'done' ? 'st-done' : entry.status === 'pending' ? 'st-pending' : entry.status === 'missed' ? 'st-missed' : '';
  const countSuffix = entry.count > 1 ? String(entry.count) : '';
  const label = compact ? `${type}${countSuffix}` : `${type === 'G' ? 'Görsel' : 'Video'}${countSuffix ? ' ' + countSuffix : ''}`;
  const noteDot = entry.note ? '<span class="note-indicator" title="' + escapeHtml(entry.note) + '"></span>' : '';
  const check = (!compact && entry.status === 'done') ? '✓ ' : '';
  const titleAttr = entry.note ? `title="${escapeHtml(entry.note)}"` : '';

  return `<button type="button"
    class="media-btn ${compact ? 'compact' : ''} ${stClass}"
    data-cid="${escapeHtml(clientId)}"
    data-day="${dayIdx}"
    data-type="${type}"
    ${titleAttr}
    onpointerdown="handleMediaPointerDown(event)"
    onpointerup="handleMediaPointerUp(event)"
    onpointercancel="cancelLongPress()"
    onpointerleave="cancelLongPress()"
    oncontextmenu="handleMediaContextMenu(event)">${check}${label}${noteDot}</button>`;
}

let lpTimer = null;
let lpTriggered = false;

function handleMediaPointerDown(e) {
  if (e.button === 2) return; // right click handled by contextmenu
  const btn = e.currentTarget;
  lpTriggered = false;
  clearTimeout(lpTimer);
  lpTimer = setTimeout(() => {
    lpTriggered = true;
    openTaskDetailModal(btn.dataset.cid, Number(btn.dataset.day), btn.dataset.type);
  }, 460);
}

function handleMediaPointerUp(e) {
  if (e.button === 2) return;
  const btn = e.currentTarget;
  clearTimeout(lpTimer);
  if (lpTriggered) {
    lpTriggered = false;
    return;
  }
  cycleTask(btn.dataset.cid, Number(btn.dataset.day), btn.dataset.type);
}

function cancelLongPress() {
  clearTimeout(lpTimer);
}

function handleMediaContextMenu(e) {
  e.preventDefault();
  cancelLongPress();
  const btn = e.currentTarget;
  openTaskDetailModal(btn.dataset.cid, Number(btn.dataset.day), btn.dataset.type);
}

function renderTasks() {
  const week = getSelectedWeek();
  const days = getWeekDays(week.start);
  const todayMon = toLocalISODate(getMondayOf(new Date()));
  const isCurrentWeek = week.start === todayMon;

  document.getElementById('week-kicker').textContent = isCurrentWeek ? 'Bu Hafta' : 'Seçili Hafta';
  document.getElementById('week-label-text').textContent = week.label;
  document.getElementById('jump-today-btn').classList.toggle('hidden', isCurrentWeek && ui.selectedDayIdx === getTodayDayIndex());

  const today = new Date();
  document.getElementById('tasks-header-date').textContent =
    `Bugün ${today.getDate()} ${MONTH_NAMES[today.getMonth()]} ${DAY_NAMES_FULL[getTodayDayIndex()]} · Görsel ve Video paylaşımlarını işaretle.`;

  document.getElementById('mode-daily-btn').classList.toggle('active', ui.taskViewMode === 'daily');
  document.getElementById('mode-weekly-btn').classList.toggle('active', ui.taskViewMode === 'weekly');

  const activeClients = appData.clients.filter((c) => c.status === 'active');

  // Weekly aggregate stats (respects count!)
  let totalGDone = 0, totalVDone = 0, totalPending = 0;
  activeClients.forEach((c) => {
    for (let i = 0; i < 7; i++) {
      const g = getTaskEntry(week.id, c.id, i, 'G');
      const v = getTaskEntry(week.id, c.id, i, 'V');
      if (g.status === 'done') totalGDone += g.count;
      if (v.status === 'done') totalVDone += v.count;
      if (g.status === 'pending') totalPending += g.count;
      if (v.status === 'pending') totalPending += v.count;
    }
  });
  document.getElementById('stat-g-done').textContent = totalGDone;
  document.getElementById('stat-v-done').textContent = totalVDone;
  document.getElementById('stat-pending').textContent = totalPending;
  document.getElementById('stat-active-count').textContent = activeClients.length;

  renderHomePaymentAlerts();

  // Day strip for daily mode
  const stripEl = document.getElementById('daily-day-strip');
  if (ui.taskViewMode === 'daily') {
    stripEl.classList.remove('hidden');
    stripEl.innerHTML = days.map((d) => {
      const hasDone = activeClients.some((c) =>
        getTaskEntry(week.id, c.id, d.idx, 'G').status === 'done' ||
        getTaskEntry(week.id, c.id, d.idx, 'V').status === 'done'
      );
      return `<button type="button" class="day-strip-btn ${d.idx === ui.selectedDayIdx ? 'active' : ''} ${d.isToday ? 'is-today' : ''} ${hasDone ? 'has-done' : ''}" onclick="selectDay(${d.idx})">
        <span class="d-name">${d.dayName}</span>
        <span class="d-num tabular">${d.dayNum}</span>
        <span class="d-dot"></span>
      </button>`;
    }).join('');
  } else {
    stripEl.classList.add('hidden');
  }

  // Filter clients
  const q = (document.getElementById('task-search').value || '').trim().toLocaleLowerCase('tr-TR');
  const filtered = activeClients.filter((c) => {
    if (q && !c.name.toLocaleLowerCase('tr-TR').includes(q)) return false;
    if (ui.taskFilter === 'all') return true;

    const indices = ui.taskViewMode === 'daily' ? [ui.selectedDayIdx] : [0, 1, 2, 3, 4, 5, 6];
    let hasDone = false, hasPendingOrMissed = false;
    indices.forEach((i) => {
      const g = getTaskEntry(week.id, c.id, i, 'G');
      const v = getTaskEntry(week.id, c.id, i, 'V');
      if (g.status === 'done' || v.status === 'done') hasDone = true;
      if (['pending', 'missed'].includes(g.status) || ['pending', 'missed'].includes(v.status)) hasPendingOrMissed = true;
    });

    if (ui.taskFilter === 'pending') return hasPendingOrMissed;
    if (ui.taskFilter === 'done') return hasDone;
    if (ui.taskFilter === 'empty') return !hasDone && !hasPendingOrMissed;
    return true;
  });

  const container = document.getElementById('tasks-container');
  if (!filtered.length) {
    container.innerHTML = `<div class="empty-state">
      <h3>Gösterilecek firma bulunamadı</h3>
      <p>${activeClients.length ? 'Filtre veya arama kriterini değiştirebilirsin.' : 'Hemen ilk firmanı ekleyerek takibe başla.'}</p>
      ${activeClients.length ? '' : '<button type="button" class="btn btn-primary" onclick="openClientModal()">+ Yeni Firma Ekle</button>'}
    </div>`;
    return;
  }

  if (ui.taskViewMode === 'daily') {
    const day = days[ui.selectedDayIdx];
    container.innerHTML = `<div class="daily-list">${filtered.map((c) => {
      const g = getTaskEntry(week.id, c.id, day.idx, 'G');
      const v = getTaskEntry(week.id, c.id, day.idx, 'V');
      let wG = 0, wV = 0;
      for (let i = 0; i < 7; i++) {
        const eg = getTaskEntry(week.id, c.id, i, 'G');
        const ev = getTaskEntry(week.id, c.id, i, 'V');
        if (eg.status === 'done') wG += eg.count;
        if (ev.status === 'done') wV += ev.count;
      }
      const notesPreview = [g.note, v.note].filter(Boolean).join(' · ');
      return `<div class="daily-card">
        <div class="daily-firm-info">
          <div class="daily-firm-name">${escapeHtml(c.name)}</div>
          <div class="daily-firm-meta">
            <span class="tabular">Hafta: ${wG}G / ${wV}V</span>
            ${notesPreview ? `<span style="color:var(--brand);overflow:hidden;text-overflow:ellipsis;white-space:nowrap;">• ${escapeHtml(notesPreview)}</span>` : ''}
          </div>
        </div>
        <div class="daily-controls">
          ${mediaButtonHtml(c.id, day.idx, 'G', g, false)}
          ${mediaButtonHtml(c.id, day.idx, 'V', v, false)}
        </div>
      </div>`;
    }).join('')}</div>`;
    return;
  }

  // Weekly view: wide table on Desktop (>=900px), compact 7-col cards on Mobile
  if (window.innerWidth >= 900) {
    const thead = `<tr>
      <th>Firma</th>
      ${days.map((d) => `<th class="${d.isToday ? 'is-today' : ''}">
        <div class="matrix-th-day">
          <span>${d.dayName}</span>
          <span class="matrix-th-num tabular">${d.dayNum}</span>
        </div>
      </th>`).join('')}
      <th>Özet</th>
    </tr>`;

    const tbody = filtered.map((c) => {
      let wG = 0, wV = 0;
      const tds = days.map((d) => {
        const g = getTaskEntry(week.id, c.id, d.idx, 'G');
        const v = getTaskEntry(week.id, c.id, d.idx, 'V');
        if (g.status === 'done') wG += g.count;
        if (v.status === 'done') wV += v.count;
        return `<td class="${d.isToday ? 'is-today' : ''}">
          <div class="matrix-cell-pair">
            ${mediaButtonHtml(c.id, d.idx, 'G', g, true)}
            ${mediaButtonHtml(c.id, d.idx, 'V', v, true)}
          </div>
        </td>`;
      }).join('');
      return `<tr>
        <td>
          <div class="matrix-firm-cell">
            <span class="matrix-firm-name">${escapeHtml(c.name)}</span>
            ${c.note ? `<span class="matrix-firm-sub">${escapeHtml(c.note)}</span>` : ''}
          </div>
        </td>
        ${tds}
        <td><span class="pill tabular ${wG + wV > 0 ? 'pill-green' : 'pill-neutral'}">${wG}G / ${wV}V</span></td>
      </tr>`;
    }).join('');

    container.innerHTML = `<div class="matrix-wrap"><div class="matrix-scroll"><table class="matrix-table"><thead>${thead}</thead><tbody>${tbody}</tbody></table></div></div>`;
  } else {
    container.innerHTML = `<div class="stack">${filtered.map((c) => {
      let wG = 0, wV = 0;
      const cols = days.map((d) => {
        const g = getTaskEntry(week.id, c.id, d.idx, 'G');
        const v = getTaskEntry(week.id, c.id, d.idx, 'V');
        if (g.status === 'done') wG += g.count;
        if (v.status === 'done') wV += v.count;
        return `<div class="mobile-day-col ${d.isToday ? 'is-today' : ''}">
          <span class="md-name">${d.dayName}</span>
          <span class="md-num tabular">${d.dayNum}</span>
          ${mediaButtonHtml(c.id, d.idx, 'G', g, true)}
          ${mediaButtonHtml(c.id, d.idx, 'V', v, true)}
        </div>`;
      }).join('');
      return `<div class="mobile-weekly-card">
        <div class="mobile-weekly-head">
          <div style="min-width:0;">
            <div class="daily-firm-name">${escapeHtml(c.name)}</div>
          </div>
          <span class="pill tabular ${wG + wV > 0 ? 'pill-green' : 'pill-neutral'}">${wG}G / ${wV}V</span>
        </div>
        <div class="mobile-days-grid">${cols}</div>
      </div>`;
    }).join('')}</div>`;
  }
}

/* Weeks Manager Modal */
function openWeeksModal() {
  const last = appData.weeks[appData.weeks.length - 1];
  const nextMon = last ? addDays(parseLocalDate(last.start), 7) : getMondayOf(new Date());
  document.getElementById('new-week-date').value = toLocalISODate(nextMon);
  renderWeeksList();
  document.getElementById('weeks-modal').classList.remove('hidden');
}

function renderWeeksList() {
  const listEl = document.getElementById('weeks-list-container');
  const sortedDesc = [...appData.weeks].reverse();
  const todayMon = toLocalISODate(getMondayOf(new Date()));

  listEl.innerHTML = sortedDesc.map((w) => `
    <div class="week-list-item ${w.id === ui.selectedWeekId ? 'active' : ''}">
      <button type="button" class="week-list-btn" onclick="selectWeekFromModal('${w.id}')">
        <strong>${escapeHtml(w.label)}</strong>
        <span>${w.start === todayMon ? 'Bu Hafta' : 'Başlangıç: ' + w.start}</span>
      </button>
      ${appData.weeks.length > 1 ? `<button type="button" class="icon-btn" onclick="deleteWeek('${w.id}')" title="Haftayı sil">
        <svg fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/></svg>
      </button>` : ''}
    </div>
  `).join('');
}

function selectWeekFromModal(id) {
  ui.selectedWeekId = id;
  savePrefs();
  closeModal('weeks-modal');
  renderTasks();
}

function addNewWeek() {
  const val = document.getElementById('new-week-date').value;
  if (!val) return;
  const monDate = getMondayOf(parseLocalDate(val));
  const monIso = toLocalISODate(monDate);
  const existing = appData.weeks.find((w) => w.start === monIso);
  if (existing) {
    ui.selectedWeekId = existing.id;
    savePrefs();
    closeModal('weeks-modal');
    renderTasks();
    showToast('Bu hafta zaten listede mevcut, seçildi.');
    return;
  }
  const nw = { id: 'w_' + monIso, start: monIso, label: formatWeekLabel(monIso) };
  appData.weeks.push(nw);
  appData.weeks.sort((a, b) => a.start.localeCompare(b.start));
  ui.selectedWeekId = nw.id;
  savePrefs();
  commitChange();
  closeModal('weeks-modal');
  renderTasks();
  showToast(val !== monIso ? 'Seçilen gün Pazartesi\'ye hizalanıp eklendi.' : 'Yeni hafta eklendi.');
}

function deleteWeek(id) {
  if (appData.weeks.length <= 1) return;
  const w = appData.weeks.find((x) => x.id === id);
  if (!w) return;
  openConfirmModal('Haftayı Sil', `"${w.label}" haftası ve içindeki G/V işaretleri silinecek.`, () => {
    appData.weeks = appData.weeks.filter((x) => x.id !== id);
    Object.keys(appData.tasks).forEach((k) => {
      if (k.startsWith(id + '__')) delete appData.tasks[k];
    });
    ensureValidWeekSelection();
    savePrefs();
    commitChange();
    renderWeeksList();
    renderTasks();
    showToast('Hafta silindi.');
  });
}

/* ==========================================================================
   TAB 2: ÖDEMELER (Unified Revenue + Net Primary + Partner Payout + History)
   ========================================================================== */
function shiftMonth(delta) {
  ui.selectedMonth = shiftMonthKey(ui.selectedMonth, delta);
  renderPayments();
}

function setPaymentFilter(filter) {
  ui.paymentFilter = filter;
  document.querySelectorAll('#payment-filter-chips .chip').forEach((c) => {
    c.classList.toggle('active', c.dataset.pfilter === filter);
  });
  renderPayments();
}

function getMonthPaymentRecord(ym, client) {
  const m = appData.payments[ym] || {};
  const rec = m[client.id] || {};
  const agreed = rec.agreedSnapshot !== undefined ? rec.agreedSnapshot : client.agreedFee;
  const share = rec.shareSnapshot !== undefined ? rec.shareSnapshot : client.partnerShare;
  const net = rec.netSnapshot !== undefined ? rec.netSnapshot : client.netFee;
  const partnerName = rec.partnerNameSnapshot !== undefined ? rec.partnerNameSnapshot : client.partnerName;
  return {
    paid: Boolean(rec.paid),
    paidAt: rec.paidAt || null,
    partnerPaid: Boolean(rec.partnerPaid),
    partnerPaidAt: rec.partnerPaidAt || null,
    note: rec.note || '',
    agreed,
    share,
    net,
    partnerName
  };
}

function getDueDateForMonth(ym, payDay) {
  const [y, m] = String(ym).split('-').map(Number);
  const lastDay = new Date(y, m, 0).getDate();
  const clampedDay = Math.min(lastDay, Math.max(1, Number(payDay) || 1));
  return new Date(y, m - 1, clampedDay, 0, 0, 0, 0);
}

function getPaymentDueInfo(ym, client, rec) {
  if (rec.paid) return { status: 'paid', daysDiff: null, dueDate: null };
  if (client.status !== 'active') return { status: 'inactive', daysDiff: null, dueDate: null };
  if (!client.payDay) return { status: 'flexible', daysDiff: null, dueDate: null };

  const today = new Date();
  const todayMidnight = new Date(today.getFullYear(), today.getMonth(), today.getDate(), 0, 0, 0, 0);
  const dueDate = getDueDateForMonth(ym, client.payDay);
  const daysDiff = Math.round((dueDate - todayMidnight) / 86400000); // <0 overdue, 0 today, >0 days left

  if (daysDiff < 0) return { status: 'overdue', daysDiff, dueDate };
  if (daysDiff === 0) return { status: 'today', daysDiff: 0, dueDate };
  if (daysDiff <= 7) return { status: 'upcoming', daysDiff, dueDate };
  return { status: 'later', daysDiff, dueDate };
}

function isPaymentOverdue(ym, client, rec) {
  return getPaymentDueInfo(ym, client, rec).status === 'overdue';
}

function getUrgentPaymentAlerts(windowDays = 7) {
  const today = new Date();
  const currentYm = toMonthKey(today);
  const nextYm = shiftMonthKey(currentYm, 1);
  const activeClients = appData.clients.filter((c) => c.status === 'active' && c.payDay);

  const alerts = [];
  activeClients.forEach((c) => {
    // Check current month first
    const curRec = getMonthPaymentRecord(currentYm, c);
    const curInfo = getPaymentDueInfo(currentYm, c, curRec);
    if (!curRec.paid && (curInfo.status === 'overdue' || curInfo.status === 'today' || (curInfo.daysDiff !== null && curInfo.daysDiff <= windowDays))) {
      alerts.push({ client: c, ym: currentYm, rec: curRec, info: curInfo });
      return;
    }
    // Also peek into early days of NEXT month (e.g. Dec 26 sees Jan 2 = 7 days left)
    const nextRec = getMonthPaymentRecord(nextYm, c);
    const nextInfo = getPaymentDueInfo(nextYm, c, nextRec);
    if (!nextRec.paid && nextInfo.daysDiff !== null && nextInfo.daysDiff >= 0 && nextInfo.daysDiff <= windowDays) {
      alerts.push({ client: c, ym: nextYm, rec: nextRec, info: nextInfo });
    }
  });

  // Sort: overdue first (most overdue first), then today, then soonest upcoming
  return alerts.sort((a, b) => a.info.daysDiff - b.info.daysDiff);
}

function quickCollectPayment(clientId, ym) {
  const c = appData.clients.find((x) => x.id === clientId);
  if (!c) return;
  if (!appData.payments[ym]) appData.payments[ym] = {};
  const existing = appData.payments[ym][clientId] || {};
  appData.payments[ym][clientId] = {
    ...existing,
    paid: true,
    paidAt: toLocalISODate(new Date()),
    agreedSnapshot: c.agreedFee,
    shareSnapshot: c.partnerShare,
    netSnapshot: c.netFee,
    partnerNameSnapshot: c.partnerName
  };
  commitChange();
  renderAll();
  showToast(`${c.name} (${formatMonthLabel(ym)}) tahsil edildi.`);
}

function renderHomePaymentAlerts() {
  const el = document.getElementById('tasks-payment-alerts');
  if (!el) return;
  const alerts = getUrgentPaymentAlerts(7);
  if (!alerts.length) {
    el.classList.add('hidden');
    el.innerHTML = '';
    return;
  }

  const overdueCount = alerts.filter((a) => a.info.status === 'overdue').length;
  const headline = overdueCount > 0
    ? `${overdueCount} geciken, toplam ${alerts.length} yaklaşan ödeme`
    : `${alerts.length} ödeme yaklaşıyor (7 gün içinde)`;

  const visible = alerts.slice(0, 4);
  el.classList.remove('hidden');
  el.innerHTML = `<div class="due-alerts-card">
    <div class="due-alerts-head">
      <div class="due-alerts-title">
        <span style="width:8px;height:8px;border-radius:50%;background:${overdueCount > 0 ? 'var(--red)' : 'var(--amber)'};flex-shrink:0;"></span>
        <span>${headline}</span>
      </div>
      <button type="button" class="btn btn-ghost btn-sm" style="padding:4px 8px;color:var(--brand);" onclick="setPaymentFilter('upcoming');switchTab('payments')">Tümü &rarr;</button>
    </div>
    <div class="due-alerts-list">
      ${visible.map(({ client, ym, rec, info }) => {
        const rowCls = info.status === 'overdue' ? 'is-overdue' : info.status === 'today' ? 'is-today' : '';
        const dueLabel = info.status === 'overdue'
          ? `${Math.abs(info.daysDiff)} gün gecikti`
          : info.status === 'today'
            ? 'Bugün ödeme günü'
            : info.daysDiff === 1
              ? 'Yarın'
              : `${info.daysDiff} gün kaldı`;
        const dateTag = `${info.dueDate.getDate()} ${MONTH_NAMES[info.dueDate.getMonth()].slice(0, 3)}`;
        return `<div class="due-alert-row ${rowCls}">
          <div class="due-alert-info">
            <div class="due-alert-name">${escapeHtml(client.name)}</div>
            <div class="due-alert-meta">
              <strong>${dueLabel}</strong>
              <span>• ${dateTag}</span>
            </div>
          </div>
          <div class="due-alert-right">
            <span class="due-alert-amount tabular">${formatCurrency(rec.net)}</span>
            <button type="button" class="btn btn-secondary btn-sm" style="padding:5px 10px;font-size:11.5px;" onclick="quickCollectPayment('${client.id}', '${ym}')">Tahsil Et</button>
          </div>
        </div>`;
      }).join('')}
      ${alerts.length > 4 ? `<button type="button" class="btn btn-soft btn-sm btn-block" onclick="setPaymentFilter('upcoming');switchTab('payments')">+${alerts.length - 4} diğer yaklaşan ödemeyi gör</button>` : ''}
    </div>
  </div>`;
}

function toggleClientPaid(clientId) {
  const c = appData.clients.find((x) => x.id === clientId);
  if (!c) return;
  const ym = ui.selectedMonth;
  if (!appData.payments[ym]) appData.payments[ym] = {};
  const existing = appData.payments[ym][clientId] || {};
  const nowPaid = !existing.paid;

  appData.payments[ym][clientId] = {
    ...existing,
    paid: nowPaid,
    paidAt: nowPaid ? toLocalISODate(new Date()) : null,
    // Lock historical snapshot when paid so future price changes don't distort past months
    agreedSnapshot: nowPaid ? c.agreedFee : existing.agreedSnapshot,
    shareSnapshot: nowPaid ? c.partnerShare : existing.shareSnapshot,
    netSnapshot: nowPaid ? c.netFee : existing.netSnapshot,
    partnerNameSnapshot: nowPaid ? c.partnerName : existing.partnerNameSnapshot
  };
  commitChange();
  renderPayments();
  renderHomePaymentAlerts();
  updateSidebarPendingBadge();
  showToast(nowPaid ? `${c.name} tahsil edildi.` : `${c.name} bekliyor durumuna alındı.`);
}

function togglePartnerPaid(clientId) {
  const c = appData.clients.find((x) => x.id === clientId);
  if (!c) return;
  const ym = ui.selectedMonth;
  if (!appData.payments[ym]) appData.payments[ym] = {};
  const existing = appData.payments[ym][clientId] || {};
  const nowPartnerPaid = !existing.partnerPaid;

  appData.payments[ym][clientId] = {
    ...existing,
    partnerPaid: nowPartnerPaid,
    partnerPaidAt: nowPartnerPaid ? toLocalISODate(new Date()) : null
  };
  commitChange();
  renderPayments();
  showToast(nowPartnerPaid ? `${c.partnerName || 'Ortak'} payı ödendi işaretlendi.` : 'Ortak payı bekliyor yapıldı.');
}

function openPaymentNoteModal(clientId) {
  const c = appData.clients.find((x) => x.id === clientId);
  if (!c) return;
  const rec = getMonthPaymentRecord(ui.selectedMonth, c);
  editingPaymentClientId = clientId;
  document.getElementById('pe-title').textContent = c.name;
  document.getElementById('pe-subtitle').textContent = formatMonthLabel(ui.selectedMonth) + ' ödeme notu';
  document.getElementById('pe-note').value = rec.note || '';
  document.getElementById('payment-edit-modal').classList.remove('hidden');
}

function savePaymentNote() {
  if (!editingPaymentClientId) return;
  const ym = ui.selectedMonth;
  if (!appData.payments[ym]) appData.payments[ym] = {};
  const existing = appData.payments[ym][editingPaymentClientId] || {};
  appData.payments[ym][editingPaymentClientId] = {
    ...existing,
    note: document.getElementById('pe-note').value.trim()
  };
  commitChange();
  closeModal('payment-edit-modal');
  renderPayments();
  showToast('Ödeme notu kaydedildi.');
}

function updateSidebarPendingBadge() {
  const badge = document.getElementById('sidebar-pending-badge');
  if (!badge) return;
  const urgentCount = getUrgentPaymentAlerts(7).length;
  if (urgentCount > 0) {
    badge.textContent = String(urgentCount);
    badge.classList.remove('hidden');
  } else {
    badge.classList.add('hidden');
  }
}

function renderPayments() {
  const ym = ui.selectedMonth;
  document.getElementById('payment-month-label').textContent = formatMonthLabel(ym);

  const activeClients = appData.clients.filter((c) => c.status === 'active');

  let totalNet = 0, paidNet = 0, totalAgreed = 0, totalShare = 0, paidShare = 0;
  const partnerTotals = {}; // { name: { total, paid, count } }

  activeClients.forEach((c) => {
    const rec = getMonthPaymentRecord(ym, c);
    totalNet += rec.net;
    totalAgreed += rec.agreed;
    totalShare += rec.share;
    if (rec.paid) paidNet += rec.net;
    if (rec.share > 0) {
      const pName = rec.partnerName || 'Diğer Ortak';
      if (!partnerTotals[pName]) partnerTotals[pName] = { total: 0, paid: 0, count: 0 };
      partnerTotals[pName].total += rec.share;
      partnerTotals[pName].count += 1;
      if (rec.partnerPaid) {
        paidShare += rec.share;
        partnerTotals[pName].paid += rec.share;
      }
    }
  });

  const pendingNet = Math.max(0, totalNet - paidNet);
  const pct = totalNet > 0 ? Math.round((paidNet / totalNet) * 100) : 0;

  document.getElementById('pay-kpi-net-total').textContent = formatCurrency(totalNet);
  document.getElementById('pay-kpi-net-paid').textContent = formatCurrency(paidNet);
  document.getElementById('pay-kpi-net-pending').textContent = formatCurrency(pendingNet);
  document.getElementById('pay-kpi-percent').textContent = pct + '%';
  document.getElementById('pay-progress-fill').style.width = pct + '%';
  document.getElementById('pay-kpi-agreed').textContent = formatCurrency(totalAgreed);
  document.getElementById('pay-kpi-active-sub').textContent = `${activeClients.length} aktif anlaşma`;
  document.getElementById('pay-kpi-share').textContent = formatCurrency(totalShare);
  document.getElementById('pay-kpi-share-sub').textContent = `ödenen: ${formatCurrency(paidShare)}`;

  // Filter & sort list
  const q = (document.getElementById('payment-search').value || '').trim().toLocaleLowerCase('tr-TR');
  const rows = appData.clients
    .map((c) => {
      const rec = getMonthPaymentRecord(ym, c);
      const dueInfo = getPaymentDueInfo(ym, c, rec);
      return { c, rec, dueInfo, overdue: dueInfo.status === 'overdue' };
    })
    .filter(({ c, rec, dueInfo, overdue }) => {
      if (q && !c.name.toLocaleLowerCase('tr-TR').includes(q) && !(rec.partnerName || '').toLocaleLowerCase('tr-TR').includes(q)) {
        return false;
      }
      if (ui.paymentFilter === 'all') return c.status === 'active' || rec.paid;
      if (ui.paymentFilter === 'upcoming') return ['overdue', 'today', 'upcoming'].includes(dueInfo.status);
      if (ui.paymentFilter === 'pending') return c.status === 'active' && !rec.paid;
      if (ui.paymentFilter === 'overdue') return overdue;
      if (ui.paymentFilter === 'paid') return rec.paid;
      if (ui.paymentFilter === 'shared') return rec.share > 0 && (c.status === 'active' || rec.paid);
      return true;
    })
    .sort((a, b) => {
      if (ui.paymentFilter === 'upcoming') {
        return (a.dueInfo.daysDiff ?? 999) - (b.dueInfo.daysDiff ?? 999);
      }
      if (a.c.status === 'active' && b.c.status !== 'active') return -1;
      if (a.c.status !== 'active' && b.c.status === 'active') return 1;
      return (a.c.payDay || 99) - (b.c.payDay || 99);
    });

  const listEl = document.getElementById('payments-list');
  if (!rows.length) {
    listEl.innerHTML = `<div class="empty-state">
      <h3>Bu filtrede ödeme kaydı yok</h3>
      <p>${formatMonthLabel(ym)} için başka bir filtre seçebilirsin.</p>
    </div>`;
  } else {
    listEl.innerHTML = rows.map(({ c, rec, dueInfo, overdue }) => {
      const dueBadge = !c.payDay
        ? '<span class="pill pill-neutral">Esnek Gün</span>'
        : dueInfo.status === 'overdue'
          ? `<span class="pill pill-red">Ayın ${formatTurkishDay(c.payDay)} · ${Math.abs(dueInfo.daysDiff)}g gecikti</span>`
          : dueInfo.status === 'today'
            ? `<span class="pill pill-brand">Bugün (${formatTurkishDay(c.payDay)})</span>`
            : dueInfo.status === 'upcoming'
              ? `<span class="pill pill-amber">Ayın ${formatTurkishDay(c.payDay)} · ${dueInfo.daysDiff === 1 ? 'Yarın' : dueInfo.daysDiff + 'g kaldı'}</span>`
              : `<span class="pill pill-neutral">Her Ayın ${formatTurkishDay(c.payDay)}</span>`;

      const statusBadge = c.status === 'paused'
        ? '<span class="pill pill-amber">Ara Verildi</span>'
        : c.status === 'passive'
          ? '<span class="pill pill-neutral">Pasif</span>'
          : '';

      const payBtnClass = rec.paid ? 'paid' : overdue ? 'overdue' : 'pending';
      const payBtnText = rec.paid ? '✓ Tahsil Edildi' : overdue ? 'Gecikti · Tahsil Et' : 'Bekliyor';

      return `<div class="payment-card ${c.status !== 'active' ? 'is-muted' : ''}">
        <div class="payment-top">
          <div class="payment-info">
            <div class="payment-title-row">
              <span class="payment-firm-name">${escapeHtml(c.name)}</span>
              ${dueBadge}
              ${statusBadge}
            </div>
            <div class="payment-money-row">
              <span class="payment-net-amount tabular">${formatCurrency(rec.net)}</span>
              <span class="payment-net-tag">Bana Gelen (Asıl)</span>
            </div>
            <div class="payment-breakdown tabular">
              <span>Anlaşılan: <strong>${formatCurrency(rec.agreed)}</strong></span>
              ${rec.share > 0 ? `<span>Pay (${escapeHtml(rec.partnerName || 'Ortak')}): <strong style="color:var(--amber-ink);">${formatCurrency(rec.share)}</strong></span>` : '<span>Pay: <strong>0 ₺</strong></span>'}
            </div>
          </div>
          <button type="button" class="pay-toggle-btn ${payBtnClass}" onclick="toggleClientPaid('${c.id}')">${payBtnText}</button>
        </div>

        ${(c.note || rec.note) ? `<div class="payment-note">
          ${rec.note ? `<strong>${escapeHtml(formatMonthLabel(ym))}:</strong> ${escapeHtml(rec.note)}` : ''}
          ${rec.note && c.note ? ' · ' : ''}
          ${c.note ? escapeHtml(c.note) : ''}
        </div>` : ''}

        <div class="payment-actions">
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            ${rec.share > 0 ? `<button type="button" class="partner-payout-btn ${rec.partnerPaid ? 'paid' : ''}" onclick="togglePartnerPaid('${c.id}')">
              ${rec.partnerPaid ? '✓' : '○'} ${escapeHtml(rec.partnerName || 'Ortak')} payı: ${formatCurrency(rec.share)}
            </button>` : `<span style="font-size:11.5px;color:var(--ink-tertiary);">${rec.paid && rec.paidAt ? 'Tahsil tarihi: ' + rec.paidAt : 'Tamamı bana ait'}</span>`}
          </div>
          <div style="display:flex;gap:6px;">
            <button type="button" class="btn btn-ghost btn-sm" onclick="openPaymentNoteModal('${c.id}')">Not</button>
            <button type="button" class="btn btn-ghost btn-sm" onclick="openClientModal('${c.id}')">Düzenle</button>
          </div>
        </div>
      </div>`;
    }).join('');
  }

  // Partner Payout Summary Side Panel
  const panel = document.getElementById('partner-summary-panel');
  const partnerEntries = Object.entries(partnerTotals).sort((a, b) => b[1].total - a[1].total);
  if (!partnerEntries.length) {
    panel.innerHTML = `<h3>Ortak Payları Özeti</h3>
      <p class="sub">${formatMonthLabel(ym)}</p>
      <div class="callout">Bu ay pay verilen aktif anlaşma yok. Firma eklerken veya düzenlerken <strong>Pay Verdiğim</strong> alanını girerek buradan takip edebilirsin.</div>`;
  } else {
    panel.innerHTML = `<h3>Ortak Payları Özeti</h3>
      <p class="sub">${formatMonthLabel(ym)} · Kişi bazlı hakediş</p>
      ${partnerEntries.map(([name, info]) => {
        const rem = Math.max(0, info.total - info.paid);
        return `<div class="partner-row">
          <div class="partner-row-top">
            <span>${escapeHtml(name)}</span>
            <span class="tabular">${formatCurrency(info.total)}</span>
          </div>
          <div class="partner-row-sub tabular">
            <span style="color:var(--green-ink);">Ödenen: ${formatCurrency(info.paid)}</span>
            <span style="color:${rem > 0 ? 'var(--amber-ink)' : 'var(--ink-tertiary)'};">Kalan: ${formatCurrency(rem)}</span>
          </div>
        </div>`;
      }).join('')}
      <div style="margin-top:12px;padding-top:10px;border-top:1px solid var(--border);display:flex;justify-content:space-between;font-size:13px;font-weight:700;" class="tabular">
        <span>Toplam Pay</span>
        <span style="color:var(--amber-ink);">${formatCurrency(totalShare)}</span>
      </div>`;
  }
}

function clientDay(c) { return Number(c.payDay) || 0; }

/* ==========================================================================
   TAB 3: FİRMALAR
   ========================================================================== */
function setClientFilter(filter) {
  ui.clientFilter = filter;
  document.querySelectorAll('[data-cfilter]').forEach((b) => {
    b.classList.toggle('active', b.dataset.cfilter === filter);
  });
  renderClients();
}

function renderClients() {
  const q = (document.getElementById('client-search').value || '').trim().toLocaleLowerCase('tr-TR');
  const items = appData.clients
    .filter((c) => c.status === ui.clientFilter)
    .filter((c) => !q || c.name.toLocaleLowerCase('tr-TR').includes(q) || (c.partnerName || '').toLocaleLowerCase('tr-TR').includes(q));

  const grid = document.getElementById('clients-grid');
  if (!items.length) {
    grid.innerHTML = `<div class="empty-state" style="grid-column:1/-1;">
      <h3>Bu kategoride firma yok</h3>
      <p>Yeni firma ekleyebilir veya diğer sekmelere göz atabilirsin.</p>
      <button type="button" class="btn btn-primary" onclick="openClientModal()">+ Yeni Firma</button>
    </div>`;
    return;
  }

  grid.innerHTML = items.map((c) => {
    const statusPill = c.status === 'active'
      ? '<span class="pill pill-green">Aktif</span>'
      : c.status === 'paused'
        ? '<span class="pill pill-amber">Ara Verildi</span>'
        : '<span class="pill pill-neutral">Pasif</span>';

    return `<div class="client-card">
      <div class="client-card-head">
        <div>
          <h3 class="client-card-title">${escapeHtml(c.name)}</h3>
          <div class="client-meta-line" style="margin-top:3px;">
            <span>${c.payDay ? `Her ayın ${formatTurkishDay(c.payDay)}` : 'Esnek ödeme'}</span>
            ${c.agreementDate ? `<span>• Anlaşma: ${escapeHtml(c.agreementDate)}</span>` : ''}
          </div>
        </div>
        ${statusPill}
      </div>

      <div class="client-fee-box tabular">
        <div class="client-fee-item is-net">
          <span>Bana Gelen</span>
          <strong>${formatCurrency(c.netFee)}</strong>
        </div>
        <div class="client-fee-item">
          <span>Anlaşılan</span>
          <strong>${formatCurrency(c.agreedFee)}</strong>
        </div>
        <div class="client-fee-item">
          <span>Pay ${c.partnerName ? `(${escapeHtml(c.partnerName)})` : ''}</span>
          <strong>${formatCurrency(c.partnerShare)}</strong>
        </div>
      </div>

      ${c.note ? `<div class="payment-note">${escapeHtml(c.note)}</div>` : ''}

      <div class="client-card-actions">
        <button type="button" class="btn btn-soft btn-sm" style="flex:1;" onclick="openClientModal('${c.id}')">Düzenle</button>
        ${c.status === 'active'
          ? `<button type="button" class="btn btn-secondary btn-sm" onclick="setClientStatus('${c.id}', 'paused')">Ara Ver</button>`
          : `<button type="button" class="btn btn-success btn-sm" onclick="setClientStatus('${c.id}', 'active')">Aktif Et</button>`
        }
        <button type="button" class="btn btn-danger-soft btn-sm" onclick="confirmDeleteClient('${c.id}')">Sil</button>
      </div>
    </div>`;
  }).join('');
}

function updateNetPreview() {
  const agreed = Number(document.getElementById('cf-agreed').value) || 0;
  const share = Number(document.getElementById('cf-share').value) || 0;
  document.getElementById('cf-net-preview').textContent = formatCurrency(computeNet(agreed, share));
}

function refreshPartnerSuggestions() {
  const names = [...new Set(appData.clients.map((c) => c.partnerName).filter(Boolean))];
  document.getElementById('partner-suggestions').innerHTML = names.map((n) => `<option value="${escapeHtml(n)}"></option>`).join('');
}

function openClientModal(editId = null) {
  document.getElementById('client-form').reset();
  document.getElementById('cf-id').value = '';
  refreshPartnerSuggestions();

  if (editId) {
    const c = appData.clients.find((x) => x.id === editId);
    if (!c) return;
    document.getElementById('client-modal-title').textContent = 'Firmayı Düzenle';
    document.getElementById('cf-id').value = c.id;
    document.getElementById('cf-name').value = c.name;
    document.getElementById('cf-agreed').value = c.agreedFee || '';
    document.getElementById('cf-share').value = c.partnerShare || '';
    document.getElementById('cf-partner').value = c.partnerName || '';
    document.getElementById('cf-payday').value = c.payDay || '';
    document.getElementById('cf-date').value = c.agreementDate || '';
    document.getElementById('cf-status').value = c.status;
    document.getElementById('cf-note').value = c.note || '';
  } else {
    document.getElementById('client-modal-title').textContent = 'Yeni Firma';
    document.getElementById('cf-status').value = 'active';
  }
  updateNetPreview();
  document.getElementById('client-modal').classList.remove('hidden');
}

function saveClient(e) {
  e.preventDefault();
  const id = document.getElementById('cf-id').value;
  const name = document.getElementById('cf-name').value.trim();
  if (!name) return;

  const agreedFee = Math.max(0, Number(document.getElementById('cf-agreed').value) || 0);
  const partnerShare = Math.max(0, Number(document.getElementById('cf-share').value) || 0);
  const netFee = computeNet(agreedFee, partnerShare);
  const partnerName = document.getElementById('cf-partner').value.trim();
  const payDayRaw = document.getElementById('cf-payday').value;
  const payDay = payDayRaw ? Math.min(31, Math.max(1, Number(payDayRaw))) : null;
  const agreementDate = document.getElementById('cf-date').value.trim();
  const status = document.getElementById('cf-status').value;
  const note = document.getElementById('cf-note').value.trim();

  if (id) {
    const c = appData.clients.find((x) => x.id === id);
    if (c) Object.assign(c, { name, agreedFee, partnerShare, netFee, partnerName, payDay, agreementDate, status, note });
    showToast('Firma güncellendi.');
  } else {
    appData.clients.push({
      id: 'c_' + Date.now() + '_' + Math.random().toString(36).slice(2, 5),
      name, agreedFee, partnerShare, netFee, partnerName, payDay, agreementDate, status, note
    });
    showToast('Yeni firma eklendi.');
  }

  commitChange();
  closeModal('client-modal');
  renderAll();
}

function setClientStatus(id, status) {
  const c = appData.clients.find((x) => x.id === id);
  if (!c) return;
  c.status = status;
  commitChange();
  renderAll();
  showToast(status === 'active' ? `${c.name} aktif edildi.` : status === 'paused' ? `${c.name} ara verildi olarak işaretlendi.` : `${c.name} pasife alındı.`);
}

function confirmDeleteClient(id) {
  const c = appData.clients.find((x) => x.id === id);
  if (!c) return;
  openConfirmModal('Firmayı Sil', `"${c.name}" firması ve ilişkili haftalık iş kayıtları kalıcı olarak silinecek.`, () => {
    appData.clients = appData.clients.filter((x) => x.id !== id);
    // Clean up orphaned task keys
    Object.keys(appData.tasks).forEach((k) => {
      const parts = k.split('__');
      if (parts[1] === id) delete appData.tasks[k];
    });
    commitChange();
    renderAll();
    showToast('Firma silindi.');
  });
}

/* ==========================================================================
   Backup & Exports (JSON + Payments CSV + Weekly G/V CSV)
   ========================================================================== */
function exportJSON() {
  const blob = new Blob([JSON.stringify(appData, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `y-grafik-yedek-${toLocalISODate(new Date())}.json`;
  a.click();
  URL.revokeObjectURL(url);
  showToast('JSON yedek indirildi.');
}

function importJSON(event) {
  const file = event.target.files && event.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = () => {
    try {
      const parsed = JSON.parse(reader.result);
      if (!parsed || !Array.isArray(parsed.clients)) {
        throw new Error('Geçersiz yedek yapısı.');
      }
      const next = normalizeWorkspace(parsed);
      openConfirmModal(
        'Yedeği Geri Yükle',
        `${next.clients.length} firma ve ${next.weeks.length} hafta yüklenecek. Mevcut listenin yerini alacak. Devam edilsin mi?`,
        () => {
          appData = next;
          ensureValidWeekSelection();
          savePrefs();
          commitChange();
          renderAll();
          showToast('Yedek başarıyla yüklendi!');
        }
      );
    } catch (err) {
      showToast('Hatalı JSON yedek dosyası!');
    }
  };
  reader.readAsText(file);
  event.target.value = '';
}

function exportPaymentsCSV() {
  const ym = ui.selectedMonth;
  const rows = [['Ay', 'Firma', 'Durum', 'Bana Gelen Net (TL)', 'Anlasilan Tutar (TL)', 'Pay Verdigim (TL)', 'Pay Verilen Kisi', 'Tahsilat Durumu', 'Ortak Payi Durumu', 'Odeme Gunu', 'Not']];
  appData.clients.forEach((c) => {
    const rec = getMonthPaymentRecord(ym, c);
    rows.push([
      ym,
      c.name,
      c.status === 'active' ? 'Aktif' : c.status === 'paused' ? 'Ara Verildi' : 'Pasif',
      rec.net,
      rec.agreed,
      rec.share,
      rec.partnerName || '',
      rec.paid ? 'Tahsil Edildi' : 'Bekliyor',
      rec.share > 0 ? (rec.partnerPaid ? 'Odendi' : 'Bekliyor') : '-',
      c.payDay || 'Esnek',
      rec.note || c.note || ''
    ]);
  });
  downloadCSV(rows, `y-grafik-odemeler-${ym}.csv`);
  showToast('Ödemeler CSV raporu indirildi.');
}

function exportTasksCSV() {
  const week = getSelectedWeek();
  const days = getWeekDays(week.start);
  const rows = [['Firma', ...days.flatMap((d) => [`${d.dayName} ${d.dayNum} G`, `${d.dayName} ${d.dayNum} V`]), 'Toplam G', 'Toplam V']];

  const stText = (e) => {
    if (!e.status) return '';
    const map = { done: 'Yapildi', pending: 'Bekliyor', missed: 'Yapilmadi' };
    return `${map[e.status]}${e.count > 1 ? ' (' + e.count + ')' : ''}${e.note ? ' - ' + e.note : ''}`;
  };

  appData.clients.filter((c) => c.status === 'active').forEach((c) => {
    let tg = 0, tv = 0;
    const cells = days.flatMap((d) => {
      const g = getTaskEntry(week.id, c.id, d.idx, 'G');
      const v = getTaskEntry(week.id, c.id, d.idx, 'V');
      if (g.status === 'done') tg += g.count;
      if (v.status === 'done') tv += v.count;
      return [stText(g), stText(v)];
    });
    rows.push([c.name, ...cells, tg, tv]);
  });
  downloadCSV(rows, `y-grafik-isler-${week.start}.csv`);
  showToast('Haftalık G/V özeti indirildi.');
}

function downloadCSV(rows, filename) {
  const csv = '\uFEFF' + rows.map((r) => r.map(csvSafeCell).join(';')).join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

function confirmLoadDemo() {
  openConfirmModal('Örnek Veriyi Yükle', 'Mevcut yerel verilerin yerine 6 örnek firma yüklenecek.', () => {
    appData = normalizeWorkspace(buildDemoData());
    ensureValidWeekSelection();
    commitChange();
    renderAll();
    showToast('Örnek demo verileri yüklendi.');
  });
}

function confirmClearLocal() {
  openConfirmModal('Tüm Yerel Veriyi Temizle', 'Tüm firmalar, işler ve ödemeler yerel listeden silinecek.', () => {
    const mon = toLocalISODate(getMondayOf(new Date()));
    appData = {
      schemaVersion: 2,
      weeks: [{ id: 'w_' + mon, start: mon, label: formatWeekLabel(mon) }],
      clients: [],
      tasks: {},
      payments: {},
      updatedAt: new Date().toISOString()
    };
    ui.selectedWeekId = appData.weeks[0].id;
    savePrefs();
    commitChange();
    renderAll();
    showToast('Liste temizlendi.');
  });
}

/* ==========================================================================
   Web Push Notifications (iPhone iOS 16.4+ PWA & macOS Safari/Chrome)
   ========================================================================== */
const PUSH_PREFS_KEY = 'ygrafik_push_prefs_v2';

function getPushPrefs() {
  try {
    const p = JSON.parse(localStorage.getItem(PUSH_PREFS_KEY) || '{}');
    const defaultKey = (window.YG_PUBLIC_DEFAULTS && window.YG_PUBLIC_DEFAULTS.vapidPublicKey) || '';
    return {
      vapidPublicKey: String(p.vapidPublicKey || defaultKey).trim(),
      remindDays: Number.isFinite(Number(p.remindDays)) ? Number(p.remindDays) : 3
    };
  } catch {
    const defaultKey = (window.YG_PUBLIC_DEFAULTS && window.YG_PUBLIC_DEFAULTS.vapidPublicKey) || '';
    return { vapidPublicKey: defaultKey, remindDays: 3 };
  }
}

function savePushPrefs() {
  const keyEl = document.getElementById('push-vapid-key');
  const daysEl = document.getElementById('push-remind-days');
  const prefs = {
    vapidPublicKey: keyEl ? keyEl.value.trim() : getPushPrefs().vapidPublicKey,
    remindDays: daysEl ? Number(daysEl.value) : getPushPrefs().remindDays
  };
  localStorage.setItem(PUSH_PREFS_KEY, JSON.stringify(prefs));
  return prefs;
}

function urlBase64ToUint8Array(base64String) {
  const padding = '='.repeat((4 - (base64String.length % 4)) % 4);
  const base64 = (base64String + padding).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(base64);
  const arr = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i++) arr[i] = raw.charCodeAt(i);
  return arr;
}

function detectDeviceLabel() {
  const ua = navigator.userAgent || '';
  if (/iPhone/i.test(ua)) return 'iPhone';
  if (/iPad/i.test(ua)) return 'iPad';
  if (/Macintosh|Mac OS X/i.test(ua)) return 'Mac';
  if (/Android/i.test(ua)) return 'Android';
  return 'Tarayıcı';
}

function isIOSBrowserNotInstalled() {
  const ua = navigator.userAgent || '';
  const isIOS = /iPhone|iPad|iPod/i.test(ua);
  const isStandalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone === true;
  return isIOS && !isStandalone;
}

async function getCurrentPushSubscription() {
  if (!('serviceWorker' in navigator) || !('PushManager' in window)) return null;
  try {
    const reg = await navigator.serviceWorker.ready;
    return await reg.pushManager.getSubscription();
  } catch {
    return null;
  }
}

async function updatePushSettingsUI() {
  const badge = document.getElementById('push-status-badge');
  const iosHint = document.getElementById('push-ios-hint');
  const keyInput = document.getElementById('push-vapid-key');
  const daysSel = document.getElementById('push-remind-days');
  const enableBtn = document.getElementById('push-enable-btn');
  const updateBtn = document.getElementById('push-update-btn');
  const testBtn = document.getElementById('push-test-btn');
  const disableBtn = document.getElementById('push-disable-btn');
  if (!badge) return;

  const prefs = getPushPrefs();
  if (keyInput && !keyInput.value && prefs.vapidPublicKey) keyInput.value = prefs.vapidPublicKey;
  if (daysSel) daysSel.value = String(prefs.remindDays);

  if (iosHint) iosHint.classList.toggle('hidden', !isIOSBrowserNotInstalled());

  const supported = ('serviceWorker' in navigator) && ('PushManager' in window) && ('Notification' in window);
  if (!supported) {
    badge.className = 'pill pill-neutral';
    badge.textContent = isIOSBrowserNotInstalled() ? 'Ana Ekrana Ekle' : 'Desteklenmiyor';
    enableBtn.classList.remove('hidden');
    updateBtn.classList.add('hidden');
    testBtn.classList.add('hidden');
    disableBtn.classList.add('hidden');
    return;
  }

  const sub = await getCurrentPushSubscription();
  if (Notification.permission === 'denied') {
    badge.className = 'pill pill-red';
    badge.textContent = 'Engellendi';
    enableBtn.classList.add('hidden');
    updateBtn.classList.add('hidden');
    testBtn.classList.add('hidden');
    disableBtn.classList.add('hidden');
    return;
  }

  if (sub) {
    badge.className = 'pill pill-green';
    badge.textContent = 'Aktif';
    enableBtn.classList.add('hidden');
    updateBtn.classList.remove('hidden');
    testBtn.classList.remove('hidden');
    disableBtn.classList.remove('hidden');
  } else {
    badge.className = 'pill pill-neutral';
    badge.textContent = 'Kapalı';
    enableBtn.classList.remove('hidden');
    updateBtn.classList.add('hidden');
    testBtn.classList.add('hidden');
    disableBtn.classList.add('hidden');
  }
}

async function enablePushNotifications() {
  if (!window.YGSync || !YGSync.isAuthenticated()) {
    showToast('Önce yukarıdan Supabase bulut hesabına giriş yap.');
    return;
  }
  if (isIOSBrowserNotInstalled()) {
    showToast('iPhone\'da önce Paylaş → Ana Ekrana Ekle yapıp oradan aç.');
    return;
  }
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window)) {
    showToast('Bu tarayıcı Web Push bildirimlerini desteklemiyor.');
    return;
  }

  const prefs = savePushPrefs();
  if (!prefs.vapidPublicKey) {
    showToast('Önce VAPID Public Key alanını doldur.');
    return;
  }

  try {
    const perm = await Notification.requestPermission();
    if (perm !== 'granted') {
      showToast('Bildirim izni verilmedi.');
      updatePushSettingsUI();
      return;
    }

    const reg = await navigator.serviceWorker.ready;
    const existing = await reg.pushManager.getSubscription();
    const sub = existing || await reg.pushManager.subscribe({
      userVisibleOnly: true,
      applicationServerKey: urlBase64ToUint8Array(prefs.vapidPublicKey)
    });

    await YGSync.savePushSubscription(sub.toJSON(), detectDeviceLabel(), prefs.remindDays);
    await updatePushSettingsUI();
    showToast('Bildirimler bu cihazda açıldı!');
  } catch (err) {
    console.error('Push subscribe error:', err);
    showToast(err.message || 'Bildirim aboneliği açılamadı.');
  }
}

async function updatePushSubscription() {
  if (!window.YGSync || !YGSync.isAuthenticated()) {
    showToast('Önce Supabase hesabına giriş yap.');
    return;
  }
  const prefs = savePushPrefs();
  const sub = await getCurrentPushSubscription();
  if (!sub) {
    showToast('Önce bildirimleri aç.');
    return;
  }
  try {
    await YGSync.savePushSubscription(sub.toJSON(), detectDeviceLabel(), prefs.remindDays);
    showToast('Bildirim ayarları buluta kaydedildi.');
  } catch (err) {
    showToast(err.message || 'Güncellenemedi.');
  }
}

async function disablePushNotifications() {
  try {
    const sub = await getCurrentPushSubscription();
    if (sub) {
      const endpoint = sub.endpoint;
      await sub.unsubscribe();
      if (window.YGSync && YGSync.isAuthenticated()) {
        await YGSync.deletePushSubscription(endpoint);
      }
    }
    await updatePushSettingsUI();
    showToast('Bildirimler kapatıldı.');
  } catch (err) {
    showToast(err.message || 'Kapatılamadı.');
  }
}

async function sendTestPushNotification() {
  if (!window.YGSync || !YGSync.isAuthenticated()) {
    showToast('Önce Supabase hesabına giriş yap.');
    return;
  }
  try {
    showToast('Test bildirimi gönderiliyor...');
    const res = await YGSync.invokeReminderFunction({ test: true });
    if (res && res.sent > 0) {
      showToast(`Test bildirimi gönderildi (${res.sent} cihaz)!`);
    } else {
      showToast((res && res.message) || 'Kayıtlı aktif cihaz bulunamadı.');
    }
  } catch (err) {
    showToast(err.message || 'Test bildirimi gönderilemedi.');
  }
}

function applyDeepLinkFromUrl(urlStr) {
  try {
    const u = new URL(urlStr || window.location.href);
    const tab = u.searchParams.get('tab');
    const filter = u.searchParams.get('filter');
    if (filter && tab === 'payments' && ['all', 'upcoming', 'overdue', 'pending', 'paid', 'shared'].includes(filter)) {
      ui.paymentFilter = filter;
      document.querySelectorAll('#payment-filter-chips .chip').forEach((c) => {
        c.classList.toggle('active', c.dataset.pfilter === filter);
      });
    }
    if (tab && ['tasks', 'payments', 'clients', 'settings'].includes(tab)) {
      switchTab(tab);
    }
  } catch { /* ignore invalid URL */ }
}

/* ==========================================================================
   Bootstrap & Service Worker Registration
   ========================================================================== */
function registerSW() {
  if (!('serviceWorker' in navigator)) return;
  if (location.protocol !== 'https:' && location.hostname !== 'localhost' && location.hostname !== '127.0.0.1') return;
  navigator.serviceWorker.register('./sw.js').then(() => {
    updatePushSettingsUI();
  }).catch((err) => {
    console.warn('Service worker kaydedilemedi:', err);
  });
  navigator.serviceWorker.addEventListener('message', (event) => {
    if (event.data && event.data.type === 'YG_OPEN_URL') {
      applyDeepLinkFromUrl(event.data.url);
    }
  });
}

document.addEventListener('DOMContentLoaded', () => {
  loadPrefs();
  loadLocalData();

  document.getElementById('confirm-ok-btn').addEventListener('click', () => {
    const cb = confirmCallback;
    confirmCallback = null;
    closeModal('confirm-modal');
    if (typeof cb === 'function') cb();
  });

  if (window.YGSync) {
    YGSync.init({
      onStatusChange: updateSyncUI,
      getPayload: () => appData,
      onRemoteUpdate: (payload) => {
        appData = normalizeWorkspace(payload);
        saveLocalOnly();
        ensureValidWeekSelection();
        renderAll();
      }
    });
    if (YGSync.isAuthenticated()) {
      YGSync.pull();
    }
  }

  setupAutoLock();
  renderAll();
  updatePushSettingsUI();
  registerSW();
  applyDeepLinkFromUrl(window.location.href);

  // Prompt PIN lock immediately on cold start if enabled
  const pinCfg = getPinConfig();
  if (pinCfg && pinCfg.hash) {
    showPinOverlay('unlock');
  }

  // Adapt weekly view smoothly across iPhone/Mac resize
  let lastWide = window.innerWidth >= 900;
  window.addEventListener('resize', () => {
    const wide = window.innerWidth >= 900;
    if (wide !== lastWide) {
      lastWide = wide;
      if (ui.tab === 'tasks' && ui.taskViewMode === 'weekly') renderTasks();
    }
  });
});
