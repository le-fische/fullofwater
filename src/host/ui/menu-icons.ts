import trackHologramPreviews from '../../common/track-hologram-previews.json';

type TrackPreviewMap = Record<string, { total: number; points: number[][] }>;
const PREVIEWS = trackHologramPreviews as unknown as TrackPreviewMap;

const svgCache = new Map<string, string>();

/**
 * Renders a crisp neon yellow-green (#d2ff00) top-down circuit silhouette SVG
 * directly from surveyed centerline preview coordinates. Zero external requests.
 */
export function renderNeonTrackSvg(
  trackId: string,
  opts?: { muted?: boolean; compact?: boolean; className?: string }
): string {
  const muted = Boolean(opts?.muted);
  const compact = Boolean(opts?.compact);
  const className = opts?.className ?? 'neon-track-svg';
  const cacheKey = `${trackId}:${muted ? 1 : 0}:${compact ? 1 : 0}:${className}`;
  const cached = svgCache.get(cacheKey);
  if (cached) return cached;

  const data = PREVIEWS[trackId];
  let html: string;

  if (!data || !Array.isArray(data.points) || data.points.length < 4) {
    const stroke = muted ? '#64748b' : '#d2ff00';
    html = `<svg class="${className}" viewBox="0 0 240 150" aria-hidden="true">
      <path d="M40 75 H200" fill="none" stroke="${stroke}" stroke-width="${compact ? 6 : 4}" stroke-linecap="round"${muted ? ' stroke-dasharray="10 8"' : ''}/>
      <circle cx="46" cy="75" r="${compact ? 8 : 5.5}" fill="${muted ? '#64748b' : '#ef4444'}" stroke="#ffffff" stroke-width="2"/>
    </svg>`;
  } else {
    const pts = data.points;
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < pts.length; i++) {
      const x = pts[i][0];
      const z = pts[i][2];
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (z < minZ) minZ = z;
      if (z > maxZ) maxZ = z;
    }
    const vw = 240;
    const vh = 150;
    const pad = compact ? 16 : 20;
    const spanX = Math.max(1, maxX - minX);
    const spanZ = Math.max(1, maxZ - minZ);
    const scale = Math.min((vw - pad * 2) / spanX, (vh - pad * 2) / spanZ);
    const ox = (vw - spanX * scale) * 0.5;
    const oy = (vh - spanZ * scale) * 0.5;

    const coords: string[] = [];
    for (let i = 0; i < pts.length; i++) {
      const px = ox + (pts[i][0] - minX) * scale;
      const py = oy + (pts[i][2] - minZ) * scale;
      coords.push(`${px.toFixed(1)},${py.toFixed(1)}`);
    }
    const sfX = ox + (pts[0][0] - minX) * scale;
    const sfY = oy + (pts[0][2] - minZ) * scale;
    const polyPts = coords.join(' ');
    const stroke = muted ? '#64748b' : '#d2ff00';
    const coreW = compact ? 6.0 : 3.8;
    const glow = muted
      ? ''
      : `<polyline points="${polyPts}" fill="none" stroke="#d2ff00" stroke-opacity="0.18" stroke-width="${compact ? 18 : 13}" stroke-linecap="round" stroke-linejoin="round"/>
         <polyline points="${polyPts}" fill="none" stroke="#d2ff00" stroke-opacity="0.34" stroke-width="${compact ? 11 : 7.5}" stroke-linecap="round" stroke-linejoin="round"/>`;

    html = `<svg class="${className}" viewBox="0 0 ${vw} ${vh}" aria-hidden="true">
      ${glow}
      <polyline points="${polyPts}" fill="none" stroke="${stroke}" stroke-width="${coreW}" stroke-linecap="round" stroke-linejoin="round"/>
      <circle cx="${sfX.toFixed(1)}" cy="${sfY.toFixed(1)}" r="${compact ? 6.5 : 4.8}" fill="${muted ? '#94a3b8' : '#ef4444'}" stroke="#0b0f17" stroke-width="2"/>
    </svg>`;
  }

  svgCache.set(cacheKey, html);
  return html;
}

/**
 * Clean inline SVG country flags (zero emoji) sized 20×14 for track cards,
 * headers, driver badges, and leaderboard rows.
 */
