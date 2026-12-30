import type { DriverStats, LeaderboardEntry } from './driver-types';

export type CurrencyCode = 'credits' | 'tokens';
export type CosmeticKind = 'banner' | 'icon' | 'badge';
export type CosmeticRarity = 'starter' | 'common' | 'rare' | 'epic' | 'legendary' | 'member';
export type CosmeticSource = 'starter' | 'shop' | 'achievement' | 'membership' | 'admin';

export interface CosmeticDefinition {
  id: string;
  kind: CosmeticKind;
  name: string;
  description: string;
  rarity: CosmeticRarity;
  glyph: string;
  accent: string;
  background: string;
  source: Exclude<CosmeticSource, 'admin'>;
  price?: { currency: CurrencyCode; amount: number };
  achievementKey?: string;
  membershipYear?: number;
}

export const COSMETIC_CATALOG: readonly CosmeticDefinition[] = [
  { id: 'banner_obsidian', kind: 'banner', name: 'Obsidian Works', description: 'The original Full of Water garage banner.', rarity: 'starter', glyph: 'FOW', accent: '#f8fafc', background: 'linear-gradient(135deg, #18181b 0%, #09090b 58%, #27272a 100%)', source: 'starter' },
  { id: 'banner_carbon', kind: 'banner', name: 'Carbon Works', description: 'Woven carbon with a precision red edge.', rarity: 'common', glyph: 'CARBON', accent: '#f87171', background: 'repeating-linear-gradient(135deg, rgba(255,255,255,.035) 0 2px, transparent 2px 7px), linear-gradient(120deg, #111827, #09090b 65%, #7f1d1d)', source: 'shop', price: { currency: 'credits', amount: 800 } },
  { id: 'banner_aurora', kind: 'banner', name: 'Aurora Night', description: 'A cold alpine sky with violet light.', rarity: 'rare', glyph: 'AURORA', accent: '#c4b5fd', background: 'linear-gradient(125deg, #020617 0%, #172554 42%, #4c1d95 72%, #0f766e 120%)', source: 'shop', price: { currency: 'credits', amount: 1400 } },
  { id: 'banner_sunset', kind: 'banner', name: 'Eifel Sunset', description: 'Golden-hour warmth over the Eifel forest.', rarity: 'epic', glyph: 'EIFEL', accent: '#fbbf24', background: 'linear-gradient(125deg, #451a03 0%, #9a3412 38%, #f59e0b 62%, #1e293b 63%, #020617 100%)', source: 'shop', price: { currency: 'credits', amount: 2200 } },
  { id: 'banner_member_gold', kind: 'banner', name: 'Members Gold', description: 'Reserved for active annual members.', rarity: 'member', glyph: 'MEMBER', accent: '#fde68a', background: 'linear-gradient(125deg, #111827 0%, #422006 45%, #a16207 72%, #18181b 100%)', source: 'membership' },
  { id: 'icon_helmet', kind: 'icon', name: 'Helmet', description: 'Ready for the first session.', rarity: 'starter', glyph: 'H', accent: '#38bdf8', background: 'linear-gradient(145deg, #0c4a6e, #082f49)', source: 'starter' },
  { id: 'icon_steering', kind: 'icon', name: 'Steering Wheel', description: 'Built for mechanical grip.', rarity: 'common', glyph: 'SW', accent: '#f8fafc', background: 'linear-gradient(145deg, #3f3f46, #18181b)', source: 'shop', price: { currency: 'credits', amount: 500 } },
  { id: 'icon_wing', kind: 'icon', name: 'Rear Wing', description: 'Downforce, distilled.', rarity: 'rare', glyph: 'RW', accent: '#f87171', background: 'linear-gradient(145deg, #7f1d1d, #18181b)', source: 'shop', price: { currency: 'credits', amount: 1000 } },
  { id: 'icon_trophy', kind: 'icon', name: 'Trophy', description: 'A symbol of verified pace.', rarity: 'epic', glyph: 'T', accent: '#fbbf24', background: 'linear-gradient(145deg, #78350f, #451a03)', source: 'shop', price: { currency: 'tokens', amount: 350 } },
  { id: 'icon_crown', kind: 'icon', name: 'Champion Crown', description: 'A legendary member statement.', rarity: 'legendary', glyph: 'C', accent: '#fde047', background: 'linear-gradient(145deg, #854d0e, #422006 60%, #020617)', source: 'shop', price: { currency: 'tokens', amount: 900 } },
  { id: 'badge_rookie', kind: 'badge', name: 'Rookie License', description: 'Every racing story starts somewhere.', rarity: 'starter', glyph: 'R', accent: '#94a3b8', background: 'linear-gradient(145deg, #334155, #0f172a)', source: 'starter' },
  { id: 'badge_first_lap', kind: 'badge', name: 'First Flying Lap', description: 'Complete your first valid lap.', rarity: 'common', glyph: 'L1', accent: '#34d399', background: 'linear-gradient(145deg, #065f46, #022c22)', source: 'achievement', achievementKey: 'first_lap' },
  { id: 'badge_clean_10', kind: 'badge', name: 'Clean Operator', description: 'Complete 10 clean laps.', rarity: 'rare', glyph: '10', accent: '#38bdf8', background: 'linear-gradient(145deg, #075985, #082f49)', source: 'achievement', achievementKey: 'clean_10' },
  { id: 'badge_distance_100', kind: 'badge', name: 'Eifel Regular', description: 'Drive 100 km in total.', rarity: 'rare', glyph: '100', accent: '#a3e635', background: 'linear-gradient(145deg, #3f6212, #1a2e05)', source: 'achievement', achievementKey: 'distance_100' },
  { id: 'badge_personal_best', kind: 'badge', name: 'Personal Best', description: 'Set your first verified personal best.', rarity: 'epic', glyph: 'PB', accent: '#c4b5fd', background: 'linear-gradient(145deg, #5b21b6, #2e1065)', source: 'achievement', achievementKey: 'personal_best' },
  { id: 'badge_world_record', kind: 'badge', name: 'World Record', description: 'Top a verified global leaderboard.', rarity: 'legendary', glyph: 'WR', accent: '#fbbf24', background: 'linear-gradient(145deg, #92400e, #451a03)', source: 'achievement', achievementKey: 'world_record' },
  { id: 'badge_annual_2026', kind: 'badge', name: 'Annual Member 2026', description: 'Awarded for an active 2026 membership.', rarity: 'member', glyph: '26', accent: '#fde68a', background: 'linear-gradient(145deg, #a16207, #422006)', source: 'membership', membershipYear: 2026 },
];

