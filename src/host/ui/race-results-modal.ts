import { RaceTimingSnapshot } from '../../common/protocol';
import { classifiedTime, formatRaceTimeMs } from '../gameplay/race-timing';

export interface RaceResultsModalOptions {
  onRestart?: () => void;
  onContinue: () => void;
  onStartRaceFromQuali?: () => void;
  isMultiplayer?: () => boolean;
}

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

export class RaceResultsModal {
  private container: HTMLElement;
  private modalEl: HTMLElement;
  private options: RaceResultsModalOptions;
  private isOpen = false;

  constructor(container: HTMLElement, options: RaceResultsModalOptions) {
    this.container = container;
    this.options = options;
    this.modalEl = document.createElement('div');
    this.modalEl.className = 'race-results-backdrop';
    this.modalEl.style.display = 'none';
    this.container.appendChild(this.modalEl);
  }

  public open(snapshot: RaceTimingSnapshot, localPeerId: string, trackName: string): void {
    this.isOpen = true;
    this.modalEl.style.display = 'flex';
    this.render(snapshot, localPeerId, trackName);
    this.modalEl.querySelector<HTMLButtonElement>('#race-results-continue')?.focus();
  }

  public close(): void {
    this.isOpen = false;
    this.modalEl.style.display = 'none';
  }

  public isModalOpen(): boolean {
    return this.isOpen;
  }

