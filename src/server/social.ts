import { createClient } from '@supabase/supabase-js';

export type Profile = { playerId: string; friendCode: string; nickname: string };
export type FriendEdge = { requesterId: string; addresseeId: string; status: 'pending' | 'accepted' };
export type Totals = { totalPlayers: number; totalGames: number };
export type AddResult =
  | { ok: true; status: 'pending' | 'accepted'; other: Profile }
  | { ok: false; reason: 'self' | 'missing' | 'unavailable' };

export type DbError = { message: string; code?: string };
export type DbResult = { data: unknown; error: DbError | null };

export type SocialFilter = PromiseLike<DbResult> & {
  eq(column: string, value: string | number): SocialFilter;
  or(filters: string): SocialFilter;
  maybeSingle(): PromiseLike<DbResult>;
};

/** The slice of supabase-js this server uses. Both key formats go through createClient. */
export type SocialDb = {
  rpc(fn: string, args: Record<string, unknown>): PromiseLike<DbResult>;
  from(table: string): {
    select(columns: string): SocialFilter;
    insert(row: Record<string, unknown>): PromiseLike<DbResult>;
    update(row: Record<string, unknown>): SocialFilter;
    delete(): SocialFilter;
  };
};

export interface SocialRepo {
  loadTotals(): Promise<Totals | null>;
  increment(players: number, games: number): Promise<Totals | null>;
  getProfile(playerId: string): Promise<Profile | null>;
  getByCode(code: string): Promise<Profile | null>;
  insertProfile(profile: Profile): Promise<'ok' | 'code_taken' | 'failed'>;
  updateProfile(playerId: string, nickname: string): Promise<void>;
  edges(playerId: string): Promise<FriendEdge[]>;
  edgeBetween(a: string, b: string): Promise<FriendEdge | null>;
  insertPending(from: string, to: string): Promise<'ok' | 'conflict' | 'failed'>;
  setAccepted(a: string, b: string): Promise<void>;
  deleteBetween(a: string, b: string): Promise<void>;
}

const FLUSH_MS = 3_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export function cleanProfileId(value: unknown): string {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  return UUID.test(trimmed) ? trimmed.toLowerCase() : '';
}

export function normalizeFriendCode(value: unknown): string {
  if (typeof value !== 'string') return '';
  const compact = value.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const digits = compact.startsWith('YAP') ? compact.slice(3) : compact;
  return /^\d{4}$/.test(digits) ? `YAP-${digits}` : '';
}

export function newFriendCode(random: () => number = Math.random): string {
  return `YAP-${String(Math.floor(random() * 10000)).padStart(4, '0')}`;
}

export function readTotals(data: unknown): Totals | null {
  const row = Array.isArray(data) ? data[0] : data;
  if (!row || typeof row !== 'object') return null;
  const totalPlayers = Number((row as { total_players?: unknown }).total_players);
  const totalGames = Number((row as { total_games?: unknown }).total_games);
  if (!Number.isFinite(totalPlayers) || !Number.isFinite(totalGames)) return null;
  return { totalPlayers, totalGames };
}

/** In-memory totals plus a debounced flush. The snapshot includes notes that have not reached the database yet. */
export class SiteCounters {
  private totals: Totals = { totalPlayers: 0, totalGames: 0 };
  private pending = { players: 0, games: 0 };
  private seen = new Set<string>();
  private chain: Promise<void> = Promise.resolve();
  private loaded: Promise<void> | null = null;

  constructor(private readonly repo: Pick<SocialRepo, 'loadTotals' | 'increment'> | null) {}

  load(): Promise<void> {
    if (!this.repo) return Promise.resolve();
    if (!this.loaded) {
      this.loaded = this.repo
        .loadTotals()
        .then((row) => {
          if (!row) return;
          this.totals = {
            totalPlayers: Math.max(this.totals.totalPlayers, row.totalPlayers),
            totalGames: Math.max(this.totals.totalGames, row.totalGames),
          };
        })
        .catch(() => undefined);
    }
    return this.loaded;
  }

  notePlayer(profileId: string): boolean {
    if (!profileId || this.seen.has(profileId)) return false;
    this.seen.add(profileId);
    this.pending.players += 1;
    return true;
  }

  noteGame(): void {
    this.pending.games += 1;
  }

  snapshot(): Totals {
    return {
      totalPlayers: this.totals.totalPlayers + this.pending.players,
      totalGames: this.totals.totalGames + this.pending.games,
    };
  }

