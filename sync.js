/* ==========================================================================
   Y Grafik — Supabase Cloud Sync Engine (Zero-dependency REST + Auth)
   Syncs a single-user JSONB workspace between iPhone and Mac with RLS.
   ========================================================================== */

(function (window) {
  const CFG_KEY = 'ygrafik_sb_config_v2';
  const SESSION_KEY = 'ygrafik_sb_session_v2';
  const TABLE = 'ygrafik_workspaces';

  let config = null;   // { url, anonKey }
  let session = null;  // { access_token, refresh_token, expires_at, user }
  let onStatusChange = () => {};
  let onRemoteUpdate = () => {};
  let pushTimer = null;
  let pollTimer = null;
  let syncInFlight = false;
  let lastKnownRemoteUpdatedAt = null;
  let lastLocalSyncTime = null;
  let dirtyLocal = false;

  function normalizeUrl(url) {
    return String(url || '').trim().replace(/\/+$/, '');
  }

  const DEFAULT_CLOUD_CONFIG = {
    url: 'https://irwbwjtbhuqglfulufxs.supabase.co',
    anonKey: 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6Imlyd2J3anRiaHVxZ2xmdWx1ZnhzIiwicm9sZSI6ImFub24iLCJpYXQiOjE3OTgyOTU5MzYsImV4cCI6MjExMzg3MTkzNn0.Y3RzQkBr3sU_Bv4okV0Z7B8xmZyAR_KLVZtcUIk0Wg4'
  };
  const DEFAULT_VAPID_PUBLIC_KEY = 'BITlSsIK15A8sqzudpVjMZw1AFN9-eZST8EIZca7iJ4DzKoKdKLuBCGo-lc1TZOltKg1EbBo0RiaKF38Kk0g4Fs';
  window.YG_PUBLIC_DEFAULTS = {
    supabaseUrl: DEFAULT_CLOUD_CONFIG.url,
    vapidPublicKey: DEFAULT_VAPID_PUBLIC_KEY
  };

  function loadConfig() {
    try {
      const raw = localStorage.getItem(CFG_KEY);
      config = raw ? JSON.parse(raw) : null;
      if (config && config.disabled === true) {
        config = null;
      } else if (!config || !config.url || !config.anonKey) {
        config = { ...DEFAULT_CLOUD_CONFIG };
      }
    } catch { config = { ...DEFAULT_CLOUD_CONFIG }; }
    try {
      const s = localStorage.getItem(SESSION_KEY);
      session = s ? JSON.parse(s) : null;
    } catch { session = null; }
    return config;
  }

  function saveConfig(url, anonKey) {
    const cleanUrl = normalizeUrl(url);
    const cleanKey = String(anonKey || '').trim();
    if (!cleanUrl || !cleanKey) throw new Error('Supabase URL ve Anon Key gerekli.');
    config = { url: cleanUrl, anonKey: cleanKey };
    localStorage.setItem(CFG_KEY, JSON.stringify(config));
  }

  function saveSession(data) {
    if (!data || !data.access_token) {
      session = null;
      localStorage.removeItem(SESSION_KEY);
      return;
    }
    const expiresAt = data.expires_at
      ? data.expires_at * 1000
      : Date.now() + (Number(data.expires_in || 3600) * 1000);
    session = {
      access_token: data.access_token,
      refresh_token: data.refresh_token,
      expires_at: expiresAt,
      user: data.user || (session && session.user) || null
    };
    localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  }

  function clearAll() {
    stopPolling();
    config = null;
    session = null;
    dirtyLocal = false;
    lastKnownRemoteUpdatedAt = null;
    localStorage.setItem(CFG_KEY, JSON.stringify({ disabled: true }));
    localStorage.removeItem(SESSION_KEY);
    onStatusChange('local', 'Yerel Mod');
  }

  function clearSessionOnly() {
    stopPolling();
    session = null;
    localStorage.removeItem(SESSION_KEY);
    onStatusChange('error', 'Giriş Gerekli');
  }

  function isConfigured() {
    return Boolean(config && config.url && config.anonKey);
  }

  function isAuthenticated() {
    return Boolean(isConfigured() && session && session.access_token && session.user && session.user.id);
  }

  function getUserEmail() {
    return session && session.user ? session.user.email : '';
  }

  function getLastSyncTime() {
    return lastLocalSyncTime;
  }

  function getConfig() {
    return config ? { ...config } : null;
  }

  async function refreshSessionIfNeeded() {
    if (!isConfigured() || !session || !session.refresh_token) return false;
    if (Date.now() < session.expires_at - 60000) return true;

    try {
      const res = await fetch(`${config.url}/auth/v1/token?grant_type=refresh_token`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'apikey': config.anonKey
        },
        body: JSON.stringify({ refresh_token: session.refresh_token })
      });
      if (!res.ok) {
        clearSessionOnly();
        return false;
      }
      const data = await res.json();
      saveSession(data);
      return true;
    } catch {
      onStatusChange('offline', 'Çevrimdışı');
      return false;
    }
  }

  function authHeaders() {
    return {
      'Content-Type': 'application/json',
      'apikey': config.anonKey,
      'Authorization': `Bearer ${session.access_token}`
    };
  }

  async function signIn(email, password) {
    if (!isConfigured()) throw new Error('Önce Supabase bağlantı bilgilerini gir.');
    onStatusChange('syncing', 'Giriş yapılıyor...');
    const res = await fetch(`${config.url}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'apikey': config.anonKey
      },
      body: JSON.stringify({ email: String(email).trim(), password })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      onStatusChange('error', 'Giriş Hatası');
      throw new Error(data.error_description || data.msg || data.message || 'E-posta veya şifre hatalı.');
    }
    saveSession(data);
    startPolling();
    return data;
  }

  async function signUp(email, password) {
    if (!isConfigured()) throw new Error('Önce Supabase bağlantı bilgilerini gir.');
    if (String(password || '').length < 6) throw new Error('Şifre en az 6 karakter olmalı.');
    const res = await fetch(`${config.url}/auth/v1/signup`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'apikey': config.anonKey
      },
      body: JSON.stringify({ email: String(email).trim(), password })
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error_description || data.msg || data.message || 'Hesap oluşturulamadı.');
    }
    if (data.access_token) {
      saveSession(data);
      startPolling();
    }
    return data;
  }

  async function signOut() {
    if (isAuthenticated()) {
      try {
        await fetch(`${config.url}/auth/v1/logout`, {
          method: 'POST',
          headers: authHeaders()
        });
      } catch { /* ignore network errors during logout */ }
    }
    clearSessionOnly();
  }

  async function pull() {
    if (!isAuthenticated()) return { status: 'unauth' };
    if (!navigator.onLine) {
      onStatusChange('offline', 'Çevrimdışı');
      return { status: 'offline' };
    }
    if (syncInFlight) return { status: 'busy' };
    syncInFlight = true;
    onStatusChange('syncing', 'Eşitleniyor...');

    try {
      const ok = await refreshSessionIfNeeded();
      if (!ok) return { status: 'unauth' };

      const userId = encodeURIComponent(session.user.id);
      const res = await fetch(`${config.url}/rest/v1/${TABLE}?user_id=eq.${userId}&select=payload,updated_at`, {
        headers: authHeaders()
      });

      if (res.status === 401) {
        clearSessionOnly();
        return { status: 'unauth' };
      }
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error(`Bulut okuma hatası (${res.status}) ${text.slice(0, 120)}`);
      }

      const rows = await res.json();
      lastLocalSyncTime = new Date();

      if (!Array.isArray(rows) || rows.length === 0) {
        onStatusChange('synced', 'Senkronize');
        return { status: 'empty' };
      }

      const remote = rows[0];
      const remoteTs = remote.updated_at;
      const isNewer = !lastKnownRemoteUpdatedAt || new Date(remoteTs).getTime() > new Date(lastKnownRemoteUpdatedAt).getTime();
      lastKnownRemoteUpdatedAt = remoteTs;

      onStatusChange('synced', 'Senkronize');
      if (isNewer && remote.payload && !dirtyLocal) {
        onRemoteUpdate(remote.payload, remoteTs);
        return { status: 'updated', payload: remote.payload, updated_at: remoteTs };
      }
      return { status: 'unchanged', payload: remote.payload, updated_at: remoteTs };
    } catch (err) {
      console.error('Sync pull error:', err);
      onStatusChange('error', 'Eşitleme Hatası');
      return { status: 'error', error: err };
    } finally {
      syncInFlight = false;
    }
  }

  async function push(payload) {
    if (!isAuthenticated()) return { status: 'unauth' };
    if (!navigator.onLine) {
      dirtyLocal = true;
      onStatusChange('offline', 'Çevrimdışı');
      return { status: 'offline' };
    }

    syncInFlight = true;
    onStatusChange('syncing', 'Kaydediliyor...');

    try {
      const ok = await refreshSessionIfNeeded();
      if (!ok) return { status: 'unauth' };

      const nowIso = new Date().toISOString();
      const body = {
        user_id: session.user.id,
        payload,
        updated_at: nowIso
      };

      const res = await fetch(`${config.url}/rest/v1/${TABLE}?on_conflict=user_id`, {
        method: 'POST',
        headers: {
          ...authHeaders(),
          'Prefer': 'resolution=merge-duplicates,return=representation'
        },
        body: JSON.stringify(body)
      });

      if (res.status === 401) {
        clearSessionOnly();
        return { status: 'unauth' };
      }
      if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error(`Bulut yazma hatası (${res.status}) ${text.slice(0, 120)}`);
      }

      const saved = await res.json().catch(() => []);
      lastKnownRemoteUpdatedAt = (saved && saved[0] && saved[0].updated_at) || nowIso;
      lastLocalSyncTime = new Date();
      dirtyLocal = false;
      onStatusChange('synced', 'Senkronize');
      return { status: 'ok', updated_at: lastKnownRemoteUpdatedAt };
    } catch (err) {
      console.error('Sync push error:', err);
      dirtyLocal = true;
      onStatusChange('error', 'Eşitleme Hatası');
      return { status: 'error', error: err };
    } finally {
      syncInFlight = false;
    }
  }

  function schedulePush(getPayloadFn) {
    if (!isAuthenticated()) return;
    dirtyLocal = true;
    if (!navigator.onLine) {
      onStatusChange('offline', 'Çevrimdışı');
      return;
    }
    onStatusChange('syncing', 'Kaydediliyor...');
    clearTimeout(pushTimer);
    pushTimer = setTimeout(() => {
      if (syncInFlight) {
        schedulePush(getPayloadFn);
        return;
      }
      push(getPayloadFn());
    }, 450);
  }

  function startPolling(getPayloadFn) {
    stopPolling();
    if (!isAuthenticated()) return;
    pollTimer = setInterval(() => {
      if (document.visibilityState !== 'visible' || !navigator.onLine || syncInFlight) return;
      if (dirtyLocal && typeof getPayloadFn === 'function') {
        push(getPayloadFn());
      } else {
        pull();
      }
    }, 20000);
  }

  function stopPolling() {
    if (pollTimer) {
      clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  function init(callbacks = {}) {
    onStatusChange = callbacks.onStatusChange || (() => {});
    onRemoteUpdate = callbacks.onRemoteUpdate || (() => {});
    loadConfig();

    window.addEventListener('online', () => {
      if (!isAuthenticated()) return;
      if (dirtyLocal && typeof callbacks.getPayload === 'function') {
        push(callbacks.getPayload());
      } else {
        pull();
      }
    });

    window.addEventListener('offline', () => {
      if (isAuthenticated()) onStatusChange('offline', 'Çevrimdışı');
    });

    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && isAuthenticated()) {
        if (dirtyLocal && typeof callbacks.getPayload === 'function') {
          push(callbacks.getPayload());
        } else {
          pull();
        }
      }
    });

    if (!isConfigured()) {
      onStatusChange('local', 'Yerel Mod');
    } else if (!isAuthenticated()) {
      onStatusChange('error', 'Giriş Gerekli');
    } else {
      startPolling(callbacks.getPayload);
    }
  }

  async function savePushSubscription(subJson, deviceLabel, remindDays) {
    if (!isAuthenticated()) throw new Error('Önce bulut hesabına giriş yap.');
    const ok = await refreshSessionIfNeeded();
    if (!ok) throw new Error('Oturum süresi doldu, tekrar giriş yap.');

    const keys = subJson.keys || {};
    if (!subJson.endpoint || !keys.p256dh || !keys.auth) {
      throw new Error('Geçersiz bildirim aboneliği.');
    }

    const res = await fetch(`${config.url}/rest/v1/ygrafik_push_subscriptions?on_conflict=endpoint`, {
      method: 'POST',
      headers: {
        ...authHeaders(),
        'Prefer': 'resolution=merge-duplicates,return=representation'
      },
      body: JSON.stringify({
        user_id: session.user.id,
        endpoint: subJson.endpoint,
        p256dh: keys.p256dh,
        auth: keys.auth,
        device_label: String(deviceLabel || 'Apple Cihaz').slice(0, 80),
        remind_days: Number.isFinite(Number(remindDays)) ? Math.max(0, Math.min(30, Number(remindDays))) : 3,
        enabled: true,
        updated_at: new Date().toISOString()
      })
    });

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new Error(`Abonelik kaydedilemedi (${res.status}) ${text.slice(0, 120)}`);
    }
    return res.json().catch(() => []);
  }

  async function deletePushSubscription(endpoint) {
    if (!isAuthenticated() || !endpoint) return;
    const ok = await refreshSessionIfNeeded();
    if (!ok) return;
    const encoded = encodeURIComponent(endpoint);
    await fetch(`${config.url}/rest/v1/ygrafik_push_subscriptions?endpoint=eq.${encoded}`, {
      method: 'DELETE',
      headers: authHeaders()
    }).catch(() => {});
  }

  async function invokeReminderFunction(body = { test: true }) {
    if (!isAuthenticated()) throw new Error('Önce Supabase hesabına giriş yap.');
    const ok = await refreshSessionIfNeeded();
    if (!ok) throw new Error('Oturum süresi doldu, tekrar giriş yap.');

    const res = await fetch(`${config.url}/functions/v1/send-payment-reminders`, {
      method: 'POST',
      headers: authHeaders(),
      body: JSON.stringify(body)
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      throw new Error(data.error || data.message || `Bildirim servisi hatası (${res.status})`);
    }
    return data;
  }

  window.YGSync = {
    init,
    loadConfig,
    saveConfig,
    clearAll,
    isConfigured,
    isAuthenticated,
    getConfig,
    getUserEmail,
    getLastSyncTime,
    signIn,
    signUp,
    signOut,
    pull,
    push,
    schedulePush,
    startPolling,
    stopPolling,
    savePushSubscription,
    deletePushSubscription,
    invokeReminderFunction,
    hasDirtyChanges: () => dirtyLocal
  };
})(window);