export function renderCountryFlagSvg(countryCode: string, className = 'ui-flag-svg'): string {
  const code = (countryCode || '').toUpperCase().trim();
  const wrap = (inner: string, label: string) =>
    `<svg class="${className}" viewBox="0 0 20 14" width="20" height="14" role="img" aria-label="${label}">${inner}</svg>`;

  switch (code) {
    case 'BE':
      return wrap('<rect width="6.7" height="14" fill="#18181b"/><rect x="6.7" width="6.6" height="14" fill="#facc15"/><rect x="13.3" width="6.7" height="14" fill="#dc2626"/>', 'Belgium');
    case 'DE':
      return wrap('<rect width="20" height="4.7" fill="#18181b"/><rect y="4.7" width="20" height="4.6" fill="#dc2626"/><rect y="9.3" width="20" height="4.7" fill="#facc15"/>', 'Germany');
    case 'IT':
      return wrap('<rect width="6.7" height="14" fill="#16a34a"/><rect x="6.7" width="6.6" height="14" fill="#f8fafc"/><rect x="13.3" width="6.7" height="14" fill="#dc2626"/>', 'Italy');
    case 'FR':
      return wrap('<rect width="6.7" height="14" fill="#1d4ed8"/><rect x="6.7" width="6.6" height="14" fill="#f8fafc"/><rect x="13.3" width="6.7" height="14" fill="#dc2626"/>', 'France');
    case 'AT':
      return wrap('<rect width="20" height="4.7" fill="#dc2626"/><rect y="4.7" width="20" height="4.6" fill="#f8fafc"/><rect y="9.3" width="20" height="4.7" fill="#dc2626"/>', 'Austria');
    case 'NL':
      return wrap('<rect width="20" height="4.7" fill="#dc2626"/><rect y="4.7" width="20" height="4.6" fill="#f8fafc"/><rect y="9.3" width="20" height="4.7" fill="#1d4ed8"/>', 'Netherlands');
    case 'ES':
      return wrap('<rect width="20" height="3.6" fill="#dc2626"/><rect y="3.6" width="20" height="6.8" fill="#facc15"/><rect y="10.4" width="20" height="3.6" fill="#dc2626"/>', 'Spain');
    case 'MC':
      return wrap('<rect width="20" height="7" fill="#dc2626"/><rect y="7" width="20" height="7" fill="#f8fafc"/>', 'Monaco');
    case 'PL':
      return wrap('<rect width="20" height="7" fill="#f8fafc"/><rect y="7" width="20" height="7" fill="#dc2626"/>', 'Poland');
    case 'IE':
      return wrap('<rect width="6.7" height="14" fill="#16a34a"/><rect x="6.7" width="6.6" height="14" fill="#f8fafc"/><rect x="13.3" width="6.7" height="14" fill="#f97316"/>', 'Ireland');
    case 'CH':
      return wrap('<rect width="20" height="14" fill="#dc2626"/><rect x="8.3" y="2.8" width="3.4" height="8.4" fill="#f8fafc"/><rect x="5.8" y="5.3" width="8.4" height="3.4" fill="#f8fafc"/>', 'Switzerland');
    case 'JP':
      return wrap('<rect width="20" height="14" fill="#f8fafc"/><circle cx="10" cy="7" r="4" fill="#dc2626"/>', 'Japan');
    case 'BR':
      return wrap('<rect width="20" height="14" fill="#16a34a"/><polygon points="10,2 17.5,7 10,12 2.5,7" fill="#facc15"/><circle cx="10" cy="7" r="2.7" fill="#1d4ed8"/>', 'Brazil');
    case 'GB':
      return wrap('<rect width="20" height="14" fill="#1e3a8a"/><path d="M0 0 L20 14 M20 0 L0 14" stroke="#f8fafc" stroke-width="2.6"/><path d="M0 0 L20 14 M20 0 L0 14" stroke="#dc2626" stroke-width="1.2"/><path d="M10 0 V14 M0 7 H20" stroke="#f8fafc" stroke-width="3.6"/><path d="M10 0 V14 M0 7 H20" stroke="#dc2626" stroke-width="2"/>', 'United Kingdom');
    case 'US':
      return wrap('<rect width="20" height="14" fill="#f8fafc"/><path d="M0 1h20M0 3.4h20M0 5.8h20M0 8.2h20M0 10.6h20M0 13h20" stroke="#dc2626" stroke-width="1.3"/><rect width="9" height="7.5" fill="#1e3a8a"/><circle cx="2.5" cy="2.2" r="0.6" fill="#f8fafc"/><circle cx="5.2" cy="2.2" r="0.6" fill="#f8fafc"/><circle cx="3.8" cy="4.2" r="0.6" fill="#f8fafc"/><circle cx="6.5" cy="4.2" r="0.6" fill="#f8fafc"/><circle cx="2.5" cy="5.8" r="0.6" fill="#f8fafc"/><circle cx="5.2" cy="5.8" r="0.6" fill="#f8fafc"/>', 'United States');
    case 'CA':
      return wrap('<rect width="5" height="14" fill="#dc2626"/><rect x="5" width="10" height="14" fill="#f8fafc"/><rect x="15" width="5" height="14" fill="#dc2626"/><polygon points="10,3 11.4,6.5 13.5,6 11.5,8.6 12,10.8 10,9.5 8,10.8 8.5,8.6 6.5,6 8.6,6.5" fill="#dc2626"/>', 'Canada');
    case 'AU':
      return wrap('<rect width="20" height="14" fill="#1e3a8a"/><path d="M0 0 L9 6 M9 0 L0 6" stroke="#f8fafc" stroke-width="1.6"/><path d="M4.5 0 V6 M0 3 H9" stroke="#f8fafc" stroke-width="2"/><path d="M4.5 0 V6 M0 3 H9" stroke="#dc2626" stroke-width="1"/><circle cx="14.8" cy="4" r="1" fill="#f8fafc"/><circle cx="16.5" cy="7" r="0.9" fill="#f8fafc"/><circle cx="14.5" cy="10.2" r="1.1" fill="#f8fafc"/><circle cx="5.2" cy="10" r="1.2" fill="#f8fafc"/>', 'Australia');
    case 'NZ':
      return wrap('<rect width="20" height="14" fill="#1e3a8a"/><path d="M0 0 L9 6 M9 0 L0 6" stroke="#f8fafc" stroke-width="1.5"/><path d="M4.5 0 V6 M0 3 H9" stroke="#dc2626" stroke-width="1.2"/><circle cx="15" cy="3.8" r="0.9" fill="#dc2626" stroke="#f8fafc" stroke-width="0.4"/><circle cx="17" cy="6.6" r="0.8" fill="#dc2626" stroke="#f8fafc" stroke-width="0.4"/><circle cx="14.6" cy="10" r="1" fill="#dc2626" stroke="#f8fafc" stroke-width="0.4"/>', 'New Zealand');
    case 'AE':
      return wrap('<rect x="5" width="15" height="4.7" fill="#16a34a"/><rect x="5" y="4.7" width="15" height="4.6" fill="#f8fafc"/><rect x="5" y="9.3" width="15" height="4.7" fill="#18181b"/><rect width="5.5" height="14" fill="#dc2626"/>', 'United Arab Emirates');
    case 'BH':
      return wrap('<rect width="20" height="14" fill="#dc2626"/><polygon points="0,0 5.5,0 8.5,1.4 5.5,2.8 8.5,4.2 5.5,5.6 8.5,7 5.5,8.4 8.5,9.8 5.5,11.2 8.5,12.6 5.5,14 0,14" fill="#f8fafc"/>', 'Bahrain');
    case 'QA':
      return wrap('<rect width="20" height="14" fill="#7f1d1d"/><polygon points="0,0 5,0 8,1.2 5,2.4 8,3.6 5,4.8 8,6 5,7.2 8,8.4 5,9.6 8,10.8 5,12 8,13.2 5,14 0,14" fill="#f8fafc"/>', 'Qatar');
    case 'SE':
      return wrap('<rect width="20" height="14" fill="#0284c7"/><rect x="6" width="2.8" height="14" fill="#facc15"/><rect y="5.6" width="20" height="2.8" fill="#facc15"/>', 'Sweden');
    case 'FI':
      return wrap('<rect width="20" height="14" fill="#f8fafc"/><rect x="6" width="2.8" height="14" fill="#1e3a8a"/><rect y="5.6" width="20" height="2.8" fill="#1e3a8a"/>', 'Finland');
    case 'NO':
      return wrap('<rect width="20" height="14" fill="#dc2626"/><rect x="5.4" width="4" height="14" fill="#f8fafc"/><rect y="5" width="20" height="4" fill="#f8fafc"/><rect x="6.4" width="2" height="14" fill="#1e3a8a"/><rect y="6" width="20" height="2" fill="#1e3a8a"/>', 'Norway');
    case 'DK':
      return wrap('<rect width="20" height="14" fill="#dc2626"/><rect x="6" width="2.5" height="14" fill="#f8fafc"/><rect y="5.8" width="20" height="2.4" fill="#f8fafc"/>', 'Denmark');
    case 'PT':
      return wrap('<rect width="7.5" height="14" fill="#16a34a"/><rect x="7.5" width="12.5" height="14" fill="#dc2626"/><circle cx="7.5" cy="7" r="2.6" fill="#facc15" stroke="#991b1b" stroke-width="0.6"/>', 'Portugal');
    case 'MX':
      return wrap('<rect width="6.7" height="14" fill="#16a34a"/><rect x="6.7" width="6.6" height="14" fill="#f8fafc"/><rect x="13.3" width="6.7" height="14" fill="#dc2626"/><circle cx="10" cy="7" r="1.5" fill="#78350f"/>', 'Mexico');
    case 'KR':
      return wrap('<rect width="20" height="14" fill="#f8fafc"/><circle cx="10" cy="7" r="3.4" fill="#dc2626"/><path d="M6.6 7a3.4 3.4 0 0 0 6.8 0z" fill="#1d4ed8"/>', 'South Korea');
    case 'SG':
      return wrap('<rect width="20" height="7" fill="#dc2626"/><rect y="7" width="20" height="7" fill="#f8fafc"/><circle cx="5.2" cy="3.5" r="2.1" fill="#f8fafc"/><circle cx="6.2" cy="3.5" r="1.8" fill="#dc2626"/>', 'Singapore');
    case 'CN':
      return wrap('<rect width="20" height="14" fill="#dc2626"/><polygon points="4.2,2.2 4.8,4 6.7,4 5.2,5.1 5.8,6.8 4.2,5.8 2.6,6.8 3.2,5.1 1.7,4 3.6,4" fill="#facc15"/>', 'China');
    case 'CZ':
      return wrap('<rect width="20" height="7" fill="#f8fafc"/><rect y="7" width="20" height="7" fill="#dc2626"/><polygon points="0,0 9.5,7 0,14" fill="#1d4ed8"/>', 'Czechia');
    case 'ZA':
      return wrap('<rect width="20" height="7" fill="#dc2626"/><rect y="7" width="20" height="7" fill="#1d4ed8"/><path d="M0 0 L10 7 L0 14 M10 7 H20" fill="none" stroke="#f8fafc" stroke-width="3"/><path d="M0 0 L10 7 L0 14 M10 7 H20" fill="none" stroke="#16a34a" stroke-width="2"/><polygon points="0,2 6.5,7 0,12" fill="#18181b" stroke="#facc15" stroke-width="1"/>', 'South Africa');
    default:
      return wrap('<rect width="20" height="14" fill="#1e293b"/><circle cx="10" cy="7" r="4.5" fill="none" stroke="#94a3b8" stroke-width="1.1"/><ellipse cx="10" cy="7" rx="2.1" ry="4.5" fill="none" stroke="#94a3b8" stroke-width="0.9"/><line x1="5.5" y1="7" x2="14.5" y2="7" stroke="#94a3b8" stroke-width="0.9"/>', 'Global');
  }
}