  due(now: number, last: number): boolean {
    return now - last >= FLUSH_MS;
  }

  flush(): Promise<void> {
    this.chain = this.chain.then(() => this.drain());
    return this.chain;
  }

  private async drain(): Promise<void> {
    if (!this.repo) return;
    const players = this.pending.players;
    const games = this.pending.games;
    if (players === 0 && games === 0) return;
    this.pending = { players: 0, games: 0 };
    try {
      const next = await this.repo.increment(players, games);
      if (!next) throw new Error('increment failed');
      this.totals = next;
    } catch {
      this.pending.players += players;
      this.pending.games += games;
    }
  }
}

export class FriendBook {
  constructor(private readonly repo: SocialRepo) {}

  async touch(playerId: string, nickname: string, preferredCode: string): Promise<Profile | null> {
    try {
      const name = nickname.trim() || 'Player';
      const existing = await this.repo.getProfile(playerId);
      if (existing) {
        if (name !== existing.nickname) {
          await this.repo.updateProfile(playerId, name);
          return { ...existing, nickname: name };
        }
        return existing;
      }
      let code = normalizeFriendCode(preferredCode) || newFriendCode();
      for (let attempt = 0; attempt < 8; attempt += 1) {
        const inserted = await this.repo.insertProfile({ playerId, friendCode: code, nickname: name });
        if (inserted === 'ok') return { playerId, friendCode: code, nickname: name };
        if (inserted === 'code_taken') {
          code = newFriendCode();
          continue;
        }
        return await this.repo.getProfile(playerId);
      }
      return null;
    } catch {
      return null;
    }
  }

  async rename(playerId: string, nickname: string): Promise<void> {
    try {
      if (!playerId || !nickname.trim()) return;
      await this.repo.updateProfile(playerId, nickname.trim());
    } catch {
      /* the live nickname still updates in the match */
    }
  }

  async addByCode(fromId: string, code: string): Promise<AddResult> {
    try {
      const normalized = normalizeFriendCode(code);
      if (!normalized) return { ok: false, reason: 'missing' };
      const other = await this.repo.getByCode(normalized);
      if (!other) return { ok: false, reason: 'missing' };
      return await this.addById(fromId, other.playerId);
    } catch {
      return { ok: false, reason: 'unavailable' };
    }
  }

  async addById(fromId: string, toId: string): Promise<AddResult> {
    try {
      if (!fromId || !toId) return { ok: false, reason: 'missing' };
      if (fromId === toId) return { ok: false, reason: 'self' };
      const other = await this.repo.getProfile(toId);
      if (!other) return { ok: false, reason: 'missing' };
      const edge = await this.repo.edgeBetween(fromId, toId);
      if (edge?.status === 'accepted') return { ok: true, status: 'accepted', other };
      if (edge?.status === 'pending' && edge.requesterId === toId) {
        await this.repo.setAccepted(fromId, toId);
        return { ok: true, status: 'accepted', other };
      }
      if (edge?.status === 'pending') return { ok: true, status: 'pending', other };
      const inserted = await this.repo.insertPending(fromId, toId);
      if (inserted === 'ok') return { ok: true, status: 'pending', other };
      const again = await this.repo.edgeBetween(fromId, toId);
      if (again?.status === 'accepted') return { ok: true, status: 'accepted', other };
      if (again?.status === 'pending' && again.requesterId === toId) {
        await this.repo.setAccepted(fromId, toId);
        return { ok: true, status: 'accepted', other };
      }
      if (again?.status === 'pending') return { ok: true, status: 'pending', other };
      return { ok: false, reason: 'unavailable' };
    } catch {
      return { ok: false, reason: 'unavailable' };
    }
  }

  async respond(playerId: string, otherId: string, accept: boolean): Promise<'accepted' | 'declined' | 'missing'> {
    try {
      const edge = await this.repo.edgeBetween(playerId, otherId);
      if (!edge || edge.status !== 'pending' || edge.addresseeId !== playerId) return 'missing';
      if (accept) {
        await this.repo.setAccepted(playerId, otherId);
        return 'accepted';
      }
      await this.repo.deleteBetween(playerId, otherId);
      return 'declined';
    } catch {
      return 'missing';
    }
  }