export const COSMETICS_BY_ID = new Map(COSMETIC_CATALOG.map((item) => [item.id, item]));

export interface TokenPack {
  id: string;
  name: string;
  tokens: number;
  testPriceLabel: string;
}

export const TOKEN_PACKS: readonly TokenPack[] = [
  { id: 'tokens_500', name: 'Paddock Pack', tokens: 500, testPriceLabel: '$4.99 test price' },
  { id: 'tokens_1200', name: 'Race Pack', tokens: 1200, testPriceLabel: '$9.99 test price' },
  { id: 'tokens_2500', name: 'Works Pack', tokens: 2500, testPriceLabel: '$19.99 test price' },
];

export const ANNUAL_MEMBERSHIP_PRODUCT = {
  id: 'membership_annual',
  name: 'Annual Membership',
  testPriceLabel: '$49.99 test price',
  durationDays: 365,
} as const;

export interface Wallet {
  credits: number;
  tokens: number;
}

export type LedgerReason =
  | 'driving_distance'
  | 'clean_lap'
  | 'personal_best'
  | 'world_record'
  | 'purchase'
  | 'test_checkout'
  | 'membership'
  | 'admin_adjustment'
  | 'refund';

export interface CurrencyLedgerEntry {
  id: string;
  userId: string;
  currency: CurrencyCode;
  amount: number;
  balanceAfter: number;
  reason: LedgerReason;
  reference?: string;
  createdAt: number;
}

export interface InventoryEntry {
  cosmeticId: string;
  acquiredAt: number;
  source: CosmeticSource;
  expiresAt?: number;
}

export interface Membership {
  tier: 'annual';
  startedAt: number;
  expiresAt: number;
  badgeId: string;
}

export interface CustomizationLoadout {
  bannerId: string | null;
  iconId: string | null;
  badgeIds: string[];
}

export interface SocialAccountState {
  wallet: Wallet;
  inventory: InventoryEntry[];
  loadout: CustomizationLoadout;
  membership: Membership | null;
  ledger: CurrencyLedgerEntry[];
}

export interface ChatMessage {
  id: string;
  scope: 'global' | 'room';
  roomCode?: string;
  userId: string;
  driverTag: string;
  displayName: string;
  avatarColor: string;
  iconGlyph: string;
  iconAccent: string;
  badgeGlyphs: string[];
  body: string;
  createdAt: number;
  hidden?: boolean;
  moderatedAt?: number;
  moderatedBy?: string;
}

export type AdminAction =
  | 'delete_time'
  | 'edit_time'
  | 'verify_time'
  | 'bulk_delete_times'
  | 'delete_chat'
  | 'restore_chat'
  | 'mute_chat'
  | 'unmute_chat'
  | 'edit_user'
  | 'ban_user'
  | 'unban_user'
  | 'delete_user'
  | 'adjust_currency'
  | 'grant_membership'
  | 'grant_cosmetic'
  | 'grant_short_tag'
  | 'revoke_short_tag';