export type DockIconKind =
  | 'driver'
  | 'leaderboard'
  | 'customize'
  | 'shop'
  | 'settings'
  | 'garage'
  | 'championship'
  | 'career'
  | 'singleplayer'
  | 'multiplayer'
  | 'lock';

export function renderDockIconSvg(kind: DockIconKind, size = 28): string {
  const s = `width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"`;
  switch (kind) {
    case 'driver':
      return `<svg ${s}><rect x="5" y="3" width="14" height="18" rx="2"/><path d="M10 3v2h4V3"/><circle cx="12" cy="11" r="3"/><path d="M8.2 17.5a4 4 0 0 1 7.6 0"/></svg>`;
    case 'leaderboard':
      return `<svg ${s}><path d="M6 20V11h4v9"/><path d="M10 20V5h4v15"/><path d="M14 20v-7h4v7"/><line x1="3" y1="20" x2="21" y2="20"/></svg>`;
    case 'customize':
      return `<svg ${s}><path d="m12 3 2.1 4.3L19 8l-3.5 3.4.8 4.8L12 14l-4.3 2.2.8-4.8L5 8l4.9-.7L12 3Z"/></svg>`;
    case 'shop':
      return `<svg ${s}><path d="M3 9h18l-2-5H5L3 9Z"/><path d="M5 9v11h14V9"/><path d="M9 20v-6h6v6"/></svg>`;
    case 'settings':
      return `<svg ${s}><line x1="6" y1="4" x2="6" y2="20"/><circle cx="6" cy="9" r="2" fill="#0d1119"/><line x1="12" y1="4" x2="12" y2="20"/><circle cx="12" cy="15" r="2" fill="#0d1119"/><line x1="18" y1="4" x2="18" y2="20"/><circle cx="18" cy="7" r="2" fill="#0d1119"/></svg>`;
    case 'garage':
      return `<svg ${s}><line x1="2.5" y1="6" x2="2.5" y2="20"/><line x1="21.5" y1="6" x2="21.5" y2="20"/><line x1="4.5" y1="16.8" x2="19.5" y2="16.8"/><line x1="8.5" y1="16.8" x2="8.5" y2="20"/><line x1="15.5" y1="16.8" x2="15.5" y2="20"/><path d="M5.2 8.2h2.4M6.3 8.2v2.4"/><path d="M5.5 13.4h13v-1.1c0-.5-.4-.9-.9-1l-2.3-.5-1.9-2c-.4-.4-1-.6-1.6-.6H9.4c-.6 0-1.1.3-1.5.8L6.7 10.7H5.5Z"/><circle cx="8.7" cy="13.8" r="1.45" fill="#0d1119"/><circle cx="15.5" cy="13.8" r="1.45" fill="#0d1119"/></svg>`;
    case 'championship':
      return `<svg ${s}><path d="M6 9H4a2 2 0 0 1 0-4h2"/><path d="M18 9h2a2 2 0 0 0 0-4h-2"/><path d="M18 2H6v7a6 6 0 0 0 12 0V2Z"/><path d="M12 15v5"/><path d="M8 20h8"/></svg>`;
    case 'career':
      return `<svg ${s}><path d="M4 13a8 8 0 0 1 16 0v3a2 2 0 0 1-2 2h-3l-2-3h-2l-2 3H6a2 2 0 0 1-2-2v-3Z"/><path d="M7 11h10"/></svg>`;
    case 'singleplayer':
      return `<svg ${s}><polygon points="6 4 20 12 6 20 6 4"/></svg>`;
    case 'multiplayer':
      return `<svg ${s}><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>`;
    case 'lock':
      return `<svg ${s}><rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/></svg>`;
  }
}

