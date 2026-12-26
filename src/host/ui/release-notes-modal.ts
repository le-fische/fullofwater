import {
  CURRENT_APP_VERSION,
  RELEASE_HISTORY,
  getLatestReleaseNote,
  markReleaseNotesSeen,
  shouldShowReleaseNotes,
  type ReleaseNoteEntry,
  type StorageLike,
} from '../../common/release-notes';

function escapeHtml(value: unknown): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#039;');
}

function renderSections(entry: ReleaseNoteEntry): string {
  return entry.sections
    .map((section) => {
      const tagClass = `rn-tag rn-tag-${section.tag.toLowerCase()}`;
      const itemsHtml = section.items
        .map((item) => `<li class="rn-item">${escapeHtml(item)}</li>`)
        .join('');
      return `
        <section class="rn-section">
          <div class="rn-section-header">
            <span class="${tagClass}">${escapeHtml(section.tag)}</span>
          </div>
          <ul class="rn-list">${itemsHtml}</ul>
        </section>
      `;
    })
    .join('');
}

export interface ReleaseNotesModalOptions {
  storage?: StorageLike;
  currentVersion?: string;
}

/**
 * Native <dialog> "What's New" modal displayed once per version.
 * Uses showModal(), closedby="any" (with Safari pointer fallback), and
 * records the seen version in localStorage when dismissed via any path.
 */
export class ReleaseNotesModal {
  private readonly container: HTMLElement;
  private readonly dialogEl: HTMLDialogElement;
  private readonly storage?: StorageLike;
  private readonly currentVersion: string;
  private readonly handleCloseBound: () => void;
  private readonly handleKeydownBound: (e: KeyboardEvent) => void;
  private readonly handleKeyupBound: (e: KeyboardEvent) => void;
  private pointerDownOutside = false;
  private readonly handlePointerDownBound?: (e: PointerEvent) => void;
  private readonly handlePointerUpBound?: (e: PointerEvent) => void;

  constructor(container: HTMLElement, options: ReleaseNotesModalOptions = {}) {
    this.container = container;
    this.storage = options.storage;
    this.currentVersion = options.currentVersion ?? CURRENT_APP_VERSION;

    this.dialogEl = document.createElement('dialog');
    this.dialogEl.className = 'release-notes-dialog';
    this.dialogEl.setAttribute('closedby', 'any');
    this.dialogEl.setAttribute('aria-labelledby', 'rn-dialog-title');

    this.render();
    this.container.appendChild(this.dialogEl);

    this.handleCloseBound = () => {
      markReleaseNotesSeen(this.storage, this.currentVersion);
      this.dialogEl.returnValue = '';
    };
    this.dialogEl.addEventListener('close', this.handleCloseBound);

    this.handleKeydownBound = (e: KeyboardEvent) => {
      e.stopPropagation();
    };
    this.handleKeyupBound = (e: KeyboardEvent) => {
      e.stopPropagation();
    };
    this.dialogEl.addEventListener('keydown', this.handleKeydownBound);
    this.dialogEl.addEventListener('keyup', this.handleKeyupBound);

    // Safari fallback for declarative closedby="any" light dismiss.
    if (typeof HTMLDialogElement !== 'undefined' && !('closedBy' in HTMLDialogElement.prototype)) {
      const isOutside = (e: PointerEvent): boolean => {
        const rect = this.dialogEl.getBoundingClientRect();
        return (
          e.clientX < rect.left ||
          e.clientX > rect.right ||
          e.clientY < rect.top ||
          e.clientY > rect.bottom
        );
      };
      this.handlePointerDownBound = (e: PointerEvent) => {
        this.pointerDownOutside = isOutside(e);
      };
      this.handlePointerUpBound = (e: PointerEvent) => {
        if (this.pointerDownOutside && isOutside(e) && this.isModalOpen()) {
          this.close();
        }
        this.pointerDownOutside = false;
      };
      this.dialogEl.addEventListener('pointerdown', this.handlePointerDownBound);
      this.dialogEl.addEventListener('pointerup', this.handlePointerUpBound);
    }
  }