  async remove(playerId: string, otherId: string): Promise<boolean> {
    try {
      const edge = await this.repo.edgeBetween(playerId, otherId);
      if (!edge || edge.status !== 'accepted') return false;
      await this.repo.deleteBetween(playerId, otherId);
      return true;
    } catch {
      return false;
    }
  }

  async view(playerId: string): Promise<{ friends: Profile[]; incoming: Profile[] } | null> {
    try {
      const edges = await this.repo.edges(playerId);
      const friends: Profile[] = [];
      const incoming: Profile[] = [];
      for (const edge of edges) {
        const otherId = edge.requesterId === playerId ? edge.addresseeId : edge.requesterId;
        const profile = await this.repo.getProfile(otherId);
        if (!profile) continue;
        if (edge.status === 'accepted') friends.push(profile);
        else if (edge.addresseeId === playerId) incoming.push(profile);
      }
      return { friends, incoming };
    } catch {
      return null;
    }
  }
}

export class MemoryRepo implements SocialRepo {
  totals: Totals = { totalPlayers: 0, totalGames: 0 };
  failIncrement = false;
  private profiles = new Map<string, Profile>();
  private pairs: FriendEdge[] = [];

  async loadTotals(): Promise<Totals | null> {
    return { ...this.totals };
  }

  async increment(players: number, games: number): Promise<Totals | null> {
    if (this.failIncrement) return null;
    this.totals = {
      totalPlayers: this.totals.totalPlayers + players,
      totalGames: this.totals.totalGames + games,
    };
    return { ...this.totals };
  }

  async getProfile(playerId: string): Promise<Profile | null> {
    const profile = this.profiles.get(playerId);
    return profile ? { ...profile } : null;
  }

  async getByCode(code: string): Promise<Profile | null> {
    for (const profile of this.profiles.values()) if (profile.friendCode === code) return { ...profile };
    return null;
  }

  async insertProfile(profile: Profile): Promise<'ok' | 'code_taken' | 'failed'> {
    if (this.profiles.has(profile.playerId)) return 'failed';
    if ([...this.profiles.values()].some((row) => row.friendCode === profile.friendCode)) return 'code_taken';
    this.profiles.set(profile.playerId, { ...profile });
    return 'ok';
  }

  async updateProfile(playerId: string, nickname: string): Promise<void> {
    const profile = this.profiles.get(playerId);
    if (profile) profile.nickname = nickname;
  }

  async edges(playerId: string): Promise<FriendEdge[]> {
    return this.pairs.filter((edge) => edge.requesterId === playerId || edge.addresseeId === playerId).map((edge) => ({ ...edge }));
  }

  async edgeBetween(a: string, b: string): Promise<FriendEdge | null> {
    const edge = this.pairs.find(
      (row) =>
        (row.requesterId === a && row.addresseeId === b) || (row.requesterId === b && row.addresseeId === a),
    );
    return edge ? { ...edge } : null;
  }

  async insertPending(from: string, to: string): Promise<'ok' | 'conflict' | 'failed'> {
    if (await this.edgeBetween(from, to)) return 'conflict';
    this.pairs.push({ requesterId: from, addresseeId: to, status: 'pending' });
    return 'ok';
  }

  async setAccepted(a: string, b: string): Promise<void> {
    const edge = this.pairs.find(
      (row) => (row.requesterId === a && row.addresseeId === b) || (row.requesterId === b && row.addresseeId === a),
    );
    if (edge) edge.status = 'accepted';
  }

  async deleteBetween(a: string, b: string): Promise<void> {
    this.pairs = this.pairs.filter(
      (row) => !((row.requesterId === a && row.addresseeId === b) || (row.requesterId === b && row.addresseeId === a)),
    );
  }
}

function profileOf(row: unknown): Profile | null {
  if (!row || typeof row !== 'object') return null;
  const record = row as { player_id?: unknown; friend_code?: unknown; nickname?: unknown };
  const playerId = cleanProfileId(record.player_id);
  const friendCode = normalizeFriendCode(record.friend_code);
  if (!playerId || !friendCode) return null;
  return { playerId, friendCode, nickname: typeof record.nickname === 'string' ? record.nickname : 'Player' };
}