export interface AuditLogEntry {
  id: string;
  actorUserId: string;
  actorTag: string;
  action: AdminAction;
  targetType: 'time' | 'chat' | 'user' | 'economy' | 'membership' | 'cosmetic' | 'system';
  targetId: string;
  reason: string;
  metadata?: Record<string, unknown>;
  createdAt: number;
}

export interface AdminDriverRow {
  userId: string;
  driverTag: string;
  displayName: string;
  countryCode: string;
  email?: string;
  emailVerified?: boolean;
  isGuest: boolean;
  isDeveloper: boolean;
  isBanned?: boolean;
  banReason?: string;
  bannedAt?: number;
  mutedUntil?: number | null;
  leaderboardLapCount?: number;
  savedSetupsCount?: number;
  source?: 'account' | 'leaderboard-only';
  createdAt: number;
  stats: DriverStats | null;
  wallet: Wallet;
  membershipExpiresAt: number | null;
}

export interface AdminTimeRow extends LeaderboardEntry {
  anomalyFlags: string[];
  homologationMinMs: number | null;
  homologationMaxAvgKmh: number | null;
  sectorSumMs: number | null;
  sectorMismatchMs: number | null;
}

export interface AdminDiagnostics {
  leaderboardBackend: string;
  accountBackend: string;
  signalBackend: string;
  setupBackend: string;
  runtime: 'vercel' | 'local';
  nodeVersion: string;
  uptimeSec: number;
  serverTime: number;
  adminSecretEnabled: boolean;
}

export interface AdminOverview {
  drivers: number;
  registeredDrivers?: number;
  guestDrivers?: number;
  bannedDrivers?: number;
  verifiedTimes: number;
  flaggedTimes?: number;
  anomalyTimes?: number;
  verifiedStatusTimes?: number;
  activeSignalRooms?: number;
  circuitsWithTimes?: number;
  chatMessages: number;
  creditsOutstanding: number;
  tokensOutstanding: number;
  activeMemberships: number;
  diagnostics?: AdminDiagnostics;
  recentAudit: AuditLogEntry[];
}

export interface AdminGhostTracePoint {
  x: number;
  z: number;
  speedKmh: number;
  timeMs: number;
  isJump?: boolean;
}

export interface AdminGhostSummary {
  frameCount: number;
  durationMs: number;
  maxFrameJumpM: number;
  maxInferredSpeedKmh: number;
  avgInferredSpeedKmh: number;
  jumpCountOver25m: number;
  tracePoints: AdminGhostTracePoint[];
}

export interface AdminLapDetailResponse extends ApiResult {
  entry?: AdminTimeRow;
  classPeers?: AdminTimeRow[];
  ghostSummary?: AdminGhostSummary | null;
}

export interface AdminRoomRow {
  roomCode: string;
  hostTag: string;
  circuit: string;
  sessionStage: string;
  lapCount: number;
  driverCount: number;
  maxDrivers: number;
  collisionEnabled: boolean;
  isPublic: boolean;
  lastActivity: number;
}

export interface AdminRoomsResponse extends ApiResult {
  rooms?: AdminRoomRow[];
}

export interface AdminShortTagsResponse extends ApiResult {
  tags?: string[];
}

export interface CheckoutRequest {
  productId: string;
  paymentMethod: 'test';
}

export interface CheckoutReceipt {
  orderId: string;
  productId: string;
  testMode: true;
  tokensAdded: number;
  membershipExpiresAt?: number;
}

export interface ApiResult {
  success: boolean;
  message?: string;
}

export interface SocialStateResponse extends ApiResult {
  social?: SocialAccountState;
}

export interface PurchaseResponse extends SocialStateResponse {
  purchased?: CosmeticDefinition;
}

export interface AdminTimesResponse extends ApiResult {
  entries?: Array<LeaderboardEntry & { userId?: string }>;
  total?: number;
}

export interface AdminChatResponse extends ApiResult {
  messages?: ChatMessage[];
}

export interface AdminUsersResponse extends ApiResult {
  users?: AdminDriverRow[];
}

export interface AdminOverviewResponse extends ApiResult {
  overview?: AdminOverview;
  audit?: AuditLogEntry[];
}

export interface ChatHistoryResponse extends ApiResult {
  messages?: ChatMessage[];
}

export interface ChatSendResponse extends ApiResult {
  chatMessage?: ChatMessage;
  mutedUntil?: number;
}

export interface CheckoutResponse extends SocialStateResponse {
  receipt?: CheckoutReceipt;
}

export function getCosmetic(id: string | null | undefined): CosmeticDefinition | undefined {
  return id ? COSMETICS_BY_ID.get(id) : undefined;
}

export function isCosmeticActive(entry: InventoryEntry | undefined, now = Date.now()): boolean {
  return Boolean(entry && (!entry.expiresAt || entry.expiresAt > now));
}

export function formatWallet(value: number): string {
  return Math.max(0, Math.floor(value)).toLocaleString();
}
