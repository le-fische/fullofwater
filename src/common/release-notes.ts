export const RELEASE_NOTES_STORAGE_KEY = 'fullofwater_last_seen_version';
export const CURRENT_APP_VERSION = '0.9.5';

export type ReleaseNoteTag = 'NEW' | 'IMPROVED' | 'FIXED';

export interface ReleaseNoteSection {
  tag: ReleaseNoteTag;
  items: string[];
}

export interface ReleaseNoteEntry {
  version: string;
  date: string;
  title: string;
  summary: string;
  sections: ReleaseNoteSection[];
}

export type StorageLike = Pick<Storage, 'getItem' | 'setItem'> | null;

export const RELEASE_HISTORY: readonly ReleaseNoteEntry[] = [
  {
    version: CURRENT_APP_VERSION,
    date: '2026-12-29',
    title: 'Full Multiclass Roster, Live Spa Qualifying & ACC Menu Hub',
    summary:
      '36-car multiclass roster with Hypercar, LMP2, GT3, and 2026 F1; live Spa qualifying and rolling starts; redesigned ACC-style frosted bento hub with 3D showroom showcase mode; and garage, audio, and HUD fixes.',
    sections: [
      {
        tag: 'NEW',
        items: [
          'Redesigned ACC-style frosted bento hub with isometric CAD tile art, 36-car 3D showroom background carousel, and icon-only showcase/screensaver mode.',
          'Expanded multiclass car roster (Hypercar, LMP2, GT3, GT4, and 2026 F1) with cockpit views, authentic liveries, and WEC/IMSA-calibrated LMP2 performance.',
          'Live Spa-Francorchamps qualifying (pit releases, out-laps, timed laps, and optional simulated skip), rolling starts, and shared multiplayer AI grids.',
          'Track-by-track Leaderboards with neon surveyed circuit outlines, inline SVG country flags, and Cinturato Full Wet blue tyre site icons.',
        ],
      },
      {
        tag: 'IMPROVED',
        items: [
          'Frameless, transparent in-game HUD and cleaner icon-first Track, Car, and Session selectors.',
          'Spa frame pacing and AI racecraft: lower collision/rendering CPU cost through Pouhon and Bruxelles, realistic Eau Rouge/Raidillon pacing, and multi-line overtaking.',
          'Cleaner engine audio synthesis and realistic temperature-dependent downshift exhaust pops and flames.',
        ],
      },
      {
        tag: 'FIXED',
        items: [
          'Garage spawning perpendicular to the pit lane with direct Car Setup access, rear-wall Chase camera clamp, and no false off-track relocations.',
          'Car engine audio now mutes immediately when ESC, Settings, Car Setup, or Results menus are open.',
          'Active physical car collisions during pit lane, qualifying, and rolling starts, plus Live Timing status overlap.',
        ],
      },
    ],
  },
  {
    version: '0.9.4',
    date: '2026-12-24',
    title: 'Spa 1:1, New LiDAR Tracks & Multiplayer Reliability',
    summary:
      'Complete 1:1 Spa-Francorchamps rebuild, two new LiDAR circuits, the 2026 Red Bull RB22, and major fixes for World Records and multiplayer stability.',
    sections: [
      {
        tag: 'NEW',
        items: [
          'Spa-Francorchamps 1:1 50 cm LiDAR rebuild (Phases 1–5): Ardennes horizon & 3-species LOD forest, dual F1 & Endurance pit complexes, grandstands, kerbs, and barriers.',
          'Monza and Red Bull Ring 1:1 LiDAR circuits added to the track roster (currently at Phase 3).',
          'Red Bull RB22 (2026 F1): Active Aero Straight Mode, ERS deployment/harvesting, tyre compound viewmodels, and custom livery color wheel studio.',
        ],
      },
      {
        tag: 'IMPROVED',
        items: [
          'WebRTC multiplayer routes peer control over DataChannels first, adds 3 s ICE disconnect recovery, a DataChannel liveness watchdog, and grid-sync disconnect protection.',
          'Leaderboards track personal bests per vehicle class with live World Record announcements and a manual Refresh button.',
          'Permanent Upstash Redis storage support and lower server cache write usage for more reliable online sessions.',
        ],
      },
      {
        tag: 'FIXED',
        items: [
          'Friends’ multiplayer World Records no longer disappear across cold serverless instances or when setting laps in multiple car classes.',
          'Track recovery resets ([R], rollover, off-track) now preserve tyre wear, fuel load, brake disc temperatures, and F1 ERS charge.',
        ],
      },
    ],
  },
  {
    version: '0.9.0',
    date: '2026-12-10',
    title: 'Race HUD, Pit Stops & Modular Trackside Systems',
    summary:
      'Introduced race session flow with garages, pit limiter rules, tyre wear telemetry, proximity radar, and modular pit-lane architecture.',
    sections: [
      {
        tag: 'NEW',
        items: [
          'In-race pit stop menu, speed limiter enforcement, and individual garage bay spawning for qualifying.',
          'Live proximity radar, tyre wear/temp telemetry, and modular pit buildings and barriers.',
        ],
      },
      {
        tag: 'IMPROVED',
        items: [
          'Staggered multiplayer grid pre-placement and synchronized 5-red-light race starts.',
        ],
      },
    ],
  },
];

function resolveDefaultStorage(): StorageLike {
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      return window.localStorage;
    }
  } catch {
    return null;
  }
  return null;
}

export function getLatestReleaseNote(): ReleaseNoteEntry {
  return RELEASE_HISTORY[0];
}

export function getLastSeenVersion(storage?: StorageLike): string | null {
  const store = storage === undefined ? resolveDefaultStorage() : storage;
  if (!store) return null;
  try {
    return store.getItem(RELEASE_NOTES_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function shouldShowReleaseNotes(
  storage?: StorageLike,
  currentVersion: string = CURRENT_APP_VERSION
): boolean {
  const seen = getLastSeenVersion(storage);
  return seen !== currentVersion;
}

export function markReleaseNotesSeen(
  storage?: StorageLike,
  currentVersion: string = CURRENT_APP_VERSION
): void {
  const store = storage === undefined ? resolveDefaultStorage() : storage;
  if (!store) return;
  try {
    store.setItem(RELEASE_NOTES_STORAGE_KEY, currentVersion);
  } catch {
    // Ignore storage quota or private-mode restrictions.
  }
}
