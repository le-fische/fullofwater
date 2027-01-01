import {
  LeaderboardEntry,
  LeaderboardFilter,
  InputCategory,
  MAX_STORED_GHOSTS_PER_CLASS,
  isDeveloperTag,
  computeLapAverageSpeedKmh,
  normalizeLeaderboardClassBucket,
} from '../../common/auth/driver-types';
import { getTrackContent, getVisibleTrackContent, isDevOnlyTrack } from '../../common/content-registry';
import { DriverManager } from '../auth/driver-manager';
import { getCountryOption } from '../../common/auth/countries';
import { renderCountryFlagSvg, renderInputIconSvg, renderNeonTrackSvg } from './menu-icons';
import {
  formatElevationText,
  formatSpeed,
  formatTrackLengthText,
  onUnitSystemChange,
} from '../../common/units';

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function getShortClassLabel(bucket: string): string {
  if (bucket === 'Formula 1') return 'F1';
  if (bucket === 'Hypercar') return 'HYPER';
  return bucket.toUpperCase();
}

function getClassBadgeVariant(bucket: string): string {
  if (bucket === 'Formula 1') return 'is-f1';
  if (bucket === 'Hypercar') return 'is-hyper';
  if (bucket === 'LMP2') return 'is-lmp2';
  if (bucket === 'LMP3') return 'is-lmp3';
  if (bucket === 'GT2') return 'is-gt2';
  if (bucket === 'Cup') return 'is-cup';
  if (bucket === 'SP-X') return 'is-spx';
  if (bucket === 'GT4') return 'is-gt4';
  if (bucket === 'TCR') return 'is-tcr';
  if (bucket === 'SP3T') return 'is-sp3t';
  if (bucket === 'VT2') return 'is-vt2';
  return 'is-gt3';
}

export interface LeaderboardModalOptions {
  driverManager: DriverManager;
  onRaceGhost?: (entry: LeaderboardEntry) => Promise<boolean | void> | boolean | void;
}

export class LeaderboardModal {
  private container: HTMLElement;
  private modalEl: HTMLElement;
  private driverManager: DriverManager;
  private onRaceGhost?: LeaderboardModalOptions['onRaceGhost'];
  private entriesById = new Map<string, LeaderboardEntry>();

  private currentCircuit = 'spa_francorchamps';
  private currentClass = 'all';
  private currentWeather = 'all';
  private currentInput = 'all';

  private isOpen = false;

  constructor(container: HTMLElement, options: LeaderboardModalOptions) {
    this.container = container;
    this.driverManager = options.driverManager;
    this.onRaceGhost = options.onRaceGhost;

    this.modalEl = document.createElement('div');
    this.modalEl.className = 'leaderboard-modal-backdrop';
    this.modalEl.setAttribute('role', 'dialog');
    this.modalEl.setAttribute('aria-modal', 'true');
    this.modalEl.setAttribute('aria-labelledby', 'lb-modal-title');
    this.modalEl.style.display = 'none';
    this.container.appendChild(this.modalEl);

    this.render();
    onUnitSystemChange(() => {
      if (this.isOpen) {
        this.renderTrackHero();
        void this.refresh();
      }
    });
  }

  private isDeveloperUser(): boolean {
    const acc = this.driverManager.getAccount();
    return Boolean(acc?.isDeveloper || isDeveloperTag(this.driverManager.getDriverTag()));
  }

  private renderCircuitPills(): void {
    const container = this.modalEl.querySelector('#lb-circuit-pills');
    if (!container) return;
    if (!this.isDeveloperUser() && isDevOnlyTrack(this.currentCircuit)) {
      this.currentCircuit = 'spa_francorchamps';
    }
    const tracks = getVisibleTrackContent(this.isDeveloperUser()).filter(
      (t) => t.status !== 'under-development'
    );
    container.innerHTML = tracks
      .map((t) => {
        const active = t.id === this.currentCircuit;
        return `
          <button
            class="lb-track-tab ${active ? 'active' : ''}"
            data-circuit="${escapeHtml(t.id)}"
            type="button"
            aria-pressed="${active}"
          >
            <div class="lb-track-tab-map">
              ${renderNeonTrackSvg(t.id, { compact: true, muted: !active, className: 'lb-track-tab-svg' })}
            </div>
            <div class="lb-track-tab-meta">
              ${renderCountryFlagSvg(t.country, 'lb-tab-flag')}
              <span>${escapeHtml(t.name.toUpperCase())}</span>
            </div>
          </button>
        `;
      })
      .join('');
    this.renderTrackHero();
  }

