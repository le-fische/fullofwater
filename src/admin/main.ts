import { CIRCUIT_HOMOLOGATION } from '../common/auth/driver-types';
import { COSMETIC_CATALOG } from '../common/auth/social-types';
import type {
  AdminDriverRow,
  AdminGhostSummary,
  AdminLapDetailResponse,
  AdminOverview,
  AdminRoomRow,
  AdminTimeRow,
  AuditLogEntry,
  ChatMessage,
} from '../common/auth/social-types';

type TabId = 'overview' | 'laps' | 'users' | 'chat' | 'system' | 'audit';
type AuthState = 'checking' | 'unauthenticated' | 'forbidden' | 'authorized';

const HTML_ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

function esc(value: unknown): string {
  return String(value ?? '').replace(/[&<>"']/g, (ch) => HTML_ESCAPES[ch]);
}

function fmtNum(val: number | undefined | null): string {
  return Math.round(Number(val) || 0).toLocaleString();
}

function fmtDate(ts: number | undefined | null): string {
  if (!ts || !Number.isFinite(ts)) return '—';
  const d = new Date(ts);
  return `${d.toISOString().slice(0, 10)} ${d.toTimeString().slice(0, 5)}`;
}

function fmtLap(ms: number | undefined | null): string {
  if (!ms || !Number.isFinite(ms) || ms <= 0) return '—';
  const mins = Math.floor(ms / 60000);
  const secs = Math.floor((ms % 60000) / 1000);
  const milli = Math.floor(ms % 1000);
  return `${mins}:${String(secs).padStart(2, '0')}.${String(milli).padStart(3, '0')}`;
}

function circuitName(id: string): string {
  return CIRCUIT_HOMOLOGATION[id.toLowerCase()]?.name || id;
}

function speedToTraceColor(speedKmh: number): string {
  if (speedKmh < 100) return '#38bdf8';
  if (speedKmh < 175) return '#4ade80';
  if (speedKmh < 245) return '#facc15';
  if (speedKmh < 310) return '#fb923c';
  return '#f87171';
}

function renderGhostTraceSvg(summary: AdminGhostSummary): string {
  const pts = summary.tracePoints || [];
  if (pts.length < 2) return '';
  let minX = Infinity;
  let maxX = -Infinity;
  let minZ = Infinity;
  let maxZ = -Infinity;
  for (const p of pts) {
    if (p.x < minX) minX = p.x;
    if (p.x > maxX) maxX = p.x;
    if (p.z < minZ) minZ = p.z;
    if (p.z > maxZ) maxZ = p.z;
  }
  const spanX = Math.max(10, maxX - minX);
  const spanZ = Math.max(10, maxZ - minZ);
  const w = 640;
  const h = 230;
  const pad = 22;
  const scale = Math.min((w - pad * 2) / spanX, (h - pad * 2) / spanZ);
  const offsetX = (w - spanX * scale) / 2;
  const offsetZ = (h - spanZ * scale) / 2;
  const sx = (x: number) => (offsetX + (x - minX) * scale).toFixed(1);
  const sy = (z: number) => (offsetZ + (z - minZ) * scale).toFixed(1);

  const segments: string[] = [];
  const jumps: string[] = [];
  for (let i = 1; i < pts.length; i++) {
    const a = pts[i - 1];
    const b = pts[i];
    const stroke = b.isJump ? '#ef4444' : speedToTraceColor(b.speedKmh);
    const dash = b.isJump ? ' stroke-dasharray="5 4"' : '';
    const sw = b.isJump ? '2.6' : '2.4';
    segments.push(`<line x1="${sx(a.x)}" y1="${sy(a.z)}" x2="${sx(b.x)}" y2="${sy(b.z)}" stroke="${stroke}" stroke-width="${sw}" stroke-linecap="round"${dash} />`);
    if (b.isJump) {
      jumps.push(`<circle cx="${sx(b.x)}" cy="${sy(b.z)}" r="5" fill="rgba(239,68,68,0.28)" stroke="#ef4444" stroke-width="1.8" />`);
    }
  }
  const start = pts[0];
  return `
    <div class="rc-ghost-svg-wrap">
      <svg viewBox="0 0 ${w} ${h}" role="img" aria-label="2D top-down ghost telemetry trace colored by speed">
        ${segments.join('')}
        ${jumps.join('')}
        <circle cx="${sx(start.x)}" cy="${sy(start.z)}" r="4.5" fill="#090b10" stroke="#ffffff" stroke-width="2" />
      </svg>
      <div class="rc-ghost-legend">
        <span><i style="background:#38bdf8"></i>&lt;100</span>
        <span><i style="background:#4ade80"></i>100–175</span>
        <span><i style="background:#facc15"></i>175–245</span>
        <span><i style="background:#fb923c"></i>245–310</span>
        <span><i style="background:#f87171"></i>310+ km/h</span>
        <span><i style="background:#ef4444;border-radius:999px"></i>Jump &gt;25m</span>
      </div>
    </div>
  `;
}

const ICONS = {
  shield: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z"/><path d="m9 12 2 2 4-4"/></svg>',
  grid: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/></svg>',
  timer: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><circle cx="12" cy="13" r="8"/><path d="M12 9v4l2 2M9 2h6"/></svg>',
  users: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75"/></svg>',
  chat: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/></svg>',
  server: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><rect x="2" y="2" width="20" height="8" rx="2"/><rect x="2" y="14" width="20" height="8" rx="2"/><path d="M6 6h.01M6 18h.01"/></svg>',
  file: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6M8 13h8M8 17h5"/></svg>',
  refresh: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 12a9 9 0 1 1-2.64-6.36L21 8"/><path d="M21 3v5h-5"/></svg>',
  menu: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M4 6h16M4 12h16M4 18h16"/></svg>',
  x: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M18 6 6 18M6 6l12 12"/></svg>',
  download: '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4M7 10l5 5 5-5M12 15V3"/></svg>',
};

const NAV_ITEMS: Array<{ id: TabId; label: string; icon: string }> = [
  { id: 'overview', label: 'Overview', icon: ICONS.grid },
  { id: 'laps', label: 'Laps & Anti-Cheat', icon: ICONS.timer },
  { id: 'users', label: 'Users & Accounts', icon: ICONS.users },
  { id: 'chat', label: 'Chat Moderation', icon: ICONS.chat },
  { id: 'system', label: 'System & Tags', icon: ICONS.server },
  { id: 'audit', label: 'Audit Log', icon: ICONS.file },
];

class RaceControlAdminApp {
  private root: HTMLElement;
  private dialogHost: HTMLElement;
  private toastHost: HTMLElement;

  private authState: AuthState = 'checking';
  private authError = '';
  private adminSecretEnabled = false;
  private currentUser: { id: string; driverTag: string; email?: string; displayName?: string } | null = null;

  private activeTab: TabId = 'overview';
  private mobileMenuOpen = false;
  private isRefreshing = false;

  private overview: AdminOverview | null = null;
  private times: AdminTimeRow[] = [];
  private timesTotal = 0;
  private users: AdminDriverRow[] = [];
  private chatMessages: ChatMessage[] = [];
  private rooms: AdminRoomRow[] = [];
  private shortTags: string[] = [];
  private audit: AuditLogEntry[] = [];

  // Lap filters
  private lapCircuit = '';
  private lapClass = '';
  private lapStatus = 'all';
  private lapSort: 'newest' | 'fastest' | 'suspicious' = 'suspicious';
  private lapSearch = '';
  private selectedLapKeys = new Set<string>();

  // User filters
  private userSearch = '';
  private userRole = 'all';

  // Audit filters
  private auditSearch = '';

  constructor(root: HTMLElement) {
    this.root = root;
    this.dialogHost = document.createElement('div');
    this.toastHost = document.createElement('div');
    this.toastHost.className = 'rc-toast-host';
    this.toastHost.setAttribute('aria-live', 'polite');
    document.body.appendChild(this.dialogHost);
    document.body.appendChild(this.toastHost);

    this.root.addEventListener('click', this.onClick);
    this.root.addEventListener('submit', this.onSubmit);
    this.root.addEventListener('change', this.onChange);

    this.render();
    void this.bootstrap();
  }

  private async api<T = any>(path: string, init?: RequestInit): Promise<{ status: number; data: T }> {
    const res = await fetch(path, {
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', ...(init?.headers || {}) },
      ...init,
    });
    const data = await res.json().catch(() => ({} as T));
    return { status: res.status, data };
  }

  private toast(text: string, tone: 'success' | 'error' | 'info' = 'info'): void {
    const el = document.createElement('div');
    el.className = `rc-toast ${tone}`;
    el.innerHTML = `<span>${esc(text)}</span><button type="button" class="rc-btn ghost sm" aria-label="Dismiss">&times;</button>`;
    el.querySelector('button')?.addEventListener('click', () => el.remove());
    this.toastHost.appendChild(el);
    window.setTimeout(() => el.remove(), 4200);
  }

  private async bootstrap(): Promise<void> {
    this.authState = 'checking';
    this.authError = '';
    this.render();

    try {
      const profileRes = await this.api('/api/auth/profile');
      if (profileRes.status === 200 && profileRes.data?.account) {
        this.currentUser = profileRes.data.account;
      } else {
        this.currentUser = null;
      }

      const ov = await this.api('/api/admin/overview');
      if (ov.status === 200 && ov.data?.overview) {
        this.authState = 'authorized';
        this.overview = ov.data.overview;
        this.adminSecretEnabled = Boolean(ov.data.overview.diagnostics?.adminSecretEnabled);
        this.audit = Array.isArray(ov.data.audit) ? ov.data.audit : [];
        this.render();
        await this.refreshAll(true);
        return;
      }

      if (ov.data?.adminSecretEnabled) {
        this.adminSecretEnabled = true;
      }
      this.authState = ov.status === 403 ? 'forbidden' : 'unauthenticated';
      this.authError = ov.status === 403 ? (ov.data?.message || 'Developer access required.') : '';
      this.render();
    } catch (err) {
      this.authState = 'unauthenticated';
      this.authError = err instanceof Error ? err.message : 'Unable to reach admin API.';
      this.render();
    }
  }

  private async refreshAll(silent = false): Promise<void> {
    if (this.authState !== 'authorized') return;
    this.isRefreshing = true;
    if (!silent) this.renderTopbarState();

    const params = new URLSearchParams();
    if (this.lapCircuit) params.set('circuit', this.lapCircuit);
    if (this.lapClass) params.set('class', this.lapClass);
    if (this.lapStatus && this.lapStatus !== 'all') params.set('status', this.lapStatus);
    if (this.lapSort) params.set('sort', this.lapSort);
    if (this.lapSearch.trim()) params.set('search', this.lapSearch.trim());
    params.set('limit', '300');

    const [ov, times, users, chat, rooms, tags, audit] = await Promise.all([
      this.api('/api/admin/overview'),
      this.api(`/api/admin/times?${params.toString()}`),
      this.api('/api/admin/users'),
      this.api('/api/admin/chat?limit=150'),
      this.api('/api/admin/rooms'),
      this.api('/api/admin/short-tags'),
      this.api('/api/admin/audit?limit=200'),
    ]);

    if (ov.status === 401 || ov.status === 403) {
      this.authState = ov.status === 403 ? 'forbidden' : 'unauthenticated';
      this.authError = ov.data?.message || 'Admin session expired.';
      this.isRefreshing = false;
      this.render();
      return;
    }

    if (ov.status === 200 && ov.data?.overview) this.overview = ov.data.overview;
    if (times.status === 200 && Array.isArray(times.data?.entries)) {
      this.times = times.data.entries;
      this.timesTotal = Number(times.data.total ?? this.times.length);
      const validKeys = new Set(this.times.map((t) => `${t.circuitId}::${t.id}`));
      this.selectedLapKeys.forEach((k) => { if (!validKeys.has(k)) this.selectedLapKeys.delete(k); });
    }
    if (users.status === 200 && Array.isArray(users.data?.users)) this.users = users.data.users;
    if (chat.status === 200 && Array.isArray(chat.data?.messages)) this.chatMessages = chat.data.messages;
    if (rooms.status === 200 && Array.isArray(rooms.data?.rooms)) this.rooms = rooms.data.rooms;
    if (tags.status === 200 && Array.isArray(tags.data?.tags)) this.shortTags = tags.data.tags;
    if (audit.status === 200 && Array.isArray(audit.data?.audit)) this.audit = audit.data.audit;

    this.isRefreshing = false;
    this.render();
  }

  private async refreshLapsOnly(): Promise<void> {
    const params = new URLSearchParams();
    if (this.lapCircuit) params.set('circuit', this.lapCircuit);
    if (this.lapClass) params.set('class', this.lapClass);
    if (this.lapStatus && this.lapStatus !== 'all') params.set('status', this.lapStatus);
    if (this.lapSort) params.set('sort', this.lapSort);
    if (this.lapSearch.trim()) params.set('search', this.lapSearch.trim());
    params.set('limit', '300');
    const times = await this.api(`/api/admin/times?${params.toString()}`);
    if (times.status === 200 && Array.isArray(times.data?.entries)) {
      this.times = times.data.entries;
      this.timesTotal = Number(times.data.total ?? this.times.length);
    }
    this.render();
  }

  private renderTopbarState(): void {
    const btn = this.root.querySelector<HTMLButtonElement>('[data-act="refresh"]');
    if (btn) {
      btn.disabled = this.isRefreshing;
      btn.textContent = this.isRefreshing ? 'Refreshing...' : 'Refresh';
    }
  }

  private render(): void {
    if (this.authState === 'checking') {
      this.root.innerHTML = `
        <div class="rc-gate">
          <div class="rc-gate-card">
            <div class="rc-brand">
              <div class="rc-brand-mark">${ICONS.shield}</div>
              <div>
                <span class="rc-kicker">Full of Water</span>
                <h1>Race Control</h1>
              </div>
            </div>
            <p class="rc-gate-desc">Verifying developer session with server...</p>
          </div>
        </div>
      `;
      return;
    }

    if (this.authState !== 'authorized') {
      this.renderAuthGate();
      return;
    }

    const activeMeta = NAV_ITEMS.find((n) => n.id === this.activeTab) || NAV_ITEMS[0];
    const anomCount = this.overview?.anomalyTimes ?? 0;

    this.root.innerHTML = `
      <div class="rc-backdrop-scrim ${this.mobileMenuOpen ? 'open' : ''}" data-act="close-drawer"></div>
      <div class="rc-shell">
        <aside class="rc-sidebar ${this.mobileMenuOpen ? 'open' : ''}" aria-label="Race Control navigation">
          <div class="rc-sidebar-brand">
            <div class="rc-brand">
              <div class="rc-brand-mark">${ICONS.shield}</div>
              <div>
                <span class="rc-kicker">Race Control</span>
                <strong>Backend Console</strong>
              </div>
            </div>
          </div>

          <nav class="rc-nav">
            ${NAV_ITEMS.map((item) => {
              let badge = '';
              if (item.id === 'laps') {
                badge = anomCount > 0
                  ? `<span class="rc-nav-count warn">${anomCount}!</span>`
                  : `<span class="rc-nav-count">${fmtNum(this.overview?.verifiedTimes)}</span>`;
              } else if (item.id === 'users') {
                badge = `<span class="rc-nav-count">${fmtNum(this.users.length || this.overview?.drivers)}</span>`;
              } else if (item.id === 'chat') {
                badge = `<span class="rc-nav-count">${fmtNum(this.chatMessages.length)}</span>`;
              } else if (item.id === 'system' && this.rooms.length > 0) {
                badge = `<span class="rc-nav-count">${this.rooms.length}</span>`;
              }
              return `
                <button type="button" class="rc-nav-item ${this.activeTab === item.id ? 'active' : ''}" data-act="tab" data-tab="${item.id}" ${this.activeTab === item.id ? 'aria-current="page"' : ''}>
                  ${item.icon}
                  <span class="rc-nav-label">${esc(item.label)}</span>
                  ${badge}
                </button>
              `;
            }).join('')}
          </nav>

          <div class="rc-sidebar-footer">
            <div class="rc-session-card">
              <strong>${esc(this.currentUser?.driverTag || 'ADMIN')}</strong>
              <span>${esc(this.currentUser?.email || 'Server verified developer')}</span>
            </div>
            <div class="rc-sidebar-links">
              <a class="rc-btn ghost sm" style="flex:1" href="/">Back to Sim</a>
              <button type="button" class="rc-btn ghost sm" data-act="logout">Sign out</button>
            </div>
          </div>
        </aside>

        <div class="rc-main">
          <header class="rc-topbar">
            <div class="rc-topbar-left">
              <button type="button" class="rc-mobile-menu-btn" data-act="toggle-drawer" aria-label="Toggle navigation">${ICONS.menu}</button>
              <div>
                <h1>${esc(activeMeta.label)}</h1>
                <div class="rc-topbar-sub">
                  ${esc((this.overview?.diagnostics?.runtime || 'local').toUpperCase())}
                  &middot; LB: ${esc(this.overview?.diagnostics?.leaderboardBackend || 'memory')}
                  &middot; ACCT: ${esc(this.overview?.diagnostics?.accountBackend || 'memory')}
                </div>
              </div>
            </div>
            <div class="rc-topbar-actions">
              <button type="button" class="rc-btn sm" data-act="export" aria-label="Export JSON backup">${ICONS.download}<span>Export</span></button>
              <button type="button" class="rc-btn primary sm" data-act="refresh" aria-label="Refresh admin data" ${this.isRefreshing ? 'disabled' : ''}>${ICONS.refresh}<span>${this.isRefreshing ? 'Syncing...' : 'Refresh'}</span></button>
            </div>
          </header>

          <main class="rc-content">
            ${this.renderActiveTab()}
          </main>
        </div>
      </div>
    `;
  }

  private renderAuthGate(): void {
    const isForbidden = this.authState === 'forbidden';
    this.root.innerHTML = `
      <div class="rc-gate">
        <div class="rc-gate-card">
          <div class="rc-brand">
            <div class="rc-brand-mark">${ICONS.shield}</div>
            <div>
              <span class="rc-kicker">Full of Water</span>
              <h1>Race Control Admin</h1>
            </div>
          </div>
          <p class="rc-gate-desc">
            ${isForbidden
              ? `Signed in as <strong>${esc(this.currentUser?.driverTag || 'guest')}</strong>, which does not have developer permissions. Sign in with an authorized developer account.`
              : 'Sign in with your developer account to verify laps, manage users, inspect backend storage, and audit moderation logs.'}
          </p>
          ${this.authError ? `<div class="rc-alert error" style="margin-bottom:14px">${esc(this.authError)}</div>` : ''}
          <form data-form="login" style="display:grid;gap:12px">
            <label class="rc-field">
              <span>Driver Tag or Email</span>
              <input class="rc-input" name="driverTagOrEmail" required autocomplete="username" placeholder="hzguo117@gmail.com">
            </label>
            <label class="rc-field">
              <span>Password</span>
              <input class="rc-input" name="password" type="password" required autocomplete="current-password">
            </label>
            <button type="submit" class="rc-btn primary full">Sign In to Race Control</button>
          </form>

          ${this.adminSecretEnabled ? `
            <div class="rc-divider">OR ADMIN KEY</div>
            <form data-form="admin-key-login" style="display:grid;gap:10px">
              <label class="rc-field">
                <span>ADMIN_SECRET Key</span>
                <input class="rc-input" name="secret" type="password" required autocomplete="off" placeholder="Enter server ADMIN_SECRET">
              </label>
              <button type="submit" class="rc-btn full">Sign In with Admin Key</button>
            </form>
          ` : ''}

          <div class="rc-gate-footer">
            <a href="/">Return to simulator</a>
            ${isForbidden ? `<button type="button" class="rc-btn ghost sm" data-act="logout">Sign out</button>` : '<span>Server-verified auth</span>'}
          </div>
        </div>
      </div>
    `;
  }

  private renderActiveTab(): string {
    switch (this.activeTab) {
      case 'overview': return this.renderOverviewTab();
      case 'laps': return this.renderLapsTab();
      case 'users': return this.renderUsersTab();
      case 'chat': return this.renderChatTab();
      case 'system': return this.renderSystemTab();
      case 'audit': return this.renderAuditTab();
    }
  }

  private renderOverviewTab(): string {
    const ov = this.overview;
    if (!ov) return '<div class="rc-empty">Loading overview...</div>';
    const d = ov.diagnostics;
    const recentAudit = (this.audit.length ? this.audit : ov.recentAudit).slice(0, 8);

    return `
      <div class="rc-kpi-grid">
        <div class="rc-kpi">
          <span class="rc-kpi-label">Total Accounts</span>
          <strong class="rc-kpi-value">${fmtNum(ov.drivers)}</strong>
          <span class="rc-kpi-meta">${fmtNum(ov.registeredDrivers)} registered &middot; ${fmtNum(ov.guestDrivers)} guest</span>
        </div>
        <div class="rc-kpi">
          <span class="rc-kpi-label">Leaderboard Laps</span>
          <strong class="rc-kpi-value blue">${fmtNum(ov.verifiedTimes)}</strong>
          <span class="rc-kpi-meta">${fmtNum(ov.circuitsWithTimes)} circuits &middot; ${fmtNum(ov.verifiedStatusTimes)} steward-verified</span>
        </div>
        <div class="rc-kpi">
          <span class="rc-kpi-label">Anomalies / Flagged</span>
          <strong class="rc-kpi-value ${(ov.anomalyTimes || 0) > 0 || (ov.flaggedTimes || 0) > 0 ? 'amber' : 'green'}">${fmtNum(ov.anomalyTimes)} / ${fmtNum(ov.flaggedTimes)}</strong>
          <span class="rc-kpi-meta">Anti-cheat review queue</span>
        </div>
        <div class="rc-kpi">
          <span class="rc-kpi-label">Banned Users</span>
          <strong class="rc-kpi-value ${(ov.bannedDrivers || 0) > 0 ? 'red' : ''}">${fmtNum(ov.bannedDrivers)}</strong>
          <span class="rc-kpi-meta">Suspended accounts</span>
        </div>
        <div class="rc-kpi">
          <span class="rc-kpi-label">Live Rooms</span>
          <strong class="rc-kpi-value green">${fmtNum(this.rooms.length || ov.activeSignalRooms)}</strong>
          <span class="rc-kpi-meta">Active multiplayer lobbies</span>
        </div>
        <div class="rc-kpi">
          <span class="rc-kpi-label">Economy Supply</span>
          <strong class="rc-kpi-value">${fmtNum(ov.creditsOutstanding)}</strong>
          <span class="rc-kpi-meta">CR &middot; ${fmtNum(ov.tokensOutstanding)} TK &middot; ${fmtNum(ov.activeMemberships)} members</span>
        </div>
      </div>

      <section class="rc-panel">
        <div class="rc-panel-header">
          <h2>Backend Storage &amp; Runtime Health</h2>
          <span class="rc-badge ${d?.leaderboardBackend === 'upstash' ? 'green' : d?.leaderboardBackend === 'vercel-cache' ? 'amber' : 'blue'}">${esc((d?.leaderboardBackend || 'memory').toUpperCase())}</span>
        </div>
        <div class="rc-panel-body">
          <div class="rc-diag-grid">
            <div class="rc-diag-item"><span>Leaderboard Store</span><strong>${esc(d?.leaderboardBackend || 'memory')}</strong></div>
            <div class="rc-diag-item"><span>Account Store</span><strong>${esc(d?.accountBackend || 'memory')}</strong></div>
            <div class="rc-diag-item"><span>Signal Store</span><strong>${esc(d?.signalBackend || 'memory')}</strong></div>
            <div class="rc-diag-item"><span>Setup Store</span><strong>${esc(d?.setupBackend || 'memory')}</strong></div>
            <div class="rc-diag-item"><span>Runtime / Node</span><strong>${esc(d?.runtime || 'local')} &middot; ${esc(d?.nodeVersion || '—')}</strong></div>
            <div class="rc-diag-item"><span>Uptime / Key Auth</span><strong>${fmtNum(d?.uptimeSec)}s &middot; ${d?.adminSecretEnabled ? 'Enabled' : 'Off'}</strong></div>
          </div>
        </div>
      </section>

      <div class="rc-two-col">
        <section class="rc-panel">
          <div class="rc-panel-header">
            <h2>Recent Audit Trail</h2>
            <button type="button" class="rc-btn ghost sm" data-act="tab" data-tab="audit">View All</button>
          </div>
          <div class="rc-panel-body">
            ${recentAudit.length ? `
              <div class="rc-list">
                ${recentAudit.map((entry) => `
                  <div class="rc-list-card">
                    <div class="rc-list-head">
                      <span class="rc-badge ${entry.action.includes('delete') || entry.action.includes('ban') ? 'red' : entry.action.includes('verify') ? 'green' : 'blue'}">${esc(entry.action)}</span>
                      <span class="mono" style="font-size:11px;color:var(--rc-dim)">${fmtDate(entry.createdAt)}</span>
                    </div>
                    <div style="font-size:12px">
                      <strong>${esc(entry.actorTag)}</strong> &rarr; <span class="mono">${esc(entry.targetType)}:${esc(entry.targetId)}</span>
                    </div>
                    <div style="font-size:11.5px;color:var(--rc-muted)">${esc(entry.reason)}</div>
                  </div>
                `).join('')}
              </div>
            ` : '<div class="rc-empty">No admin actions recorded yet.</div>'}
          </div>
        </section>

        <section class="rc-panel">
          <div class="rc-panel-header">
            <h2>Live Multiplayer Rooms</h2>
            <button type="button" class="rc-btn ghost sm" data-act="tab" data-tab="system">Manage</button>
          </div>
          <div class="rc-panel-body">
            ${this.rooms.length ? `
              <div class="rc-list">
                ${this.rooms.map((room) => `
                  <div class="rc-list-card">
                    <div class="rc-list-head">
                      <strong class="mono">${esc(room.roomCode)}</strong>
                      <span class="rc-badge ${room.sessionStage === 'race' ? 'amber' : 'green'}">${esc(room.sessionStage.toUpperCase())}</span>
                    </div>
                    <div style="font-size:12px;color:var(--rc-muted)">
                      ${esc(circuitName(room.circuit))} &middot; Host: <strong>${esc(room.hostTag)}</strong> &middot; ${room.driverCount}/${room.maxDrivers} drivers
                    </div>
                  </div>
                `).join('')}
              </div>
            ` : '<div class="rc-empty">No active multiplayer rooms right now.</div>'}
          </div>
        </section>
      </div>
    `;
  }

  private renderLapsTab(): string {
    const circuits = Object.values(CIRCUIT_HOMOLOGATION).sort((a, b) => a.name.localeCompare(b.name));
    const classes = Array.from(new Set(this.times.map((t) => t.vehicleClass).filter(Boolean))).sort();
    const statuses: Array<{ id: string; label: string }> = [
      { id: 'all', label: 'All' },
      { id: 'anomalies', label: 'Anomalies' },
      { id: 'flagged', label: 'Flagged' },
      { id: 'unreviewed', label: 'Unreviewed' },
      { id: 'verified', label: 'Verified' },
    ];

    const allChecked = this.times.length > 0 && this.times.every((t) => this.selectedLapKeys.has(`${t.circuitId}::${t.id}`));

    return `
      <form class="rc-toolbar" data-form="lap-filters">
        <label class="rc-field">
          <span>Circuit</span>
          <select class="rc-select" name="circuit">
            <option value="">All Circuits</option>
            ${circuits.map((c) => `<option value="${esc(c.circuitId)}" ${this.lapCircuit === c.circuitId ? 'selected' : ''}>${esc(c.name)}</option>`).join('')}
          </select>
        </label>
        <label class="rc-field">
          <span>Class</span>
          <select class="rc-select" name="class">
            <option value="">All Classes</option>
            ${classes.map((cls) => `<option value="${esc(cls)}" ${this.lapClass === cls ? 'selected' : ''}>${esc(cls)}</option>`).join('')}
          </select>
        </label>
        <label class="rc-field">
          <span>Sort</span>
          <select class="rc-select" name="sort">
            <option value="suspicious" ${this.lapSort === 'suspicious' ? 'selected' : ''}>Suspicious First</option>
            <option value="newest" ${this.lapSort === 'newest' ? 'selected' : ''}>Newest First</option>
            <option value="fastest" ${this.lapSort === 'fastest' ? 'selected' : ''}>Fastest First</option>
          </select>
        </label>
        <label class="rc-field grow">
          <span>Search Driver / Car / ID</span>
          <input class="rc-input" name="search" type="search" value="${esc(this.lapSearch)}" placeholder="Tag, vehicle, entry ID...">
        </label>
        <button type="submit" class="rc-btn primary">Apply</button>
      </form>

      <div class="rc-pill-bar">
        ${statuses.map((s) => `
          <button type="button" class="rc-filter-pill ${this.lapStatus === s.id ? 'active' : ''}" data-act="lap-status" data-status="${s.id}">${s.label}</button>
        `).join('')}
      </div>

      ${this.selectedLapKeys.size > 0 ? `
        <div class="rc-bulk-bar">
          <div><strong>${this.selectedLapKeys.size}</strong> lap${this.selectedLapKeys.size === 1 ? '' : 's'} selected</div>
          <div style="display:flex;gap:8px">
            <button type="button" class="rc-btn ghost sm" data-act="clear-lap-selection">Clear</button>
            <button type="button" class="rc-btn danger-solid sm" data-act="bulk-delete-laps">Delete Selected</button>
          </div>
        </div>
      ` : ''}

      <div tabindex="0" role="region" aria-labelledby="rc-laps-caption" class="rc-table-wrapper">
        <table class="rc-table">
          <caption id="rc-laps-caption" class="sr-only">Leaderboard laps with anti-cheat anomaly flags</caption>
          <thead>
            <tr>
              <th><input type="checkbox" data-act="toggle-all-laps" ${allChecked ? 'checked' : ''} aria-label="Select all visible laps"></th>
              <th>Rank</th>
              <th>Driver</th>
              <th>Circuit</th>
              <th>Vehicle / Class</th>
              <th>Lap Time</th>
              <th>Speed (Avg / Top)</th>
              <th>Status / Flags</th>
              <th>Ghost</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            ${this.times.length === 0 ? `
              <tr><td colspan="10"><div class="rc-empty">No leaderboard laps match these filters.</div></td></tr>
            ` : this.times.map((entry) => {
              const key = `${entry.circuitId}::${entry.id}`;
              const checked = this.selectedLapKeys.has(key);
              const flagged = entry.verificationStatus === 'flagged' || entry.anomalyFlags.some((f) => f !== 'NO_GHOST_WR');
              const statusBadge = entry.verificationStatus === 'verified'
                ? '<span class="rc-badge green">VERIFIED</span>'
                : entry.verificationStatus === 'flagged'
                  ? '<span class="rc-badge red">FLAGGED</span>'
                  : '<span class="rc-badge">UNREVIEWED</span>';
              return `
                <tr class="${flagged ? 'is-flagged' : ''} ${checked ? 'is-selected' : ''}">
                  <td data-label="Select"><input type="checkbox" data-act="select-lap" data-key="${esc(key)}" ${checked ? 'checked' : ''} aria-label="Select lap by ${esc(entry.driverTag)}"></td>
                  <td data-label="Rank" class="mono">#${entry.rank}</td>
                  <td data-label="Driver">
                    <strong>${esc(entry.driverTag)}</strong>
                    <span class="rc-cell-sub">${esc(entry.displayName || entry.driverTag)} &middot; ${fmtDate(entry.timestamp)}</span>
                  </td>
                  <td data-label="Circuit">
                    <span>${esc(circuitName(entry.circuitId))}</span>
                    <span class="rc-cell-sub">${esc(entry.weather)} &middot; ${esc(entry.inputCategory)}</span>
                  </td>
                  <td data-label="Vehicle">
                    <span>${esc(entry.vehicleName || entry.vehicleId)}</span>
                    <span class="rc-cell-sub">${esc(entry.vehicleClass)}</span>
                  </td>
                  <td data-label="Lap Time" class="mono">
                    <strong>${esc(entry.lapTimeFormatted || fmtLap(entry.lapTimeMs))}</strong>
                    <span class="rc-cell-sub">${entry.deltaToLeaderMs > 0 ? `+${(entry.deltaToLeaderMs / 1000).toFixed(3)}s` : 'LEADER'}</span>
                  </td>
                  <td data-label="Speed" class="mono">
                    ${entry.averageSpeedKmh ? entry.averageSpeedKmh.toFixed(1) : '—'} / ${entry.topSpeedKmh ? entry.topSpeedKmh.toFixed(1) : '—'}
                    <span class="rc-cell-sub">km/h</span>
                  </td>
                  <td data-label="Status">
                    <div class="rc-badges">
                      ${statusBadge}
                      ${entry.anomalyFlags.map((f) => `<span class="rc-badge ${f === 'NO_GHOST_WR' ? 'amber' : 'red'}">${esc(f)}</span>`).join('')}
                    </div>
                  </td>
                  <td data-label="Ghost">${entry.hasGhostTrajectory ? '<span class="rc-badge blue">READY</span>' : '<span class="rc-badge">NONE</span>'}</td>
                  <td data-label="Actions">
                    <div class="rc-row-actions">
                      <button type="button" class="rc-btn sm" data-act="inspect-lap" data-circuit="${esc(entry.circuitId)}" data-entry="${esc(entry.id)}">Inspect</button>
                      <button type="button" class="rc-btn sm" data-act="quick-verify-lap" data-circuit="${esc(entry.circuitId)}" data-entry="${esc(entry.id)}" title="Mark steward verified">Verify</button>
                      <button type="button" class="rc-btn danger sm" data-act="delete-lap" data-circuit="${esc(entry.circuitId)}" data-entry="${esc(entry.id)}" data-label="${esc(entry.driverTag)} ${esc(entry.lapTimeFormatted)}">Delete</button>
                    </div>
                  </td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
        <div class="rc-table-footer">
          <span>Showing ${fmtNum(this.times.length)} of ${fmtNum(this.timesTotal)} laps</span>
          <span>Click Inspect to view sector splits, ghost jump check &amp; edit fields</span>
        </div>
      </div>
    `;
  }

  private renderUsersTab(): string {
    const q = this.userSearch.trim().toLowerCase();
    const filtered = this.users.filter((u) => {
      if (this.userRole === 'registered' && u.isGuest) return false;
      if (this.userRole === 'guests' && !u.isGuest) return false;
      if (this.userRole === 'banned' && !u.isBanned) return false;
      if (this.userRole === 'developers' && !u.isDeveloper) return false;
      if (this.userRole === 'lb-only' && u.source !== 'leaderboard-only') return false;
      if (!q) return true;
      return [u.driverTag, u.displayName, u.email || '', u.userId, u.countryCode].join(' ').toLowerCase().includes(q);
    });

    const roles: Array<{ id: string; label: string }> = [
      { id: 'all', label: 'All' },
      { id: 'registered', label: 'Registered' },
      { id: 'guests', label: 'Guests' },
      { id: 'banned', label: 'Banned' },
      { id: 'developers', label: 'Developers' },
      { id: 'lb-only', label: 'Leaderboard-Only' },
    ];

    return `
      <form class="rc-toolbar" data-form="user-search">
        <label class="rc-field grow">
          <span>Search Drivers</span>
          <input class="rc-input" name="search" type="search" value="${esc(this.userSearch)}" placeholder="Tag, display name, email, user ID, country...">
        </label>
        <button type="submit" class="rc-btn primary">Search</button>
      </form>

      <div class="rc-pill-bar">
        ${roles.map((r) => `
          <button type="button" class="rc-filter-pill ${this.userRole === r.id ? 'active' : ''}" data-act="user-role" data-role="${r.id}">${r.label}</button>
        `).join('')}
      </div>

      <div tabindex="0" role="region" aria-labelledby="rc-users-caption" class="rc-table-wrapper">
        <table class="rc-table">
          <caption id="rc-users-caption" class="sr-only">User accounts and moderation actions</caption>
          <thead>
            <tr>
              <th>Driver</th>
              <th>Email</th>
              <th>Status</th>
              <th>Laps / Dist</th>
              <th>Wallet</th>
              <th>Last Active</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            ${filtered.length === 0 ? `
              <tr><td colspan="7"><div class="rc-empty">No accounts match this filter.</div></td></tr>
            ` : filtered.map((u) => {
              const isSelf = this.currentUser?.id === u.userId;
              return `
                <tr class="${u.isBanned ? 'is-flagged' : ''}">
                  <td data-label="Driver">
                    <strong>${esc(u.driverTag)}</strong>
                    <span class="rc-cell-sub">${esc(u.displayName)} &middot; ${esc(u.countryCode)} &middot; <span class="mono">${esc(u.userId)}</span></span>
                  </td>
                  <td data-label="Email">${esc(u.email || '—')}</td>
                  <td data-label="Status">
                    <div class="rc-badges">
                      ${u.source === 'leaderboard-only'
                        ? '<span class="rc-badge amber">LB-ONLY</span>'
                        : u.isDeveloper
                          ? '<span class="rc-badge blue">DEV</span>'
                          : u.isGuest
                            ? '<span class="rc-badge">GUEST</span>'
                            : '<span class="rc-badge green">REGISTERED</span>'}
                      ${u.isBanned ? '<span class="rc-badge red">BANNED</span>' : ''}
                      ${u.mutedUntil ? '<span class="rc-badge amber">MUTED</span>' : ''}
                    </div>
                  </td>
                  <td data-label="Activity" class="mono">
                    ${fmtNum(u.leaderboardLapCount)} LB laps
                    <span class="rc-cell-sub">${fmtNum(u.stats?.totalDistanceKm)} km &middot; ${fmtNum(u.savedSetupsCount)} setups</span>
                  </td>
                  <td data-label="Wallet" class="mono">
                    ${fmtNum(u.wallet?.credits)} CR
                    <span class="rc-cell-sub">${fmtNum(u.wallet?.tokens)} TK</span>
                  </td>
                  <td data-label="Last Active" class="mono">${fmtDate(u.stats?.lastActive || u.createdAt)}</td>
                  <td data-label="Actions">
                    <div class="rc-row-actions">
                      <button type="button" class="rc-btn sm" data-act="manage-user" data-user="${esc(u.userId)}">Manage</button>
                      ${u.source !== 'leaderboard-only' && !isSelf ? `
                        <button type="button" class="rc-btn ${u.isBanned ? 'sm' : 'amber sm'}" data-act="ban-user" data-user="${esc(u.userId)}" data-banned="${u.isBanned ? '0' : '1'}">${u.isBanned ? 'Unban' : 'Ban'}</button>
                      ` : ''}
                      ${!isSelf ? `
                        <button type="button" class="rc-btn danger sm" data-act="delete-user" data-user="${esc(u.userId)}" data-tag="${esc(u.driverTag)}">Delete</button>
                      ` : ''}
                    </div>
                  </td>
                </tr>
              `;
            }).join('')}
          </tbody>
        </table>
        <div class="rc-table-footer">
          <span>Showing ${fmtNum(filtered.length)} of ${fmtNum(this.users.length)} drivers</span>
          <span>Deleting an account permanently blocks its session token &amp; optionally purges all laps</span>
        </div>
      </div>
    `;
  }

  private renderChatTab(): string {
    return `
      <section class="rc-panel">
        <div class="rc-panel-header">
          <h2>Global &amp; Room Chat Messages</h2>
          <span class="rc-badge">${fmtNum(this.chatMessages.length)} loaded</span>
        </div>
        <div class="rc-panel-body">
          ${this.chatMessages.length === 0 ? '<div class="rc-empty">No chat messages recorded yet.</div>' : `
            <div class="rc-list">
              ${this.chatMessages.map((msg) => `
                <div class="rc-list-card ${msg.hidden ? 'is-hidden' : ''}">
                  <div class="rc-list-head">
                    <div>
                      <strong>${esc(msg.driverTag)}</strong>
                      <span class="rc-badge" style="margin-left:6px">${esc(msg.scope.toUpperCase())}${msg.roomCode ? ` / ${esc(msg.roomCode)}` : ''}</span>
                      ${msg.hidden ? '<span class="rc-badge red" style="margin-left:4px">HIDDEN</span>' : '<span class="rc-badge green" style="margin-left:4px">VISIBLE</span>'}
                    </div>
                    <span class="mono" style="font-size:11px;color:var(--rc-dim)">${fmtDate(msg.createdAt)}</span>
                  </div>
                  <div style="font-size:13px">${esc(msg.body)}</div>
                  <div style="display:flex;justify-content:flex-end;gap:6px">
                    <button type="button" class="rc-btn ghost sm" data-act="quick-mute-chat-user" data-user="${esc(msg.userId)}" data-tag="${esc(msg.driverTag)}">Mute Sender</button>
                    <button type="button" class="rc-btn ${msg.hidden ? 'sm' : 'danger sm'}" data-act="moderate-chat" data-message="${esc(msg.id)}" data-action="${msg.hidden ? 'restore' : 'delete'}">${msg.hidden ? 'Restore' : 'Hide'}</button>
                  </div>
                </div>
              `).join('')}
            </div>
          `}
        </div>
      </section>
    `;
  }

  private renderSystemTab(): string {
    const d = this.overview?.diagnostics;
    return `
      <div class="rc-two-col">
        <section class="rc-panel">
          <div class="rc-panel-header">
            <h2>Authorized Short Tags (2–3 Characters)</h2>
            <span class="rc-badge blue">${this.shortTags.length} active</span>
          </div>
          <div class="rc-panel-body" style="display:grid;gap:14px">
            <div class="rc-tag-chips">
              ${this.shortTags.map((tag) => `
                <span class="rc-tag-chip">
                  ${esc(tag.toUpperCase())}
                  ${tag !== 'le' ? `<button type="button" data-act="revoke-tag" data-tag="${esc(tag)}" title="Revoke ${esc(tag.toUpperCase())}">&times;</button>` : ''}
                </span>
              `).join('')}
            </div>
            <form data-form="grant-short-tag" style="display:grid;gap:10px;border-top:1px solid var(--rc-border);padding-top:12px">
              <div class="rc-form-grid">
                <label class="rc-field">
                  <span>Tag (2–3 chars)</span>
                  <input class="rc-input" name="tag" minlength="2" maxlength="3" required placeholder="e.g. MAX">
                </label>
                <label class="rc-field">
                  <span>Reason</span>
                  <input class="rc-input" name="reason" minlength="3" required placeholder="Approved VIP tag">
                </label>
              </div>
              <button type="submit" class="rc-btn primary" style="justify-self:start">Authorize Short Tag</button>
            </form>
          </div>
        </section>

        <section class="rc-panel">
          <div class="rc-panel-header">
            <h2>Sanitized Backup &amp; Storage</h2>
          </div>
          <div class="rc-panel-body" style="display:grid;gap:12px">
            <p style="margin:0;color:var(--rc-muted);font-size:12.5px">
              Exports accounts, leaderboards, stats, wallets, memberships, chat logs, short tags, tombstones, and audit history as JSON. Password hashes and session tokens are always stripped.
            </p>
            <button type="button" class="rc-btn primary" data-act="export" style="justify-self:start">${ICONS.download}<span>Download Sanitized JSON Export</span></button>
            <div class="rc-diag-grid" style="margin-top:4px">
              <div class="rc-diag-item"><span>Leaderboard</span><strong>${esc(d?.leaderboardBackend || 'memory')}</strong></div>
              <div class="rc-diag-item"><span>Accounts</span><strong>${esc(d?.accountBackend || 'memory')}</strong></div>
              <div class="rc-diag-item"><span>Signal Rooms</span><strong>${esc(d?.signalBackend || 'memory')}</strong></div>
              <div class="rc-diag-item"><span>Setups</span><strong>${esc(d?.setupBackend || 'memory')}</strong></div>
            </div>
          </div>
        </section>
      </div>

      <section class="rc-panel">
        <div class="rc-panel-header">
          <h2>Live Multiplayer Rooms</h2>
          <span class="rc-badge">${this.rooms.length} active</span>
        </div>
        <div class="rc-panel-body">
          ${this.rooms.length === 0 ? '<div class="rc-empty">No active rooms detected.</div>' : `
            <div tabindex="0" role="region" aria-label="Active multiplayer rooms" class="rc-table-wrapper">
              <table class="rc-table">
                <thead>
                  <tr><th>Code</th><th>Host</th><th>Circuit</th><th>Stage</th><th>Drivers</th><th>Laps</th><th>Visibility</th></tr>
                </thead>
                <tbody>
                  ${this.rooms.map((r) => `
                    <tr>
                      <td data-label="Code" class="mono"><strong>${esc(r.roomCode)}</strong></td>
                      <td data-label="Host">${esc(r.hostTag)}</td>
                      <td data-label="Circuit">${esc(circuitName(r.circuit))}</td>
                      <td data-label="Stage"><span class="rc-badge ${r.sessionStage === 'race' ? 'amber' : 'green'}">${esc(r.sessionStage.toUpperCase())}</span></td>
                      <td data-label="Drivers" class="mono">${r.driverCount}/${r.maxDrivers}</td>
                      <td data-label="Laps" class="mono">${r.lapCount}</td>
                      <td data-label="Visibility">${r.isPublic ? '<span class="rc-badge blue">PUBLIC</span>' : '<span class="rc-badge">PRIVATE</span>'}</td>
                    </tr>
                  `).join('')}
                </tbody>
              </table>
            </div>
          `}
        </div>
      </section>
    `;
  }

  private renderAuditTab(): string {
    const q = this.auditSearch.trim().toLowerCase();
    const filtered = this.audit.filter((a) => {
      if (!q) return true;
      return [a.actorTag, a.action, a.targetType, a.targetId, a.reason, JSON.stringify(a.metadata || {})].join(' ').toLowerCase().includes(q);
    });

    return `
      <form class="rc-toolbar" data-form="audit-search">
        <label class="rc-field grow">
          <span>Filter Audit Log</span>
          <input class="rc-input" name="search" type="search" value="${esc(this.auditSearch)}" placeholder="Action, actor, target, reason...">
        </label>
        <button type="submit" class="rc-btn primary">Filter</button>
      </form>

      <div tabindex="0" role="region" aria-labelledby="rc-audit-caption" class="rc-table-wrapper">
        <table class="rc-table">
          <caption id="rc-audit-caption" class="sr-only">Administrative audit log</caption>
          <thead>
            <tr><th>Time</th><th>Actor</th><th>Action</th><th>Target</th><th>Reason</th><th>Details</th></tr>
          </thead>
          <tbody>
            ${filtered.length === 0 ? `
              <tr><td colspan="6"><div class="rc-empty">No matching audit entries.</div></td></tr>
            ` : filtered.map((a) => `
              <tr>
                <td data-label="Time" class="mono" style="white-space:nowrap">${fmtDate(a.createdAt)}</td>
                <td data-label="Actor"><strong>${esc(a.actorTag)}</strong></td>
                <td data-label="Action"><span class="rc-badge ${a.action.includes('delete') || a.action.includes('ban') ? 'red' : a.action.includes('verify') ? 'green' : 'blue'}">${esc(a.action)}</span></td>
                <td data-label="Target" class="mono">${esc(a.targetType)}:${esc(a.targetId)}</td>
                <td data-label="Reason">${esc(a.reason)}</td>
                <td data-label="Details" class="mono" style="font-size:10.5px;color:var(--rc-dim);max-width:280px;overflow-wrap:anywhere">${esc(a.metadata ? JSON.stringify(a.metadata) : '—')}</td>
              </tr>
            `).join('')}
          </tbody>
        </table>
      </div>
    `;
  }

  /* ================= Native Dialog Helpers ================= */

  private openDialog(html: string, narrow = false): HTMLDialogElement {
    this.dialogHost.innerHTML = `<dialog class="rc-dialog ${narrow ? 'narrow' : ''}">${html}</dialog>`;
    const dialog = this.dialogHost.querySelector('dialog')!;
    dialog.addEventListener('close', () => {
      dialog.returnValue = '';
      dialog.remove();
    });
    dialog.showModal();
    return dialog;
  }

  private openReasonConfirmDialog(opts: {
    title: string;
    description: string;
    confirmLabel: string;
    danger?: boolean;
    defaultReason?: string;
    extraHtml?: string;
    onConfirm: (reason: string, formData: FormData) => Promise<void>;
  }): void {
    const dialog = this.openDialog(`
      <div class="rc-dialog-header">
        <h2 id="dlg-title">${esc(opts.title)}</h2>
        <button type="button" class="rc-btn ghost sm" data-close-dlg aria-label="Close">${ICONS.x}</button>
      </div>
      <form class="rc-dialog-body" style="margin:0">
        <p style="margin:0;color:var(--rc-muted)">${esc(opts.description)}</p>
        ${opts.extraHtml || ''}
        <label class="rc-field">
          <span>Audit Reason (3–300 chars)</span>
          <textarea class="rc-textarea" name="reason" minlength="3" maxlength="300" required placeholder="Explain this action...">${esc(opts.defaultReason || '')}</textarea>
        </label>
        <div class="rc-alert error" data-dlg-err hidden></div>
        <div class="rc-dialog-footer" style="margin:0 -18px -16px">
          <button type="button" class="rc-btn ghost" data-close-dlg autofocus>Cancel</button>
          <button type="submit" class="rc-btn ${opts.danger ? 'danger-solid' : 'primary'}">${esc(opts.confirmLabel)}</button>
        </div>
      </form>
    `, true);
    dialog.setAttribute('aria-labelledby', 'dlg-title');
    dialog.querySelectorAll('[data-close-dlg]').forEach((b) => b.addEventListener('click', () => dialog.close()));
    dialog.querySelector('form')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const form = ev.currentTarget as HTMLFormElement;
      const fd = new FormData(form);
      const reason = String(fd.get('reason') || '').trim();
      const errEl = dialog.querySelector<HTMLElement>('[data-dlg-err]')!;
      errEl.hidden = true;
      const submitBtn = form.querySelector<HTMLButtonElement>('button[type="submit"]')!;
      submitBtn.disabled = true;
      try {
        await opts.onConfirm(reason, fd);
        dialog.close();
      } catch (err) {
        errEl.textContent = err instanceof Error ? err.message : 'Action failed.';
        errEl.hidden = false;
        submitBtn.disabled = false;
      }
    });
  }

  private async openLapInspector(circuitId: string, entryId: string): Promise<void> {
    const res = await this.api<AdminLapDetailResponse>(
      `/api/admin/times/detail?circuit=${encodeURIComponent(circuitId)}&entryId=${encodeURIComponent(entryId)}`
    );
    if (res.status !== 200 || !res.data?.entry) {
      this.toast(res.data?.message || 'Could not load lap detail.', 'error');
      return;
    }
    const { entry, classPeers = [], ghostSummary } = res.data;

    const dialog = this.openDialog(`
      <div class="rc-dialog-header">
        <h2 id="lap-dlg-title">Lap Inspector — ${esc(entry.driverTag)}</h2>
        <button type="button" class="rc-btn ghost sm" data-close-dlg aria-label="Close">${ICONS.x}</button>
      </div>
      <div class="rc-dialog-body">
        <div class="rc-mini-stats">
          <div class="rc-mini-stat"><span>Lap Time</span><strong>${esc(entry.lapTimeFormatted || fmtLap(entry.lapTimeMs))}</strong></div>
          <div class="rc-mini-stat"><span>Rank</span><strong>#${entry.rank}</strong></div>
          <div class="rc-mini-stat"><span>Avg Speed</span><strong>${entry.averageSpeedKmh ? `${entry.averageSpeedKmh.toFixed(1)} km/h` : '—'}</strong></div>
          <div class="rc-mini-stat"><span>Top Speed</span><strong>${entry.topSpeedKmh ? `${entry.topSpeedKmh.toFixed(1)} km/h` : '—'}</strong></div>
          <div class="rc-mini-stat"><span>Homolog. Min</span><strong>${fmtLap(entry.homologationMinMs)}</strong></div>
          <div class="rc-mini-stat"><span>Sector Mismatch</span><strong>${entry.sectorMismatchMs !== null ? `${entry.sectorMismatchMs} ms` : '—'}</strong></div>
        </div>

        ${entry.anomalyFlags.length ? `
          <div class="rc-alert warn">
            <strong>Detected Anomalies:</strong> ${entry.anomalyFlags.map((f) => `<span class="rc-badge red" style="margin-left:4px">${esc(f)}</span>`).join('')}
          </div>
        ` : '<div class="rc-alert success">No automatic anti-cheat anomalies detected on this lap.</div>'}

        <div class="rc-section-box">
          <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap">
            <h3>Sector Splits &amp; Ghost Telemetry</h3>
            ${ghostSummary ? `<a class="rc-btn ghost sm" href="/api/admin/times/ghost?circuit=${encodeURIComponent(entry.circuitId)}&entryId=${encodeURIComponent(entry.id)}" target="_blank" rel="noopener">${ICONS.download}<span>Ghost JSON</span></a>` : ''}
          </div>
          <div class="mono" style="font-size:12px">
            Sectors: ${entry.sectorSplitsMs?.length ? entry.sectorSplitsMs.map((s, i) => `S${i + 1}: ${(s / 1000).toFixed(3)}s`).join(' &middot; ') : 'No splits recorded'}
          </div>
          ${ghostSummary ? `
            <div class="rc-mini-stats">
              <div class="rc-mini-stat"><span>Frames</span><strong>${fmtNum(ghostSummary.frameCount)}</strong></div>
              <div class="rc-mini-stat"><span>Duration</span><strong>${(ghostSummary.durationMs / 1000).toFixed(2)}s</strong></div>
              <div class="rc-mini-stat"><span>Max Jump</span><strong style="${ghostSummary.maxFrameJumpM > 25 ? 'color:#f87171' : ''}">${ghostSummary.maxFrameJumpM} m</strong></div>
              <div class="rc-mini-stat"><span>Max / Avg</span><strong>${ghostSummary.maxInferredSpeedKmh} / ${ghostSummary.avgInferredSpeedKmh}</strong></div>
              <div class="rc-mini-stat"><span>Jumps &gt;25m</span><strong style="${ghostSummary.jumpCountOver25m > 0 ? 'color:#f87171' : 'color:#4ade80'}">${ghostSummary.jumpCountOver25m}</strong></div>
            </div>
            ${renderGhostTraceSvg(ghostSummary)}
          ` : `
            <div class="mono" style="font-size:12px;color:var(--rc-muted)">
              ${entry.hasGhostTrajectory ? 'Flagged present but no payload found in this store.' : 'No ghost attached (only Top 20 per class retain ghosts).'}
            </div>
          `}
        </div>

        <form class="rc-section-box" data-edit-lap>
          <h3>Edit / Verify Lap Entry</h3>
          <div class="rc-form-grid">
            <label class="rc-field">
              <span>Lap Time (ms)</span>
              <input class="rc-input mono" name="lapTimeMs" type="number" step="1" min="5000" max="3600000" value="${Math.round(entry.lapTimeMs)}">
            </label>
            <label class="rc-field">
              <span>Top Speed (km/h)</span>
              <input class="rc-input mono" name="topSpeedKmh" type="number" step="0.1" min="0" max="600" value="${entry.topSpeedKmh}">
            </label>
            <label class="rc-field">
              <span>Vehicle Class</span>
              <input class="rc-input" name="vehicleClass" value="${esc(entry.vehicleClass)}">
            </label>
            <label class="rc-field">
              <span>Weather</span>
              <input class="rc-input" name="weather" value="${esc(entry.weather)}">
            </label>
            <label class="rc-field">
              <span>Verification Status</span>
              <select class="rc-select" name="verificationStatus">
                <option value="unreviewed" ${!entry.verificationStatus || entry.verificationStatus === 'unreviewed' ? 'selected' : ''}>Unreviewed</option>
                <option value="verified" ${entry.verificationStatus === 'verified' ? 'selected' : ''}>Verified</option>
                <option value="flagged" ${entry.verificationStatus === 'flagged' ? 'selected' : ''}>Flagged</option>
              </select>
            </label>
            <label class="rc-field">
              <span>Steward Note</span>
              <input class="rc-input" name="reviewNote" value="${esc(entry.reviewNote || '')}" placeholder="Optional public steward note">
            </label>
            <label class="rc-checkbox-row span-2">
              <input type="checkbox" name="clearGhost">
              <span>Clear attached World Record ghost trajectory</span>
            </label>
            <label class="rc-field span-2">
              <span>Audit Reason (required)</span>
              <input class="rc-input" name="reason" minlength="3" required placeholder="e.g. Verified clean onboard / corrected class">
            </label>
          </div>
          <div class="rc-alert error" data-dlg-err hidden></div>
          <div style="display:flex;justify-content:space-between;flex-wrap:wrap;gap:8px">
            <button type="button" class="rc-btn danger" data-dlg-delete-lap>Delete Lap</button>
            <div style="display:flex;gap:8px">
              <button type="button" class="rc-btn ghost" data-close-dlg>Close</button>
              <button type="submit" class="rc-btn primary">Save Changes</button>
            </div>
          </div>
        </form>

        ${classPeers.length > 0 ? `
          <div class="rc-section-box">
            <h3>Top Class Peers (${esc(entry.vehicleClass)})</h3>
            <div class="rc-list">
              ${classPeers.map((p) => `
                <div style="display:flex;justify-content:space-between;font-size:12px" class="mono">
                  <span>#${p.rank} ${esc(p.driverTag)} (${esc(p.vehicleName)})</span>
                  <strong>${esc(p.lapTimeFormatted)}</strong>
                </div>
              `).join('')}
            </div>
          </div>
        ` : ''}
      </div>
    `);
    dialog.setAttribute('aria-labelledby', 'lap-dlg-title');
    dialog.querySelectorAll('[data-close-dlg]').forEach((b) => b.addEventListener('click', () => dialog.close()));

    dialog.querySelector('[data-dlg-delete-lap]')?.addEventListener('click', () => {
      dialog.close();
      this.openReasonConfirmDialog({
        title: `Delete Lap — ${entry.driverTag}`,
        description: `Permanently delete ${entry.lapTimeFormatted} at ${circuitName(entry.circuitId)}?`,
        confirmLabel: 'Delete Lap',
        danger: true,
        onConfirm: async (reason) => {
          const r = await this.api('/api/admin/times/delete', {
            method: 'POST',
            body: JSON.stringify({ circuitId: entry.circuitId, entryId: entry.id, reason }),
          });
          if (r.status !== 200 || !r.data?.success) throw new Error(r.data?.message || 'Delete failed.');
          this.toast('Lap deleted and leaderboard recalculated.', 'success');
          await this.refreshAll();
        },
      });
    });

    dialog.querySelector('[data-edit-lap]')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      const form = ev.currentTarget as HTMLFormElement;
      const fd = new FormData(form);
      const errEl = dialog.querySelector<HTMLElement>('[data-dlg-err]')!;
      errEl.hidden = true;
      const payload = {
        circuitId: entry.circuitId,
        entryId: entry.id,
        lapTimeMs: Number(fd.get('lapTimeMs')),
        topSpeedKmh: Number(fd.get('topSpeedKmh')),
        vehicleClass: String(fd.get('vehicleClass') || '').trim(),
        weather: String(fd.get('weather') || '').trim(),
        verificationStatus: String(fd.get('verificationStatus') || 'unreviewed'),
        reviewNote: String(fd.get('reviewNote') || ''),
        clearGhost: fd.get('clearGhost') === 'on',
        reason: String(fd.get('reason') || '').trim(),
      };
      const r = await this.api('/api/admin/times/update', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      if (r.status !== 200 || !r.data?.success) {
        errEl.textContent = r.data?.message || 'Update failed.';
        errEl.hidden = false;
        return;
      }
      this.toast('Lap updated.', 'success');
      dialog.close();
      await this.refreshAll();
    });
  }

  private openUserManager(userId: string): void {
    const user = this.users.find((u) => u.userId === userId);
    if (!user) return;
    const isSelf = this.currentUser?.id === user.userId;
    const isLbOnly = user.source === 'leaderboard-only';
    const userLaps = this.times.filter((t) => t.driverTag.toLowerCase() === user.driverTag.toLowerCase());

    const dialog = this.openDialog(`
      <div class="rc-dialog-header">
        <h2 id="usr-dlg-title">Manage Driver — ${esc(user.driverTag)}</h2>
        <button type="button" class="rc-btn ghost sm" data-close-dlg aria-label="Close">${ICONS.x}</button>
      </div>
      <div class="rc-dialog-body">
        <div class="rc-mini-stats">
          <div class="rc-mini-stat"><span>Type</span><strong>${isLbOnly ? 'LB-Only' : user.isDeveloper ? 'Developer' : user.isGuest ? 'Guest' : 'Registered'}</strong></div>
          <div class="rc-mini-stat"><span>Status</span><strong>${user.isBanned ? 'BANNED' : user.mutedUntil ? 'MUTED' : 'Active'}</strong></div>
          <div class="rc-mini-stat"><span>Credits</span><strong>${fmtNum(user.wallet?.credits)}</strong></div>
          <div class="rc-mini-stat"><span>Tokens</span><strong>${fmtNum(user.wallet?.tokens)}</strong></div>
          <div class="rc-mini-stat"><span>LB Laps</span><strong>${fmtNum(user.leaderboardLapCount)}</strong></div>
          <div class="rc-mini-stat"><span>Setups</span><strong>${fmtNum(user.savedSetupsCount)}</strong></div>
        </div>

        ${user.isBanned ? `<div class="rc-alert error"><strong>Banned:</strong> ${esc(user.banReason || 'Suspended')} (${fmtDate(user.bannedAt)})</div>` : ''}

        ${!isLbOnly ? `
          <form class="rc-section-box" data-usr-edit>
            <h3>Edit Account</h3>
            <div class="rc-form-grid">
              <label class="rc-field"><span>Driver Tag</span><input class="rc-input mono" name="driverTag" value="${esc(user.driverTag)}"></label>
              <label class="rc-field"><span>Display Name</span><input class="rc-input" name="displayName" value="${esc(user.displayName)}"></label>
              <label class="rc-field"><span>Country</span><input class="rc-input mono" name="countryCode" value="${esc(user.countryCode)}"></label>
              <label class="rc-field"><span>Email</span><input class="rc-input" name="email" value="${esc(user.email || '')}"></label>
              <label class="rc-checkbox-row"><input type="checkbox" name="isDeveloper" ${user.isDeveloper ? 'checked' : ''} ${isSelf ? 'disabled' : ''}><span>Developer access</span></label>
              <label class="rc-checkbox-row"><input type="checkbox" name="isGuest" ${user.isGuest ? 'checked' : ''}><span>Guest account</span></label>
              <label class="rc-field span-2"><span>Audit Reason (required)</span><input class="rc-input" name="reason" minlength="3" required placeholder="Reason for account update"></label>
            </div>
            <button type="submit" class="rc-btn primary" style="justify-self:start">Save Account</button>
          </form>

          <form class="rc-section-box" data-usr-economy>
            <h3>Economy, Mute &amp; Cosmetics</h3>
            <div class="rc-form-grid">
              <label class="rc-field">
                <span>Action</span>
                <select class="rc-select" name="op">
                  <option value="credits">Adjust Credits</option>
                  <option value="tokens">Adjust Tokens</option>
                  <option value="mute">Mute Chat (minutes, 0 = unmute)</option>
                  <option value="membership">Grant Membership (days)</option>
                  <option value="cosmetic">Grant Cosmetic</option>
                </select>
              </label>
              <label class="rc-field">
                <span>Value / Cosmetic ID</span>
                <input class="rc-input" name="value" placeholder="Amount, days, or cosmetic ID">
              </label>
              <label class="rc-field span-2">
                <span>Reason</span>
                <input class="rc-input" name="reason" minlength="3" required placeholder="Audit reason">
              </label>
            </div>
            <div style="font-size:11px;color:var(--rc-dim)">Cosmetics: ${COSMETIC_CATALOG.slice(0, 6).map((c) => esc(c.id)).join(', ')}...</div>
            <button type="submit" class="rc-btn" style="justify-self:start">Apply Adjustment</button>
          </form>
        ` : '<div class="rc-alert warn">This driver only appears in leaderboard entries (no local account record). You can inspect or purge their laps below.</div>'}

        <div class="rc-section-box">
          <h3>Driver's Leaderboard Laps (${userLaps.length})</h3>
          ${userLaps.length === 0 ? '<div style="color:var(--rc-dim);font-size:12px">No laps in current leaderboard view.</div>' : `
            <div class="rc-list">
              ${userLaps.map((l) => `
                <div style="display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:12px">
                  <span class="mono"><strong>${esc(l.lapTimeFormatted)}</strong> &middot; ${esc(circuitName(l.circuitId))} (${esc(l.vehicleClass)})</span>
                  <button type="button" class="rc-btn danger sm" data-usr-del-lap data-circuit="${esc(l.circuitId)}" data-entry="${esc(l.id)}">Delete</button>
                </div>
              `).join('')}
            </div>
          `}
        </div>

        ${!isSelf ? `
          <div class="rc-section-box danger">
            <h3>Danger Zone</h3>
            <div style="display:flex;flex-wrap:wrap;gap:8px">
              ${!isLbOnly ? `<button type="button" class="rc-btn amber" data-usr-ban>${user.isBanned ? 'Unban Account' : 'Ban Account'}</button>` : ''}
              <button type="button" class="rc-btn danger-solid" data-usr-delete>${isLbOnly ? 'Purge Driver Laps' : 'Delete Account'}</button>
            </div>
          </div>
        ` : ''}
        <div class="rc-alert error" data-dlg-err hidden></div>
      </div>
    `);
    dialog.setAttribute('aria-labelledby', 'usr-dlg-title');
    dialog.querySelectorAll('[data-close-dlg]').forEach((b) => b.addEventListener('click', () => dialog.close()));
    const errEl = dialog.querySelector<HTMLElement>('[data-dlg-err]')!;

    dialog.querySelector('[data-usr-edit]')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      errEl.hidden = true;
      const fd = new FormData(ev.currentTarget as HTMLFormElement);
      const r = await this.api('/api/admin/users/update', {
        method: 'POST',
        body: JSON.stringify({
          userId: user.userId,
          driverTag: String(fd.get('driverTag') || '').trim(),
          displayName: String(fd.get('displayName') || '').trim(),
          countryCode: String(fd.get('countryCode') || '').trim(),
          email: String(fd.get('email') || '').trim(),
          isDeveloper: isSelf ? undefined : fd.get('isDeveloper') === 'on',
          isGuest: fd.get('isGuest') === 'on',
          reason: String(fd.get('reason') || '').trim(),
        }),
      });
      if (r.status !== 200 || !r.data?.success) {
        errEl.textContent = r.data?.message || 'Failed to update account.';
        errEl.hidden = false;
        return;
      }
      this.toast('Account updated.', 'success');
      dialog.close();
      await this.refreshAll();
    });

    dialog.querySelector('[data-usr-economy]')?.addEventListener('submit', async (ev) => {
      ev.preventDefault();
      errEl.hidden = true;
      const fd = new FormData(ev.currentTarget as HTMLFormElement);
      const op = String(fd.get('op') || 'credits');
      const val = String(fd.get('value') || '').trim();
      const reason = String(fd.get('reason') || '').trim();
      let res: { status: number; data: any };
      if (op === 'credits' || op === 'tokens') {
        res = await this.api('/api/admin/economy/adjust', {
          method: 'POST',
          body: JSON.stringify({ userId: user.userId, currency: op, amount: Number(val), reason }),
        });
      } else if (op === 'mute') {
        res = await this.api('/api/admin/users/mute', {
          method: 'POST',
          body: JSON.stringify({ userId: user.userId, minutes: Number(val), reason }),
        });
      } else if (op === 'membership') {
        res = await this.api('/api/admin/membership/grant', {
          method: 'POST',
          body: JSON.stringify({ userId: user.userId, days: Number(val), reason }),
        });
      } else {
        res = await this.api('/api/admin/cosmetics/grant', {
          method: 'POST',
          body: JSON.stringify({ userId: user.userId, cosmeticId: val, reason }),
        });
      }
      if (res.status !== 200 || !res.data?.success) {
        errEl.textContent = res.data?.message || 'Adjustment failed.';
        errEl.hidden = false;
        return;
      }
      this.toast('Adjustment applied.', 'success');
      dialog.close();
      await this.refreshAll();
    });

    dialog.querySelectorAll<HTMLButtonElement>('[data-usr-del-lap]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const cid = btn.dataset.circuit!;
        const eid = btn.dataset.entry!;
        dialog.close();
        this.openReasonConfirmDialog({
          title: `Delete Lap — ${user.driverTag}`,
          description: `Remove this entry from ${circuitName(cid)}?`,
          confirmLabel: 'Delete Lap',
          danger: true,
          onConfirm: async (reason) => {
            const r = await this.api('/api/admin/times/delete', {
              method: 'POST',
              body: JSON.stringify({ circuitId: cid, entryId: eid, reason }),
            });
            if (r.status !== 200 || !r.data?.success) throw new Error(r.data?.message || 'Delete failed.');
            this.toast('Lap deleted.', 'success');
            await this.refreshAll();
          },
        });
      });
    });

    dialog.querySelector('[data-usr-ban]')?.addEventListener('click', () => {
      dialog.close();
      this.promptBanUser(user, !user.isBanned);
    });

    dialog.querySelector('[data-usr-delete]')?.addEventListener('click', () => {
      dialog.close();
      this.promptDeleteUser(user);
    });
  }

  private promptBanUser(user: AdminDriverRow, ban: boolean): void {
    this.openReasonConfirmDialog({
      title: ban ? `Ban ${user.driverTag}` : `Unban ${user.driverTag}`,
      description: ban
        ? 'Suspends this account immediately and revokes all active sessions.'
        : 'Restores login and lap submission access for this account.',
      confirmLabel: ban ? 'Ban Account' : 'Unban Account',
      danger: ban,
      extraHtml: ban
        ? '<label class="rc-checkbox-row"><input type="checkbox" name="purgeLaps" checked><span>Also purge all leaderboard laps by this driver</span></label>'
        : '',
      onConfirm: async (reason, fd) => {
        const r = await this.api('/api/admin/users/ban', {
          method: 'POST',
          body: JSON.stringify({
            userId: user.userId,
            banned: ban,
            purgeLaps: fd.get('purgeLaps') === 'on',
            reason,
          }),
        });
        if (r.status !== 200 || !r.data?.success) throw new Error(r.data?.message || 'Failed.');
        this.toast(ban ? `${user.driverTag} banned.` : `${user.driverTag} unbanned.`, 'success');
        await this.refreshAll();
      },
    });
  }

  private promptDeleteUser(user: AdminDriverRow): void {
    this.openReasonConfirmDialog({
      title: `Delete ${user.driverTag}`,
      description: user.source === 'leaderboard-only'
        ? `Purge all leaderboard laps belonging to ${user.driverTag}?`
        : `Permanently delete ${user.driverTag}'s account, profile, wallet, setups, and sessions. This action cannot be undone.`,
      confirmLabel: user.source === 'leaderboard-only' ? 'Purge Laps' : 'Delete Permanently',
      danger: true,
      extraHtml: '<label class="rc-checkbox-row"><input type="checkbox" name="purgeLaps" checked><span>Purge all leaderboard laps by this driver</span></label>',
      onConfirm: async (reason, fd) => {
        const r = await this.api('/api/admin/users/delete', {
          method: 'POST',
          body: JSON.stringify({
            userId: user.userId,
            driverTag: user.driverTag,
            purgeLaps: fd.get('purgeLaps') === 'on',
            reason,
          }),
        });
        if (r.status !== 200 || !r.data?.success) throw new Error(r.data?.message || 'Delete failed.');
        this.toast(`Deleted ${user.driverTag} (${r.data.removedLaps || 0} laps purged).`, 'success');
        await this.refreshAll();
      },
    });
  }

  /* ================= Event Delegation ================= */

  private onClick = (ev: Event): void => {
    const target = (ev.target as HTMLElement)?.closest<HTMLElement>('[data-act]');
    if (!target) return;
    const act = target.dataset.act;

    if (act === 'tab') {
      const next = target.dataset.tab as TabId;
      if (next) {
        this.activeTab = next;
        this.mobileMenuOpen = false;
        this.render();
      }
      return;
    }

    if (act === 'toggle-drawer') {
      this.mobileMenuOpen = !this.mobileMenuOpen;
      this.render();
      return;
    }

    if (act === 'close-drawer') {
      this.mobileMenuOpen = false;
      this.render();
      return;
    }

    if (act === 'refresh') {
      void this.refreshAll();
      return;
    }

    if (act === 'logout') {
      void (async () => {
        await this.api('/api/auth/logout', { method: 'POST' });
        this.currentUser = null;
        this.authState = 'unauthenticated';
        this.overview = null;
        this.render();
      })();
      return;
    }

    if (act === 'export') {
      window.open('/api/admin/export', '_blank', 'noopener');
      return;
    }

    if (act === 'lap-status') {
      this.lapStatus = target.dataset.status || 'all';
      void this.refreshLapsOnly();
      return;
    }

    if (act === 'clear-lap-selection') {
      this.selectedLapKeys.clear();
      this.render();
      return;
    }

    if (act === 'bulk-delete-laps') {
      const targets = Array.from(this.selectedLapKeys).map((k) => {
        const [circuitId, ...rest] = k.split('::');
        return { circuitId, entryId: rest.join('::') };
      });
      this.openReasonConfirmDialog({
        title: `Bulk Delete ${targets.length} Laps`,
        description: `Permanently remove ${targets.length} selected leaderboard entries?`,
        confirmLabel: `Delete ${targets.length} Laps`,
        danger: true,
        onConfirm: async (reason) => {
          const r = await this.api('/api/admin/times/bulk-delete', {
            method: 'POST',
            body: JSON.stringify({ targets, reason }),
          });
          if (r.status !== 200) throw new Error(r.data?.message || 'Bulk delete failed.');
          this.selectedLapKeys.clear();
          this.toast(`Deleted ${r.data.deleted} laps.`, 'success');
          await this.refreshAll();
        },
      });
      return;
    }

    if (act === 'inspect-lap') {
      void this.openLapInspector(target.dataset.circuit!, target.dataset.entry!);
      return;
    }

    if (act === 'quick-verify-lap') {
      const cid = target.dataset.circuit!;
      const eid = target.dataset.entry!;
      void (async () => {
        const r = await this.api('/api/admin/times/update', {
          method: 'POST',
          body: JSON.stringify({ circuitId: cid, entryId: eid, verificationStatus: 'verified', reason: 'Quick steward verification' }),
        });
        if (r.status === 200 && r.data?.success) {
          this.toast('Lap marked verified.', 'success');
          await this.refreshAll();
        } else {
          this.toast(r.data?.message || 'Could not verify lap.', 'error');
        }
      })();
      return;
    }

    if (act === 'delete-lap') {
      const cid = target.dataset.circuit!;
      const eid = target.dataset.entry!;
      const label = target.dataset.label || eid;
      this.openReasonConfirmDialog({
        title: `Delete Lap — ${label}`,
        description: `Remove this entry from ${circuitName(cid)}?`,
        confirmLabel: 'Delete Lap',
        danger: true,
        onConfirm: async (reason) => {
          const r = await this.api('/api/admin/times/delete', {
            method: 'POST',
            body: JSON.stringify({ circuitId: cid, entryId: eid, reason }),
          });
          if (r.status !== 200 || !r.data?.success) throw new Error(r.data?.message || 'Delete failed.');
          this.toast('Lap deleted.', 'success');
          await this.refreshAll();
        },
      });
      return;
    }

    if (act === 'user-role') {
      this.userRole = target.dataset.role || 'all';
      this.render();
      return;
    }

    if (act === 'manage-user') {
      this.openUserManager(target.dataset.user!);
      return;
    }

    if (act === 'ban-user') {
      const u = this.users.find((row) => row.userId === target.dataset.user);
      if (u) this.promptBanUser(u, target.dataset.banned === '1');
      return;
    }

    if (act === 'delete-user') {
      const u = this.users.find((row) => row.userId === target.dataset.user);
      if (u) this.promptDeleteUser(u);
      return;
    }

    if (act === 'moderate-chat') {
      const messageId = target.dataset.message!;
      const action = target.dataset.action === 'restore' ? 'restore' : 'delete';
      this.openReasonConfirmDialog({
        title: action === 'delete' ? 'Hide Chat Message' : 'Restore Chat Message',
        description: `Confirm ${action} action on chat message ${messageId}.`,
        confirmLabel: action === 'delete' ? 'Hide Message' : 'Restore Message',
        danger: action === 'delete',
        onConfirm: async (reason) => {
          const r = await this.api('/api/admin/chat/moderate', {
            method: 'POST',
            body: JSON.stringify({ messageId, action, reason }),
          });
          if (r.status !== 200 || !r.data?.success) throw new Error(r.data?.message || 'Moderation failed.');
          this.toast(`Message ${action === 'delete' ? 'hidden' : 'restored'}.`, 'success');
          await this.refreshAll();
        },
      });
      return;
    }

    if (act === 'quick-mute-chat-user') {
      const userId = target.dataset.user!;
      const tag = target.dataset.tag || userId;
      this.openReasonConfirmDialog({
        title: `Mute ${tag}`,
        description: 'Temporarily prevent this user from sending chat messages.',
        confirmLabel: 'Mute User',
        danger: false,
        extraHtml: '<label class="rc-field"><span>Duration (minutes, 0 = unmute)</span><input class="rc-input mono" name="minutes" type="number" min="0" max="10080" value="60" required></label>',
        onConfirm: async (reason, fd) => {
          const minutes = Number(fd.get('minutes'));
          const r = await this.api('/api/admin/users/mute', {
            method: 'POST',
            body: JSON.stringify({ userId, minutes, reason }),
          });
          if (r.status !== 200 || !r.data?.success) throw new Error(r.data?.message || 'Mute failed.');
          this.toast(`${tag} chat mute updated.`, 'success');
          await this.refreshAll();
        },
      });
      return;
    }

    if (act === 'revoke-tag') {
      const tag = target.dataset.tag!;
      this.openReasonConfirmDialog({
        title: `Revoke Short Tag ${tag.toUpperCase()}`,
        description: `Remove ${tag.toUpperCase()} from the authorized 2–3 character tag whitelist?`,
        confirmLabel: 'Revoke Tag',
        danger: true,
        onConfirm: async (reason) => {
          const r = await this.api('/api/admin/short-tags', {
            method: 'POST',
            body: JSON.stringify({ tag, enabled: false, reason }),
          });
          if (r.status !== 200 || !r.data?.success) throw new Error(r.data?.message || 'Revoke failed.');
          this.toast(`Revoked ${tag.toUpperCase()}.`, 'success');
          await this.refreshAll();
        },
      });
    }
  };

  private onChange = (ev: Event): void => {
    const target = ev.target as HTMLInputElement;
    if (!target) return;
    if (target.dataset.act === 'select-lap') {
      const key = target.dataset.key!;
      if (target.checked) this.selectedLapKeys.add(key);
      else this.selectedLapKeys.delete(key);
      this.render();
      return;
    }
    if (target.dataset.act === 'toggle-all-laps') {
      if (target.checked) {
        this.times.forEach((t) => this.selectedLapKeys.add(`${t.circuitId}::${t.id}`));
      } else {
        this.selectedLapKeys.clear();
      }
      this.render();
    }
  };

  private onSubmit = (ev: Event): void => {
    const form = ev.target as HTMLFormElement;
    const formName = form?.dataset?.form;
    if (!formName) return;
    ev.preventDefault();
    const fd = new FormData(form);

    if (formName === 'login') {
      void (async () => {
        const res = await this.api('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({
            driverTagOrEmail: String(fd.get('driverTagOrEmail') || '').trim(),
            password: String(fd.get('password') || ''),
          }),
        });
        if (res.status !== 200 || !res.data?.success) {
          this.authError = res.data?.message || 'Sign in failed.';
          this.render();
          return;
        }
        await this.bootstrap();
      })();
      return;
    }

    if (formName === 'admin-key-login') {
      void (async () => {
        const res = await this.api('/api/admin/login', {
          method: 'POST',
          body: JSON.stringify({ secret: String(fd.get('secret') || '') }),
        });
        if (res.status !== 200 || !res.data?.success) {
          this.authError = res.data?.message || 'Invalid admin key.';
          this.render();
          return;
        }
        await this.bootstrap();
      })();
      return;
    }

    if (formName === 'lap-filters') {
      this.lapCircuit = String(fd.get('circuit') || '');
      this.lapClass = String(fd.get('class') || '');
      const sort = String(fd.get('sort') || 'suspicious');
      this.lapSort = sort === 'newest' || sort === 'fastest' ? sort : 'suspicious';
      this.lapSearch = String(fd.get('search') || '');
      void this.refreshLapsOnly();
      return;
    }

    if (formName === 'user-search') {
      this.userSearch = String(fd.get('search') || '');
      this.render();
      return;
    }

    if (formName === 'audit-search') {
      this.auditSearch = String(fd.get('search') || '');
      this.render();
      return;
    }

    if (formName === 'grant-short-tag') {
      const tag = String(fd.get('tag') || '').trim();
      const reason = String(fd.get('reason') || '').trim();
      void (async () => {
        const r = await this.api('/api/admin/short-tags', {
          method: 'POST',
          body: JSON.stringify({ tag, enabled: true, reason }),
        });
        if (r.status !== 200 || !r.data?.success) {
          this.toast(r.data?.message || 'Could not authorize tag.', 'error');
          return;
        }
        this.toast(`Authorized short tag ${tag.toUpperCase()}.`, 'success');
        await this.refreshAll();
      })();
    }
  };
}

const mount = document.getElementById('admin-root');
if (mount) {
  new RaceControlAdminApp(mount);
}
