import { RaceTimingSnapshot } from '../../common/protocol';
import { formatRaceTimeMs } from '../gameplay/race-timing';

export interface RaceResultsModalOptions {
  onRestart?: () => void;
  onContinue: () => void;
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
    const isMultiplayer = this.options.isMultiplayer?.() ?? false;
    const podiumOrder = [snapshot.standings[1], snapshot.standings[0], snapshot.standings[2]];
    const podium = podiumOrder.map((entry) => {
      if (!entry) {
        return `<div class="race-podium-card podium-empty"><span>--</span></div>`;
      }
      const place = entry.finishPosition ?? 0;
      const podiumClass = place === 1 ? 'podium-first' : place === 2 ? 'podium-second' : 'podium-third';
      const total = entry.status === 'dnf' ? 'DNF' : formatRaceTimeMs(entry.totalRaceTimeMs);
      return `
        <div class="race-podium-card ${podiumClass}">
          <span class="race-podium-place">P${place}</span>
          <span class="race-podium-number">#${escapeHtml(entry.carNumber)}</span>
          <strong>${escapeHtml(entry.driverTag)}</strong>
          <span class="race-podium-time">${total}</span>
          <span class="race-podium-best">BEST ${formatRaceTimeMs(entry.bestLapTimeMs)}</span>
        </div>
      `;
    }).join('');

    const fastest = snapshot.standings.find((entry) => entry.peerId === snapshot.overallFastestLapPeerId);
    const rows = snapshot.standings.map((entry) => {
      const isLocal = entry.peerId === localPeerId;
      const total = entry.status === 'dnf' ? 'DNF' : formatRaceTimeMs(entry.totalRaceTimeMs);
      const status = entry.status === 'finished' ? 'FINISHED' : entry.status === 'dnf' ? 'DNF' : 'RUNNING';
      return `
        <tr class="${isLocal ? 'race-result-local' : ''}">
          <td>P${entry.finishPosition ?? '--'}</td>
          <td><span class="race-result-car">#${escapeHtml(entry.carNumber)}</span> ${escapeHtml(entry.driverTag)}${isLocal ? ' <span class="race-result-you">YOU</span>' : ''}</td>
          <td class="race-result-time">${total}</td>
          <td>${formatRaceTimeMs(entry.bestLapTimeMs)}</td>
          <td><span class="race-result-status status-${entry.status}">${status}</span></td>
        </tr>
      `;
    }).join('');

    this.modalEl.innerHTML = `
      <div class="race-results-window" role="dialog" aria-modal="true" aria-label="Race results">
        <header class="race-results-header">
          <div>
            <span class="race-results-eyebrow">OFFICIAL CLASSIFICATION</span>
            <h2>${escapeHtml(trackName)}</h2>
          </div>
          <span class="race-results-laps">${snapshot.totalLaps} LAP${snapshot.totalLaps === 1 ? '' : 'S'}</span>
        </header>

        <section class="race-results-summary">
          <div class="race-results-summary-item">
            <span>OVERALL FASTEST LAP</span>
            <strong>${formatRaceTimeMs(snapshot.overallFastestLapMs)}</strong>
            <small>${fastest ? `#${escapeHtml(fastest.carNumber)} ${escapeHtml(fastest.driverTag)}` : 'No valid lap recorded'}</small>
          </div>
          <div class="race-results-summary-item">
            <span>CLASSIFIED DRIVERS</span>
            <strong>${snapshot.standings.filter((entry) => entry.status !== 'dnf').length} / ${snapshot.standings.length}</strong>
            <small>${isMultiplayer ? 'Multiplayer session' : 'Single-player session'}</small>
          </div>
        </section>

        <section class="race-podium" aria-label="Top three podium">
          ${podium}
        </section>

        <section class="race-results-table-wrap">
          <table class="race-results-table">
            <thead>
              <tr><th>POS</th><th>DRIVER</th><th>TOTAL TIME</th><th>BEST LAP</th><th>STATUS</th></tr>
            </thead>
            <tbody>${rows}</tbody>
          </table>
        </section>

        <footer class="race-results-actions">
          ${this.options.onRestart && !isMultiplayer
            ? '<button type="button" class="race-results-btn secondary" id="race-results-restart">RACE AGAIN</button>'
            : ''}
          <button type="button" class="race-results-btn primary" id="race-results-continue">
            ${isMultiplayer ? 'RETURN TO PADDOCK' : 'CONTINUE'}
          </button>
        </footer>
      </div>
    `;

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
