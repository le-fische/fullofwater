import { LeaderboardEntry, LeaderboardFilter, InputCategory, isDeveloperTag, computeLapAverageSpeedKmh } from '../../common/auth/driver-types';
import { getVisibleTrackContent, isDevOnlyTrack } from '../../common/content-registry';
import { DriverManager } from '../auth/driver-manager';
import { formatCountryBadge } from '../../common/auth/countries';

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

export interface LeaderboardModalOptions {
  driverManager: DriverManager;
  onRaceGhost?: (circuitId: string, vehicleClass: string, weather: string) => void;
}

export class LeaderboardModal {
  private container: HTMLElement;
  private modalEl: HTMLElement;
  private driverManager: DriverManager;

  private currentCircuit = 'nordschleife';
  private currentClass = 'all';
  private currentWeather = 'all';
  private currentInput = 'all';

  private isOpen = false;

  constructor(container: HTMLElement, options: LeaderboardModalOptions) {
    this.container = container;
    this.driverManager = options.driverManager;

    this.modalEl = document.createElement('div');
    this.modalEl.className = 'leaderboard-modal-backdrop';
    this.modalEl.style.display = 'none';
    this.container.appendChild(this.modalEl);

    this.render();
  }

  private isDeveloperUser(): boolean {
    const acc = this.driverManager.getAccount();
    return Boolean(acc?.isDeveloper || isDeveloperTag(this.driverManager.getDriverTag()));
  }

  private renderCircuitPills(): void {
    const container = this.modalEl.querySelector('#lb-circuit-pills');
    if (!container) return;
    if (!this.isDeveloperUser() && isDevOnlyTrack(this.currentCircuit)) {
      this.currentCircuit = 'nordschleife';
    }
    const tracks = getVisibleTrackContent(this.isDeveloperUser());
    container.innerHTML = tracks
      .map(
        (t) =>
          `<button class="filter-pill ${t.id === this.currentCircuit ? 'active' : ''}" data-circuit="${escapeHtml(t.id)}">${t.devOnly ? '[DEV] ' : ''}${escapeHtml(t.name.toUpperCase())} (${escapeHtml(t.length.toUpperCase())})</button>`
      )
      .join('');
  }

  public open(circuitId = 'nordschleife'): void {
    this.currentCircuit = !this.isDeveloperUser() && isDevOnlyTrack(circuitId) ? 'nordschleife' : circuitId;
    this.renderCircuitPills();
    this.isOpen = true;
    this.modalEl.style.display = 'flex';
    this.refresh();
  }

  public close(): void {
    this.isOpen = false;
    this.modalEl.style.display = 'none';
  }

  public isModalOpen(): boolean {
    return this.isOpen;
  }

  public toggle(circuitId?: string): void {
    if (this.isOpen) {
      this.close();
    } else {
      this.open(circuitId || this.currentCircuit);
    }
  }