function edgesOf(data: unknown): FriendEdge[] {
  if (!Array.isArray(data)) return [];
  const edges: FriendEdge[] = [];
  for (const row of data) {
    if (!row || typeof row !== 'object') continue;
    const record = row as { requester_id?: unknown; addressee_id?: unknown; status?: unknown };
    const requesterId = cleanProfileId(record.requester_id);
    const addresseeId = cleanProfileId(record.addressee_id);
    if (!requesterId || !addresseeId) continue;
    if (record.status !== 'pending' && record.status !== 'accepted') continue;
    edges.push({ requesterId, addresseeId, status: record.status });
  }
  return edges;
}

export class SupabaseRepo implements SocialRepo {
  constructor(private readonly db: SocialDb) {}

  async loadTotals(): Promise<Totals | null> {
    const { data, error } = await this.db.from('site_counters').select('total_players,total_games').eq('id', 1).maybeSingle();
    if (error) return null;
    return readTotals(data);
  }

  async increment(players: number, games: number): Promise<Totals | null> {
    const { data, error } = await this.db.rpc('increment_site_counters', { p_players: players, p_games: games });
    if (error) return null;
    return readTotals(data);
  }

  async getProfile(playerId: string): Promise<Profile | null> {
    const { data, error } = await this.db
      .from('player_profiles')
      .select('player_id,friend_code,nickname')
      .eq('player_id', playerId)
      .maybeSingle();
    if (error) return null;
    return profileOf(data);
  }

  async getByCode(code: string): Promise<Profile | null> {
    const { data, error } = await this.db
      .from('player_profiles')
      .select('player_id,friend_code,nickname')
      .eq('friend_code', code)
      .maybeSingle();
    if (error) return null;
    return profileOf(data);
  }

  async insertProfile(profile: Profile): Promise<'ok' | 'code_taken' | 'failed'> {
    const { error } = await this.db.from('player_profiles').insert({
      player_id: profile.playerId,
      friend_code: profile.friendCode,
      nickname: profile.nickname,
      last_seen_at: new Date().toISOString(),
    });
    if (!error) return 'ok';
    if (error.code === '23505' && error.message.toLowerCase().includes('friend_code')) return 'code_taken';
    return 'failed';
  }

  async updateProfile(playerId: string, nickname: string): Promise<void> {
    await this.db
      .from('player_profiles')
      .update({ nickname, last_seen_at: new Date().toISOString() })
      .eq('player_id', playerId);
  }

  async edges(playerId: string): Promise<FriendEdge[]> {
    const { data, error } = await this.db
      .from('friendships')
      .select('requester_id,addressee_id,status')
      .or(`requester_id.eq.${playerId},addressee_id.eq.${playerId}`);
    if (error) return [];
    return edgesOf(data);
  }

  async edgeBetween(a: string, b: string): Promise<FriendEdge | null> {
    const { data, error } = await this.db
      .from('friendships')
      .select('requester_id,addressee_id,status')
      .or(`and(requester_id.eq.${a},addressee_id.eq.${b}),and(requester_id.eq.${b},addressee_id.eq.${a})`)
      .maybeSingle();
    if (error) return null;
    return edgesOf(data ? [data] : [])[0] ?? null;
  }

  async insertPending(from: string, to: string): Promise<'ok' | 'conflict' | 'failed'> {
    const { error } = await this.db.from('friendships').insert({
      requester_id: from,
      addressee_id: to,
      status: 'pending',
    });
    if (!error) return 'ok';
    if (error.code === '23505') return 'conflict';
    return 'failed';
  }

  async setAccepted(a: string, b: string): Promise<void> {
    await this.db
      .from('friendships')
      .update({ status: 'accepted', updated_at: new Date().toISOString() })
      .or(`and(requester_id.eq.${a},addressee_id.eq.${b}),and(requester_id.eq.${b},addressee_id.eq.${a})`);
  }

  async deleteBetween(a: string, b: string): Promise<void> {
    await this.db
      .from('friendships')
      .delete()
      .or(`and(requester_id.eq.${a},addressee_id.eq.${b}),and(requester_id.eq.${b},addressee_id.eq.${a})`);
  }
}

export function createSocialClient(url: string, serviceRoleKey: string): SocialDb | null {
  if (!url || !serviceRoleKey) return null;
  try {
    return createClient(url, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    }) as unknown as SocialDb;
  } catch {
    return null;
  }
}

/** Supabase when both env vars are set, otherwise an in-memory store that never throws. */
export function openSocial(url: string, serviceRoleKey: string): SocialRepo {
  const client = createSocialClient(url, serviceRoleKey);
  return client ? new SupabaseRepo(client) : new MemoryRepo();
}