  private renderTrackHero(record?: { time: string; driver: string; car: string } | null): void {
    const hero = this.modalEl.querySelector('#lb-track-hero');
    if (!hero) return;
    const track = getTrackContent(this.currentCircuit);
    const recBlock = record
      ? `<div class="lb-hero-record">
          <span class="lb-hero-rec-lbl">P1 RECORD</span>
          <strong class="lb-hero-rec-time">${escapeHtml(record.time)}</strong>
          <small>${escapeHtml(record.driver)} · ${escapeHtml(record.car)}</small>
        </div>`
      : `<div class="lb-hero-record is-empty">
          <span class="lb-hero-rec-lbl">P1 RECORD</span>
          <strong class="lb-hero-rec-time">--:--.---</strong>
          <small>OPEN SLOT</small>
        </div>`;

    hero.innerHTML = `
      <div class="lb-hero-outline">
        ${renderNeonTrackSvg(track.id, { className: 'lb-hero-track-svg' })}
      </div>
      <div class="lb-hero-info">
        <div class="lb-hero-flag-row">
          ${renderCountryFlagSvg(track.country, 'lb-hero-flag')}
          <span>${escapeHtml(track.location.toUpperCase())}</span>
        </div>
        <h3>${escapeHtml(track.fullName.toUpperCase())}</h3>
        <div class="lb-hero-specs">
          <span>
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><circle cx="6" cy="19" r="3"/><path d="M9 19h8.5a3.5 3.5 0 0 0 0-7h-11a3.5 3.5 0 0 1 0-7H15"/><circle cx="18" cy="5" r="3"/></svg>
            ${escapeHtml(formatTrackLengthText(track.length).toUpperCase())}
          </span>
          <span>
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><polyline points="9 14 4 9 9 4"/><path d="M20 20v-7a4 4 0 0 0-4-4H4"/></svg>
            ${escapeHtml(track.corners.toUpperCase())}
          </span>
          <span>
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><path d="m8 3 4 8 5-5 5 15H2L8 3z"/></svg>
            ${escapeHtml(formatElevationText(track.elevation).toUpperCase())}
          </span>
        </div>
      </div>
      ${recBlock}
    `;
  }