  private render(): void {
    this.modalEl.innerHTML = `
      <div class="leaderboard-modal-window">
        <header class="leaderboard-modal-header">
          <div class="leaderboard-header-title-wrap">
            <span class="leaderboard-title-badge">GLOBAL VERIFIED MATRIX &bull; TOP 25</span>
            <h2 class="leaderboard-title">HOTLAP LEADERBOARDS</h2>
          </div>
          <div style="display:flex;align-items:center;gap:8px;">
            <button class="leaderboard-modal-close" id="lb-refresh-btn" type="button" aria-label="Refresh leaderboard" title="Refresh leaderboard">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                <polyline points="23 4 23 10 17 10"></polyline>
                <polyline points="1 20 1 14 7 14"></polyline>
                <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"></path>
              </svg>
            </button>
            <button class="leaderboard-modal-close" id="lb-close-btn" type="button" aria-label="Close">
              <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">
                <line x1="18" y1="6" x2="6" y2="18"></line>
                <line x1="6" y1="6" x2="18" y2="18"></line>
              </svg>
            </button>
          </div>
        </header>

        <!-- Filter Navigation -->
        <div class="leaderboard-filters">
          <!-- Circuit Filters -->
          <div class="filter-group">
            <span class="filter-label">CIRCUIT:</span>
            <div class="filter-pills" id="lb-circuit-pills"></div>
          </div>

          <!-- Class & Input Sub-filters -->
          <div class="filter-subgroup-row">
            <div class="filter-group">
              <span class="filter-label">CLASS:</span>
              <div class="filter-pills" id="lb-class-pills">
                <button class="filter-pill active" data-class="all">ALL CLASSES</button>
                <button class="filter-pill" data-class="GTE">GT3 / GTE</button>
                <button class="filter-pill" data-class="LMDh">HYPERCAR</button>
                <button class="filter-pill" data-class="Formula 1">FORMULA 1</button>
                <button class="filter-pill" data-class="LMP2">LMP2</button>
                <button class="filter-pill" data-class="Cup">CUP</button>
                <button class="filter-pill" data-class="GT4">GT4</button>
              </div>
            </div>

            <div class="filter-group">
              <span class="filter-label">INPUT DEVICE:</span>
              <div class="filter-pills" id="lb-input-pills">
                <button class="filter-pill active" data-input="all">ALL INPUTS</button>
                <button class="filter-pill" data-input="keyboard">⌨️ KEYBOARD</button>
                <button class="filter-pill" data-input="wheel">🏎️ WHEEL</button>
              </div>
            </div>
          </div>
        </div>

        <!-- Table Container -->
        <div class="leaderboard-table-container">
          <table class="leaderboard-table">
            <thead>
              <tr>
                <th style="width: 60px;">RANK</th>
                <th>DRIVER</th>
                <th>VEHICLE</th>
                <th style="width: 90px;">INPUT</th>
                <th style="width: 120px;">LAP TIME</th>
                <th style="width: 90px;">DELTA</th>
                <th style="width: 112px; text-align: right;">TOP SPEED</th>
                <th style="width: 112px; text-align: right;">AVG SPEED</th>
              </tr>
            </thead>
            <tbody id="lb-table-body">
              <tr>
                <td colspan="8" class="lb-loading">Loading telemetry rankings...</td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>
    `;

    this.renderCircuitPills();
    this.bindEvents();
  }

