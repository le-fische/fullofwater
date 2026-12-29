/**
 * Unit Tests: First-Visit Version Control & Release Notes
 */

import {
  CURRENT_APP_VERSION,
  RELEASE_HISTORY,
  RELEASE_NOTES_STORAGE_KEY,
  getLastSeenVersion,
  getLatestReleaseNote,
  markReleaseNotesSeen,
  shouldShowReleaseNotes,
  type StorageLike,
} from '../src/common/release-notes';

function assert(condition: boolean, msg: string): void {
  if (!condition) {
    console.error(`❌ FAIL: ${msg}`);
    process.exit(1);
  }
  console.log(`  ✅ ${msg}`);
}

function createMemoryStorage(): StorageLike {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => {
      map.set(key, value);
    },
  };
}

function runTests(): void {
  console.log('\n==========================================================');
  console.log('📰 RELEASE NOTES & VERSION NOTIFICATION TESTS');
  console.log('==========================================================\n');

  // 1. Release history integrity
  const latest = getLatestReleaseNote();
  assert(
    latest.version === CURRENT_APP_VERSION,
    `Latest release note matches CURRENT_APP_VERSION (${CURRENT_APP_VERSION})`
  );
  assert(RELEASE_HISTORY.length >= 1, 'Release history has at least one entry');
  assert(
    RELEASE_HISTORY.every((entry) => entry.sections.length > 0 && entry.sections.every((s) => s.items.length > 0)),
    'Every release note entry has non-empty sections and items'
  );

  // 2. First visit shows notification once
  const storage = createMemoryStorage();
  assert(getLastSeenVersion(storage) === null, 'Fresh storage has no seen version');
  assert(shouldShowReleaseNotes(storage) === true, 'First visit triggers version notification');

  // 3. Dismissed visit does NOT show again for same version
  markReleaseNotesSeen(storage);
  assert(
    storage?.getItem(RELEASE_NOTES_STORAGE_KEY) === CURRENT_APP_VERSION,
    `Stored seen version equals ${CURRENT_APP_VERSION}`
  );
  assert(shouldShowReleaseNotes(storage) === false, 'Repeat visit on same version suppresses notification');

  // 4. Bumped version triggers notification again once
  const [maj, min, pat] = CURRENT_APP_VERSION.split('.').map(Number);
  const nextVersion = `${maj}.${min}.${(Number.isFinite(pat) ? pat : 0) + 1}`;
  assert(shouldShowReleaseNotes(storage, nextVersion) === true, `New app version (${nextVersion}) triggers notification again`);
  markReleaseNotesSeen(storage, nextVersion);
  assert(shouldShowReleaseNotes(storage, nextVersion) === false, 'Repeat visit after new version suppresses notification');

  // 5. Private-mode / throwing storage degrades gracefully
  const throwingStorage: StorageLike = {
    getItem: () => {
      throw new Error('SecurityError');
    },
    setItem: () => {
      throw new Error('QuotaExceededError');
    },
  };
  assert(getLastSeenVersion(throwingStorage) === null, 'Throwing getItem returns null gracefully');
  assert(shouldShowReleaseNotes(throwingStorage) === true, 'Throwing storage evaluates shouldShow without crash');
  markReleaseNotesSeen(throwingStorage);
  console.log('  ✅ Throwing setItem handled cleanly without throwing');

  console.log('\n==========================================================');
  console.log('✅ ALL RELEASE NOTES TESTS PASSED');
  console.log('==========================================================\n');
}

runTests();