  public open(circuitId = 'spa_francorchamps'): void {
    this.currentCircuit = !this.isDeveloperUser() && isDevOnlyTrack(circuitId) ? 'spa_francorchamps' : circuitId;
    this.renderCircuitPills();
    this.isOpen = true;
    this.modalEl.style.display = 'flex';
    this.modalEl.querySelector<HTMLElement>('.lb-track-tab.active')?.scrollIntoView({
      inline: 'nearest',
      block: 'nearest',
    });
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
      <div class="leaderboard-modal-window lb-v2-window">
        <header class="leaderboard-modal-header lb-v2-header">
          <div class="lb-v2-title-wrap">
            <span class="lb-v2-accent-bar" aria-hidden="true"></span>
            <h2 id="lb-modal-title" class="leaderboard-title">LEADERBOARDS</h2>
            <span class="lb-v2-sub">TOP 25</span>
          </div>
          <div class="lb-v2-header-actions">
            <button class="leaderboard-modal-close" id="lb-refresh-btn" type="button" aria-label="Refresh leaderboard" title="Refresh">
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <polyline points="23 4 23 10 17 10"></polyline>
                <polyline points="1 20 1 14 7 14"></polyline>
                <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15"></path>
              </svg>
            </button>
            <button class="leaderboard-modal-close" id="lb-close-btn" type="button" aria-label="Close leaderboards">
              <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                <line x1="18" y1="6" x2="6" y2="18"></line>
                <line x1="6" y1="6" x2="18" y2="18"></line>
              </svg>
            </button>
          </div>
        </header>

        <!-- Track-by-Track Visual Selector Strip -->
        <div class="lb-track-strip" id="lb-circuit-pills" role="tablist" aria-label="Select circuit leaderboard"></div>

        <!-- Active Circuit Hero Banner -->
        <section class="lb-track-hero" id="lb-track-hero" aria-label="Selected circuit overview"></section>

        <!-- Compact Icon Sub-Filters -->
        <div class="lb-subfilters">
          <div class="lb-filter-row" id="lb-class-pills" role="group" aria-label="Filter by car class">
            <button class="lb-chip active" data-class="all" type="button">ALL</button>
            <button class="lb-chip" data-class="Formula 1" type="button">F1</button>
            <button class="lb-chip" data-class="Hypercar" type="button">HYPER</button>
            <button class="lb-chip" data-class="LMP2" type="button">LMP2</button>
            <button class="lb-chip" data-class="LMP3" type="button">LMP3</button>
            <button class="lb-chip" data-class="GT3" type="button">GT3</button>
            <button class="lb-chip" data-class="GT2" type="button">GT2</button>
            <button class="lb-chip" data-class="Cup" type="button">CUP</button>
            <button class="lb-chip" data-class="SP-X" type="button">SP-X</button>
            <button class="lb-chip" data-class="GT4" type="button">GT4</button>
            <button class="lb-chip" data-class="TCR" type="button">TCR</button>
            <button class="lb-chip" data-class="SP3T" type="button">SP3T</button>
            <button class="lb-chip" data-class="VT2" type="button">VT2</button>
          </div>

          <div class="lb-filter-row" id="lb-input-pills" role="group" aria-label="Filter by input device">
            <button class="lb-chip active" data-input="all" type="button">${renderInputIconSvg('all', 13)}<span>ALL</span></button>
            <button class="lb-chip" data-input="keyboard" type="button">${renderInputIconSvg('keyboard', 13)}<span>KEYS</span></button>
            <button class="lb-chip" data-input="wheel" type="button">${renderInputIconSvg('wheel', 13)}<span>WHEEL</span></button>
          </div>
        </div>

        <!-- Standings Table -->
        <div class="leaderboard-table-container lb-v2-table-wrap" tabindex="0" role="region" aria-labelledby="lb-modal-title">
          <table class="leaderboard-table lb-v2-table">
            <thead>
              <tr>
                <th id="lb-first-col-header" style="width: 78px;">CLASS</th>
                <th>DRIVER</th>
                <th>CAR</th>
                <th style="width: 78px;">INPUT</th>
                <th style="width: 118px;">TIME</th>
                <th style="width: 102px;">GAP</th>
                <th style="width: 102px; text-align: right;">TOP</th>
                <th style="width: 102px; text-align: right;">AVG</th>
                <th style="width: 92px; text-align: right;">GHOST</th>
              </tr>
            </thead>
            <tbody id="lb-table-body">
              <tr>
                <td colspan="9" class="lb-loading">Loading rankings...</td>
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
    this.modalEl.querySelector('#lb-refresh-btn')?.addEventListener('click', () => {
      void this.refresh();
    });

    this.modalEl.querySelector('#lb-close-btn')?.addEventListener('click', () => this.close());

    this.modalEl.addEventListener('click', (e) => {
      if (e.target === this.modalEl) {
        this.close();
      }
    });

    this.modalEl.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.code === 'Escape') {
        this.close();
      }
    });
    this.modalEl.addEventListener('keyup', (e) => {
      e.stopPropagation();
    });

    const circuitPillsContainer = this.modalEl.querySelector('#lb-circuit-pills');
    circuitPillsContainer?.addEventListener('click', (event) => {
      const target = (event.target as HTMLElement | null)?.closest('.lb-track-tab') as HTMLElement | null;
      if (!target) return;
      const next = target.getAttribute('data-circuit') || 'spa_francorchamps';
      if (next === this.currentCircuit) return;
      this.currentCircuit = next;
      this.renderCircuitPills();
      this.refresh();
    });

    const classPills = this.modalEl.querySelectorAll('#lb-class-pills .lb-chip');
    classPills.forEach((btn) => {
      btn.addEventListener('click', () => {
        classPills.forEach((p) => p.classList.remove('active'));
        btn.classList.add('active');
        this.currentClass = btn.getAttribute('data-class') || 'all';
        this.refresh();
      });
    });

    const inputPills = this.modalEl.querySelectorAll('#lb-input-pills .lb-chip');
    inputPills.forEach((btn) => {
      btn.addEventListener('click', () => {
        inputPills.forEach((p) => p.classList.remove('active'));
        btn.classList.add('active');
        this.currentInput = btn.getAttribute('data-input') || 'all';
        this.refresh();
      });
    });
    const tbodyEl = this.modalEl.querySelector('#lb-table-body');
    tbodyEl?.addEventListener('click', (event) => {
      const ghostBtn = (event.target as HTMLElement | null)?.closest(
        'button[data-race-ghost-id]'
      ) as HTMLButtonElement | null;
      if (ghostBtn) {
        event.stopPropagation();
        if (!this.onRaceGhost || ghostBtn.disabled) return;
        const entryId = ghostBtn.getAttribute('data-race-ghost-id');
        const entry = entryId ? this.entriesById.get(entryId) : undefined;
        if (!entry) return;
        const originalHtml = ghostBtn.innerHTML;
        ghostBtn.disabled = true;
        ghostBtn.textContent = 'LOADING';
        void Promise.resolve(this.onRaceGhost(entry))
          .catch(() => false)
          .finally(() => {
            if (this.isOpen && ghostBtn.isConnected) {
              ghostBtn.disabled = false;
              ghostBtn.innerHTML = originalHtml;
            }
          });
        return;
      }

      const row = (event.target as HTMLElement | null)?.closest('tr[data-jump-class]') as HTMLElement | null;
      if (!row) return;
      const targetClass = row.getAttribute('data-jump-class');
      if (!targetClass) return;
      this.currentClass = targetClass;
      this.modalEl.querySelectorAll('#lb-class-pills .lb-chip').forEach((p) => {
        p.classList.toggle('active', p.getAttribute('data-class') === targetClass);
      });
      void this.refresh();
    });
  }

  public async refresh(): Promise<void> {
    const tbody = this.modalEl.querySelector('#lb-table-body');
    if (!tbody) return;

    const isClassLeadersView = this.currentClass === 'all';
    const subEl = this.modalEl.querySelector('.lb-v2-sub');
    if (subEl) subEl.textContent = isClassLeadersView ? 'CLASS RECORDS' : 'TOP 25';
    const firstColHeader = this.modalEl.querySelector('#lb-first-col-header');
    if (firstColHeader) firstColHeader.textContent = isClassLeadersView ? 'CLASS' : 'POS';

    tbody.innerHTML = `<tr><td colspan="9" class="lb-loading">Loading sector rankings...</td></tr>`;

    const filter: LeaderboardFilter = {
      circuitId: this.currentCircuit,
      vehicleClass: !isClassLeadersView ? this.currentClass : undefined,
      weather: this.currentWeather !== 'all' ? this.currentWeather : undefined,
      inputCategory: this.currentInput !== 'all' ? (this.currentInput as InputCategory) : undefined,
      classLeadersOnly: isClassLeadersView,
      limit: 25,
    };

    const res = await this.driverManager.fetchLeaderboard(filter);
    if (!this.isOpen) return;

    this.entriesById.clear();

    if (!res || res.entries.length === 0) {
      this.renderTrackHero(null);
      tbody.innerHTML = `<tr><td colspan="9" class="lb-empty">No times recorded on this circuit yet.</td></tr>`;
      return;
    }

    const p1 = res.entries[0];
    this.renderTrackHero({
      time: p1.lapTimeFormatted,
      driver: p1.driverTag,
      car: p1.vehicleName,
    });

    tbody.innerHTML = '';
    res.entries.forEach((entry: LeaderboardEntry) => {
      this.entriesById.set(entry.id, entry);
      const tr = document.createElement('tr');
      const bucket = normalizeLeaderboardClassBucket(entry.vehicleClass);
      tr.className = isClassLeadersView
        ? 'lb-row lb-row-class-leader'
        : `lb-row ${entry.rank === 1 ? 'lb-row-gold' : entry.rank === 2 ? 'lb-row-silver' : entry.rank === 3 ? 'lb-row-bronze' : ''}`;
      if (isClassLeadersView) {
        tr.setAttribute('data-jump-class', bucket);
        tr.setAttribute('title', `View all ${getShortClassLabel(bucket)} times`);
      }

      const rankBadge = isClassLeadersView
        ? `<span class="lb-class-leader-badge ${getClassBadgeVariant(bucket)}">${escapeHtml(getShortClassLabel(bucket))}</span>`
        : entry.rank === 1
          ? '<span class="rank-badge rank-gold">P1</span>'
          : entry.rank === 2
          ? '<span class="rank-badge rank-silver">P2</span>'
          : entry.rank === 3
          ? '<span class="rank-badge rank-bronze">P3</span>'
          : `<span class="rank-number">${entry.rank}</span>`;

      const deltaFormatted =
        entry.deltaToLeaderMs === 0
          ? `<span class="delta-leader">${isClassLeadersView ? 'OVERALL P1' : 'LEADER'}</span>`
          : `<span class="delta-plus">+${(entry.deltaToLeaderMs / 1000).toFixed(3)}s</span>`;

      const inputType = entry.inputCategory === 'gyro' ? 'gyro' : entry.inputCategory === 'wheel' ? 'wheel' : 'keyboard';
      const inputLabel = inputType === 'gyro' ? 'GYRO' : inputType === 'wheel' ? 'WHEEL' : 'KEYS';
      const inputIcon = `<span class="lb-input-chip is-${inputType}">${renderInputIconSvg(inputType, 12)}<span>${inputLabel}</span></span>`;

      const isDev = (entry as any).isDeveloper || isDeveloperTag(entry.driverTag);
      const iconGlyph = entry.iconGlyph || entry.driverTag.slice(0, 2).toUpperCase();
      const badgeGlyphs = (entry.badgeGlyphs || []).slice(0, 3);
      const avgSpeedKmh = entry.averageSpeedKmh ?? computeLapAverageSpeedKmh(entry.circuitId, entry.lapTimeMs);
      const country = getCountryOption(entry.countryCode);
      const canRaceGhost = Boolean(
        this.onRaceGhost &&
          entry.hasGhostTrajectory &&
          (isClassLeadersView || entry.rank <= MAX_STORED_GHOSTS_PER_CLASS)
      );
      const ghostCell = canRaceGhost
        ? `<button class="lb-ghost-btn" type="button" data-race-ghost-id="${escapeHtml(entry.id)}" title="Race ${escapeHtml(entry.driverTag)}'s ghost in Time Trial" aria-label="Race ghost of ${escapeHtml(entry.driverTag)} (${escapeHtml(entry.lapTimeFormatted)})">
            <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><polygon points="6 4 20 12 6 20 6 4"/></svg>
            <span>RACE</span>
          </button>`
        : `<span class="lb-ghost-none" title="No recorded ghost for this lap">—</span>`;

      tr.innerHTML = `
        <td class="lb-rank-col">${rankBadge}</td>
        <td class="lb-driver-col">
          <div class="lb-driver-wrap">
            <span class="lb-profile-icon" style="background: ${escapeHtml(entry.bannerBackground || 'linear-gradient(145deg, #1e293b, #0f172a)')}; color: ${escapeHtml(entry.iconAccent || '#f8fafc')};">${escapeHtml(iconGlyph)}</span>
            <span class="lb-driver-tag">${escapeHtml(entry.driverTag)}</span>
            <span class="lb-inline-badges">
              ${badgeGlyphs.map((glyph) => `<span class="lb-inline-badge">${escapeHtml(glyph)}</span>`).join('')}
            </span>
            ${isDev ? '<span class="dev-badge-sm">DEV</span>' : ''}
            <span class="lb-country-flag-chip" title="${escapeHtml(country.name)}">${renderCountryFlagSvg(country.code, 'lb-row-flag')}</span>
          </div>
        </td>
        <td class="lb-car-col">${escapeHtml(entry.vehicleName)} <span class="lb-car-class-tag">${escapeHtml(entry.vehicleClass || '')}</span></td>
        <td class="lb-input-col">${inputIcon}</td>
        <td class="lb-time-col"><strong>${escapeHtml(entry.lapTimeFormatted)}</strong></td>
        <td class="lb-delta-col">${deltaFormatted}</td>
        <td class="lb-speed-col">${entry.topSpeedKmh ? formatSpeed(entry.topSpeedKmh, 1) : '—'}</td>
        <td class="lb-speed-col lb-avg-speed-col">${avgSpeedKmh !== null ? formatSpeed(avgSpeedKmh, 1) : '—'}</td>
        <td class="lb-ghost-col">${ghostCell}</td>
      `;

      tbody.appendChild(tr);
    });
  }
}