  private bindEvents(): void {
    const refreshBtn = this.modalEl.querySelector('#lb-refresh-btn');
    refreshBtn?.addEventListener('click', () => {
      void this.refresh();
    });

    const closeBtn = this.modalEl.querySelector('#lb-close-btn');
    closeBtn?.addEventListener('click', () => this.close());

    this.modalEl.addEventListener('click', (e) => {
      if (e.target === this.modalEl) {
        this.close();
      }
    });

    // Contain keyboard events while leaderboard is open
    this.modalEl.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.code === 'Escape') {
        this.close();
      }
    });
    this.modalEl.addEventListener('keyup', (e) => {
      e.stopPropagation();
    });

    // Circuit pills (delegated so auth state changes can refresh pills cleanly)
    const circuitPillsContainer = this.modalEl.querySelector('#lb-circuit-pills');
    circuitPillsContainer?.addEventListener('click', (event) => {
      const target = (event.target as HTMLElement | null)?.closest('.filter-pill') as HTMLElement | null;
      if (!target) return;
      circuitPillsContainer.querySelectorAll('.filter-pill').forEach((p) => p.classList.remove('active'));
      target.classList.add('active');
      this.currentCircuit = target.getAttribute('data-circuit') || 'nordschleife';
      this.refresh();
    });

    // Class pills
    const classPills = this.modalEl.querySelectorAll('#lb-class-pills .filter-pill');
    classPills.forEach((btn) => {
      btn.addEventListener('click', () => {
        classPills.forEach((p) => p.classList.remove('active'));
        btn.classList.add('active');
        this.currentClass = btn.getAttribute('data-class') || 'all';
        this.refresh();
      });
    });

    // Input pills
    const inputPills = this.modalEl.querySelectorAll('#lb-input-pills .filter-pill');
    inputPills.forEach((btn) => {
      btn.addEventListener('click', () => {
        inputPills.forEach((p) => p.classList.remove('active'));
        btn.classList.add('active');
        this.currentInput = btn.getAttribute('data-input') || 'all';
        this.refresh();
      });
    });
  }

  public async refresh(): Promise<void> {
    const tbody = this.modalEl.querySelector('#lb-table-body');
    if (!tbody) return;

    tbody.innerHTML = `<tr><td colspan="8" class="lb-loading">Retrieving verified sector telemetry...</td></tr>`;

    const filter: LeaderboardFilter = {
      circuitId: this.currentCircuit,
      vehicleClass: this.currentClass !== 'all' ? this.currentClass : undefined,
      weather: this.currentWeather !== 'all' ? this.currentWeather : undefined,
      inputCategory: this.currentInput !== 'all' ? (this.currentInput as InputCategory) : undefined,
      limit: 25,
    };

    const res = await this.driverManager.fetchLeaderboard(filter);
    if (!this.isOpen) return;

    if (!res || res.entries.length === 0) {
      tbody.innerHTML = `<tr><td colspan="8" class="lb-empty">No verified hotlaps recorded yet. Complete a clean lap to claim P1!</td></tr>`;
      return;
    }

    tbody.innerHTML = '';
    res.entries.forEach((entry: LeaderboardEntry) => {
      const tr = document.createElement('tr');
      tr.className = `lb-row ${entry.rank === 1 ? 'lb-row-gold' : entry.rank === 2 ? 'lb-row-silver' : entry.rank === 3 ? 'lb-row-bronze' : ''}`;

      const rankBadge =
        entry.rank === 1
          ? '<span class="rank-badge rank-gold">P1</span>'
          : entry.rank === 2
          ? '<span class="rank-badge rank-silver">P2</span>'
          : entry.rank === 3
          ? '<span class="rank-badge rank-bronze">P3</span>'
          : `<span class="rank-number">${entry.rank}</span>`;

      const deltaFormatted =
        entry.deltaToLeaderMs === 0
          ? '<span class="delta-leader">LEADER</span>'
          : `<span class="delta-plus">+${(entry.deltaToLeaderMs / 1000).toFixed(3)}s</span>`;

      const inputIcon =
        entry.inputCategory === 'gyro'
          ? '<span class="input-badge" title="Phone Safari Gyro">📱 GYRO</span>'
          : entry.inputCategory === 'wheel'
          ? '<span class="input-badge input-wheel" title="Force Feedback Wheel">🏎️ WHEEL</span>'
          : '<span class="input-badge input-kb" title="Keyboard">⌨️ KEYS</span>';

      const isDev = (entry as any).isDeveloper || isDeveloperTag(entry.driverTag);
      const iconGlyph = entry.iconGlyph || entry.driverTag.slice(0, 2).toUpperCase();
      const badgeGlyphs = (entry.badgeGlyphs || []).slice(0, 3);
      const avgSpeedKmh = entry.averageSpeedKmh ?? computeLapAverageSpeedKmh(entry.circuitId, entry.lapTimeMs);

      tr.innerHTML = `
        <td class="lb-rank-col">${rankBadge}</td>
        <td class="lb-driver-col">
          <div class="lb-driver-wrap">
            <span class="lb-avatar-dot" style="background-color: ${escapeHtml(entry.avatarColor || (isDev ? '#f59e0b' : '#38bdf8'))};"></span>
            <span class="lb-driver-cosmetics">
              <span class="lb-profile-icon" style="background: ${escapeHtml(entry.bannerBackground || 'linear-gradient(145deg, #0c4a6e, #082f49)')}; color: ${escapeHtml(entry.iconAccent || '#f8fafc')};">${escapeHtml(iconGlyph)}</span>
              <span class="lb-driver-tag">${escapeHtml(entry.driverTag)}</span>
              <span class="lb-inline-badges">
                ${badgeGlyphs.map((glyph) => `<span class="lb-inline-badge">${escapeHtml(glyph)}</span>`).join('')}
              </span>
            </span>
            ${isDev ? '<span class="dev-badge-sm">DEV</span>' : ''}
            <span class="lb-country-badge">${formatCountryBadge(entry.countryCode)}</span>
          </div>
        </td>
        <td class="lb-car-col">${escapeHtml(entry.vehicleName)} <span style="opacity:0.65;font-size:10px;font-weight:700;margin-left:4px;">${escapeHtml(entry.vehicleClass || '')}</span></td>
        <td class="lb-input-col">${inputIcon}</td>
        <td class="lb-time-col"><strong>${escapeHtml(entry.lapTimeFormatted)}</strong></td>
        <td class="lb-delta-col">${deltaFormatted}</td>
        <td class="lb-speed-col">${entry.topSpeedKmh ? entry.topSpeedKmh.toFixed(1) + ' km/h' : '—'}</td>
        <td class="lb-speed-col lb-avg-speed-col">${avgSpeedKmh !== null ? avgSpeedKmh.toFixed(1) + ' km/h' : '—'}</td>
      `;

      tbody.appendChild(tr);
    });
  }
}