export function renderInputIconSvg(input: string, size = 14): string {
  const s = `width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"`;
  if (input === 'wheel') {
    return `<svg ${s}><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="2.2"/><line x1="3.5" y1="10" x2="9.9" y2="11.5"/><line x1="20.5" y1="10" x2="14.1" y2="11.5"/><line x1="12" y1="14.2" x2="12" y2="21"/></svg>`;
  }
  if (input === 'gyro') {
    return `<svg ${s}><rect x="6" y="2" width="12" height="20" rx="2"/><circle cx="12" cy="18" r="0.8"/></svg>`;
  }
  if (input === 'keyboard') {
    return `<svg ${s}><rect x="2" y="5" width="20" height="14" rx="2"/><line x1="6" y1="9" x2="8" y2="9"/><line x1="11" y1="9" x2="13" y2="9"/><line x1="16" y1="9" x2="18" y2="9"/><line x1="7" y1="14" x2="17" y2="14"/></svg>`;
  }
  return `<svg ${s}><circle cx="12" cy="12" r="9"/><line x1="3" y1="12" x2="21" y2="12"/></svg>`;
}

export function renderWeatherIconSvg(weatherId: string, size = 19): string {
  const s = `width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"`;
  switch (weatherId) {
    case 'clear':
      return `<svg ${s}><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>`;
    case 'overcast':
      return `<svg ${s}><path d="M17.5 19H7a4.5 4.5 0 0 1-.8-8.9A6 6 0 0 1 18 11.5a3.5 3.5 0 0 1-.5 7.5Z"/></svg>`;
    case 'light_rain':
      return `<svg ${s}><path d="M17 14H7a4 4 0 0 1-.7-7.9A5.5 5.5 0 0 1 17 7.5a3.2 3.2 0 0 1 0 6.5Z"/><line x1="9" y1="17" x2="8" y2="20"/><line x1="15" y1="17" x2="14" y2="20"/></svg>`;
    case 'heavy_rain':
      return `<svg ${s}><path d="M17 13H7a4 4 0 0 1-.7-7.9A5.5 5.5 0 0 1 17 6.5a3.2 3.2 0 0 1 0 6.5Z"/><line x1="8" y1="16" x2="6.5" y2="20"/><line x1="12.5" y1="16" x2="11" y2="21"/><line x1="17" y1="16" x2="15.5" y2="20"/></svg>`;
    case 'storm':
      return `<svg ${s}><path d="M17 13H7a4 4 0 0 1-.7-7.9A5.5 5.5 0 0 1 17 6.5a3.2 3.2 0 0 1 0 6.5Z"/><polyline points="13 13 10 18 13.5 18 11 22"/></svg>`;
    case 'fog':
      return `<svg ${s}><line x1="4" y1="8" x2="20" y2="8"/><line x1="6" y1="12" x2="18" y2="12"/><line x1="4" y1="16" x2="20" y2="16"/></svg>`;
    case 'snow':
      return `<svg ${s}><path d="M17 13H7a4 4 0 0 1-.7-7.9A5.5 5.5 0 0 1 17 6.5a3.2 3.2 0 0 1 0 6.5Z"/><circle cx="8" cy="17.5" r="0.8" fill="currentColor"/><circle cx="12" cy="19.5" r="0.8" fill="currentColor"/><circle cx="16" cy="17.5" r="0.8" fill="currentColor"/></svg>`;
    default:
      return `<svg ${s}><path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/><path d="M12 8v4l2.5 1.5"/></svg>`;
  }
}