  private render(): void {
    const latest = getLatestReleaseNote();
    const older = RELEASE_HISTORY.slice(1);
    const historyHtml =
      older.length > 0
        ? `
          <details class="rn-history">
            <summary class="rn-history-summary">Previous Updates (${older.length})</summary>
            <div class="rn-history-body">
              ${older
                .map(
                  (entry) => `
                    <article class="rn-history-entry">
                      <header class="rn-history-header">
                        <span class="rn-version-pill rn-version-pill-muted">v${escapeHtml(entry.version)}</span>
                        <span class="rn-date">${escapeHtml(entry.date)}</span>
                        <h2 class="rn-history-title">${escapeHtml(entry.title)}</h2>
                      </header>
                      <p class="rn-history-text">${escapeHtml(entry.summary)}</p>
                      ${renderSections(entry)}
                    </article>
                  `
                )
                .join('')}
            </div>
          </details>
        `
        : '';

    this.dialogEl.innerHTML = `
      <header class="rn-header">
        <div class="rn-header-meta">
          <div class="rn-eyebrow">
            <span class="rn-version-pill">v${escapeHtml(latest.version)}</span>
            <span class="rn-date">${escapeHtml(latest.date)}</span>
            <span class="rn-badge-label">UPDATE NOTES</span>
          </div>
          <h1 id="rn-dialog-title" class="rn-title">${escapeHtml(latest.title)}</h1>
        </div>
        <button type="button" class="rn-close-btn" id="rn-close-btn" aria-label="Close update notes">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
            <line x1="18" y1="6" x2="6" y2="18"></line>
            <line x1="6" y1="6" x2="18" y2="18"></line>
          </svg>
        </button>
      </header>
      <div class="rn-body">
        <p class="rn-summary">${escapeHtml(latest.summary)}</p>
        ${renderSections(latest)}
        ${historyHtml}
      </div>
      <footer class="rn-footer">
        <span class="rn-hint">Shown once per version update</span>
        <form method="dialog" class="rn-footer-form">
          <button type="submit" value="ack" class="rn-ack-btn" autofocus>CONTINUE TO SHOWROOM</button>
        </form>
      </footer>
    `;

    const closeBtn = this.dialogEl.querySelector('#rn-close-btn');
    closeBtn?.addEventListener('click', () => this.close());
  }

  public shouldAutoShow(): boolean {
    return shouldShowReleaseNotes(this.storage, this.currentVersion);
  }

  public open(): void {
    if (this.isModalOpen()) return;
    if (typeof this.dialogEl.showModal === 'function') {
      this.dialogEl.showModal();
    } else {
      this.dialogEl.setAttribute('open', '');
    }
  }

  public close(): void {
    if (!this.isModalOpen()) return;
    if (typeof this.dialogEl.close === 'function') {
      this.dialogEl.close();
    } else {
      this.dialogEl.removeAttribute('open');
      markReleaseNotesSeen(this.storage, this.currentVersion);
    }
  }

  public isModalOpen(): boolean {
    return Boolean(this.dialogEl.open || this.dialogEl.hasAttribute('open'));
  }

  public dispose(): void {
    this.dialogEl.removeEventListener('close', this.handleCloseBound);
    this.dialogEl.removeEventListener('keydown', this.handleKeydownBound);
    this.dialogEl.removeEventListener('keyup', this.handleKeyupBound);
    if (this.handlePointerDownBound) {
      this.dialogEl.removeEventListener('pointerdown', this.handlePointerDownBound);
    }
    if (this.handlePointerUpBound) {
      this.dialogEl.removeEventListener('pointerup', this.handlePointerUpBound);
    }
    this.dialogEl.remove();
  }
}
