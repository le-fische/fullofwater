// src/server/db/driver-database.ts
import fs from "fs";
import path from "path";
import crypto from "crypto";

// src/common/track-sectors.ts
var SECTOR_LAYOUT_VERSION = 2;
var NORDSCHLEIFE_LAYOUT = {
  totalLengthM: 20710,
  sectors: [
    { name: "Hatzenbach\u2013Hocheichen", startDistanceM: 0, endDistanceM: 2359.9 },
    { name: "Flugplatz\u2013Aremberg", startDistanceM: 2359.9, endDistanceM: 5105.7 },
    { name: "Fuchsr\xF6hre\u2013Adenauer Forst", startDistanceM: 5105.7, endDistanceM: 7693.3 },
    { name: "Breidscheid\u2013Exm\xFChle", startDistanceM: 7693.3, endDistanceM: 10088.1 },
    { name: "Kesselchen\u2013Klostertal", startDistanceM: 10088.1, endDistanceM: 12025.5 },
    { name: "Karussell\u2013Hohe Acht", startDistanceM: 12025.5, endDistanceM: 13352.2 },
    { name: "Eschbach\u2013Br\xFCnnchen", startDistanceM: 13352.2, endDistanceM: 14861 },
    { name: "Pflanzgarten\u2013Schwalbenschwanz", startDistanceM: 14861, endDistanceM: 18422.5 },
    { name: "D\xF6ttinger H\xF6he\u2013Tiergarten", startDistanceM: 18422.5, endDistanceM: 20710 }
  ]
};
var GESAMTKURS_24H_LAYOUT = {
  totalLengthM: 25200,
  sectors: [
    { name: "GP Sprint\u2013Nordanschluss", startDistanceM: 0, endDistanceM: 4213.2 },
    { name: "Hatzenbach\u2013Aremberg", startDistanceM: 4213.2, endDistanceM: 8021.7 },
    { name: "Fuchsr\xF6hre\u2013Breidscheid", startDistanceM: 8021.7, endDistanceM: 11846.9 },
    { name: "Exm\xFChle\u2013Kesselchen", startDistanceM: 11846.9, endDistanceM: 14241.5 },
    { name: "Klostertal\u2013Karussell", startDistanceM: 14241.5, endDistanceM: 16178.6 },
    { name: "Hohe Acht\u2013Eschbach", startDistanceM: 16178.6, endDistanceM: 17935.3 },
    { name: "Br\xFCnnchen\u2013Pflanzgarten", startDistanceM: 17935.3, endDistanceM: 19813.4 },
    { name: "Sprungh\xFCgel\u2013Galgenkopf", startDistanceM: 19813.4, endDistanceM: 22575 },
    { name: "D\xF6ttinger H\xF6he\u2013GP Rejoin", startDistanceM: 22575, endDistanceM: 25200 }
  ]
};
var GP_STRECKE_LAYOUT = {
  totalLengthM: 5105,
  sectors: [
    { name: "Mercedes-Arena\u2013Ford", startDistanceM: 0, endDistanceM: 2362.6 },
    { name: "Dunlop\u2013Michelin", startDistanceM: 2362.6, endDistanceM: 4527.6 },
    { name: "NGK-Schikane", startDistanceM: 4527.6, endDistanceM: 5105 }
  ]
};
var PROVING_GROUND_LAYOUT = {
  totalLengthM: 6e3,
  sectors: []
};
var TRACK_SECTOR_LAYOUTS = {
  ["nordschleife" /* NORDSCHLEIFE */]: NORDSCHLEIFE_LAYOUT,
  ["24h" /* NURBURGRING_24H */]: GESAMTKURS_24H_LAYOUT,
  ["gp_strecke" /* GP_STRECKE */]: GP_STRECKE_LAYOUT,
  ["proving_ground" /* PROVING_GROUND */]: PROVING_GROUND_LAYOUT
};
function normalizeTrackMode(trackMode) {
  switch (trackMode.toLowerCase()) {
    case "24h":
    case "nurburgring_24h":
      return "24h" /* NURBURGRING_24H */;
    case "gp":
    case "gp_strecke":
      return "gp_strecke" /* GP_STRECKE */;
    case "proving_ground":
      return "proving_ground" /* PROVING_GROUND */;
    case "nordschleife":
    default:
      return "nordschleife" /* NORDSCHLEIFE */;
  }
}
function getTrackSectorLayout(trackMode) {
  return TRACK_SECTOR_LAYOUTS[normalizeTrackMode(trackMode)];
}
function getTrackSectorCount(trackMode) {
  return getTrackSectorLayout(trackMode).sectors.length;
}

// src/common/auth/driver-types.ts
function isDeveloperTag(tag, email) {
  const cleanTag = (tag || "").trim().toLowerCase();
  const cleanEmail = (email || "").trim().toLowerCase();
  if (cleanEmail === "hzguo117@gmail.com") return true;
  if (cleanTag === "le") {
    if (!cleanEmail || cleanEmail === "hzguo117@gmail.com" || cleanEmail.includes("antigravity") || cleanEmail.includes("motorsport.dev")) {
      return true;
    }
  }
  return cleanTag === "dev" || cleanTag === "admin";
}
var CIRCUIT_HOMOLOGATION = {
  nordschleife: {
    circuitId: "nordschleife",
    name: "N\xFCrburgring Nordschleife",
    minPlausibleLapTimeMs: 33e4,
    // 5:30.000 (below real 919 Evo 5:19; 911 RSR is ~6:40)
    maxPlausibleAverageSpeedKmh: 275,
    sectorCount: getTrackSectorCount("nordschleife" /* NORDSCHLEIFE */)
  },
  "24h": {
    circuitId: "24h",
    name: "N\xFCrburgring 24h Gesamtkurs",
    minPlausibleLapTimeMs: 44e4,
    // 7:20.000 (911 GT3/GTE is ~8:05)
    maxPlausibleAverageSpeedKmh: 260,
    sectorCount: getTrackSectorCount("24h" /* NURBURGRING_24H */)
  },
  gp_strecke: {
    circuitId: "gp_strecke",
    name: "N\xFCrburgring GP-Strecke",
    minPlausibleLapTimeMs: 85e3,
    // 1:25.000 (F1 is 1:28, GT3 is ~1:53)
    maxPlausibleAverageSpeedKmh: 250,
    sectorCount: getTrackSectorCount("gp_strecke" /* GP_STRECKE */)
  },
  proving_ground: {
    circuitId: "proving_ground",
    name: "High-Speed Proving Ground",
    minPlausibleLapTimeMs: 5e4,
    // 0:50.000
    maxPlausibleAverageSpeedKmh: 350,
    sectorCount: getTrackSectorCount("proving_ground" /* PROVING_GROUND */)
  }
};

// src/common/auth/moderation.ts
var DEVELOPER_EMAIL = "hzguo117@gmail.com";
var DEVELOPER_TAG = "le";
var DEFAULT_AUTHORIZED_SHORT_TAGS = /* @__PURE__ */ new Set([
  "le"
]);
var BANNED_PATTERNS = [
  // Racist slurs and hate speech
  /n+[i1!l|]+g+[e3a4r]+/i,
  /n+[i1!l|]+g+[a4]+/i,
  /k+[i1!l|]+k+[e3]+/i,
  /c+h+[i1!l|]+n+k+/i,
  /s+p+[i1!l|]+c*k+/i,
  /w+[e3]+t+b+[a4]+c*k+/i,
  /g+[o0]+[o0]+k+/i,
  /c+[o0]+[o0]+n+/i,
  /j+[a4]+p+s?$/i,
  /z+[i1!l|]+p+p+e+r+h+e+a+d+/i,
  /k+l+[a4]+n+s+m+[a4]+n+/i,
  /\bkkk\b/i,
  /\b1488\b/i,
  /h+[i1!l|]+t+l+[e3]+r+/i,
  /n+[a4]+z+[i1!l|]+/i,
  /s+w+[a4]+s+t+[i1!l|]+k+[a4]+/i,
  /w+h+[i1!l|]+t+e+p+[o0]+w+[e3]+r+/i,
  /h+[e3]+[i1!l|]+l+h+[i1!l|]+t+l+[e3]+r+/i,
  // Homophobic & transphobic slurs
  /f+[a4]+g+[o0]+t+/i,
  /f+[a4]+g+s?$/i,
  /\bf+a+g+\b/i,
  /d+y+k+[e3]+/i,
  /t+r+[a4]+n+n+y+/i,
  /s+[o0]+d+[o0]+m+[i1!l|]+t+[e3]+/i,
  // Sexually explicit and severe obscenities
  /c+u+n+t+/i,
  /p+u+s+s+y+/i,
  /b+[i1!l|]+t+c+h+/i,
  /w+h+[o0]+r+[e3]+/i,
  /s+l+u+t+/i,
  /b+l+[o0]+w+j+[o0]+b+/i,
  /d+[i1!l|]+l+d+[o0]+/i,
  /p+[e3]+n+[i1!l|]+s+/i,
  /v+[a4]+g+[i1!l|]+n+[a4]+/i,
  /\bc+o+c+k+s?$/i,
  /c+[o0]+c+k+s+u+c+k+/i,
  /m+[o0]+t+h+[e3]+r+f+u+c+k+/i,
  /f+u+c+k+/i
];
function normalizeLeetspeak(input) {
  return input.toLowerCase().replace(/@/g, "a").replace(/4/g, "a").replace(/8/g, "b").replace(/3/g, "e").replace(/6/g, "g").replace(/9/g, "g").replace(/[1!|]/g, "i").replace(/0/g, "o").replace(/5|\$/g, "s").replace(/[7+]/g, "t").replace(/v/g, "u").replace(/[^a-z0-9]/g, "");
}
function isProfaneOrBanned(text) {
  if (!text) return { isBanned: false };
  const rawClean = text.trim().toLowerCase();
  const normalized = normalizeLeetspeak(text);
  for (const pattern of BANNED_PATTERNS) {
    if (pattern.test(rawClean) || pattern.test(normalized)) {
      return {
        isBanned: true,
        reason: "Contains prohibited, offensive, racist, homophobic, or inappropriate language."
      };
    }
  }
  return { isBanned: false };
}
function isDeveloperAccount(tag, email) {
  const cleanTag = (tag || "").trim().toLowerCase();
  const cleanEmail = (email || "").trim().toLowerCase();
  if (cleanEmail === DEVELOPER_EMAIL.toLowerCase()) {
    return true;
  }
  if (cleanTag === DEVELOPER_TAG) {
    if (!cleanEmail || cleanEmail === DEVELOPER_EMAIL.toLowerCase() || cleanEmail.includes("antigravity") || cleanEmail.includes("motorsport.dev")) {
      return true;
    }
  }
  return false;
}
function isShortTagAuthorized(tag, email, customWhitelist) {
  const cleanTag = (tag || "").trim().toLowerCase();
  if (cleanTag === DEVELOPER_TAG) {
    return isDeveloperAccount(cleanTag, email);
  }
  if (DEFAULT_AUTHORIZED_SHORT_TAGS.has(cleanTag)) {
    return true;
  }
  if (customWhitelist && customWhitelist.has(cleanTag)) {
    return true;
  }
  return false;
}
function validateDriverTag(tag, email, customWhitelist) {
  const rawTag = (tag || "").trim();
  const cleanTag = rawTag.toUpperCase().replace(/[^A-Z0-9_-]/g, "");
  if (cleanTag.length < 2) {
    return { valid: false, message: "Driver tag must be at least 4 alphanumeric characters (minimum 4)." };
  }
  if (cleanTag.length > 16) {
    return { valid: false, message: "Driver tag cannot exceed 16 characters." };
  }
  const banCheck = isProfaneOrBanned(rawTag);
  if (banCheck.isBanned) {
    return { valid: false, message: banCheck.reason || "Driver tag contains inappropriate or offensive language." };
  }
  if (cleanTag.length < 4) {
    if (!isShortTagAuthorized(cleanTag, email, customWhitelist)) {
      return {
        valid: false,
        message: "Driver tag must be at least 4 characters long. 2-letter and 3-letter tags are reserved and require developer authorization."
      };
    }
  }
  return { valid: true };
}
function validateDisplayName(name) {
  const rawName = (name || "").trim();
  if (rawName.length < 2) {
    return { valid: false, message: "Display name must be at least 2 characters." };
  }
  if (rawName.length > 32) {
    return { valid: false, message: "Display name cannot exceed 32 characters." };
  }
  const banCheck = isProfaneOrBanned(rawName);
  if (banCheck.isBanned) {
    return { valid: false, message: banCheck.reason || "Display name contains inappropriate or offensive language." };
  }
  return { valid: true };
}