export function renderTimeIconSvg(timeId: 'dawn' | 'day' | 'sunset' | 'night', size = 16): string {
  const s = `width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"`;
  switch (timeId) {
    case 'dawn':
      return `<svg ${s}><path d="M12 3v3"/><path d="M5.6 9.6l2.1 2.1"/><path d="M18.4 9.6l-2.1 2.1"/><path d="M7 16a5 5 0 0 1 10 0"/><line x1="3" y1="19" x2="21" y2="19"/></svg>`;
    case 'day':
      return `<svg ${s}><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/></svg>`;
    case 'sunset':
      return `<svg ${s}><path d="M7 14a5 5 0 0 1 10 0"/><line x1="3" y1="17" x2="21" y2="17"/><line x1="7" y1="20" x2="17" y2="20"/></svg>`;
    case 'night':
      return `<svg ${s}><path d="M20.5 14.5A8.5 8.5 0 1 1 9.5 3.5a7 7 0 0 0 11 11Z"/></svg>`;
  }
}

export function renderTyreRingSvg(color: string, isWet = false, size = 16): string {
  return `<svg class="tyre-ring-svg" width="${size}" height="${size}" viewBox="0 0 20 20" aria-hidden="true">
    <circle cx="10" cy="10" r="8" fill="#0f172a" stroke="${color}" stroke-width="2.6"${isWet ? ' stroke-dasharray="3.5 1.8"' : ''}/>
    <circle cx="10" cy="10" r="3.4" fill="none" stroke="rgba(226,232,240,0.4)" stroke-width="1"/>
  </svg>`;
}