  private render(snapshot: RaceTimingSnapshot, localPeerId: string, trackName: string): void {
    const isQuali = snapshot.mode === 'qualifying';
    const hasField = snapshot.standings.some(e=>/^ai_\d+$/.test(e.peerId));
    const isMultiplayer = this.options.isMultiplayer?.() ?? false;
    const local = snapshot.standings.find(e => e.peerId === localPeerId);
    const division = local?.division;
    const group = snapshot.standings.filter(e => !division || e.division === division);
    const resultTime = (entry: typeof group[number]) =>
      snapshot.isFinal && entry.status==='racing'
        ? entry.completedLaps+' LAP'+(entry.completedLaps===1 ? '' : 'S')
        : formatRaceTimeMs(classifiedTime(entry));
    const podiumOrder = [group[1], group[0], group[2]];
    const podium = podiumOrder.map((entry) => {
      if (!entry || entry.status === 'dnf') {
        return `<div class="race-podium-card podium-empty"><span>--</span></div>`;
      }
      const place = entry.classPosition ?? entry.finishPosition ?? 0;
      const podiumClass = place === 1 ? 'podium-first' : place === 2 ? 'podium-second' : 'podium-third';
      const total = isQuali
        ? formatRaceTimeMs(entry.bestLapTimeMs)
        : resultTime(entry);
      return `
        <div class="race-podium-card ${podiumClass}">
          <span class="race-podium-place">P${place}</span>
          <span class="race-podium-number">#${escapeHtml(entry.carNumber)}</span>
          <strong>${escapeHtml(entry.driverTag)}</strong>
          <span class="race-podium-time">${total}</span>
          <span class="race-podium-best">${isQuali ? (entry.simulatedTime ? 'SIMULATED' : escapeHtml(entry.division ?? 'QUALIFYING')) : 'BEST ' + formatRaceTimeMs(entry.bestLapTimeMs)}</span>
        </div>
      `;
    }).join('');

    const fastest = snapshot.standings.find((entry) => entry.peerId === snapshot.overallFastestLapPeerId);
    const ordered = division ? [...group, ...snapshot.standings.filter(e => e.division !== division)] : group;
    const rows = ordered.map((entry) => {
      const isLocal = entry.peerId === localPeerId;
      const total = isQuali
        ? (entry.gapToLeaderMs !== null && entry.gapToLeaderMs > 0 ? `+${(entry.gapToLeaderMs / 1000).toFixed(3)}s` : entry.bestLapTimeMs !== null ? 'POLE' : '—')
        : entry.status === 'dnf' ? 'DNF' : resultTime(entry);
      const status = isQuali
        ? (entry.simulatedTime ? 'SIMULATED' : entry.bestLapTimeMs !== null ? 'TIMED' : 'NO TIME')
        : entry.status === 'finished' ? 'FINISHED' : entry.status === 'dnf' ? 'DNF' : snapshot.isFinal ? 'CLASSIFIED' : 'RUNNING';
      return `
        <tr class="${isLocal ? 'race-result-local' : ''}">
          <td>${entry.division ? escapeHtml(entry.division)+' P'+entry.classPosition+' · Overall ' : ''}P${entry.finishPosition ?? '--'}</td>
          <td><span class="race-result-car">#${escapeHtml(entry.carNumber)}</span> ${escapeHtml(entry.driverTag)}${isLocal ? ' <span class="race-result-you">YOU</span>' : ''}</td>
          <td class="race-result-time">${total}${!isQuali && entry.penaltySeconds ? ' (+'+Number(entry.penaltySeconds)+'s)' : ''}</td>
          <td>${formatRaceTimeMs(entry.bestLapTimeMs)}</td>
          <td><span class="race-result-status status-${entry.status}">${status}</span></td>
        </tr>
      `;
    }).join('');

    this.modalEl.innerHTML = `
      <div class="race-results-window" role="dialog" aria-modal="true" aria-label="${isQuali ? 'Qualifying classification' : 'Race results'}">
        <header class="race-results-header">
          <div>
            <span class="race-results-eyebrow">${isQuali ? 'QUALIFYING CLASSIFICATION' : hasField ? 'CLASSIFICATION AT PLAYER FINISH' : 'OFFICIAL CLASSIFICATION'}</span>
            <h2>${division && local ? escapeHtml(division)+' '+(local.status === 'dnf' ? 'DNF' : 'P'+local.classPosition+' / '+group.length)+' · ' : ''}${escapeHtml(trackName)}</h2>
          </div>
          <span class="race-results-laps">${isQuali ? 'SEEDED GRID' : `${snapshot.totalLaps} LAP${snapshot.totalLaps === 1 ? '' : 'S'}`}</span>
        </header>

        <section class="race-results-summary">
          <div class="race-results-summary-item">
            <span>OVERALL FASTEST LAP</span>
            <strong>${formatRaceTimeMs(snapshot.overallFastestLapMs)}</strong>
            <small>${fastest ? `#${escapeHtml(fastest.carNumber)} ${escapeHtml(fastest.driverTag)}` : 'No valid lap recorded'}</small>
          </div>
          <div class="race-results-summary-item">
            <span>${isQuali ? 'GRID ENTRIES' : 'CLASSIFIED DRIVERS'}</span>
            <strong>${isQuali ? snapshot.standings.length : `${snapshot.standings.filter((entry) => entry.status !== 'dnf').length} / ${snapshot.standings.length}`}</strong>
            <small>${isMultiplayer ? 'Multiplayer session' : 'Single-player session'}</small>
          </div>
        </section>

        <section class="race-podium" aria-label="Top three podium">
          ${podium}
        </section>

        <section class="race-results-table-wrap">
          <table class="race-results-table">
            <thead>
              <tr><th>POS</th><th>DRIVER</th><th>${isQuali ? 'GAP' : 'TOTAL TIME'}</th><th>BEST LAP</th><th>STATUS</th></tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </section>

        <footer class="race-results-actions">
          ${isQuali && this.options.onStartRaceFromQuali
            ? `<button type="button" class="race-results-btn secondary" id="race-results-continue">RETURN TO MENU</button>
               <button type="button" class="race-results-btn primary" id="race-results-start-race">START RACE ON GRID</button>`
            : `${this.options.onRestart && !isMultiplayer
                ? '<button type="button" class="race-results-btn secondary" id="race-results-restart">RACE AGAIN</button>'
                : ''}
               <button type="button" class="race-results-btn primary" id="race-results-continue">
                 ${isMultiplayer ? 'RETURN TO PADDOCK' : 'CONTINUE'}
               </button>`}
        </footer>
      </div>
    `;

    this.modalEl.querySelector('#race-results-start-race')?.addEventListener('click', () => {
      this.options.onStartRaceFromQuali?.();
    });
    this.modalEl.querySelector('#race-results-restart')?.addEventListener('click', () => {
      this.options.onRestart?.();
    });
    this.modalEl.querySelector('#race-results-continue')?.addEventListener('click', () => {
      this.options.onContinue();
    });
    this.modalEl.onkeydown = (event) => {
      event.stopPropagation();
    };
    this.modalEl.onkeyup = (event) => {
      event.stopPropagation();
    };
  }
}
