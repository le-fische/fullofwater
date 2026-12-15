export interface HsvColor {
  h: number; // 0..360
  s: number; // 0..1
  v: number; // 0..1
}

const QUICK_PALETTE_CHIPS: ReadonlyArray<{ hex: string; label: string }> = [
  { hex: '#13203d', label: 'Red Bull Navy' },
  { hex: '#dc2626', label: 'Racing Red' },
  { hex: '#f97316', label: 'Papaya Orange' },
  { hex: '#facc15', label: 'Solar Yellow' },
  { hex: '#84cc16', label: 'Grello Lime' },
  { hex: '#14b8a6', label: 'Petronas Teal' },
  { hex: '#38bdf8', label: 'Ice Blue' },
  { hex: '#f8fafc', label: 'Pearl White' },
  { hex: '#09090b', label: 'Carbon Black' },
];

export function normalizeHexColor(input: string, fallback = '#dc2626'): string {
  const cleaned = input.trim().replace(/^#?/, '#');
  if (/^#[0-9a-fA-F]{6}$/.test(cleaned)) {
    return cleaned.toLowerCase();
  }
  return fallback;
}

export function hexToHsv(hex: string): HsvColor {
  const clean = normalizeHexColor(hex, '#dc2626').slice(1);
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;

  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;

  let h = 0;
  if (d > 1e-6) {
    if (max === r) {
      h = 60 * (((g - b) / d) % 6);
    } else if (max === g) {
      h = 60 * ((b - r) / d + 2);
    } else {
      h = 60 * ((r - g) / d + 4);
    }
    if (h < 0) h += 360;
  }
  const s = max <= 1e-6 ? 0 : d / max;
  return { h, s, v: max };
}

export function hsvToHex(h: number, s: number, v: number): string {
  const hue = ((h % 360) + 360) % 360;
  const sat = Math.max(0, Math.min(1, s));
  const val = Math.max(0, Math.min(1, v));

  const c = val * sat;
  const x = c * (1 - Math.abs(((hue / 60) % 2) - 1));
  const m = val - c;

  let rp = 0;
  let gp = 0;
  let bp = 0;
  if (hue < 60) {
    rp = c;
    gp = x;
  } else if (hue < 120) {
    rp = x;
    gp = c;
  } else if (hue < 180) {
    gp = c;
    bp = x;
  } else if (hue < 240) {
    gp = x;
    bp = c;
  } else if (hue < 300) {
    rp = x;
    bp = c;
  } else {
    rp = c;
    bp = x;
  }

  const toHex = (n: number) =>
    Math.round(Math.max(0, Math.min(255, (n + m) * 255)))
      .toString(16)
      .padStart(2, '0');
  return `#${toHex(rp)}${toHex(gp)}${toHex(bp)}`;
}

/**
 * Interactive HSV Canvas Color Wheel + brightness slider + hex input widget.
 */
export class ColorWheelWidget {
  private root: HTMLElement;
  private canvas: HTMLCanvasElement;
  private reticleEl: HTMLElement;
  private valueSlider: HTMLInputElement;
  private hexInput: HTMLInputElement;
  private nativeInput: HTMLInputElement;
  private previewSwatch: HTMLElement;
  private onChange: (hex: string) => void;

  private hsv: HsvColor = { h: 215, s: 0.7, v: 0.65 };
  private draggingWheel = false;

  constructor(container: HTMLElement, initialHex: string, onChange: (hex: string) => void) {
    this.root = container;
    this.onChange = onChange;
    this.hsv = hexToHsv(initialHex);

    this.root.innerHTML = `
      <div class="color-wheel-layout">
        <div class="color-wheel-disc-wrap">
          <canvas class="color-wheel-canvas" width="136" height="136" aria-label="Color wheel picker"></canvas>
          <span class="color-wheel-reticle" aria-hidden="true"></span>
        </div>
        <div class="color-wheel-controls">
          <div class="color-wheel-meta-row">
            <span class="color-wheel-preview-chip"></span>
            <input type="text" class="color-wheel-hex-input" maxlength="7" aria-label="Hex color code" spellcheck="false" autocomplete="off" />
            <label class="color-wheel-native-btn" title="System color picker">
              <input type="color" class="color-wheel-native-input" aria-label="System color picker" />
              <span>DROP</span>
            </label>
          </div>
          <label class="color-wheel-slider-label">
            <span>BRIGHTNESS</span>
            <input type="range" class="color-wheel-value-slider" min="0" max="100" step="1" aria-label="Color brightness" />
          </label>
          <div class="color-wheel-quick-chips">
            ${QUICK_PALETTE_CHIPS.map(
              (c) => `<button type="button" class="color-quick-chip" data-chip-hex="${c.hex}" title="${c.label}" aria-label="${c.label}" style="background:${c.hex};"></button>`
            ).join('')}
          </div>
        </div>
      </div>
    `;

    this.canvas = this.root.querySelector('.color-wheel-canvas')!;
    this.reticleEl = this.root.querySelector('.color-wheel-reticle')!;
    this.valueSlider = this.root.querySelector('.color-wheel-value-slider')!;
    this.hexInput = this.root.querySelector('.color-wheel-hex-input')!;
    this.nativeInput = this.root.querySelector('.color-wheel-native-input')!;
    this.previewSwatch = this.root.querySelector('.color-wheel-preview-chip')!;

    this.drawWheelDisc();
    this.syncUiFromHsv();
    this.bindEvents();
  }

  public setColor(hex: string): void {
    this.hsv = hexToHsv(hex);
    this.drawWheelDisc();
    this.syncUiFromHsv();
  }

  public getHex(): string {
    return hsvToHex(this.hsv.h, this.hsv.s, this.hsv.v);
  }

  private drawWheelDisc(): void {
    const ctx = this.canvas.getContext('2d');
    if (!ctx) return;
    const w = this.canvas.width;
    const h = this.canvas.height;
    const cx = w * 0.5;
    const cy = h * 0.5;
    const radius = w * 0.48;

    const img = ctx.createImageData(w, h);
    const data = img.data;
    const v = Math.max(0.22, this.hsv.v);

    for (let y = 0; y < h; y++) {
      const dy = y - cy;
      for (let x = 0; x < w; x++) {
        const dx = x - cx;
        const dist = Math.hypot(dx, dy);
        const idx = (y * w + x) * 4;
        if (dist > radius + 1) {
          data[idx + 3] = 0;
          continue;
        }
        const sat = Math.min(1, dist / radius);
        let deg = (Math.atan2(dy, dx) * 180) / Math.PI;
        if (deg < 0) deg += 360;
        const hex = hsvToHex(deg, sat, v);
        data[idx] = parseInt(hex.slice(1, 3), 16);
        data[idx + 1] = parseInt(hex.slice(3, 5), 16);
        data[idx + 2] = parseInt(hex.slice(5, 7), 16);
        data[idx + 3] = dist > radius - 1 ? Math.round((radius + 1 - dist) * 128) : 255;
      }
    }
    ctx.putImageData(img, 0, 0);
  }

  private syncUiFromHsv(): void {
    const hex = this.getHex();
    const w = this.canvas.width;
    const cx = w * 0.5;
    const radius = w * 0.48;
    const rad = (this.hsv.h * Math.PI) / 180;
    const rx = cx + Math.cos(rad) * this.hsv.s * radius;
    const ry = cx + Math.sin(rad) * this.hsv.s * radius;

    this.reticleEl.style.left = `${(rx / w) * 100}%`;
    this.reticleEl.style.top = `${(ry / w) * 100}%`;
    this.reticleEl.style.background = hex;

    this.valueSlider.value = String(Math.round(this.hsv.v * 100));
    const brightColor = hsvToHex(this.hsv.h, this.hsv.s, 1);
    this.valueSlider.style.background = `linear-gradient(90deg, #050507 0%, ${brightColor} 100%)`;

    if (document.activeElement !== this.hexInput) {
      this.hexInput.value = hex.toUpperCase();
    }
    this.nativeInput.value = hex;
    this.previewSwatch.style.background = hex;
  }

  private pickWheelPoint(clientX: number, clientY: number): void {
    const rect = this.canvas.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const nx = (clientX - rect.left) / rect.width - 0.5;
    const ny = (clientY - rect.top) / rect.height - 0.5;
    const dist = Math.hypot(nx, ny);
    const maxNormR = 0.48;
    const sat = Math.min(1, dist / maxNormR);
    let hue = (Math.atan2(ny, nx) * 180) / Math.PI;
    if (hue < 0) hue += 360;

    this.hsv.h = hue;
    this.hsv.s = sat;
    if (this.hsv.v < 0.08) this.hsv.v = 0.75;
    this.syncUiFromHsv();
    this.onChange(this.getHex());
  }

  private bindEvents(): void {
    this.canvas.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      this.draggingWheel = true;
      this.canvas.setPointerCapture?.(e.pointerId);
      this.pickWheelPoint(e.clientX, e.clientY);
    });
    this.canvas.addEventListener('pointermove', (e) => {
      if (!this.draggingWheel) return;
      this.pickWheelPoint(e.clientX, e.clientY);
    });
    const endDrag = (e: PointerEvent) => {
      if (!this.draggingWheel) return;
      this.draggingWheel = false;
      try {
        this.canvas.releasePointerCapture?.(e.pointerId);
      } catch {
        // Ignore if not captured
      }
    };
    this.canvas.addEventListener('pointerup', endDrag);
    this.canvas.addEventListener('pointercancel', endDrag);

    this.valueSlider.addEventListener('input', () => {
      this.hsv.v = Math.max(0.03, Math.min(1, Number(this.valueSlider.value) / 100));
      this.drawWheelDisc();
      this.syncUiFromHsv();
      this.onChange(this.getHex());
    });

    this.hexInput.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.code === 'Escape') this.hexInput.blur();
    });
    this.hexInput.addEventListener('keyup', (e) => e.stopPropagation());
    this.hexInput.addEventListener('input', () => {
      const cleaned = this.hexInput.value.trim().replace(/^#?/, '#');
      if (/^#[0-9a-fA-F]{6}$/.test(cleaned)) {
        this.hsv = hexToHsv(cleaned);
        this.drawWheelDisc();
        this.syncUiFromHsv();
        this.onChange(cleaned.toLowerCase());
      }
    });

    this.nativeInput.addEventListener('input', () => {
      const val = normalizeHexColor(this.nativeInput.value, '#dc2626');
      this.hsv = hexToHsv(val);
      this.drawWheelDisc();
      this.syncUiFromHsv();
      this.onChange(val);
    });

    this.root.querySelectorAll<HTMLButtonElement>('.color-quick-chip').forEach((btn) => {
      btn.addEventListener('click', () => {
        const hex = btn.dataset.chipHex;
        if (!hex) return;
        this.setColor(hex);
        this.onChange(normalizeHexColor(hex));
      });
    });
  }
}