// src/server/db/driver-database.ts
function formatLapTime(ms) {
  if (ms <= 0 || !isFinite(ms)) return "--:--.---";
  const totalSeconds = ms / 1e3;
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = Math.floor(totalSeconds % 60);
  const millis = Math.floor(ms % 1e3);
  return `${minutes}:${seconds.toString().padStart(2, "0")}.${millis.toString().padStart(3, "0")}`;
}
var DriverDatabase = class {
  users = /* @__PURE__ */ new Map();
  // id -> user
  tagToUserId = /* @__PURE__ */ new Map();
  // lowercase tag -> id
  emailToUserId = /* @__PURE__ */ new Map();
  // lowercase email -> id
  passwords = /* @__PURE__ */ new Map();
  // userId -> password_hash
  sessions = /* @__PURE__ */ new Map();
  // sessionToken -> userId
  profiles = /* @__PURE__ */ new Map();
  // userId -> profile
  stats = /* @__PURE__ */ new Map();
  // userId -> stats
  personalRecords = /* @__PURE__ */ new Map();
  // userId -> records
  // Leaderboards: circuitId -> LeaderboardEntry[]
  leaderboards = /* @__PURE__ */ new Map();
  // World Record Ghost Trajectories: key `${circuitId}_${vehicleClass}_${weather}` -> GhostKeyframePayload[]
  wrGhosts = /* @__PURE__ */ new Map();
  // Pairing tokens: pairToken -> SessionPairingToken
  pairingTokens = /* @__PURE__ */ new Map();
  // Email verification OTP codes: email -> { code, expiresAt }
  emailVerificationCodes = /* @__PURE__ */ new Map();
  // Emergency Phase II-A: Serverless WebRTC signaling rooms
  signalRooms = /* @__PURE__ */ new Map();
  // Emergency Phase II-A: Serverless WebRTC Phone-to-Desktop pairing signaling
  pairSignals = /* @__PURE__ */ new Map();
  // Authorized short tags (2 or 3 letters) approved by developer
  authorizedShortTags = /* @__PURE__ */ new Set(["le"]);
  revokedTokens = /* @__PURE__ */ new Set();
  sessionSecret = process.env.SESSION_SECRET?.trim() || crypto.randomBytes(32).toString("hex");
  hashPassword(password) {
    const salt = crypto.randomBytes(16).toString("hex");
    const hash = crypto.scryptSync(password, salt, 64).toString("hex");
    return `scrypt$${salt}$${hash}`;
  }
  verifyPassword(password, stored) {
    if (stored.startsWith("scrypt$")) {
      const [, salt, expectedHex] = stored.split("$");
      if (!salt || !expectedHex) return false;
      const expected2 = Buffer.from(expectedHex, "hex");
      const actual2 = crypto.scryptSync(password, salt, expected2.length);
      return expected2.length === actual2.length && crypto.timingSafeEqual(expected2, actual2);
    }
    const expected = Buffer.from(stored);
    const actual = Buffer.from(password);
    return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
  }
  migratePasswordHashes() {
    let changed = false;
    for (const [userId, stored] of this.passwords.entries()) {
      if (!stored.startsWith("scrypt$")) {
        this.passwords.set(userId, this.hashPassword(stored));
        changed = true;
      }
    }
    if (changed) this.saveToDisk();
  }
  createSignedSessionToken(account) {
    const rand = Math.random().toString(36).substring(2, 10);
    const payload = Buffer.from(
      JSON.stringify({
        id: account.id,
        driverTag: account.driverTag,
        displayName: account.displayName,
        email: account.email,
        countryCode: account.countryCode,
        avatarColor: account.avatarColor,
        preferredUnits: account.preferredUnits,
        isGuest: account.isGuest,
        isDeveloper: Boolean(account.isDeveloper),
        createdAt: account.createdAt
      }),
      "utf-8"
    ).toString("base64url");
    const sig = crypto.createHmac("sha256", this.sessionSecret).update(payload).digest("base64url").slice(0, 22);
    return `tok_${account.id}_${rand}.${payload}.${sig}`;
  }
  verifyAndExtractTokenAccount(token) {
    const parts = token.split(".");
    if (parts.length !== 3) return null;
    const [, payload, sig] = parts;
    if (!payload || !sig) return null;
    const expectedSig = crypto.createHmac("sha256", this.sessionSecret).update(payload).digest("base64url").slice(0, 22);
    if (sig.length !== expectedSig.length) return null;
    try {
      const match = crypto.timingSafeEqual(Buffer.from(sig), Buffer.from(expectedSig));
      if (!match) return null;
      const parsed = JSON.parse(Buffer.from(payload, "base64url").toString("utf-8"));
      if (!parsed || !parsed.id || !parsed.driverTag) return null;
      return parsed;
    } catch {
      return null;
    }
  }
  persistPath = null;
  enablePersistence = false;
  constructor(options) {
    if (options && options.enablePersistence === true) {
      this.enablePersistence = true;
      if (options.persistPath) {
        this.persistPath = options.persistPath;
      } else {
        const rootDir = typeof process !== "undefined" && process.cwd ? process.cwd() : ".";
        this.persistPath = path.resolve(rootDir, "data/driver-database.json");
      }
      this.loadFromDisk();
    } else {
      this.enablePersistence = false;
    }
  }
  saveToDisk() {
    if (!this.enablePersistence || !this.persistPath) return;
    try {
      const data = {
        version: 2,
        users: Array.from(this.users.entries()),
        passwords: Array.from(this.passwords.entries()),
        sessions: Array.from(this.sessions.entries()),
        profiles: Array.from(this.profiles.entries()),
        stats: Array.from(this.stats.entries()),
        personalRecords: Array.from(this.personalRecords.entries()),
        leaderboards: Array.from(this.leaderboards.entries()),
        authorizedShortTags: Array.from(this.authorizedShortTags)
      };
      const dir = path.dirname(this.persistPath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      fs.writeFileSync(this.persistPath, JSON.stringify(data, null, 2), "utf-8");
    } catch (err) {
      if (this.persistPath !== "/tmp/fullofwater-driver-database.json") {
        try {
          this.persistPath = "/tmp/fullofwater-driver-database.json";
          const data = {
            version: 2,
            users: Array.from(this.users.entries()),
            passwords: Array.from(this.passwords.entries()),
            sessions: Array.from(this.sessions.entries()),
            profiles: Array.from(this.profiles.entries()),
            stats: Array.from(this.stats.entries()),
            personalRecords: Array.from(this.personalRecords.entries()),
            leaderboards: Array.from(this.leaderboards.entries()),
            authorizedShortTags: Array.from(this.authorizedShortTags)
          };
          fs.writeFileSync(this.persistPath, JSON.stringify(data, null, 2), "utf-8");
        } catch {
        }
      }
    }
  }
  loadFromDisk() {
    if (!this.enablePersistence || !this.persistPath) return;
    try {
      let targetPath = this.persistPath;
      if (!fs.existsSync(targetPath)) {
        const tmpPath = "/tmp/fullofwater-driver-database.json";
        if (fs.existsSync(tmpPath)) {
          targetPath = tmpPath;
        } else {
          return;
        }
      }
      const raw = fs.readFileSync(targetPath, "utf-8");
      if (!raw) return;
      const data = JSON.parse(raw);
      if (Array.isArray(data.users)) {
        this.users = new Map(data.users);
        this.tagToUserId.clear();
        this.emailToUserId.clear();
        for (const [id, user] of this.users.entries()) {
          if (user.driverTag) {
            this.tagToUserId.set(user.driverTag.trim().toLowerCase(), id);
          }
          if (user.email && !user.isGuest) {
            this.emailToUserId.set(user.email.trim().toLowerCase(), id);
          }
        }
      }
      if (Array.isArray(data.passwords)) {
        this.passwords = new Map(data.passwords);
      }
      if (Array.isArray(data.sessions)) {
        this.sessions = new Map(data.sessions);
      }
      if (Array.isArray(data.profiles)) {
        this.profiles = new Map(data.profiles);
      }
      if (Array.isArray(data.stats)) {
        this.stats = new Map(data.stats);
      }
      if (Array.isArray(data.personalRecords)) {
        this.personalRecords = new Map(data.personalRecords);
      }
      if (Array.isArray(data.leaderboards)) {
        this.leaderboards = new Map(data.leaderboards);
      }
      if (Array.isArray(data.authorizedShortTags)) {
        for (const tag of data.authorizedShortTags) {
          this.authorizedShortTags.add(tag.trim().toLowerCase());
        }
      }
      this.migratePasswordHashes();
      this.migrateSectorLayouts();
    } catch (err) {
      console.warn("[DriverDatabase] Error reading persisted state:", err);
    }
  }
  migrateSectorLayouts() {
    let changed = false;
    const migrate = (record) => {
      const circuitId = String(record.circuitId || "").toLowerCase();
      const expectedCount = CIRCUIT_HOMOLOGATION[circuitId]?.sectorCount ?? -1;
      const splits = record.sectorSplitsMs;
      const isValid = Array.isArray(splits) && splits.length === expectedCount && splits.every((value) => Number.isFinite(value) && value > 0);
      if (record.sectorLayoutVersion !== SECTOR_LAYOUT_VERSION || !isValid) {
        record.sectorSplitsMs = isValid ? [...splits] : [];
        record.sectorLayoutVersion = SECTOR_LAYOUT_VERSION;
        changed = true;
      }
    };
    for (const records of this.personalRecords.values()) {
      records.forEach(migrate);
    }
    for (const entries of this.leaderboards.values()) {
      entries.forEach(migrate);
    }
    if (changed) this.saveToDisk();
  }
  deleteSession(token) {
    const cleanToken = (token || "").trim();
    if (!cleanToken) return false;
    this.revokedTokens.add(cleanToken);
    const removed = this.sessions.delete(cleanToken);
    if (removed) {
      this.saveToDisk();
    }
    return removed;
  }
  /**
   * Grants authorization for a 2-character or 3-character driver tag.
   * Only callable by the developer (hzguo117@gmail.com).
   */
  grantShortTagAccess(tag, authorizedByEmail) {
    const callerEmail = (authorizedByEmail || "").trim().toLowerCase();
    if (callerEmail !== DEVELOPER_EMAIL.toLowerCase()) {
      return {
        success: false,
        message: `Unauthorized. Only developer (${DEVELOPER_EMAIL}) can grant 2-letter or 3-letter tags.`
      };
    }
    const cleanTag = (tag || "").trim().toLowerCase();
    if (cleanTag.length < 2 || cleanTag.length > 3) {
      return { success: false, message: "Tag must be 2 or 3 characters long to grant short tag access." };
    }
    this.authorizedShortTags.add(cleanTag);
    this.saveToDisk();
    return { success: true, message: `Short tag "${cleanTag.toUpperCase()}" granted authorization.` };
  }
  // ==========================================
  // EMAIL VERIFICATION CODES (PASSWORDLESS / 2FA)
  // ==========================================
  sendVerificationCode(email) {
    const cleanEmail = (email || "").trim().toLowerCase();
    if (!cleanEmail || !cleanEmail.includes("@")) {
      return { success: false, message: "Please provide a valid email address." };
    }
    if (process.env.NODE_ENV === "production") {
      return {
        success: false,
        message: "Email verification is not configured in production. Please use a password."
      };
    }
    const code = Math.floor(1e5 + Math.random() * 9e5).toString();
    const expiresAt = Date.now() + 10 * 60 * 1e3;
    this.emailVerificationCodes.set(cleanEmail, { code, expiresAt });
    return {
      success: true,
      code,
      message: `Development verification code for ${cleanEmail}: ${code}`
    };
  }
  verifyEmail(email, code) {
    const cleanEmail = (email || "").trim().toLowerCase();
    const cleanCode = (code || "").trim();
    if (!cleanCode) return false;
    const stored = this.emailVerificationCodes.get(cleanEmail);
    if (!stored) return false;
    if (Date.now() > stored.expiresAt) {
      this.emailVerificationCodes.delete(cleanEmail);
      return false;
    }
    const match = stored.code === cleanCode;
    if (match) {
      this.emailVerificationCodes.delete(cleanEmail);
    }
    return match;
  }
  // ==========================================
  // AUTHENTICATION & DRIVER ACCOUNTS
  // ==========================================
  register(payload, isGuest = false) {
    const cleanTag = payload.driverTag.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "");
    if (!isGuest || cleanTag.length < 4 || !cleanTag.startsWith("GUEST_")) {
      const tagValidation = validateDriverTag(payload.driverTag, payload.email, this.authorizedShortTags);
      if (!tagValidation.valid) {
        return { success: false, message: tagValidation.message || "Invalid driver tag." };
      }
    }
    if (payload.displayName) {
      const nameValidation = validateDisplayName(payload.displayName);
      if (!nameValidation.valid) {
        return { success: false, message: nameValidation.message || "Invalid display name." };
      }
    }
    const tagKey = cleanTag.toLowerCase();
    if (this.tagToUserId.has(tagKey)) {
      return { success: false, message: `Driver tag "${cleanTag}" is already registered.` };
    }
    const emailKey = (payload.email || "").trim().toLowerCase();
    if (!isGuest && emailKey && this.emailToUserId.has(emailKey)) {
      return { success: false, message: `Email "${payload.email}" is already in use.` };
    }
    const isDev = isDeveloperTag(cleanTag, payload.email);
    const isEmailVerified = isDev || (payload.verificationCode ? this.verifyEmail(payload.email, payload.verificationCode) : false);
    const userId = `usr_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    const now = Date.now();
    const countryCode = (payload.countryCode || "GLOBAL").toUpperCase();
    const account = {
      id: userId,
      driverTag: cleanTag,
      email: payload.email || `${cleanTag.toLowerCase()}@guest.local`,
      emailVerified: isEmailVerified,
      displayName: payload.displayName || cleanTag,
      countryCode,
      avatarColor: payload.avatarColor || (isDev ? "#f59e0b" : "#38bdf8"),
      preferredUnits: payload.preferredUnits || "km/h",
      isGuest,
      isDeveloper: isDev,
      createdAt: now
    };
    const profile = {
      userId,
      driverTag: cleanTag,
      displayName: account.displayName,
      countryCode: account.countryCode,
      avatarColor: account.avatarColor,
      preferredUnits: account.preferredUnits,
      isDeveloper: isDev,
      joinedDate: now
    };
    const initialStats = {
      userId,
      driverTag: cleanTag,
      totalDistanceKm: 0,
      totalLapsCompleted: 0,
      cleanLapsCompleted: 0,
      cleanLapRatio: 100,
      favoriteVehicle: "Porsche 911 RSR-19 (992)",
      favoriteLivery: "Rexy Green #80",
      totalFlightTimeSeconds: 0,
      maxTopSpeedKmh: 0,
      lastActive: now,
      vehiclesDriven: {},
      liveriesUsed: {}
    };
    this.users.set(userId, account);
    this.tagToUserId.set(tagKey, userId);
    if (!isGuest && emailKey) {
      this.emailToUserId.set(emailKey, userId);
    }
    if (payload.password) {
      this.passwords.set(userId, this.hashPassword(payload.password.trim()));
    }
    this.profiles.set(userId, profile);
    this.stats.set(userId, initialStats);
    this.personalRecords.set(userId, []);
    const sessionToken = this.createSignedSessionToken(account);
    this.sessions.set(sessionToken, userId);
    this.saveToDisk();
    return {
      success: true,
      account,
      profile,
      stats: initialStats,
      personalRecords: [],
      sessionToken
    };
  }
  login(payload) {
    const rawKey = (payload.driverTagOrEmail || "").trim();
    const key = rawKey.toLowerCase();
    let userId = this.tagToUserId.get(key) || this.emailToUserId.get(key);
    if (!userId) {
      for (const user of this.users.values()) {
        if (user.driverTag.trim().toLowerCase() === key || user.email && user.email.trim().toLowerCase() === key) {
          userId = user.id;
          break;
        }
      }
    }
    if (!userId) {
      return { success: false, message: "Driver tag or email not found." };
    }
    const account = this.users.get(userId);
    if (!account) {
      return { success: false, message: "Account not found." };
    }
    const storedPassword = this.passwords.get(userId);
    let authenticated = false;
    if (payload.verificationCode) {
      authenticated = this.verifyEmail(account.email, payload.verificationCode);
      if (authenticated) {
        account.emailVerified = true;
      }
    } else if (storedPassword && payload.password) {
      authenticated = this.verifyPassword(payload.password.trim(), storedPassword);
    }
    if (!authenticated) {
      return {
        success: false,
        message: storedPassword ? "Invalid password. (Or log in with a 6-digit email verification code)" : "Invalid or expired email verification code."
      };
    }
    const sessionToken = this.createSignedSessionToken(account);
    this.sessions.set(sessionToken, userId);
    this.saveToDisk();
    return {
      success: true,
      account,
      profile: this.profiles.get(userId),
      stats: this.stats.get(userId),
      personalRecords: this.personalRecords.get(userId) || [],
      sessionToken
    };
  }
  getAccountBySession(token) {
    if (!token || this.revokedTokens.has(token)) {
      return { success: false, message: "Invalid or expired session token." };
    }
    let userId = this.sessions.get(token);
    if (!userId) {
      const restored = this.verifyAndExtractTokenAccount(token);
      if (restored) {
        userId = restored.id;
        if (!this.users.has(userId)) {
          this.users.set(userId, restored);
          this.tagToUserId.set(restored.driverTag.trim().toLowerCase(), userId);
          if (!restored.isGuest && restored.email) {
            this.emailToUserId.set(restored.email.trim().toLowerCase(), userId);
          }
          this.profiles.set(userId, {
            userId,
            driverTag: restored.driverTag,
            displayName: restored.displayName,
            countryCode: restored.countryCode,
            avatarColor: restored.avatarColor,
            preferredUnits: restored.preferredUnits,
            isDeveloper: restored.isDeveloper,
            joinedDate: restored.createdAt
          });
          this.stats.set(userId, {
            userId,
            driverTag: restored.driverTag,
            totalDistanceKm: 0,
            totalLapsCompleted: 0,
            cleanLapsCompleted: 0,
            cleanLapRatio: 100,
            favoriteVehicle: "Porsche 911 RSR-19 (992)",
            favoriteLivery: "Rexy Green #80",
            totalFlightTimeSeconds: 0,
            maxTopSpeedKmh: 0,
            lastActive: Date.now(),
            vehiclesDriven: {},
            liveriesUsed: {}
          });
          this.personalRecords.set(userId, []);
        }
        this.sessions.set(token, userId);
      }
    }
    if (!userId) {
      return { success: false, message: "Invalid or expired session token." };
    }
    const account = this.users.get(userId);
    if (!account) {
      return { success: false, message: "User not found." };
    }
    return {
      success: true,
      account,
      profile: this.profiles.get(userId),
      stats: this.stats.get(userId),
      personalRecords: this.personalRecords.get(userId) || [],
      sessionToken: token
    };
  }
  claimGuestAccount(payload) {
    const guestKey = payload.guestTag.trim().toLowerCase();
    const guestUserId = this.tagToUserId.get(guestKey);
    const cleanNewTag = payload.newDriverTag.trim().toUpperCase().replace(/[^A-Z0-9_-]/g, "");
    const tagValidation = validateDriverTag(payload.newDriverTag, payload.email, this.authorizedShortTags);
    if (!tagValidation.valid) {
      return { success: false, message: tagValidation.message || "Invalid driver tag." };
    }
    if (payload.displayName) {
      const nameValidation = validateDisplayName(payload.displayName);
      if (!nameValidation.valid) {
        return { success: false, message: nameValidation.message || "Invalid display name." };
      }
    }
    const newTagKey = cleanNewTag.toLowerCase();
    if (newTagKey !== guestKey && this.tagToUserId.has(newTagKey)) {
      return { success: false, message: `Driver tag "${cleanNewTag}" is already taken.` };
    }
    const emailKey = payload.email.trim().toLowerCase();
    if (this.emailToUserId.has(emailKey)) {
      return { success: false, message: `Email "${payload.email}" is already registered.` };
    }
    let userId = guestUserId;
    let existingStats;
    let existingRecords = [];
    if (userId) {
      existingStats = this.stats.get(userId);
      existingRecords = this.personalRecords.get(userId) || [];
      this.tagToUserId.delete(guestKey);
    } else {
      userId = `usr_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`;
    }
    const isDev = isDeveloperTag(cleanNewTag, payload.email);
    const countryCode = (payload.countryCode || "GLOBAL").toUpperCase();
    const isEmailVerified = isDev || (payload.verificationCode ? this.verifyEmail(payload.email, payload.verificationCode) : false);
    const now = Date.now();
    const account = {
      id: userId,
      driverTag: cleanNewTag,
      email: payload.email,
      emailVerified: isEmailVerified,
      displayName: payload.displayName || cleanNewTag,
      countryCode,
      avatarColor: payload.avatarColor || (isDev ? "#f59e0b" : "#10b981"),
      preferredUnits: payload.preferredUnits || "km/h",
      isGuest: false,
      isDeveloper: isDev,
      createdAt: now
    };
    const profile = {
      userId,
      driverTag: cleanNewTag,
      displayName: account.displayName,
      countryCode: account.countryCode,
      avatarColor: account.avatarColor,
      preferredUnits: account.preferredUnits,
      isDeveloper: isDev,
      joinedDate: now
    };
    const stats = existingStats ? { ...existingStats, userId, driverTag: cleanNewTag, lastActive: now } : {
      userId,
      driverTag: cleanNewTag,
      totalDistanceKm: 0,
      totalLapsCompleted: 0,
      cleanLapsCompleted: 0,
      cleanLapRatio: 100,
      favoriteVehicle: "Porsche 911 RSR-19 (992)",
      favoriteLivery: "Rexy Green #80",
      totalFlightTimeSeconds: 0,
      maxTopSpeedKmh: 0,
      lastActive: now,
      vehiclesDriven: {},
      liveriesUsed: {}
    };
    this.users.set(userId, account);
    this.tagToUserId.set(newTagKey, userId);
    this.emailToUserId.set(emailKey, userId);
    if (payload.password) {
      this.passwords.set(userId, this.hashPassword(payload.password.trim()));
    }
    this.profiles.set(userId, profile);
    this.stats.set(userId, stats);
    this.personalRecords.set(userId, existingRecords);
    for (const [circuitId, entries] of this.leaderboards.entries()) {
      let modified = false;
      for (const entry of entries) {
        if (entry.id.startsWith(userId)) {
          entry.driverTag = cleanNewTag;
          entry.displayName = account.displayName;
          entry.countryCode = account.countryCode;
          entry.avatarColor = account.avatarColor;
          modified = true;
        }
      }
      if (modified) {
        this.leaderboards.set(circuitId, entries);
      }
    }
    const sessionToken = this.createSignedSessionToken(account);
    this.sessions.set(sessionToken, userId);
    this.saveToDisk();
    return {
      success: true,
      account,
      profile,
      stats,
      personalRecords: existingRecords,
      sessionToken
    };
  }
  // ==========================================
  // DRIVER ACTIVITY & TELEMETRY STATS
  // ==========================================
  updateDriverActivity(driverTag, deltaKm, lapCompleted, isCleanLap, vehicleId, liveryName, flightTimeDeltaSeconds, currentSpeedKmh) {
    const key = driverTag.trim().toLowerCase();
    const userId = this.tagToUserId.get(key);
    if (!userId) return null;
    const stats = this.stats.get(userId);
    if (!stats) return null;
    stats.totalDistanceKm = Math.round((stats.totalDistanceKm + deltaKm) * 100) / 100;
    stats.totalFlightTimeSeconds = Math.round((stats.totalFlightTimeSeconds + flightTimeDeltaSeconds) * 10) / 10;
    if (currentSpeedKmh > stats.maxTopSpeedKmh) {
      stats.maxTopSpeedKmh = Math.round(currentSpeedKmh * 10) / 10;
    }
    if (lapCompleted) {
      stats.totalLapsCompleted += 1;
      if (isCleanLap) {
        stats.cleanLapsCompleted += 1;
      }
      stats.cleanLapRatio = Math.round(stats.cleanLapsCompleted / stats.totalLapsCompleted * 100);
    }
    if (vehicleId) {
      stats.vehiclesDriven[vehicleId] = (stats.vehiclesDriven[vehicleId] || 0) + deltaKm;
      let topVehicle = stats.favoriteVehicle;
      let maxDist = 0;
      for (const [vId, d] of Object.entries(stats.vehiclesDriven)) {
        if (d > maxDist) {
          maxDist = d;
          topVehicle = vId;
        }
      }
      stats.favoriteVehicle = topVehicle;
    }
    if (liveryName) {
      stats.liveriesUsed[liveryName] = (stats.liveriesUsed[liveryName] || 0) + 1;
      let topLivery = stats.favoriteLivery;
      let maxCount = 0;
      for (const [lName, c] of Object.entries(stats.liveriesUsed)) {
        if (c > maxCount) {
          maxCount = c;
          topLivery = lName;
        }
      }
      stats.favoriteLivery = topLivery;
    }
    stats.lastActive = Date.now();
    this.stats.set(userId, stats);
    this.saveToDisk();
    return stats;
  }
  getDriverProfile(driverTag) {
    const key = driverTag.trim().toLowerCase();
    const userId = this.tagToUserId.get(key);
    if (!userId) return null;
    return {
      account: this.users.get(userId),
      profile: this.profiles.get(userId),
      stats: this.stats.get(userId),
      personalRecords: this.personalRecords.get(userId) || []
    };
  }
  // ==========================================
  // SERVERLESS ANTI-CHEAT & LAP SUBMISSION
  // ==========================================
  submitLap(submission) {
    const tagKey = submission.driverTag.trim().toLowerCase();
    let userId = this.tagToUserId.get(tagKey);
    if (!userId) {
      const reg = this.register({ driverTag: submission.driverTag, email: "" }, true);
      if (!reg.account) {
        return { accepted: false, reason: "Could not register guest driver.", newPersonalBest: false, newWorldRecord: false };
      }
      userId = reg.account.id;
    }
    const account = this.users.get(userId);
    const circuitId = (submission.circuitId || "nordschleife").toLowerCase();
    const bounds = CIRCUIT_HOMOLOGATION[circuitId];
    if (!bounds) {
      return {
        accepted: false,
        reason: "Anti-Cheat: Unknown circuit.",
        newPersonalBest: false,
        newWorldRecord: false
      };
    }
    if (!submission.isLapValid) {
      return {
        accepted: false,
        reason: "Anti-Cheat: Lap is marked invalid (wall collision, cut track, or recovery respawn).",
        newPersonalBest: false,
        newWorldRecord: false
      };
    }
    if (bounds.sectorCount === 0) {
      return {
        accepted: false,
        reason: "Anti-Cheat: This circuit does not support timed lap submissions.",
        newPersonalBest: false,
        newWorldRecord: false
      };
    }
    if (!submission.sectorSplitsMs || submission.sectorSplitsMs.length !== bounds.sectorCount || submission.sectorSplitsMs.some((sectorMs) => !Number.isFinite(sectorMs) || sectorMs <= 0)) {
      return {
        accepted: false,
        reason: `Anti-Cheat: Expected ${bounds.sectorCount} positive sector checkpoint splits for ${bounds.name}.`,
        newPersonalBest: false,
        newWorldRecord: false
      };
    }
    const sectorSum = submission.sectorSplitsMs.reduce((sum, s) => sum + s, 0);
    const sectorDelta = Math.abs(sectorSum - submission.totalLapTimeMs);
    if (sectorDelta > 50) {
      return {
        accepted: false,
        reason: `Anti-Cheat: Sector timing non-monotonic. Sum of sectors (${sectorSum.toFixed(1)}ms) does not equal total lap time (${submission.totalLapTimeMs.toFixed(1)}ms). Delta: ${sectorDelta.toFixed(1)}ms.`,
        newPersonalBest: false,
        newWorldRecord: false
      };
    }
    if (bounds) {
      if (submission.totalLapTimeMs < bounds.minPlausibleLapTimeMs) {
        return {
          accepted: false,
          reason: `Anti-Cheat: Lap time (${(submission.totalLapTimeMs / 1e3).toFixed(2)}s) exceeds physical minimum homologation threshold (${(bounds.minPlausibleLapTimeMs / 1e3).toFixed(2)}s) for ${bounds.name}.`,
          newPersonalBest: false,
          newWorldRecord: false
        };
      }
      let circuitLengthKm = 20.832;
      if (circuitId === "24h") circuitLengthKm = 25.378;
      else if (circuitId === "gp_strecke") circuitLengthKm = 5.148;
      else if (circuitId === "proving_ground") circuitLengthKm = 6;
      const lapHours = submission.totalLapTimeMs / (1e3 * 3600);
      const avgSpeedKmh = circuitLengthKm / lapHours;
      if (avgSpeedKmh > bounds.maxPlausibleAverageSpeedKmh) {
        return {
          accepted: false,
          reason: `Anti-Cheat: Average speed (${avgSpeedKmh.toFixed(1)} km/h) exceeds physical limit (${bounds.maxPlausibleAverageSpeedKmh} km/h).`,
          newPersonalBest: false,
          newWorldRecord: false
        };
      }
    }
    if (submission.topSpeedKmh > 350) {
      return {
        accepted: false,
        reason: `Anti-Cheat: Recorded top speed (${submission.topSpeedKmh.toFixed(1)} km/h) exceeds homologated speed envelope.`,
        newPersonalBest: false,
        newWorldRecord: false
      };
    }
    if (submission.ghostTrajectory && submission.ghostTrajectory.length > 0) {
      const frames = submission.ghostTrajectory;
      if (frames.length < 5) {
        return {
          accepted: false,
          reason: "Anti-Cheat: Ghost trajectory frame count insufficient for verification.",
          newPersonalBest: false,
          newWorldRecord: false
        };
      }
      for (let i = 1; i < frames.length; i++) {
        if (frames[i].timeMs < frames[i - 1].timeMs) {
          return {
            accepted: false,
            reason: "Anti-Cheat: Ghost trajectory contains backwards timestamp regression.",
            newPersonalBest: false,
            newWorldRecord: false
          };
        }
      }
    }
    let userRecords = this.personalRecords.get(userId) || [];
    const existingRecIdx = userRecords.findIndex(
      (r) => r.circuitId === circuitId && r.vehicleId === submission.vehicleId && r.weather === submission.weather
    );
    let newPersonalBest = false;
    if (existingRecIdx >= 0) {
      if (submission.totalLapTimeMs < userRecords[existingRecIdx].bestLapTimeMs) {
        userRecords[existingRecIdx].bestLapTimeMs = submission.totalLapTimeMs;
        userRecords[existingRecIdx].sectorSplitsMs = submission.sectorSplitsMs;
        userRecords[existingRecIdx].sectorLayoutVersion = SECTOR_LAYOUT_VERSION;
        userRecords[existingRecIdx].topSpeedKmh = Math.max(userRecords[existingRecIdx].topSpeedKmh, submission.topSpeedKmh);
        userRecords[existingRecIdx].achievedAt = Date.now();
        newPersonalBest = true;
      }
    } else {
      userRecords.push({
        circuitId,
        vehicleId: submission.vehicleId,
        weather: submission.weather,
        bestLapTimeMs: submission.totalLapTimeMs,
        sectorSplitsMs: submission.sectorSplitsMs,
        sectorLayoutVersion: SECTOR_LAYOUT_VERSION,
        topSpeedKmh: submission.topSpeedKmh,
        achievedAt: Date.now()
      });
      newPersonalBest = true;
    }
    this.personalRecords.set(userId, userRecords);
    let board = this.leaderboards.get(circuitId) || [];
    const entryId = `${userId}_${circuitId}`;
    const existingEntryIdx = board.findIndex(
      (e) => e.driverTag.toLowerCase() === account.driverTag.toLowerCase() || e.id === entryId || e.id.startsWith(`${userId}_${circuitId}`)
    );
    const vehicleName = submission.vehicleId.includes("rsr") ? "Porsche 911 RSR-19 (992)" : submission.vehicleId;
    const newEntry = {
      rank: 1,
      id: entryId,
      driverTag: account.driverTag,
      displayName: account.displayName,
      countryCode: account.countryCode,
      avatarColor: account.avatarColor,
      circuitId,
      vehicleId: submission.vehicleId,
      vehicleName,
      vehicleClass: submission.vehicleClass || "GTE",
      weather: submission.weather || "clear",
      inputCategory: submission.inputCategory || "keyboard",
      lapTimeMs: submission.totalLapTimeMs,
      lapTimeFormatted: formatLapTime(submission.totalLapTimeMs),
      deltaToLeaderMs: 0,
      sectorSplitsMs: submission.sectorSplitsMs,
      sectorLayoutVersion: SECTOR_LAYOUT_VERSION,
      topSpeedKmh: submission.topSpeedKmh,
      timestamp: Date.now(),
      hasGhostTrajectory: !!(submission.ghostTrajectory && submission.ghostTrajectory.length > 0)
    };
    if (existingEntryIdx >= 0) {
      if (submission.totalLapTimeMs < board[existingEntryIdx].lapTimeMs) {
        board[existingEntryIdx] = newEntry;
      }
    } else {
      board.push(newEntry);
    }
    board.sort((a, b) => a.lapTimeMs - b.lapTimeMs);
    const leaderTime = board[0].lapTimeMs;
    board.forEach((entry, idx) => {
      entry.rank = idx + 1;
      entry.deltaToLeaderMs = Math.round(entry.lapTimeMs - leaderTime);
    });
    this.leaderboards.set(circuitId, board);
    const updatedEntry = board.find((e) => e.id === entryId);
    const leaderboardRank = updatedEntry ? updatedEntry.rank : 1;
    const isWorldRecord = leaderboardRank === 1;
    if (isWorldRecord && submission.ghostTrajectory && submission.ghostTrajectory.length > 0) {
      const wrKey = `${circuitId}_${submission.vehicleClass || "GTE"}_${submission.weather || "clear"}`;
      this.wrGhosts.set(wrKey, submission.ghostTrajectory);
    }
    this.saveToDisk();
    return {
      accepted: true,
      newPersonalBest,
      newWorldRecord: isWorldRecord,
      leaderboardRank,
      deltaToLeaderMs: updatedEntry ? updatedEntry.deltaToLeaderMs : 0,
      entry: updatedEntry
    };
  }
  // ==========================================
  // MULTI-DIMENSIONAL LEADERBOARD QUERIES
  // ==========================================
  queryLeaderboard(filter) {
    const circuitId = (filter.circuitId || "nordschleife").toLowerCase();
    let board = this.leaderboards.get(circuitId) || [];
    if (filter.vehicleClass && filter.vehicleClass !== "all") {
      const targetClass = filter.vehicleClass.toLowerCase();
      board = board.filter((e) => e.vehicleClass.toLowerCase() === targetClass);
    }
    if (filter.weather && filter.weather !== "all") {
      const targetWeather = filter.weather.toLowerCase();
      board = board.filter((e) => e.weather.toLowerCase() === targetWeather);
    }
    if (filter.inputCategory && filter.inputCategory !== "all") {
      board = board.filter((e) => e.inputCategory === filter.inputCategory);
    }
    if (board.length > 0) {
      const filteredLeaderTime = board[0].lapTimeMs;
      board = board.map((entry, idx) => ({
        ...entry,
        rank: idx + 1,
        deltaToLeaderMs: Math.round(entry.lapTimeMs - filteredLeaderTime)
      }));
    }
    const total = board.length;
    const offset = filter.offset || 0;
    const limit = Math.min(filter.limit || 25, 25);
    const paged = board.slice(offset, offset + limit);
    return { total, entries: paged };
  }
  // ==========================================
  // WORLD RECORD GHOST RETRIEVAL
  // ==========================================
  getWorldRecordGhost(circuitId, vehicleClass = "GTE", weather = "clear") {
    const cid = circuitId.toLowerCase();
    const wrKey = `${cid}_${vehicleClass}_${weather}`;
    let frames = this.wrGhosts.get(wrKey);
    if (!frames || frames.length === 0) {
      for (const [key, f] of this.wrGhosts.entries()) {
        if (key.startsWith(cid) && f.length > 0) {
          frames = f;
          break;
        }
      }
    }
    if (!frames || frames.length === 0) {
      return null;
    }
    const board = this.leaderboards.get(cid) || [];
    const leader = board[0];
    return {
      hasGhost: true,
      circuitId: cid,
      vehicleClass,
      weather,
      lapTimeMs: leader ? leader.lapTimeMs : frames[frames.length - 1]?.timeMs || 0,
      driverTag: leader ? leader.driverTag : "",
      keyframes: frames
    };
  }
  // ==========================================
  // AUTOMATED PHONE CONTROLLER DEVICE PAIRING
  // ==========================================
  createPairingSession(driverTag, hostIp = "localhost") {
    const cleanTag = driverTag.trim().toUpperCase();
    let pairToken = "";
    for (let attempt = 0; attempt < 1e3; attempt++) {
      const candidate = Math.floor(1e5 + Math.random() * 9e5).toString();
      if (!this.pairingTokens.has(candidate)) {
        pairToken = candidate;
        break;
      }
    }
    if (!pairToken) {
      throw new Error("Unable to allocate a unique pairing token.");
    }
    const now = Date.now();
    const tokenObj = {
      pairToken,
      driverTag: cleanTag,
      hostIp,
      createdAt: now,
      expiresAt: now + 15 * 60 * 1e3,
      // 15 minutes validity
      paired: false
    };
    this.pairingTokens.set(pairToken, tokenObj);
    return tokenObj;
  }
  verifyPairingSession(pairToken, driverTag) {
    const tokenObj = this.pairingTokens.get(pairToken);
    if (!tokenObj) {
      return { success: false, message: "Invalid pairing token." };
    }
    if (Date.now() > tokenObj.expiresAt) {
      this.pairingTokens.delete(pairToken);
      return { success: false, message: "Pairing token has expired." };
    }
    if (driverTag && tokenObj.driverTag !== driverTag.trim().toUpperCase()) {
      return { success: false, message: "Driver tag does not match host pairing session." };
    }
    tokenObj.paired = true;
    this.pairingTokens.set(pairToken, tokenObj);
    return { success: true, tokenObj };
  }
  checkPairingStatus(pairToken) {
    const tokenObj = this.pairingTokens.get(pairToken);
    if (!tokenObj) return { paired: false };
    if (Date.now() > tokenObj.expiresAt) {
      this.pairingTokens.delete(pairToken);
      return { paired: false };
    }
    return {
      paired: tokenObj.paired,
      driverTag: tokenObj.driverTag,
      expiresAt: tokenObj.expiresAt
    };
  }
  // ==========================================
  // EMERGENCY PHASE II-A: SERVERLESS WEBRTC SIGNALING
  // ==========================================
  joinSignalRoom(roomCode, peerId, driverTag = "RSR_RACER", isHost = false) {
    const code = (roomCode || "4821").trim().toUpperCase();
    let room = this.signalRooms.get(code);
    const now = Date.now();
    if (!room) {
      room = {
        roomCode: code,
        circuit: "nordschleife",
        sessionStage: "lobby",
        lapCount: 3,
        maxDrivers: 10,
        collisionEnabled: false,
        isPublic: false,
        peers: /* @__PURE__ */ new Map(),
        peerInboxes: /* @__PURE__ */ new Map(),
        lastActivity: now
      };
      this.signalRooms.set(code, room);
    }
    room.lastActivity = now;
    if (room.sessionStage && room.sessionStage !== "lobby" && !room.peers.has(peerId)) {
      return {
        success: false,
        inProgress: true,
        message: `Session is currently in progress (${room.sessionStage.toUpperCase()}). Please wait for the host to restart or finish the race.`,
        roomCode: code,
        peerId,
        isHost: false,
        activePeers: Array.from(room.peers.keys()),
        circuit: room.circuit,
        sessionStage: room.sessionStage,
        lapCount: room.lapCount,
        collisionEnabled: room.collisionEnabled,
        maxDrivers: room.maxDrivers,
        isPublic: room.isPublic
      };
    }
    for (const [id, peer] of room.peers.entries()) {
      if (id !== peerId && now - peer.lastSeen > 3500) {
        room.peers.delete(id);
        room.peerInboxes.delete(id);
      }
    }
    const hostPeer = Array.from(room.peers.values()).find((p) => p.isHost);
    const existingPeer = room.peers.get(peerId);
    if (isHost && hostPeer && hostPeer.peerId !== peerId) {
      return {
        success: false,
        message: "That room code is already in use. Generate another room or join as a driver.",
        roomCode: code,
        peerId,
        isHost: false,
        activePeers: Array.from(room.peers.keys()),
        circuit: room.circuit,
        sessionStage: room.sessionStage,
        lapCount: room.lapCount,
        collisionEnabled: room.collisionEnabled,
        maxDrivers: room.maxDrivers,
        isPublic: room.isPublic
      };
    }
    if (!existingPeer && room.peers.size >= room.maxDrivers) {
      return {
        success: false,
        message: `This room is full (${room.maxDrivers} drivers).`,
        roomCode: code,
        peerId,
        isHost: false,
        activePeers: Array.from(room.peers.keys()),
        circuit: room.circuit,
        sessionStage: room.sessionStage,
        lapCount: room.lapCount,
        collisionEnabled: room.collisionEnabled,
        maxDrivers: room.maxDrivers,
        isPublic: room.isPublic
      };
    }
    const hostExists = Array.from(room.peers.values()).some((p) => p.isHost);
    const actualHost = existingPeer?.isHost || isHost || !hostExists;
    room.peers.set(peerId, {
      peerId,
      driverTag,
      isHost: actualHost,
      lastSeen: now
    });
    if (!room.peerInboxes.has(peerId)) {
      room.peerInboxes.set(peerId, []);
    }
    const existingPeers = [];
    for (const otherPeerId of room.peers.keys()) {
      if (otherPeerId !== peerId) {
        existingPeers.push(otherPeerId);
        const inbox = room.peerInboxes.get(otherPeerId);
        if (inbox) {
          inbox.push({
            id: `msg_${now}_${Math.random().toString(36).substring(2, 7)}`,
            roomCode: code,
            from: peerId,
            to: otherPeerId,
            type: "peer_joined",
            payload: { peerId, driverTag, isHost: actualHost },
            timestamp: now
          });
        }
      }
    }
    return {
      success: true,
      roomCode: code,
      peerId,
      isHost: actualHost,
      activePeers: existingPeers,
      circuit: room.circuit,
      sessionStage: room.sessionStage,
      lapCount: room.lapCount,
      collisionEnabled: room.collisionEnabled,
      maxDrivers: room.maxDrivers,
      isPublic: room.isPublic
    };
  }
  sendSignalMessage(roomCode, from, to, type, payload) {
    const code = (roomCode || "").trim().toUpperCase();
    let room = this.signalRooms.get(code);
    if (!room) {
      room = {
        roomCode: code,
        circuit: "nordschleife",
        sessionStage: "lobby",
        lapCount: 3,
        maxDrivers: 10,
        collisionEnabled: false,
        isPublic: false,
        peers: /* @__PURE__ */ new Map(),
        peerInboxes: /* @__PURE__ */ new Map(),
        lastActivity: Date.now()
      };
      this.signalRooms.set(code, room);
    }
    const now = Date.now();
    room.lastActivity = now;
    const sender = room.peers.get(from);
    const canControlSession = !!sender?.isHost;
    const config = payload?.config ?? payload;
    if (type === "lobby_config_update" && config && canControlSession) {
      if (config.circuit) room.circuit = config.circuit;
      if (typeof config.lapCount === "number") room.lapCount = config.lapCount;
      if (typeof config.collisionEnabled === "boolean") room.collisionEnabled = config.collisionEnabled;
      if (typeof config.isPublic === "boolean") room.isPublic = config.isPublic;
      if (typeof config.maxDrivers === "number") {
        room.maxDrivers = Math.max(room.peers.size, Math.max(2, Math.min(16, Math.floor(config.maxDrivers))));
      }
      if (config.sessionStage) room.sessionStage = config.sessionStage;
    } else if (type === "race_start_qualifying" && canControlSession) {
      room.sessionStage = "qualifying";
    } else if (type === "race_start_launch" && canControlSession) {
      room.sessionStage = "race";
    } else if (type === "lobby_stage_reset" && canControlSession) {
      room.sessionStage = "lobby";
    }
    const msg = {
      id: `msg_${now}_${Math.random().toString(36).substring(2, 8)}`,
      roomCode: code,
      from,
      to,
      type,
      payload,
      timestamp: now
    };
    let count = 0;
    if (to && to !== "all") {
      let inbox = room.peerInboxes.get(to);
      if (!inbox) {
        inbox = [];
        room.peerInboxes.set(to, inbox);
      }
      inbox.push(msg);
      count++;
    } else {
      for (const [peerId, inbox] of room.peerInboxes.entries()) {
        if (peerId !== from) {
          inbox.push(msg);
          count++;
        }
      }
    }
    return { success: true, deliveredTo: count };
  }
  ensureSignalHost(room) {
    const existingHost = Array.from(room.peers.values()).find((peer) => peer.isHost);
    if (existingHost) return existingHost.peerId;
    const nextHost = room.peers.values().next().value;
    if (!nextHost) return null;
    nextHost.isHost = true;
    const now = Date.now();
    for (const inbox of room.peerInboxes.values()) {
      inbox.push({
        id: `msg_${now}_${Math.random().toString(36).substring(2, 7)}`,
        roomCode: room.roomCode,
        from: nextHost.peerId,
        to: "",
        type: "host_changed",
        payload: { hostPeerId: nextHost.peerId },
        timestamp: now
      });
    }
    return nextHost.peerId;
  }
  leaveSignalRoom(roomCode, peerId) {
    const code = (roomCode || "").trim().toUpperCase();
    const room = this.signalRooms.get(code);
    if (!room) return { success: true, remainingPeers: 0 };
    room.peers.delete(peerId);
    room.peerInboxes.delete(peerId);
    const now = Date.now();
    room.lastActivity = now;
    for (const [otherId, inbox] of room.peerInboxes.entries()) {
      inbox.push({
        id: `msg_${now}_${Math.random().toString(36).substring(2, 7)}`,
        roomCode: code,
        from: peerId,
        to: otherId,
        type: "webrtc_peer_left",
        payload: { peerId },
        timestamp: now
      });
    }
    if (room.peers.size === 0) {
      this.signalRooms.delete(code);
      return { success: true, remainingPeers: 0 };
    }
    this.ensureSignalHost(room);
    return { success: true, remainingPeers: room.peers.size };
  }
  pollSignalMessages(roomCode, peerId) {
    const code = (roomCode || "").trim().toUpperCase();
    let room = this.signalRooms.get(code);
    if (!room) {
      room = {
        roomCode: code,
        circuit: "nordschleife",
        sessionStage: "lobby",
        lapCount: 3,
        maxDrivers: 10,
        collisionEnabled: false,
        isPublic: false,
        peers: /* @__PURE__ */ new Map(),
        peerInboxes: /* @__PURE__ */ new Map(),
        lastActivity: Date.now()
      };
      this.signalRooms.set(code, room);
    }
    const now = Date.now();
    room.lastActivity = now;
    let peer = room.peers.get(peerId);
    if (!peer) {
      return {
        success: false,
        messages: [],
        activePeers: Array.from(room.peers.keys())
      };
    }
    peer.lastSeen = now;
    for (const [pid, p] of room.peers.entries()) {
      if (pid !== peerId && now - p.lastSeen > 8e3) {
        room.peers.delete(pid);
        room.peerInboxes.delete(pid);
        for (const [otherId, otherInbox] of room.peerInboxes.entries()) {
          otherInbox.push({
            id: `msg_${now}_${Math.random().toString(36).substring(2, 7)}`,
            roomCode: code,
            from: pid,
            to: otherId,
            type: "webrtc_peer_left",
            payload: { peerId: pid },
            timestamp: now
          });
        }
      }
    }
    this.ensureSignalHost(room);
    let inbox = room.peerInboxes.get(peerId);
    if (!inbox) {
      inbox = [];
      room.peerInboxes.set(peerId, inbox);
    }
    const messages = [...inbox];
    inbox.length = 0;
    const activePeers = Array.from(room.peers.keys()).filter((id) => id !== peerId);
    return {
      success: true,
      messages,
      activePeers,
      circuit: room.circuit,
      sessionStage: room.sessionStage,
      lapCount: room.lapCount,
      collisionEnabled: room.collisionEnabled,
      maxDrivers: room.maxDrivers,
      isPublic: room.isPublic
    };
  }
  getSignalRoomInfo(roomCode) {
    const code = (roomCode || "").trim().toUpperCase();
    return this.signalRooms.get(code) || null;
  }
  listPublicSignalRooms() {
    const now = Date.now();
    return Array.from(this.signalRooms.values()).filter(
      (room) => room.isPublic && room.peers.size > 0 && now - room.lastActivity < 3e4 && (room.sessionStage === "lobby" || room.sessionStage === "paddock")
    ).map((room) => {
      const host = Array.from(room.peers.values()).find((peer) => peer.isHost);
      return {
        roomCode: room.roomCode,
        hostTag: host?.driverTag || "HOST",
        circuit: room.circuit,
        lapCount: room.lapCount,
        driverCount: room.peers.size,
        maxDrivers: room.maxDrivers
      };
    }).sort((a, b) => a.roomCode.localeCompare(b.roomCode));
  }
  // ==========================================
  // DIRECT PHONE-TO-DESKTOP WEBRTC PAIRING SIGNALING
  // ==========================================
  sendPairSignal(pairToken, from, type, payload) {
    const token = (pairToken || "").trim();
    if (!token) return { success: false, message: "Missing pairing token." };
    const now = Date.now();
    this.pruneStalePairSignals(now);
    let session = this.pairSignals.get(token);
    if (!session) {
      session = { hostInbox: [], controllerInbox: [], lastActivity: now };
      this.pairSignals.set(token, session);
    }
    session.lastActivity = now;
    const msg = { type, payload, timestamp: now };
    const inbox = from === "host" ? session.controllerInbox : session.hostInbox;
    inbox.push(msg);
    if (inbox.length > 64) {
      inbox.splice(0, inbox.length - 64);
    }
    return { success: true };
  }
  pollPairSignal(pairToken, role) {
    const token = (pairToken || "").trim();
    const now = Date.now();
    this.pruneStalePairSignals(now);
    const session = this.pairSignals.get(token);
    if (!session) return { success: true, messages: [] };
    session.lastActivity = now;
    const inbox = role === "host" ? session.hostInbox : session.controllerInbox;
    const messages = [...inbox];
    inbox.length = 0;
    return { success: true, messages };
  }
  pruneStalePairSignals(now) {
    const maxAgeMs = 10 * 60 * 1e3;
    for (const [key, session] of this.pairSignals.entries()) {
      if (now - session.lastActivity > maxAgeMs) {
        this.pairSignals.delete(key);
      }
    }
  }
};
var globalDriverDatabase = new DriverDatabase({ enablePersistence: true });

// src/server/pair-signal-store.ts
import { getCache } from "@vercel/functions";
var cachedNamespace = null;
function isRuntimeCacheEnabled() {
  return typeof process !== "undefined" && process.env?.VERCEL === "1";
}
function getPairCache() {
  if (!isRuntimeCacheEnabled()) return null;
  if (cachedNamespace) return cachedNamespace;
  try {
    cachedNamespace = getCache({ namespace: "fow-pair" });
    return cachedNamespace;
  } catch {
    return null;
  }
}
function iceKey(candidate) {
  if (!candidate) return "";
  if (typeof candidate.candidate === "string" && candidate.candidate.length > 0) {
    return candidate.candidate;
  }
  try {
    return JSON.stringify(candidate);
  } catch {
    return String(candidate);
  }
}
async function savePairingSession(tokenObj) {
  const cache = getPairCache();
  if (!cache) return;
  try {
    await cache.set(`sess:${tokenObj.pairToken}`, tokenObj, { ttl: 900 });
  } catch {
  }
}
async function markPairVerified(pairToken, driverTag, db) {
  const cleanToken = (pairToken || "").trim();
  const localRes = db.verifyPairingSession(cleanToken, driverTag);
  const cache = getPairCache();
  if (!cache) {
    return localRes;
  }
  let resolvedToken = localRes.tokenObj;
  if (!resolvedToken) {
    try {
      const cachedSess = await cache.get(`sess:${cleanToken}`);
      if (cachedSess) {
        if (Date.now() > cachedSess.expiresAt) {
          return { success: false, message: "Pairing token has expired." };
        }
        if (driverTag && cachedSess.driverTag !== driverTag.trim().toUpperCase()) {
          return { success: false, message: "Driver tag does not match host pairing session." };
        }
        cachedSess.paired = true;
        resolvedToken = cachedSess;
        await cache.set(`sess:${cleanToken}`, cachedSess, { ttl: 900 });
      }
    } catch {
    }
  }
  const resolvedTag = (driverTag || resolvedToken?.driverTag || "RACER").trim().toUpperCase();
  if (resolvedToken) {
    try {
      const verifySlot = {
        paired: true,
        driverTag: resolvedTag,
        verifiedAt: Date.now()
      };
      await cache.set(`verify:${cleanToken}`, verifySlot, { ttl: 300 });
    } catch {
    }
    return { success: true, tokenObj: resolvedToken };
  }
  return localRes;
}
async function checkPairVerified(pairToken, db) {
  const cleanToken = (pairToken || "").trim();
  const localStatus = db.checkPairingStatus(cleanToken);
  if (localStatus.paired) {
    return localStatus;
  }
  const cache = getPairCache();
  if (!cache) {
    return localStatus;
  }
  try {
    const verifySlot = await cache.get(`verify:${cleanToken}`);
    if (verifySlot && verifySlot.paired) {
      return {
        paired: true,
        driverTag: verifySlot.driverTag || localStatus.driverTag,
        expiresAt: localStatus.expiresAt
      };
    }
  } catch {
  }
  return localStatus;
}
async function pushPairSignal(pairToken, from, type, payload, db) {
  const cleanToken = (pairToken || "").trim();
  const pairing = await checkPairVerified(cleanToken, db);
  if (!pairing.paired) {
    return { success: false, message: "Pairing token has not been verified." };
  }
  const localRes = db.sendPairSignal(cleanToken, from, type, payload);
  if (!localRes.success) {
    return localRes;
  }
  const cache = getPairCache();
  if (!cache) {
    return localRes;
  }
  const now = Date.now();
  try {
    if (from === "controller") {
      const key = `ctrl:${cleanToken}`;
      const existing = await cache.get(key) || null;
      if (type === "offer" && payload) {
        const nextSdp = typeof payload.sdp === "string" ? payload.sdp : "";
        const sdpChanged = Boolean(existing && existing.offerSdp && existing.offerSdp !== nextSdp);
        const nextSlot = {
          offerSdp: nextSdp,
          offer: payload,
          ice: sdpChanged ? [] : existing?.ice || [],
          updatedAt: now
        };
        await cache.set(key, nextSlot, { ttl: 300 });
      } else if (type === "ice" && payload) {
        const nextSlot = existing || {
          offerSdp: "",
          offer: null,
          ice: [],
          updatedAt: now
        };
        const candidateKey = iceKey(payload);
        if (candidateKey && !nextSlot.ice.some((item) => iceKey(item) === candidateKey)) {
          nextSlot.ice.push(payload);
          if (nextSlot.ice.length > 40) {
            nextSlot.ice.splice(0, nextSlot.ice.length - 40);
          }
        }
        nextSlot.updatedAt = now;
        await cache.set(key, nextSlot, { ttl: 300 });
      }
    } else {
      const key = `host:${cleanToken}`;
      const existing = await cache.get(key) || null;
      if (type === "answer" && payload) {
        const nextSdp = typeof payload.sdp === "string" ? payload.sdp : "";
        const sdpChanged = Boolean(existing && existing.answerSdp && existing.answerSdp !== nextSdp);
        const nextSlot = {
          answerSdp: nextSdp,
          answer: payload,
          ice: sdpChanged ? [] : existing?.ice || [],
          updatedAt: now
        };
        await cache.set(key, nextSlot, { ttl: 300 });
      } else if (type === "ice" && payload) {
        const nextSlot = existing || {
          answerSdp: "",
          answer: null,
          ice: [],
          updatedAt: now
        };
        const candidateKey = iceKey(payload);
        if (candidateKey && !nextSlot.ice.some((item) => iceKey(item) === candidateKey)) {
          nextSlot.ice.push(payload);
          if (nextSlot.ice.length > 40) {
            nextSlot.ice.splice(0, nextSlot.ice.length - 40);
          }
        }
        nextSlot.updatedAt = now;
        await cache.set(key, nextSlot, { ttl: 300 });
      }
    }
  } catch {
  }
  return localRes;
}
async function readPairSignals(pairToken, role, db) {
  const cleanToken = (pairToken || "").trim();
  const pairing = await checkPairVerified(cleanToken, db);
  if (!pairing.paired) {
    return { success: false, messages: [] };
  }
  const localRes = db.pollPairSignal(cleanToken, role);
  const cache = getPairCache();
  if (!cache || !cleanToken) {
    return localRes;
  }
  const messages = [...localRes.messages];
  const seenIce = new Set(
    messages.filter((m) => m.type === "ice").map((m) => iceKey(m.payload))
  );
  try {
    if (role === "host") {
      const ctrlSlot = await cache.get(`ctrl:${cleanToken}`);
      if (ctrlSlot?.offer) {
        const hasOfferInLocal = messages.some(
          (m) => m.type === "offer" && m.payload?.sdp === ctrlSlot.offerSdp
        );
        if (!hasOfferInLocal) {
          messages.push({
            type: "offer",
            payload: ctrlSlot.offer,
            timestamp: ctrlSlot.updatedAt || Date.now()
          });
        }
      }
      if (Array.isArray(ctrlSlot?.ice)) {
        for (const cand of ctrlSlot.ice) {
          const k = iceKey(cand);
          if (k && !seenIce.has(k)) {
            seenIce.add(k);
            messages.push({
              type: "ice",
              payload: cand,
              timestamp: ctrlSlot.updatedAt || Date.now()
            });
          }
        }
      }
    } else {
      const hostSlot = await cache.get(`host:${cleanToken}`);
      if (hostSlot?.answer) {
        const hasAnswerInLocal = messages.some(
          (m) => m.type === "answer" && m.payload?.sdp === hostSlot.answerSdp
        );
        if (!hasAnswerInLocal) {
          messages.push({
            type: "answer",
            payload: hostSlot.answer,
            timestamp: hostSlot.updatedAt || Date.now()
          });
        }
      }
      if (Array.isArray(hostSlot?.ice)) {
        for (const cand of hostSlot.ice) {
          const k = iceKey(cand);
          if (k && !seenIce.has(k)) {
            seenIce.add(k);
            messages.push({
              type: "ice",
              payload: cand,
              timestamp: hostSlot.updatedAt || Date.now()
            });
          }
        }
      }
    }
  } catch {
  }
  return { success: true, messages };
}

// src/server/signal-room-store.ts
import { getCache as getCache2 } from "@vercel/functions";
var PEER_TTL_SEC = 20;
var ROOM_TTL_SEC = 45;
var MESSAGE_TTL_SEC = 60;
var STALE_PEER_MS = 8e3;
function keyPart(value) {
  return encodeURIComponent(value);
}
function defaultMeta(roomCode) {
  return {
    roomCode,
    circuit: "nordschleife",
    sessionStage: "lobby",
    lapCount: 3,
    maxDrivers: 10,
    collisionEnabled: false,
    isPublic: false,
    hostPeerId: null,
    hostTag: "HOST",
    driverCount: 0,
    lastActivity: Date.now()
  };
}
var SharedSignalRoomStore = class {
  constructor(cache) {
    this.cache = cache;
  }
  cache;
  metaKey(roomCode) {
    return `meta:${keyPart(roomCode)}`;
  }
  indexKey(roomCode) {
    return `idx:${keyPart(roomCode)}`;
  }
  peerKey(roomCode, peerId) {
    return `peer:${keyPart(roomCode)}:${keyPart(peerId)}`;
  }
  streamKey(roomCode, from, to) {
    return `stream:${keyPart(roomCode)}:${keyPart(from)}:${keyPart(to)}`;
  }
  inboxIndexKey(roomCode, to) {
    return `inbox:${keyPart(roomCode)}:${keyPart(to)}`;
  }
  async getMeta(roomCode) {
    return await this.cache.get(this.metaKey(roomCode));
  }
  async setMeta(meta) {
    await this.cache.set(this.metaKey(meta.roomCode), meta, { ttl: ROOM_TTL_SEC });
  }
  async getIndex(roomCode) {
    const index = await this.cache.get(this.indexKey(roomCode));
    return Array.isArray(index) ? index.filter((id) => typeof id === "string" && id.length > 0) : [];
  }
  async setIndex(roomCode, peerIds) {
    const index = Array.from(new Set(peerIds)).sort();
    await this.cache.set(this.indexKey(roomCode), index, { ttl: ROOM_TTL_SEC });
  }
  async getPeer(roomCode, peerId) {
    return await this.cache.get(this.peerKey(roomCode, peerId));
  }
  async setPeer(roomCode, peer) {
    await this.cache.set(this.peerKey(roomCode, peer.peerId), peer, { ttl: PEER_TTL_SEC });
  }
  async loadActivePeers(roomCode, index, now, staleMs = STALE_PEER_MS) {
    const entries = await Promise.all(index.map(async (peerId) => {
      const peer = await this.getPeer(roomCode, peerId);
      return [peerId, peer];
    }));
    const peers = /* @__PURE__ */ new Map();
    for (const [peerId, peer] of entries) {
      if (peer && now - peer.lastSeen <= staleMs) peers.set(peerId, peer);
    }
    return peers;
  }
  async appendMessage(roomCode, from, to, type, payload, timestamp = Date.now()) {
    const key = this.streamKey(roomCode, from, to);
    const existing = await this.cache.get(key) || [];
    const message = {
      id: `msg_${timestamp}_${Math.random().toString(36).slice(2, 10)}`,
      roomCode,
      from,
      to,
      type,
      payload,
      timestamp
    };
    existing.push(message);
    if (existing.length > 64) existing.splice(0, existing.length - 64);
    await this.cache.set(key, existing, { ttl: MESSAGE_TTL_SEC });
    const inboxKey = this.inboxIndexKey(roomCode, to);
    const inboxSenders = await this.cache.get(inboxKey) || [];
    if (!inboxSenders.includes(from)) {
      inboxSenders.push(from);
      await this.cache.set(inboxKey, inboxSenders, { ttl: MESSAGE_TTL_SEC });
    }
  }
  async refreshPublicIndex(meta) {
    const key = "public-rooms:v1";
    const current = await this.cache.get(key) || [];
    const indexed = new Set(current);
    const isListable = meta.isPublic && meta.driverCount > 0 && Date.now() - meta.lastActivity < 3e4 && (meta.sessionStage === "lobby" || meta.sessionStage === "paddock");
    if (isListable) indexed.add(meta.roomCode);
    else indexed.delete(meta.roomCode);
    await this.cache.set(key, Array.from(indexed).sort(), { ttl: ROOM_TTL_SEC });
  }
  async removeFromPublicIndex(roomCode) {
    const key = "public-rooms:v1";
    const current = await this.cache.get(key) || [];
    const next = current.filter((code) => code !== roomCode);
    if (next.length !== current.length) {
      await this.cache.set(key, next, { ttl: ROOM_TTL_SEC });
    }
  }
  async join(roomCode, peerId, driverTag, isHost = false) {
    const code = (roomCode || "").trim().toUpperCase();
    const now = Date.now();
    let meta = await this.getMeta(code);
    if (!meta) meta = defaultMeta(code);
    let index = await this.getIndex(code);
    let peers = await this.loadActivePeers(code, index, now, 3500);
    const existingPeer = peers.get(peerId);
    const failure = (message, inProgress = false) => ({
      success: false,
      message,
      ...inProgress ? { inProgress: true } : {},
      roomCode: code,
      peerId,
      isHost: false,
      activePeers: Array.from(peers.keys()).filter((id) => id !== peerId),
      circuit: meta.circuit,
      sessionStage: meta.sessionStage,
      lapCount: meta.lapCount,
      collisionEnabled: meta.collisionEnabled,
      maxDrivers: meta.maxDrivers,
      isPublic: meta.isPublic
    });
    if (meta.sessionStage && meta.sessionStage !== "lobby" && meta.sessionStage !== "paddock" && !existingPeer) {
      return failure(`Session is currently in progress (${meta.sessionStage.toUpperCase()}). Please wait for the host to restart or finish the race.`, true);
    }
    const activeHost = Array.from(peers.values()).find((peer2) => peer2.isHost);
    if (isHost && activeHost && activeHost.peerId !== peerId) {
      return failure("That room code is already in use. Generate another room or join as a driver.");
    }
    if (!existingPeer && peers.size >= meta.maxDrivers) {
      return failure(`This room is full (${meta.maxDrivers} drivers).`);
    }
    const actualHost = Boolean(existingPeer?.isHost || isHost || !activeHost);
    const peer = {
      peerId,
      driverTag: driverTag?.trim().slice(0, 32) || peerId,
      isHost: actualHost,
      lastSeen: now
    };
    await this.setPeer(code, peer);
    peers.set(peerId, peer);
    index = Array.from(/* @__PURE__ */ new Set([...index, ...peers.keys()]));
    await this.setIndex(code, index);
    if (!meta.hostPeerId || actualHost && meta.hostPeerId !== peerId) {
      meta.hostPeerId = actualHost ? peerId : meta.hostPeerId;
    }
    meta.hostTag = Array.from(peers.values()).find((entry) => entry.peerId === meta.hostPeerId)?.driverTag || "HOST";
    meta.driverCount = peers.size;
    meta.lastActivity = now;
    await this.setMeta(meta);
    await this.refreshPublicIndex(meta);
    const existingPeers = Array.from(peers.keys()).filter((id) => id !== peerId);
    await Promise.all(existingPeers.map((otherId) => this.appendMessage(
      code,
      peerId,
      otherId,
      "peer_joined",
      { peerId, driverTag: peer.driverTag, isHost: actualHost },
      now
    )));
    return {
      success: true,
      roomCode: code,
      peerId,
      isHost: actualHost,
      activePeers: existingPeers,
      circuit: meta.circuit,
      sessionStage: meta.sessionStage,
      lapCount: meta.lapCount,
      collisionEnabled: meta.collisionEnabled,
      maxDrivers: meta.maxDrivers,
      isPublic: meta.isPublic
    };
  }
  async send(roomCode, from, to, type, payload) {
    const code = (roomCode || "").trim().toUpperCase();
    const meta = await this.getMeta(code);
    if (!meta) return { success: false, deliveredTo: 0 };
    const now = Date.now();
    const index = await this.getIndex(code);
    const peers = await this.loadActivePeers(code, index, now);
    const sender = peers.get(from);
    if (!sender) return { success: false, deliveredTo: 0 };
    const canControlSession = sender.isHost || meta.hostPeerId === from;
    const config = payload?.config ?? payload;
    if (type === "lobby_config_update" && config && canControlSession) {
      if (config.circuit) meta.circuit = String(config.circuit);
      if (typeof config.lapCount === "number") meta.lapCount = Math.max(1, Math.floor(config.lapCount));
      if (typeof config.collisionEnabled === "boolean") meta.collisionEnabled = config.collisionEnabled;
      if (typeof config.isPublic === "boolean") meta.isPublic = config.isPublic;
      if (typeof config.maxDrivers === "number") {
        meta.maxDrivers = Math.max(peers.size, Math.max(2, Math.min(16, Math.floor(config.maxDrivers))));
      }
      if (config.sessionStage) meta.sessionStage = String(config.sessionStage);
    } else if (type === "race_start_qualifying" && canControlSession) {
      meta.sessionStage = "qualifying";
    } else if (type === "race_start_launch" && canControlSession) {
      meta.sessionStage = "race";
    } else if (type === "lobby_stage_reset" && canControlSession) {
      meta.sessionStage = "lobby";
    }
    meta.lastActivity = now;
    meta.driverCount = peers.size;
    meta.hostTag = Array.from(peers.values()).find((peer) => peer.isHost)?.driverTag || "HOST";
    await this.setMeta(meta);
    await this.refreshPublicIndex(meta);
    const recipients = to && to !== "all" ? [to] : Array.from(peers.keys()).filter((peerId) => peerId !== from);
    await Promise.all(recipients.map((recipient) => this.appendMessage(
      code,
      from,
      recipient,
      type,
      payload,
      now
    )));
    return { success: true, deliveredTo: recipients.length };
  }
  async poll(roomCode, peerId) {
    const code = (roomCode || "").trim().toUpperCase();
    const meta = await this.getMeta(code);
    if (!meta) {
      return { success: false, messages: [], activePeers: [] };
    }
    const now = Date.now();
    const previousIndex = await this.getIndex(code);
    let peers = await this.loadActivePeers(code, previousIndex, now);
    const caller = peers.get(peerId);
    if (!caller) {
      return { success: false, messages: [], activePeers: Array.from(peers.keys()).filter((id) => id !== peerId) };
    }
    caller.lastSeen = now;
    await this.setPeer(code, caller);
    const stalePeerIds = previousIndex.filter((id) => id !== peerId && !peers.has(id));
    for (const staleId of stalePeerIds) {
      await this.cache.delete(this.peerKey(code, staleId));
    }
    const activeIndex = Array.from(peers.keys());
    await this.setIndex(code, activeIndex);
    let activeHost = Array.from(peers.values()).find((peer) => peer.isHost);
    let hostMigrationSender = null;
    if (!activeHost) {
      const promotedId = activeIndex.slice().sort()[0];
      const promoted = promotedId ? peers.get(promotedId) : void 0;
      if (promoted) {
        promoted.isHost = true;
        await this.setPeer(code, promoted);
        activeHost = promoted;
        meta.hostPeerId = promoted.peerId;
        const migrationSender = stalePeerIds[0] || "system";
        hostMigrationSender = migrationSender;
        await Promise.all(activeIndex.map((id) => this.appendMessage(
          code,
          migrationSender,
          id,
          "host_changed",
          { hostPeerId: promoted.peerId },
          now
        )));
      }
    } else if (meta.hostPeerId !== activeHost.peerId) {
      meta.hostPeerId = activeHost.peerId;
    }
    const inboxSenders = await this.cache.get(this.inboxIndexKey(code, peerId)) || [];
    const senderIds = Array.from(/* @__PURE__ */ new Set([
      ...previousIndex,
      ...activeIndex,
      ...inboxSenders,
      ...hostMigrationSender ? [hostMigrationSender] : []
    ])).filter((id) => id !== peerId);
    const streamKeys = senderIds.map((id) => this.streamKey(code, id, peerId));
    const streams = await Promise.all(streamKeys.map((key) => this.cache.get(key)));
    const byId = /* @__PURE__ */ new Map();
    streams.forEach((stream) => {
      for (const message of stream || []) {
        if (message?.id) byId.set(message.id, message);
      }
    });
    await Promise.all(streamKeys.map(async (key, index) => {
      const drained = new Set((streams[index] || []).map((message) => message.id));
      const latest = await this.cache.get(key) || [];
      const remaining = latest.filter((message) => !drained.has(message.id));
      if (remaining.length > 0) {
        await this.cache.set(key, remaining, { ttl: MESSAGE_TTL_SEC });
      } else {
        await this.cache.delete(key);
      }
    }));
    if (stalePeerIds.length > 0) {
      await Promise.all(stalePeerIds.flatMap((staleId) => activeIndex.map((recipient) => this.appendMessage(
        code,
        staleId,
        recipient,
        "webrtc_peer_left",
        { peerId: staleId },
        now
      ))));
    }
    meta.driverCount = peers.size;
    meta.hostPeerId = activeHost?.peerId ?? null;
    meta.hostTag = activeHost?.driverTag || "HOST";
    meta.lastActivity = now;
    await this.setMeta(meta);
    await this.refreshPublicIndex(meta);
    return {
      success: true,
      messages: Array.from(byId.values()).sort((a, b) => a.timestamp - b.timestamp),
      activePeers: activeIndex.filter((id) => id !== peerId),
      circuit: meta.circuit,
      sessionStage: meta.sessionStage,
      lapCount: meta.lapCount,
      collisionEnabled: meta.collisionEnabled,
      maxDrivers: meta.maxDrivers,
      isPublic: meta.isPublic
    };
  }
  async leave(roomCode, peerId) {
    const code = (roomCode || "").trim().toUpperCase();
    const meta = await this.getMeta(code);
    if (!meta) return { success: true, remainingPeers: 0 };
    const now = Date.now();
    const index = await this.getIndex(code);
    const peers = await this.loadActivePeers(code, index, now);
    const leaving = peers.get(peerId);
    peers.delete(peerId);
    await this.cache.delete(this.peerKey(code, peerId));
    const activeIndex = Array.from(peers.keys());
    if (activeIndex.length === 0) {
      await this.cache.delete(this.metaKey(code));
      await this.cache.delete(this.indexKey(code));
      await this.removeFromPublicIndex(code);
      return { success: true, remainingPeers: 0 };
    }
    await Promise.all(activeIndex.map((recipient) => this.appendMessage(
      code,
      peerId,
      recipient,
      "webrtc_peer_left",
      { peerId },
      now
    )));
    let activeHost = Array.from(peers.values()).find((peer) => peer.isHost);
    if (!activeHost || leaving?.isHost) {
      const promotedId = activeIndex.slice().sort()[0];
      const promoted = peers.get(promotedId);
      if (promoted) {
        for (const peer of peers.values()) peer.isHost = peer.peerId === promoted.peerId;
        await Promise.all(Array.from(peers.values()).map((peer) => this.setPeer(code, peer)));
        activeHost = promoted;
        await Promise.all(activeIndex.map((recipient) => this.appendMessage(
          code,
          leaving?.peerId || "system",
          recipient,
          "host_changed",
          { hostPeerId: promoted.peerId },
          now
        )));
      }
    }
    meta.hostPeerId = activeHost?.peerId ?? null;
    meta.hostTag = activeHost?.driverTag || "HOST";
    meta.driverCount = peers.size;
    meta.lastActivity = now;
    await this.setIndex(code, activeIndex);
    await this.setMeta(meta);
    await this.refreshPublicIndex(meta);
    return { success: true, remainingPeers: peers.size };
  }
  async listPublic() {
    const index = await this.cache.get("public-rooms:v1") || [];
    const metas = await Promise.all(index.map((code) => this.getMeta(code)));
    const now = Date.now();
    return metas.filter((meta) => Boolean(
      meta && meta.isPublic && meta.driverCount > 0 && now - meta.lastActivity < 3e4 && (meta.sessionStage === "lobby" || meta.sessionStage === "paddock")
    )).map((meta) => ({
      roomCode: meta.roomCode,
      hostTag: meta.hostTag,
      circuit: meta.circuit,
      lapCount: meta.lapCount,
      driverCount: meta.driverCount,
      maxDrivers: meta.maxDrivers
    })).sort((a, b) => a.roomCode.localeCompare(b.roomCode));
  }
};
var cachedStore = null;
function isSharedSignalStoreEnabled() {
  return typeof process !== "undefined" && process.env?.VERCEL === "1";
}
function getSharedSignalStore() {
  if (!isSharedSignalStoreEnabled()) return null;
  if (cachedStore) return cachedStore;
  try {
    cachedStore = new SharedSignalRoomStore(getCache2({ namespace: "fow-signal" }));
    return cachedStore;
  } catch {
    return null;
  }
}
async function joinSharedSignalRoom(roomCode, peerId, driverTag, isHost) {
  const store = getSharedSignalStore();
  if (!store) return null;
  try {
    return await store.join(roomCode, peerId, driverTag, isHost);
  } catch {
    return null;
  }
}
async function leaveSharedSignalRoom(roomCode, peerId) {
  const store = getSharedSignalStore();
  if (!store) return null;
  try {
    return await store.leave(roomCode, peerId);
  } catch {
    return null;
  }
}
async function sendSharedSignalMessage(roomCode, from, to, type, payload) {
  const store = getSharedSignalStore();
  if (!store) return null;
  try {
    return await store.send(roomCode, from, to, type, payload);
  } catch {
    return null;
  }
}
async function pollSharedSignalMessages(roomCode, peerId) {
  const store = getSharedSignalStore();
  if (!store) return null;
  try {
    return await store.poll(roomCode, peerId);
  } catch {
    return null;
  }
}
async function listSharedPublicSignalRooms() {
  const store = getSharedSignalStore();
  if (!store) return null;
  try {
    return await store.listPublic();
  } catch {
    return null;
  }
}

// src/server/api-dispatcher.ts
async function readJsonBody(req) {
  const preParsed = req.body;
  if (preParsed !== void 0) {
    if (typeof preParsed === "string") {
      try {
        return preParsed ? JSON.parse(preParsed) : {};
      } catch {
        return null;
      }
    }
    if (typeof Buffer !== "undefined" && Buffer.isBuffer(preParsed)) {
      try {
        const text = preParsed.toString("utf-8");
        return text ? JSON.parse(text) : {};
      } catch {
        return null;
      }
    }
    if (typeof preParsed === "object" && preParsed !== null) {
      return preParsed;
    }
  }
  if (req.readableEnded) {
    return {};
  }
  return new Promise((resolve) => {
    let body = "";
    req.on("data", (chunk) => {
      body += chunk;
      if (body.length > 50 * 1024 * 1024) {
        req.destroy();
        resolve(null);
      }
    });
    req.on("end", () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch {
        resolve(null);
      }
    });
    req.on("error", () => resolve(null));
  });
}
function resolveApiPathname(req, url) {
  const rawPath = url.pathname || "";
  const isRewriteTarget = rawPath === "/api/[...route]" || rawPath === "/api/[...route].js" || rawPath === "/api/%5B...route%5D" || rawPath === "/api/%5B...route%5D.js" || rawPath === "/api/handler" || rawPath === "/api/index";
  if (isRewriteTarget) {
    const qPath = url.searchParams.get("__apiPath");
    if (qPath) {
      return `/api/${qPath.replace(/^\/+/, "")}`;
    }
    const reqQuery = req.query;
    const paramPath = reqQuery?.__apiPath ?? reqQuery?.["...route"] ?? reqQuery?.route;
    if (Array.isArray(paramPath) && paramPath.length > 0) {
      return `/api/${paramPath.join("/").replace(/^\/+/, "")}`;
    }
    if (typeof paramPath === "string" && paramPath.length > 0) {
      return `/api/${paramPath.replace(/^\/+/, "")}`;
    }
    const origHeader = req.headers["x-vercel-original-url"];
    if (typeof origHeader === "string" && origHeader.startsWith("/api/")) {
      try {
        return new URL(origHeader, "http://localhost").pathname;
      } catch {
      }
    }
  }
  return rawPath;
}
function parseCookies(cookieHeader) {
  const list = {};
  if (!cookieHeader) return list;
  const pairs = cookieHeader.split(";");
  for (const pair of pairs) {
    const idx = pair.indexOf("=");
    if (idx < 0) continue;
    const key = pair.substring(0, idx).trim();
    const val = pair.substring(idx + 1).trim();
    try {
      list[key] = decodeURIComponent(val);
    } catch {
      list[key] = val;
    }
  }
  return list;
}
function buildSessionCookieHeader(token, maxAgeSeconds = 30 * 24 * 60 * 60, isSecure = false) {
  const parts = [
    `fullofwater_session=${encodeURIComponent(token)}`,
    "Path=/",
    `Max-Age=${maxAgeSeconds}`,
    "SameSite=Lax"
  ];
  if (isSecure) {
    parts.push("Secure");
  }
  return parts.join("; ");
}
function sendJson(res, statusCode, data, extraHeaders, originHeader) {
  res.statusCode = statusCode;
  res.setHeader("Content-Type", "application/json");
  res.setHeader("Cache-Control", "no-store, no-cache, must-revalidate");
  res.setHeader("Access-Control-Allow-Origin", originHeader || "*");
  if (originHeader) {
    res.setHeader("Vary", "Origin");
  }
  res.setHeader("Access-Control-Allow-Methods", "GET, POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type, Authorization, Cookie");
  res.setHeader("Access-Control-Allow-Credentials", "true");
  if (extraHeaders) {
    for (const [k, v] of Object.entries(extraHeaders)) {
      res.setHeader(k, v);
    }
  }
  res.end(JSON.stringify(data));
}
async function handleApiRequest(req, res, db = globalDriverDatabase) {
  const url = new URL(req.url || "", `http://${req.headers.host || "localhost"}`);
  const pathname = resolveApiPathname(req, url);
  const isSecure = req.headers["x-forwarded-proto"] === "https" || Boolean(req.socket?.encrypted);
  const cookies = parseCookies(req.headers.cookie);
  if (req.method === "OPTIONS") {
    const originHeader = typeof req.headers.origin === "string" ? req.headers.origin : void 0;
    sendJson(res, 204, null, void 0, originHeader);
    return true;
  }
  if (pathname === "/api/health" && req.method === "GET") {
    sendJson(res, 200, {
      success: true,
      ok: true,
      vercel: process.env.VERCEL === "1",
      hasRuntimeCache: isRuntimeCacheEnabled(),
      timestamp: Date.now()
    });
    return true;
  }
  if (pathname === "/api/auth/register" && req.method === "POST") {
    const body = await readJsonBody(req);
    if (!body || !body.driverTag) {
      sendJson(res, 400, { success: false, message: "Missing driverTag in request body." });
      return true;
    }
    const result = db.register(body, !!body.isGuest);
    const headers = {};
    if (result.success && result.sessionToken) {
      headers["Set-Cookie"] = buildSessionCookieHeader(result.sessionToken, 30 * 24 * 60 * 60, isSecure);
    }
    sendJson(res, result.success ? 200 : 400, result, headers);
    return true;
  }
  if (pathname === "/api/auth/login" && req.method === "POST") {
    const body = await readJsonBody(req);
    if (!body || !body.driverTagOrEmail) {
      sendJson(res, 400, { success: false, message: "Missing driverTagOrEmail." });
      return true;
    }
    const result = db.login(body);
    const headers = {};
    if (result.success && result.sessionToken) {
      headers["Set-Cookie"] = buildSessionCookieHeader(result.sessionToken, 30 * 24 * 60 * 60, isSecure);
    }
    sendJson(res, result.success ? 200 : 401, result, headers);
    return true;
  }
  if (pathname === "/api/auth/logout" && req.method === "POST") {
    const token = (req.headers.authorization || "").replace(/^Bearer\s+/, "") || cookies["fullofwater_session"] || cookies["session_token"] || url.searchParams.get("token") || "";
    if (token) {
      db.deleteSession(token);
    }
    const clearCookie = `fullofwater_session=; Path=/; Max-Age=0; SameSite=Lax${isSecure ? "; Secure" : ""}`;
    sendJson(res, 200, { success: true, message: "Logged out successfully." }, { "Set-Cookie": clearCookie });
    return true;
  }
  if (pathname === "/api/auth/send-code" && req.method === "POST") {
    const body = await readJsonBody(req);
    if (!body || !body.email) {
      sendJson(res, 400, { success: false, message: "Missing email." });
      return true;
    }
    const result = db.sendVerificationCode(body.email);
    sendJson(res, result.success ? 200 : 400, result);
    return true;
  }
  if (pathname === "/api/auth/verify-code" && req.method === "POST") {
    const body = await readJsonBody(req);
    if (!body || !body.email || !body.code) {
      sendJson(res, 400, { success: false, message: "Missing email or code." });
      return true;
    }
    const ok = db.verifyEmail(body.email, body.code);
    sendJson(res, ok ? 200 : 400, {
      success: ok,
      message: ok ? "Email successfully verified!" : "Invalid or expired verification code."
    });
    return true;
  }
  if (pathname === "/api/auth/profile" && req.method === "GET") {
    const token = (req.headers.authorization || "").replace(/^Bearer\s+/, "") || url.searchParams.get("token") || cookies["fullofwater_session"] || cookies["session_token"] || "";
    const driverTag = url.searchParams.get("tag") || "";
    if (token) {
      const result = db.getAccountBySession(token);
      if (result.success) {
        const headers = {
          "Set-Cookie": buildSessionCookieHeader(token, 30 * 24 * 60 * 60, isSecure)
        };
        sendJson(res, 200, result, headers);
        return true;
      }
      if (!driverTag) {
        sendJson(res, 404, result);
        return true;
      }
    }
    if (driverTag) {
      const data = db.getDriverProfile(driverTag);
      if (!data) {
        sendJson(res, 404, { success: false, message: "Driver tag not found." });
      } else {
        sendJson(res, 200, { success: true, ...data });
      }
      return true;
    }
    sendJson(res, 400, { success: false, message: "Missing token, session cookie, or tag query parameter." });
    return true;
  }
  if (pathname === "/api/auth/claim-guest" && req.method === "POST") {
    const body = await readJsonBody(req);
    if (!body || !body.guestTag || !body.newDriverTag || !body.email) {
      sendJson(res, 400, { success: false, message: "Missing guestTag, newDriverTag, or email." });
      return true;
    }
    const result = db.claimGuestAccount(body);
    const headers = {};
    if (result.success && result.sessionToken) {
      headers["Set-Cookie"] = buildSessionCookieHeader(result.sessionToken, 30 * 24 * 60 * 60, isSecure);
    }
    sendJson(res, result.success ? 200 : 400, result, headers);
    return true;
  }
  if (pathname === "/api/stats/telemetry" && req.method === "POST") {
    const body = await readJsonBody(req);
    if (!body || !body.driverTag) {
      sendJson(res, 400, { success: false, message: "Missing driverTag." });
      return true;
    }
    const updated = db.updateDriverActivity(
      body.driverTag,
      body.deltaKm || 0,
      !!body.lapCompleted,
      !!body.isCleanLap,
      body.vehicleId || "",
      body.liveryName || "",
      body.flightTimeDeltaSeconds || 0,
      body.currentSpeedKmh || 0
    );
    sendJson(res, 200, { success: true, stats: updated });
    return true;
  }
  if (pathname === "/api/leaderboard" && req.method === "GET") {
    const filter = {
      circuitId: url.searchParams.get("circuit") || "nordschleife",
      vehicleClass: url.searchParams.get("class") || void 0,
      weather: url.searchParams.get("weather") || void 0,
      inputCategory: url.searchParams.get("input") || void 0,
      limit: parseInt(url.searchParams.get("limit") || "50", 10),
      offset: parseInt(url.searchParams.get("offset") || "0", 10)
    };
    const results = db.queryLeaderboard(filter);
    sendJson(res, 200, { success: true, ...results });
    return true;
  }
  if (pathname === "/api/laps/submit" && req.method === "POST") {
    const body = await readJsonBody(req);
    if (!body || !body.driverTag || !body.totalLapTimeMs) {
      sendJson(res, 400, { success: false, message: "Invalid lap submission payload." });
      return true;
    }
    const result = db.submitLap(body);
    sendJson(res, result.accepted ? 200 : 422, result);
    return true;
  }
  if (pathname === "/api/ghost/wr" && req.method === "GET") {
    const circuitId = url.searchParams.get("circuit") || "nordschleife";
    const vehicleClass = url.searchParams.get("class") || "GTE";
    const weather = url.searchParams.get("weather") || "clear";
    const ghost = db.getWorldRecordGhost(circuitId, vehicleClass, weather);
    if (!ghost) {
      sendJson(res, 404, { success: false, message: "No world record ghost available." });
      return true;
    }
    sendJson(res, 200, { success: true, ghost });
    return true;
  }
  if (pathname === "/api/pair/create" && req.method === "POST") {
    const body = await readJsonBody(req);
    if (!body || !body.driverTag) {
      sendJson(res, 400, { success: false, message: "Missing driverTag." });
      return true;
    }
    const tokenObj = db.createPairingSession(body.driverTag, body.hostIp);
    await savePairingSession(tokenObj);
    sendJson(res, 200, { success: true, pairing: tokenObj });
    return true;
  }
  if (pathname === "/api/pair/verify" && req.method === "POST") {
    const body = await readJsonBody(req);
    if (!body || !body.pairToken) {
      sendJson(res, 400, { success: false, message: "Missing pairToken." });
      return true;
    }
    const resVerify = await markPairVerified(body.pairToken, body.driverTag, db);
    sendJson(res, resVerify.success ? 200 : 400, resVerify);
    return true;
  }
  if (pathname === "/api/pair/status" && req.method === "GET") {
    const pairToken = url.searchParams.get("token") || "";
    if (!pairToken) {
      sendJson(res, 400, { success: false, message: "Missing token parameter." });
      return true;
    }
    const status = await checkPairVerified(pairToken, db);
    sendJson(res, 200, { success: true, ...status });
    return true;
  }
  if (pathname === "/api/signal/rooms" && req.method === "GET") {
    const sharedRooms = await listSharedPublicSignalRooms();
    sendJson(res, 200, { success: true, rooms: sharedRooms ?? db.listPublicSignalRooms() });
    return true;
  }
  if (pathname === "/api/signal/join" && req.method === "POST") {
    const body = await readJsonBody(req);
    if (!body || !body.roomCode || !body.peerId) {
      sendJson(res, 400, { success: false, message: "Missing roomCode or peerId." });
      return true;
    }
    const result = await joinSharedSignalRoom(body.roomCode, body.peerId, body.driverTag, !!body.isHost) ?? db.joinSignalRoom(body.roomCode, body.peerId, body.driverTag, !!body.isHost);
    sendJson(res, 200, result);
    return true;
  }
  if (pathname === "/api/signal/leave" && req.method === "POST") {
    const body = await readJsonBody(req);
    if (!body || !body.roomCode || !body.peerId) {
      sendJson(res, 400, { success: false, message: "Missing roomCode or peerId." });
      return true;
    }
    const result = await leaveSharedSignalRoom(body.roomCode, body.peerId) ?? db.leaveSignalRoom(body.roomCode, body.peerId);
    sendJson(res, 200, result);
    return true;
  }
  if (pathname === "/api/signal/send" && req.method === "POST") {
    const body = await readJsonBody(req);
    if (!body || !body.roomCode || !body.from || !body.type) {
      sendJson(res, 400, { success: false, message: "Missing roomCode, from, or type in payload." });
      return true;
    }
    const result = await sendSharedSignalMessage(body.roomCode, body.from, body.to, body.type, body.payload) ?? db.sendSignalMessage(body.roomCode, body.from, body.to, body.type, body.payload);
    sendJson(res, result.success ? 200 : 404, result);
    return true;
  }
  if (pathname === "/api/signal/poll" && req.method === "GET") {
    const room = url.searchParams.get("room") || "";
    const peerId = url.searchParams.get("peerId") || "";
    if (!room || !peerId) {
      sendJson(res, 400, { success: false, message: "Missing room or peerId query parameters." });
      return true;
    }
    const result = await pollSharedSignalMessages(room, peerId) ?? db.pollSignalMessages(room, peerId);
    sendJson(res, 200, result);
    return true;
  }
  if (pathname === "/api/pair/signal/send" && req.method === "POST") {
    const body = await readJsonBody(req);
    if (!body || !body.pairToken || !body.from || !body.type) {
      sendJson(res, 400, { success: false, message: "Missing pairToken, from, or type." });
      return true;
    }
    const result = await pushPairSignal(body.pairToken, body.from, body.type, body.payload, db);
    sendJson(res, result.success ? 200 : 400, result);
    return true;
  }
  if (pathname === "/api/pair/signal/poll" && req.method === "GET") {
    const token = url.searchParams.get("token") || "";
    const role = url.searchParams.get("role") || "controller";
    if (!token) {
      sendJson(res, 400, { success: false, message: "Missing token parameter." });
      return true;
    }
    const result = await readPairSignals(token, role, db);
    sendJson(res, 200, result);
    return true;
  }
  return false;
}

// api/handler.ts
async function handler(req, res) {
  try {
    const handled = await handleApiRequest(req, res);
    if (!handled) {
      res.statusCode = 404;
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ success: false, message: "API route not found" }));
    }
  } catch (error) {
    console.error("Vercel API error:", error);
    res.statusCode = 500;
    res.setHeader("Content-Type", "application/json");
    res.end(JSON.stringify({ success: false, message: "Internal Server Error" }));
  }
}
export {
  handler as default
};
