import { Database } from "bun:sqlite";
import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { existsSync, mkdirSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type {
  AutoMixSeedConfig,
  ChatMessage,
  ChatMessageReactionSummary,
  FavoriteTrack,
  MemberRole,
  OfficePlaylistAccent,
  OfficePlaylistDetail,
  OfficePlaylistTrack,
  QueueTrack,
  RecentTrackResult,
  RoomFavoriteTrack,
  RoomGifItem,
  SearchResult,
  TrackMood,
} from "./types.ts";

export interface ChatMediaRecord {
  id: string;
  messageId: number | null;
  kind: "image" | "voice";
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: number;
  expiresAt: number;
  deletedAt: number | null;
}

export const ROLE_INACTIVITY_TTL_MS = 3 * 60 * 60 * 1000; // 3 hours

export type RoleSessionSource = "passcode" | "manual" | "admin_token";

export interface RoleSessionRecord {
  clientId: string;
  role: MemberRole;
  source: RoleSessionSource;
  bootId?: string;
  grantedAt: number;
  lastActiveAt: number;
  expiresAt: number;
}
import type { TriviaPresetItem } from "./trivia/types.ts";
import type {
  RhythmBeatmap,
  RhythmScoreSubmission,
  RhythmScoreEntry,
  RankedSongSummary,
  GlobalUserRanking,
} from "./rhythm/types.ts";

export interface TopTrackResult extends SearchResult {
  playCount: number;
  lastPlayedAt?: number;
}

export interface CachedTrackMetadata {
  id: string;
  provider: string;
  title: string;
  artist: string;
  genre?: string;
  mood: "hype" | "lofi" | "romance" | "galau";
  tags: string[];
  source: string;
  updatedAt: number;
}

const TEST_REQUESTERS = new Set([
  "sarah dev",
  "alex host",
  "alex coworker",
  "office dj",
  "tester",
  "test user",
]);

const TEST_CLIENT_IDS = new Set([
  "c_sarah",
  "c_alex",
  "test_coworker_1",
  "test_client",
]);

const TEST_TITLES = new Set([
  "office chill anthem",
  "synthwave beats to focus",
  "lagu test",
]);

const TEST_ARTISTS = new Set([
  "the developers",
  "synthmaster",
  "artis test",
]);

export function isTestingTrack(track?: {
  id?: string;
  title?: string;
  artist?: string;
  thumbnail?: string;
  requestedBy?: string;
  clientId?: string;
} | null): boolean {
  if (!track) return false;
  const id = (track.id || "").trim().toLowerCase();
  const title = (track.title || "").trim().toLowerCase();
  const artist = (track.artist || "").trim().toLowerCase();
  const thumb = (track.thumbnail || "").trim().toLowerCase();
  const reqBy = (track.requestedBy || "").trim().toLowerCase();
  const clientId = (track.clientId || "").trim().toLowerCase();

  if (id.startsWith("test")) return true;
  if (TEST_TITLES.has(title) || title.includes("lagu test") || title.includes("test track") || title.includes("testing")) return true;
  if (TEST_ARTISTS.has(artist)) return true;
  if (thumb.includes("example.com")) return true;
  if (TEST_REQUESTERS.has(reqBy)) return true;
  if (TEST_CLIENT_IDS.has(clientId)) return true;
  return false;
}

const NOT_TESTING_TRACK_SQL = `(
  lower(id) NOT LIKE 'test%'
  AND lower(title) NOT IN ('office chill anthem', 'synthwave beats to focus', 'lagu test')
  AND lower(title) NOT LIKE '%lagu test%'
  AND lower(title) NOT LIKE '%test track%'
  AND lower(title) NOT LIKE '%testing%'
  AND lower(artist) NOT IN ('the developers', 'synthmaster', 'artis test')
  AND lower(COALESCE(thumbnail, '')) NOT LIKE '%example.com%'
  AND lower(COALESCE(requested_by, '')) NOT IN ('sarah dev', 'alex host', 'alex coworker', 'office dj', 'tester', 'test user')
  AND lower(COALESCE(client_id, '')) NOT IN ('c_sarah', 'c_alex', 'test_coworker_1', 'test_client')
)`;

class JukeboxDatabase {
  private db: Database;
  private readonly dbPath: string;
  private clearQueueStmt!: ReturnType<Database["prepare"]>;
  private saveQueueStmt!: ReturnType<Database["prepare"]>;
  private loadQueueStmt!: ReturnType<Database["prepare"]>;
  private saveNowPlayingStmt!: ReturnType<Database["prepare"]>;
  private loadNowPlayingStmt!: ReturnType<Database["prepare"]>;
  private recordTrackStmt!: ReturnType<Database["prepare"]>;
  private saveMetaStmt!: ReturnType<Database["prepare"]>;
  private getMetaStmt!: ReturnType<Database["prepare"]>;
  private getMetadataStmt!: ReturnType<Database["prepare"]>;
  private getMetadataByArtistTitleStmt!: ReturnType<Database["prepare"]>;
  private saveMetadataStmt!: ReturnType<Database["prepare"]>;
  private saveChatMessageStmt!: ReturnType<Database["prepare"]>;

  constructor() {
    const isTestEnv =
      process.env.NODE_ENV === "test" ||
      process.env.BUN_ENV === "test" ||
      process.argv.some((arg) => arg === "test" || arg.endsWith(".test.ts"));
    const defaultPath = isTestEnv ? ":memory:" : join(process.cwd(), "data", "jukebox.db");
    const dbPath = process.env.JUKEBOX_DB_PATH || defaultPath;
    this.dbPath = dbPath;

    if (dbPath !== ":memory:") {
      const dir = dirname(dbPath);
      if (dir && dir !== "." && dir !== "/" && dir !== "\\" && !existsSync(dir)) {
        mkdirSync(dir, { recursive: true });
      }
    }

    this.db = new Database(dbPath);
    if (dbPath !== ":memory:") {
      this.db.run("PRAGMA journal_mode = WAL;");
    }
    this.initTables();
    this.initStatements();
    this.purgeTestingTracks();
  }

  public getDataDir(): string | null {
    if (!this.dbPath || this.dbPath === ":memory:") return null;
    return dirname(this.dbPath);
  }

  private initStatements() {
    this.clearQueueStmt = this.db.prepare("DELETE FROM queue_items");
    this.saveQueueStmt = this.db.prepare(`
      INSERT INTO queue_items (
        queue_id, id, provider, permalink, title, artist,
        thumbnail, duration, requested_by, requested_by_client_id, requested_at,
        votes, voters_json, voted_ips_json, status, fallback_count, position
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);
    this.loadQueueStmt = this.db.prepare("SELECT * FROM queue_items ORDER BY position ASC");

    this.saveNowPlayingStmt = this.db.prepare(`
      INSERT INTO now_playing (id, track_json, seek_time, duration, updated_at)
      VALUES (1, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        track_json = excluded.track_json,
        seek_time = excluded.seek_time,
        duration = excluded.duration,
        updated_at = excluded.updated_at
    `);
    this.loadNowPlayingStmt = this.db.prepare(
      "SELECT track_json, seek_time, duration FROM now_playing WHERE id = 1"
    );

    this.recordTrackStmt = this.db.prepare(`
      INSERT INTO track_stats (
        id, provider, permalink, title, artist,
        thumbnail, duration, requested_by, client_id, played_at,
        votes_count, reactions_count, was_vibe_skipped, was_auto_dj, mood
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    this.saveMetaStmt = this.db.prepare(`
      INSERT INTO server_meta (key, value)
      VALUES (?, ?)
      ON CONFLICT(key) DO UPDATE SET value = excluded.value
    `);

    this.getMetaStmt = this.db.prepare("SELECT value FROM server_meta WHERE key = ?");

    this.getMetadataStmt = this.db.prepare(
      "SELECT * FROM track_metadata_cache WHERE id = ?"
    );
    this.getMetadataByArtistTitleStmt = this.db.prepare(
      "SELECT * FROM track_metadata_cache WHERE lower(artist) = ? AND lower(title) = ? LIMIT 1"
    );
    this.saveMetadataStmt = this.db.prepare(`
      INSERT INTO track_metadata_cache (
        id, provider, title, artist, genre, mood, tags_json, source, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(id) DO UPDATE SET
        title = excluded.title,
        artist = excluded.artist,
        genre = excluded.genre,
        mood = excluded.mood,
        tags_json = excluded.tags_json,
        source = excluded.source,
        updated_at = excluded.updated_at
    `);

    this.saveChatMessageStmt = this.db.prepare(`
      INSERT INTO chat_messages (
        client_id, nickname, role, category, type, text, metadata_json, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
  }

  private initTables() {
    // 1. Persistent Active Queue
    this.db.run(`
      CREATE TABLE IF NOT EXISTS queue_items (
        queue_id TEXT PRIMARY KEY,
        id TEXT NOT NULL,
        provider TEXT NOT NULL,
        permalink TEXT,
        title TEXT NOT NULL,
        artist TEXT NOT NULL,
        thumbnail TEXT,
        duration INTEGER NOT NULL,
        requested_by TEXT NOT NULL,
        requested_by_client_id TEXT,
        requested_at INTEGER NOT NULL,
        votes INTEGER NOT NULL DEFAULT 1,
        voters_json TEXT NOT NULL DEFAULT '[]',
        voted_ips_json TEXT NOT NULL DEFAULT '[]',
        status TEXT NOT NULL DEFAULT 'pending',
        fallback_count INTEGER DEFAULT 0,
        position INTEGER NOT NULL
      );
    `);

    try {
      this.db.run("ALTER TABLE queue_items ADD COLUMN requested_by_client_id TEXT");
    } catch {}

    // 2. Persistent Now Playing Track
    this.db.run(`
      CREATE TABLE IF NOT EXISTS now_playing (
        id INTEGER PRIMARY KEY CHECK (id = 1),
        track_json TEXT,
        seek_time REAL DEFAULT 0,
        duration REAL DEFAULT 0,
        updated_at INTEGER NOT NULL
      );
    `);

    // 3. Track Play & Request Statistics (For Office Top Hits & Recents)
    this.db.run(`
      CREATE TABLE IF NOT EXISTS track_stats (
        id TEXT NOT NULL,
        provider TEXT NOT NULL,
        permalink TEXT,
        title TEXT NOT NULL,
        artist TEXT NOT NULL,
        thumbnail TEXT,
        duration INTEGER NOT NULL,
        requested_by TEXT,
        client_id TEXT,
        played_at INTEGER NOT NULL
      );
    `);

    this.db.run(`
      CREATE INDEX IF NOT EXISTS idx_track_stats_id ON track_stats (id);
      CREATE INDEX IF NOT EXISTS idx_track_stats_client ON track_stats (client_id);
      CREATE INDEX IF NOT EXISTS idx_track_stats_played_at ON track_stats (played_at DESC);
    `);

    const trackStatsMigrations = [
      "ALTER TABLE track_stats ADD COLUMN votes_count INTEGER NOT NULL DEFAULT 1",
      "ALTER TABLE track_stats ADD COLUMN reactions_count INTEGER NOT NULL DEFAULT 0",
      "ALTER TABLE track_stats ADD COLUMN was_vibe_skipped INTEGER NOT NULL DEFAULT 0",
      "ALTER TABLE track_stats ADD COLUMN was_auto_dj INTEGER NOT NULL DEFAULT 0",
      "ALTER TABLE track_stats ADD COLUMN mood TEXT",
    ];
    for (const sql of trackStatsMigrations) {
      try {
        this.db.run(sql);
      } catch {}
    }

    // 3b. Unified Arcade Match Results (Trivia, Lyric Bomb, Beat Sprinter)
    this.db.run(`
      CREATE TABLE IF NOT EXISTS arcade_match_results (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        match_id TEXT NOT NULL,
        game_type TEXT NOT NULL,
        client_id TEXT NOT NULL,
        nickname TEXT NOT NULL,
        placement INTEGER NOT NULL,
        score INTEGER NOT NULL DEFAULT 0,
        trophy_points INTEGER NOT NULL DEFAULT 0,
        is_winner INTEGER NOT NULL DEFAULT 0,
        player_count INTEGER NOT NULL DEFAULT 1,
        stats_json TEXT DEFAULT '{}',
        played_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_arcade_results_game_time ON arcade_match_results (game_type, played_at DESC);
      CREATE INDEX IF NOT EXISTS idx_arcade_results_client ON arcade_match_results (client_id, played_at DESC);
      CREATE INDEX IF NOT EXISTS idx_arcade_results_match ON arcade_match_results (match_id);
    `);

    // 4. Server Metadata (auto-dj, passcode, volume, etc.)
    this.db.run(`
      CREATE TABLE IF NOT EXISTS server_meta (
        key TEXT PRIMARY KEY,
        value TEXT NOT NULL
      );
    `);

    // 5. Rhythm Beatmaps Cache
    this.db.run(`
      CREATE TABLE IF NOT EXISTS rhythm_beatmaps (
        track_id TEXT NOT NULL,
        difficulty TEXT NOT NULL,
        bpm REAL NOT NULL,
        beatmap_json TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (track_id, difficulty)
      );
    `);

    // 6. Rhythm Scores & Leaderboard
    this.db.run(`
      CREATE TABLE IF NOT EXISTS rhythm_scores (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        track_id TEXT NOT NULL,
        track_title TEXT NOT NULL,
        track_artist TEXT NOT NULL,
        track_thumbnail TEXT,
        client_id TEXT NOT NULL,
        nickname TEXT NOT NULL,
        score INTEGER NOT NULL,
        accuracy REAL NOT NULL,
        max_combo INTEGER NOT NULL,
        grade TEXT NOT NULL,
        hits_300 INTEGER NOT NULL,
        hits_200 INTEGER NOT NULL,
        hits_100 INTEGER NOT NULL,
        hits_50 INTEGER NOT NULL,
        misses INTEGER NOT NULL,
        difficulty TEXT NOT NULL DEFAULT 'normal',
        created_at INTEGER NOT NULL
      );

      CREATE INDEX IF NOT EXISTS idx_rhythm_scores_track ON rhythm_scores (track_id, score DESC);
      CREATE INDEX IF NOT EXISTS idx_rhythm_scores_client ON rhythm_scores (client_id);
      CREATE INDEX IF NOT EXISTS idx_rhythm_scores_created ON rhythm_scores (created_at DESC);
    `);

    // 7. Track Metadata Cache (MusicBrainz CC0 / Last.fm / Source of Truth)
    this.db.run(`
      CREATE TABLE IF NOT EXISTS track_metadata_cache (
        id TEXT PRIMARY KEY,
        provider TEXT NOT NULL,
        title TEXT NOT NULL,
        artist TEXT NOT NULL,
        genre TEXT,
        mood TEXT NOT NULL,
        tags_json TEXT NOT NULL DEFAULT '[]',
        source TEXT NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_track_metadata_mood ON track_metadata_cache (mood);
      CREATE INDEX IF NOT EXISTS idx_track_metadata_artist_title ON track_metadata_cache (artist, title);
    `);

    // 8. Trivia Presets Table
    this.db.run(`
      CREATE TABLE IF NOT EXISTS trivia_presets (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT,
        icon TEXT,
        type TEXT NOT NULL,
        playlist_id TEXT,
        is_builtin INTEGER DEFAULT 0,
        is_enabled INTEGER DEFAULT 1,
        sort_order INTEGER DEFAULT 0,
        cached_songs_json TEXT,
        last_synced_at INTEGER DEFAULT 0,
        updated_at INTEGER NOT NULL
      );
    `);
    this.seedDefaultTriviaPresets();

    // 9. Persistent Chat Messages & Activity Log Table
    this.db.run(`
      CREATE TABLE IF NOT EXISTS chat_messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        client_id TEXT,
        nickname TEXT NOT NULL,
        role TEXT NOT NULL DEFAULT 'member',
        category TEXT NOT NULL,
        type TEXT NOT NULL,
        text TEXT NOT NULL,
        metadata_json TEXT DEFAULT '{}',
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_chat_messages_id_desc ON chat_messages (id DESC);
      CREATE INDEX IF NOT EXISTS idx_chat_messages_cat_id ON chat_messages (category, id DESC);
      CREATE INDEX IF NOT EXISTS idx_chat_messages_created ON chat_messages (created_at DESC);
    `);

    // 10. Local-First Shared Room GIF Library
    this.db.run(`
      CREATE TABLE IF NOT EXISTS room_gifs (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        url TEXT NOT NULL UNIQUE,
        preview_url TEXT,
        title TEXT NOT NULL DEFAULT '',
        tags TEXT NOT NULL DEFAULT '',
        provider TEXT NOT NULL DEFAULT 'link',
        added_by TEXT,
        use_count INTEGER NOT NULL DEFAULT 1,
        last_used_at INTEGER NOT NULL,
        created_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_room_gifs_used ON room_gifs (use_count DESC, last_used_at DESC);
    `);

    // 11. Persistent Role Sessions (3-hour sliding inactivity + sessionToken binding)
    this.db.run(`
      CREATE TABLE IF NOT EXISTS role_sessions (
        client_id TEXT PRIMARY KEY,
        session_token_hash TEXT NOT NULL,
        role TEXT NOT NULL,
        source TEXT NOT NULL,
        boot_id TEXT,
        granted_at INTEGER NOT NULL,
        last_active_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_role_sessions_expires ON role_sessions (expires_at);
    `);

    // 12. Shared Office Playlists & Tracks
    this.db.run(`
      CREATE TABLE IF NOT EXISTS office_playlists (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        description TEXT NOT NULL DEFAULT '',
        icon TEXT NOT NULL DEFAULT 'list-music',
        accent_color TEXT NOT NULL DEFAULT 'lime',
        is_collaborative INTEGER NOT NULL DEFAULT 1,
        source_type TEXT NOT NULL DEFAULT 'manual',
        auto_seed_json TEXT,
        created_by_client_id TEXT,
        created_by_name TEXT NOT NULL DEFAULT 'Host DJ',
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_office_playlists_updated ON office_playlists (updated_at DESC);

      CREATE TABLE IF NOT EXISTS office_playlist_tracks (
        playlist_id TEXT NOT NULL,
        track_id TEXT NOT NULL,
        provider TEXT NOT NULL,
        permalink TEXT,
        title TEXT NOT NULL,
        artist TEXT NOT NULL,
        thumbnail TEXT,
        duration INTEGER NOT NULL DEFAULT 0,
        added_by_client_id TEXT,
        added_by_name TEXT,
        position INTEGER NOT NULL DEFAULT 0,
        added_at INTEGER NOT NULL,
        PRIMARY KEY (playlist_id, track_id)
      );
      CREATE INDEX IF NOT EXISTS idx_office_playlist_tracks_pos ON office_playlist_tracks (playlist_id, position ASC);

      CREATE TABLE IF NOT EXISTS client_favorites (
        client_id TEXT NOT NULL,
        track_id TEXT NOT NULL,
        provider TEXT NOT NULL,
        permalink TEXT,
        title TEXT NOT NULL,
        artist TEXT NOT NULL,
        thumbnail TEXT,
        duration INTEGER NOT NULL DEFAULT 0,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (client_id, track_id)
      );
      CREATE INDEX IF NOT EXISTS idx_client_favorites_track ON client_favorites (track_id);
      CREATE INDEX IF NOT EXISTS idx_client_favorites_created ON client_favorites (client_id, created_at DESC);

      -- 13. Compressed Chat Media Storage (TTL + Disk Cap Index)
      CREATE TABLE IF NOT EXISTS chat_media (
        id TEXT PRIMARY KEY,
        message_id INTEGER,
        kind TEXT NOT NULL,
        file_name TEXT NOT NULL,
        mime_type TEXT NOT NULL,
        size_bytes INTEGER NOT NULL,
        created_at INTEGER NOT NULL,
        expires_at INTEGER NOT NULL,
        deleted_at INTEGER
      );
      CREATE INDEX IF NOT EXISTS idx_chat_media_expires ON chat_media (deleted_at, expires_at ASC);
      CREATE INDEX IF NOT EXISTS idx_chat_media_created ON chat_media (deleted_at, created_at ASC);
      CREATE INDEX IF NOT EXISTS idx_chat_media_message ON chat_media (message_id);

      -- 14. Per-Message Emoji Reactions
      CREATE TABLE IF NOT EXISTS chat_message_reactions (
        message_id INTEGER NOT NULL,
        emoji TEXT NOT NULL,
        client_id TEXT NOT NULL,
        nickname TEXT NOT NULL,
        created_at INTEGER NOT NULL,
        PRIMARY KEY (message_id, emoji, client_id)
      );
      CREATE INDEX IF NOT EXISTS idx_chat_reactions_msg ON chat_message_reactions (message_id, created_at ASC);
    `);
  }

  public purgeTestingTracks(): void {
    try {
      this.db.run(`DELETE FROM track_stats WHERE NOT ${NOT_TESTING_TRACK_SQL}`);
      this.db.run(`
        DELETE FROM queue_items
        WHERE lower(id) LIKE 'test%'
           OR lower(title) IN ('office chill anthem', 'synthwave beats to focus', 'lagu test')
           OR lower(title) LIKE '%lagu test%'
           OR lower(title) LIKE '%test track%'
           OR lower(title) LIKE '%testing%'
           OR lower(artist) IN ('the developers', 'synthmaster', 'artis test')
           OR lower(COALESCE(thumbnail, '')) LIKE '%example.com%'
           OR lower(COALESCE(requested_by, '')) IN ('sarah dev', 'alex host', 'alex coworker', 'office dj', 'tester', 'test user')
      `);
      this.db.run(`
        DELETE FROM rhythm_scores
        WHERE lower(track_id) LIKE 'test%'
           OR lower(track_title) IN ('office chill anthem', 'synthwave beats to focus', 'lagu test')
           OR lower(track_title) LIKE '%lagu test%'
           OR lower(track_title) LIKE '%test track%'
           OR lower(track_title) LIKE '%testing%'
      `);
      this.db.run(`
        DELETE FROM chat_messages
        WHERE lower(nickname) IN ('tester', 'test user', 'sarah dev', 'alex host')
           OR lower(text) LIKE '%test%'
           OR lower(COALESCE(client_id, '')) LIKE 'test%'
      `);

      const np = this.loadNowPlaying();
      if (np?.track && isTestingTrack(np.track)) {
        this.saveNowPlaying(null, 0, 0);
      }
    } catch (err) {
      console.warn("[db] purgeTestingTracks warning:", err);
    }
  }

  // --- Queue Persistence ---

  public saveQueue(items: QueueTrack[]) {
    const cleanItems = items.filter((t) => !isTestingTrack(t));
    const tx = this.db.transaction((tracks: QueueTrack[]) => {
      this.clearQueueStmt.run();

      for (let i = 0; i < tracks.length; i++) {
        const t = tracks[i];
        this.saveQueueStmt.run(
          t.queueId,
          t.id,
          t.provider,
          t.permalink || null,
          t.title,
          t.artist,
          t.thumbnail || null,
          t.duration || 0,
          t.requestedBy || "Anonymous",
          t.requestedByClientId || t.voters?.[0]?.clientId || null,
          t.requestedAt || Date.now(),
          t.votes || 1,
          JSON.stringify(t.voters || []),
          JSON.stringify(t.votedIps || []),
          t.status || "pending",
          t.fallbackCount || 0,
          i
        );
      }
    });

    try {
      tx(cleanItems);
    } catch (err) {
      console.error("[db] Error saving queue:", err);
    }
  }

  public loadQueue(): QueueTrack[] {
    try {
      const rows = this.loadQueueStmt.all() as any[];

      return rows
        .map((r) => {
          const voters = JSON.parse(r.voters_json || "[]");
          return {
            queueId: r.queue_id,
            id: r.id,
            provider: r.provider,
            permalink: r.permalink || undefined,
            title: r.title,
            artist: r.artist,
            thumbnail: r.thumbnail || "",
            duration: r.duration,
            requestedBy: r.requested_by,
            requestedByClientId: r.requested_by_client_id || voters[0]?.clientId || undefined,
            requestedAt: r.requested_at,
            votes: r.votes,
            voters,
            votedIps: JSON.parse(r.voted_ips_json || "[]"),
            status: r.status,
            fallbackCount: r.fallback_count || 0,
          };
        })
        .filter((t) => !isTestingTrack(t));
    } catch (err) {
      console.error("[db] Error loading queue:", err);
      return [];
    }
  }

  // --- Now Playing Persistence ---

  public saveNowPlaying(track: QueueTrack | null, currentTime: number = 0, duration: number = 0) {
    try {
      const safeTrack = track && !isTestingTrack(track) ? track : null;
      this.saveNowPlayingStmt.run(
        safeTrack ? JSON.stringify(safeTrack) : null,
        currentTime,
        duration,
        Date.now()
      );
    } catch (err) {
      console.error("[db] Error saving now playing:", err);
    }
  }

  public loadNowPlaying(): { track: QueueTrack | null; currentTime: number; duration: number } | null {
    try {
      const row = this.loadNowPlayingStmt.get() as any;
      if (!row || !row.track_json) return null;

      const track = JSON.parse(row.track_json) as QueueTrack;
      if (isTestingTrack(track)) return null;
      return {
        track,
        currentTime: row.seek_time || 0,
        duration: row.duration || track.duration || 0,
      };
    } catch (err) {
      console.error("[db] Error loading now playing:", err);
      return null;
    }
  }

  // --- Track History & Play Count Statistics ---

  public recordTrackPlayed(
    track: QueueTrack,
    clientIdOrOptions?:
      | string
      | {
          clientId?: string;
          reactionsCount?: number;
          wasVibeSkipped?: boolean;
          wasAutoDj?: boolean;
          playedAt?: number;
        }
  ) {
    const opts =
      typeof clientIdOrOptions === "string"
        ? { clientId: clientIdOrOptions }
        : clientIdOrOptions || {};
    const resolvedClientId =
      opts.clientId ||
      track.requestedByClientId ||
      (track.voters && track.voters[0]?.clientId) ||
      undefined;
    if (isTestingTrack({ ...track, clientId: resolvedClientId })) {
      return;
    }
    const votesCount = Math.max(1, Math.round(Number(track.votes || 1)));
    const reactionsCount = Math.max(0, Math.round(Number(opts.reactionsCount || 0)));
    const wasVibeSkipped = opts.wasVibeSkipped ? 1 : 0;
    const wasAutoDj = opts.wasAutoDj ? 1 : 0;
    const mood = track.mood || null;
    const playedAt =
      typeof opts.playedAt === "number" && Number.isFinite(opts.playedAt)
        ? Math.round(opts.playedAt)
        : Date.now();

    try {
      this.recordTrackStmt.run(
        track.id,
        track.provider,
        track.permalink || null,
        track.title,
        track.artist,
        track.thumbnail || null,
        track.duration || 0,
        track.requestedBy || "Auto-DJ 🎧",
        resolvedClientId || null,
        playedAt,
        votesCount,
        reactionsCount,
        wasVibeSkipped,
        wasAutoDj,
        mood
      );
    } catch (err) {
      console.error("[db] Error recording track stats:", err);
    }
  }

  public getTopTracks(limit: number = 30): TopTrackResult[] {
    try {
      const rows = this.db
        .query(`
          SELECT 
            id, provider, permalink, title, artist, thumbnail, duration,
            COUNT(*) as play_count,
            MAX(played_at) as last_played_at
          FROM track_stats
          WHERE ${NOT_TESTING_TRACK_SQL}
          GROUP BY id
          ORDER BY play_count DESC, last_played_at DESC
          LIMIT ?
        `)
        .all(limit) as any[];

      return rows.map((r) => ({
        id: r.id,
        provider: r.provider,
        permalink: r.permalink || undefined,
        title: r.title,
        artist: r.artist,
        thumbnail: r.thumbnail || "",
        duration: r.duration,
        playCount: r.play_count,
        lastPlayedAt: r.last_played_at,
      }));
    } catch (err) {
      console.error("[db] Error getting top tracks:", err);
      return [];
    }
  }

  public getRecentTracks(
    clientIdOrOptions?: string | { clientId?: string; query?: string; limit?: number },
    limitArg: number = 30
  ): RecentTrackResult[] {
    try {
      const opts =
        typeof clientIdOrOptions === "object" && clientIdOrOptions !== null
          ? clientIdOrOptions
          : { clientId: clientIdOrOptions, limit: limitArg };
      const clientId = opts.clientId?.trim() || undefined;
      const query = opts.query?.trim().toLowerCase() || "";
      const safeLimit = Math.min(100, Math.max(1, Number(opts.limit ?? limitArg) || 30));

      const whereParts: string[] = [NOT_TESTING_TRACK_SQL];
      const params: any[] = [];
      if (clientId) {
        whereParts.push("client_id = ?");
        params.push(clientId);
      }
      if (query) {
        const pattern = `%${query}%`;
        whereParts.push("(lower(title) LIKE ? OR lower(artist) LIKE ? OR lower(COALESCE(requested_by, '')) LIKE ?)");
        params.push(pattern, pattern, pattern);
      }

      const sql = `
        WITH scoped_stats AS (
          SELECT
            id, provider, permalink, title, artist, thumbnail, duration,
            requested_by, client_id, played_at
          FROM track_stats
          WHERE ${whereParts.join(" AND ")}
        ),
        latest_per_track AS (
          SELECT
            id, provider, permalink, title, artist, thumbnail, duration,
            COALESCE(requested_by, 'Auto-DJ 🎧') AS last_requested_by,
            client_id AS last_requested_by_client_id,
            MAX(played_at) AS last_played_at
          FROM scoped_stats
          GROUP BY id
          ORDER BY last_played_at DESC
          LIMIT ?
        ),
        room_counts AS (
          SELECT id, COUNT(*) AS play_count
          FROM track_stats
          WHERE ${NOT_TESTING_TRACK_SQL}
          GROUP BY id
        ),
        fav_counts AS (
          SELECT track_id, COUNT(*) AS favorite_count
          FROM client_favorites
          GROUP BY track_id
        )
        SELECT
          lp.*,
          COALESCE(rc.play_count, 1) AS play_count,
          tm.mood AS mood,
          tm.genre AS genre,
          COALESCE(fc.favorite_count, 0) AS favorite_count
        FROM latest_per_track lp
        LEFT JOIN room_counts rc ON rc.id = lp.id
        LEFT JOIN track_metadata_cache tm ON tm.id = lp.id
        LEFT JOIN fav_counts fc ON fc.track_id = lp.id
        ORDER BY lp.last_played_at DESC
      `;

      const rows = this.db.query(sql).all(...params, safeLimit) as any[];

      return rows.map((r) => ({
        id: r.id,
        provider: r.provider,
        permalink: r.permalink || undefined,
        title: r.title,
        artist: r.artist,
        thumbnail: r.thumbnail || "",
        duration: r.duration || 0,
        playCount: r.play_count || 1,
        lastPlayedAt: r.last_played_at || Date.now(),
        lastRequestedBy: r.last_requested_by || "Auto-DJ 🎧",
        lastRequestedByClientId: r.last_requested_by_client_id || undefined,
        mood: r.mood || undefined,
        genre: r.genre || undefined,
        favoriteCount: r.favorite_count || 0,
      }));
    } catch (err) {
      console.error("[db] Error getting recent tracks:", err);
      return [];
    }
  }

  public getTracksByMood(mood: TrackMood, limit: number = 25): Array<TopTrackResult & { mood: TrackMood; genre?: string }> {
    try {
      const safeLimit = Math.min(80, Math.max(1, limit));
      const rows = this.db
        .query(`
          WITH clean_stats AS (
            SELECT
              id, provider, permalink, title, artist, thumbnail, duration,
              COUNT(*) AS play_count,
              MAX(played_at) AS last_played_at
            FROM track_stats
            WHERE ${NOT_TESTING_TRACK_SQL}
            GROUP BY id
          )
          SELECT
            cs.*,
            tm.mood AS mood,
            tm.genre AS genre
          FROM clean_stats cs
          INNER JOIN track_metadata_cache tm ON tm.id = cs.id
          WHERE tm.mood = ?
          ORDER BY cs.play_count DESC, cs.last_played_at DESC
          LIMIT ?
        `)
        .all(mood, safeLimit) as any[];

      return rows.map((r) => ({
        id: r.id,
        provider: r.provider,
        permalink: r.permalink || undefined,
        title: r.title,
        artist: r.artist,
        thumbnail: r.thumbnail || "",
        duration: r.duration || 0,
        playCount: r.play_count || 1,
        lastPlayedAt: r.last_played_at || Date.now(),
        mood: r.mood as TrackMood,
        genre: r.genre || undefined,
      }));
    } catch (err) {
      console.error("[db] Error getting tracks by mood:", err);
      return [];
    }
  }

  // --- Client & Room Favorites Persistence ---

  public syncClientFavorites(clientId: string, tracks: SearchResult[]): FavoriteTrack[] {
    const cleanClientId = clientId.trim();
    if (!cleanClientId || !Array.isArray(tracks) || tracks.length === 0) {
      return this.getClientFavorites(cleanClientId);
    }

    const insertStmt = this.db.prepare(`
      INSERT OR IGNORE INTO client_favorites (
        client_id, track_id, provider, permalink, title, artist, thumbnail, duration, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const now = Date.now();
    const tx = this.db.transaction((items: SearchResult[]) => {
      for (let i = 0; i < items.length; i++) {
        const t = items[i];
        if (!t || !t.id || !t.title || isTestingTrack(t)) continue;
        insertStmt.run(
          cleanClientId,
          t.id,
          t.provider || "yt",
          t.permalink || null,
          t.title,
          t.artist || "Unknown Artist",
          t.thumbnail || "",
          t.duration || 0,
          now - i
        );
      }
    });

    try {
      tx(tracks);
    } catch (err) {
      console.error("[db] Error syncing client favorites:", err);
    }
    return this.getClientFavorites(cleanClientId);
  }

  public setClientFavorite(clientId: string, track: SearchResult, isFavorite: boolean): void {
    const cleanClientId = clientId.trim();
    if (!cleanClientId || !track?.id || isTestingTrack(track)) return;
    try {
      if (isFavorite) {
        this.db
          .prepare(`
            INSERT INTO client_favorites (
              client_id, track_id, provider, permalink, title, artist, thumbnail, duration, created_at
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(client_id, track_id) DO UPDATE SET
              title = excluded.title,
              artist = excluded.artist,
              thumbnail = excluded.thumbnail,
              duration = excluded.duration,
              permalink = excluded.permalink
          `)
          .run(
            cleanClientId,
            track.id,
            track.provider || "yt",
            track.permalink || null,
            track.title || "Untitled",
            track.artist || "Unknown Artist",
            track.thumbnail || "",
            track.duration || 0,
            Date.now()
          );
      } else {
        this.db
          .prepare("DELETE FROM client_favorites WHERE client_id = ? AND track_id = ?")
          .run(cleanClientId, track.id);
      }
    } catch (err) {
      console.error("[db] Error updating client favorite:", err);
    }
  }

  public getClientFavorites(clientId: string, limit: number = 100): FavoriteTrack[] {
    const cleanClientId = clientId.trim();
    if (!cleanClientId) return [];
    try {
      const rows = this.db
        .query(`
          WITH fav_counts AS (
            SELECT track_id, COUNT(*) AS star_count
            FROM client_favorites
            GROUP BY track_id
          )
          SELECT
            cf.track_id AS id,
            cf.provider,
            cf.permalink,
            cf.title,
            cf.artist,
            cf.thumbnail,
            cf.duration,
            cf.created_at,
            COALESCE(fc.star_count, 1) AS star_count,
            tm.mood AS mood,
            tm.genre AS genre
          FROM client_favorites cf
          LEFT JOIN fav_counts fc ON fc.track_id = cf.track_id
          LEFT JOIN track_metadata_cache tm ON tm.id = cf.track_id
          WHERE cf.client_id = ?
          ORDER BY cf.created_at DESC
          LIMIT ?
        `)
        .all(cleanClientId, limit) as any[];

      return rows
        .map((r) => ({
          id: r.id,
          provider: r.provider,
          permalink: r.permalink || undefined,
          title: r.title,
          artist: r.artist,
          thumbnail: r.thumbnail || "",
          duration: r.duration || 0,
          createdAt: r.created_at || Date.now(),
          starCount: r.star_count || 1,
          mood: r.mood || undefined,
          genre: r.genre || undefined,
        }))
        .filter((t) => !isTestingTrack(t));
    } catch (err) {
      console.error("[db] Error getting client favorites:", err);
      return [];
    }
  }

  public getRoomFavorites(limit: number = 50): RoomFavoriteTrack[] {
    try {
      const rows = this.db
        .query(`
          SELECT
            cf.track_id AS id,
            cf.provider,
            cf.permalink,
            cf.title,
            cf.artist,
            cf.thumbnail,
            cf.duration,
            COUNT(DISTINCT cf.client_id) AS star_count,
            MAX(cf.created_at) AS last_starred_at,
            tm.mood AS mood,
            tm.genre AS genre
          FROM client_favorites cf
          LEFT JOIN track_metadata_cache tm ON tm.id = cf.track_id
          GROUP BY cf.track_id
          ORDER BY star_count DESC, last_starred_at DESC
          LIMIT ?
        `)
        .all(limit) as any[];

      return rows
        .map((r) => ({
          id: r.id,
          provider: r.provider,
          permalink: r.permalink || undefined,
          title: r.title,
          artist: r.artist,
          thumbnail: r.thumbnail || "",
          duration: r.duration || 0,
          starCount: r.star_count || 1,
          lastStarredAt: r.last_starred_at || Date.now(),
          mood: r.mood || undefined,
          genre: r.genre || undefined,
        }))
        .filter((t) => !isTestingTrack(t));
    } catch (err) {
      console.error("[db] Error getting room favorites:", err);
      return [];
    }
  }

  // --- Shared Office Playlists Persistence ---

  private mapOfficePlaylistRow(row: any, tracks: OfficePlaylistTrack[]): OfficePlaylistDetail {
    let autoSeed: AutoMixSeedConfig | undefined = undefined;
    if (row.auto_seed_json) {
      try {
        autoSeed = JSON.parse(row.auto_seed_json) as AutoMixSeedConfig;
      } catch {}
    }

    const coverThumbnails = tracks
      .map((t) => t.thumbnail)
      .filter((t): t is string => Boolean(t))
      .slice(0, 4);

    return {
      id: row.id,
      name: row.name,
      description: row.description || "",
      icon: row.icon || "list-music",
      accentColor: (row.accent_color || "lime") as OfficePlaylistAccent,
      isCollaborative: Boolean(row.is_collaborative),
      sourceType: (row.source_type || "manual") as "manual" | "auto_mix" | "imported",
      trackCount: tracks.length,
      coverThumbnails,
      createdByClientId: row.created_by_client_id || undefined,
      createdByName: row.created_by_name || "Host DJ",
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      isAutoGenerated: false,
      tracks,
      autoSeed,
    };
  }

  private getPlaylistTracksMap(): Map<string, OfficePlaylistTrack[]> {
    const map = new Map<string, OfficePlaylistTrack[]>();
    const rows = this.db
      .query("SELECT * FROM office_playlist_tracks ORDER BY playlist_id ASC, position ASC, added_at ASC")
      .all() as any[];

    for (const r of rows) {
      const track: OfficePlaylistTrack = {
        id: r.track_id,
        provider: r.provider,
        permalink: r.permalink || undefined,
        title: r.title,
        artist: r.artist,
        thumbnail: r.thumbnail || "",
        duration: r.duration || 0,
        addedByClientId: r.added_by_client_id || undefined,
        addedByName: r.added_by_name || undefined,
        position: r.position || 0,
        addedAt: r.added_at || Date.now(),
      };
      if (isTestingTrack(track)) continue;
      const list = map.get(r.playlist_id) || [];
      list.push(track);
      map.set(r.playlist_id, list);
    }
    return map;
  }

  public listOfficePlaylists(): OfficePlaylistDetail[] {
    try {
      const rows = this.db
        .query("SELECT * FROM office_playlists ORDER BY updated_at DESC, created_at DESC")
        .all() as any[];
      const tracksMap = this.getPlaylistTracksMap();
      return rows.map((r) => this.mapOfficePlaylistRow(r, tracksMap.get(r.id) || []));
    } catch (err) {
      console.error("[db] Error listing office playlists:", err);
      return [];
    }
  }

  public getOfficePlaylistById(playlistId: string): OfficePlaylistDetail | null {
    try {
      const row = this.db
        .query("SELECT * FROM office_playlists WHERE id = ? LIMIT 1")
        .get(playlistId) as any;
      if (!row) return null;

      const trackRows = this.db
        .query("SELECT * FROM office_playlist_tracks WHERE playlist_id = ? ORDER BY position ASC, added_at ASC")
        .all(playlistId) as any[];

      const tracks: OfficePlaylistTrack[] = trackRows
        .map((r) => ({
          id: r.track_id,
          provider: r.provider,
          permalink: r.permalink || undefined,
          title: r.title,
          artist: r.artist,
          thumbnail: r.thumbnail || "",
          duration: r.duration || 0,
          addedByClientId: r.added_by_client_id || undefined,
          addedByName: r.added_by_name || undefined,
          position: r.position || 0,
          addedAt: r.added_at || Date.now(),
        }))
        .filter((t) => !isTestingTrack(t));

      return this.mapOfficePlaylistRow(row, tracks);
    } catch (err) {
      console.error("[db] Error getting office playlist:", err);
      return null;
    }
  }

  public createOfficePlaylist(params: {
    id?: string;
    name: string;
    description?: string;
    icon?: string;
    accentColor?: OfficePlaylistAccent;
    isCollaborative?: boolean;
    sourceType?: "manual" | "auto_mix" | "imported";
    autoSeed?: AutoMixSeedConfig;
    createdByClientId?: string;
    createdByName?: string;
    tracks?: SearchResult[];
  }): OfficePlaylistDetail {
    const id = params.id || `pl_${randomUUID().slice(0, 8)}`;
    const now = Date.now();
    const cleanName = params.name.trim().slice(0, 60) || "Office Mix";
    const cleanDesc = (params.description || "").trim().slice(0, 160);
    const icon = params.icon || "list-music";
    const accentColor = params.accentColor || "lime";
    const isCollaborative = params.isCollaborative !== false ? 1 : 0;
    const sourceType = params.sourceType || "manual";
    const autoSeedJson = params.autoSeed ? JSON.stringify(params.autoSeed) : null;

    this.db
      .prepare(`
        INSERT INTO office_playlists (
          id, name, description, icon, accent_color, is_collaborative,
          source_type, auto_seed_json, created_by_client_id, created_by_name,
          created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        id,
        cleanName,
        cleanDesc,
        icon,
        accentColor,
        isCollaborative,
        sourceType,
        autoSeedJson,
        params.createdByClientId || null,
        (params.createdByName || "Host DJ").trim().slice(0, 40),
        now,
        now
      );

    if (params.tracks && params.tracks.length > 0) {
      this.addTracksToOfficePlaylist(id, params.tracks, {
        clientId: params.createdByClientId,
        nickname: params.createdByName || "Host DJ",
      });
    }

    return this.getOfficePlaylistById(id)!;
  }

  public updateOfficePlaylist(
    playlistId: string,
    patch: {
      name?: string;
      description?: string;
      icon?: string;
      accentColor?: OfficePlaylistAccent;
      isCollaborative?: boolean;
    }
  ): OfficePlaylistDetail | null {
    const existing = this.getOfficePlaylistById(playlistId);
    if (!existing) return null;

    const nextName = patch.name !== undefined ? patch.name.trim().slice(0, 60) || existing.name : existing.name;
    const nextDesc = patch.description !== undefined ? patch.description.trim().slice(0, 160) : existing.description;
    const nextIcon = patch.icon || existing.icon;
    const nextAccent = patch.accentColor || existing.accentColor;
    const nextCollab = patch.isCollaborative !== undefined ? (patch.isCollaborative ? 1 : 0) : existing.isCollaborative ? 1 : 0;

    this.db
      .prepare(`
        UPDATE office_playlists
        SET name = ?, description = ?, icon = ?, accent_color = ?, is_collaborative = ?, updated_at = ?
        WHERE id = ?
      `)
      .run(nextName, nextDesc, nextIcon, nextAccent, nextCollab, Date.now(), playlistId);

    return this.getOfficePlaylistById(playlistId);
  }

  public deleteOfficePlaylist(playlistId: string): boolean {
    try {
      const tx = this.db.transaction((id: string) => {
        this.db.prepare("DELETE FROM office_playlist_tracks WHERE playlist_id = ?").run(id);
        return this.db.prepare("DELETE FROM office_playlists WHERE id = ?").run(id);
      });
      const res = tx(playlistId);
      return res.changes > 0;
    } catch (err) {
      console.error("[db] Error deleting office playlist:", err);
      return false;
    }
  }

  public addTracksToOfficePlaylist(
    playlistId: string,
    tracks: SearchResult[],
    addedBy?: { clientId?: string; nickname?: string }
  ): { addedCount: number; skippedDuplicates: number; playlist: OfficePlaylistDetail | null } {
    const existing = this.getOfficePlaylistById(playlistId);
    if (!existing) return { addedCount: 0, skippedDuplicates: 0, playlist: null };

    const maxPosRow = this.db
      .query("SELECT COALESCE(MAX(position), -1) AS max_pos FROM office_playlist_tracks WHERE playlist_id = ?")
      .get(playlistId) as { max_pos: number } | null;
    let nextPos = (maxPosRow?.max_pos ?? -1) + 1;

    const existingIds = new Set(existing.tracks.map((t) => t.id));
    const insertStmt = this.db.prepare(`
      INSERT OR IGNORE INTO office_playlist_tracks (
        playlist_id, track_id, provider, permalink, title, artist,
        thumbnail, duration, added_by_client_id, added_by_name, position, added_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    let addedCount = 0;
    let skippedDuplicates = 0;
    const now = Date.now();

    const tx = this.db.transaction((items: SearchResult[]) => {
      for (const t of items) {
        if (!t || !t.id || !t.title || isTestingTrack(t)) continue;
        if (existingIds.has(t.id)) {
          skippedDuplicates++;
          continue;
        }
        existingIds.add(t.id);
        insertStmt.run(
          playlistId,
          t.id,
          t.provider || "yt",
          t.permalink || null,
          t.title,
          t.artist || "Unknown Artist",
          t.thumbnail || "",
          t.duration || 0,
          addedBy?.clientId || null,
          (addedBy?.nickname || "Coworker").trim().slice(0, 40),
          nextPos++,
          now + addedCount
        );
        addedCount++;
      }
      if (addedCount > 0) {
        this.db.prepare("UPDATE office_playlists SET updated_at = ? WHERE id = ?").run(Date.now(), playlistId);
      }
    });

    tx(tracks);
    return {
      addedCount,
      skippedDuplicates,
      playlist: this.getOfficePlaylistById(playlistId),
    };
  }

  public removeTrackFromOfficePlaylist(playlistId: string, trackId: string): boolean {
    try {
      const res = this.db
        .prepare("DELETE FROM office_playlist_tracks WHERE playlist_id = ? AND track_id = ?")
        .run(playlistId, trackId);
      if (res.changes > 0) {
        this.db.prepare("UPDATE office_playlists SET updated_at = ? WHERE id = ?").run(Date.now(), playlistId);
        return true;
      }
      return false;
    } catch (err) {
      console.error("[db] Error removing track from office playlist:", err);
      return false;
    }
  }

  public reorderOfficePlaylistTrack(playlistId: string, trackId: string, toIndex: number): OfficePlaylistDetail | null {
    const playlist = this.getOfficePlaylistById(playlistId);
    if (!playlist) return null;

    const tracks = [...playlist.tracks];
    const fromIdx = tracks.findIndex((t) => t.id === trackId);
    if (fromIdx === -1) return playlist;

    const clampedTo = Math.max(0, Math.min(tracks.length - 1, Math.round(toIndex)));
    if (fromIdx === clampedTo) return playlist;

    const [moved] = tracks.splice(fromIdx, 1);
    tracks.splice(clampedTo, 0, moved);

    const updateStmt = this.db.prepare(
      "UPDATE office_playlist_tracks SET position = ? WHERE playlist_id = ? AND track_id = ?"
    );
    const tx = this.db.transaction(() => {
      for (let i = 0; i < tracks.length; i++) {
        updateStmt.run(i, playlistId, tracks[i].id);
      }
      this.db.prepare("UPDATE office_playlists SET updated_at = ? WHERE id = ?").run(Date.now(), playlistId);
    });
    tx();

    return this.getOfficePlaylistById(playlistId);
  }

  public getOfficePlaylistTracks(limit: number = 80): TopTrackResult[] {
    try {
      const rows = this.db
        .query(`
          SELECT
            id, provider, permalink, title, artist, thumbnail, duration,
            COUNT(*) as play_count,
            MAX(played_at) as last_played_at
          FROM track_stats
          WHERE provider = 'yt'
            AND id NOT LIKE 'sc:%'
            AND ${NOT_TESTING_TRACK_SQL}
          GROUP BY id
          ORDER BY play_count DESC, last_played_at DESC
          LIMIT ?
        `)
        .all(limit) as any[];

      return rows.map((r) => ({
        id: r.id,
        provider: r.provider,
        permalink: r.permalink || undefined,
        title: r.title,
        artist: r.artist,
        thumbnail: r.thumbnail || "",
        duration: r.duration || 210,
        playCount: r.play_count || 1,
        lastPlayedAt: r.last_played_at,
      }));
    } catch (err) {
      console.error("[db] Error getting office playlist tracks:", err);
      return [];
    }
  }

  // --- Server Meta Persistence ---

  public saveMeta(key: string, value: string) {
    try {
      this.saveMetaStmt.run(key, value);
    } catch (err) {
      console.error(`[db] Error saving meta ${key}:`, err);
    }
  }

  public getMeta(key: string): string | null {
    try {
      const row = this.getMetaStmt.get(key) as any;
      return row ? row.value : null;
    } catch {
      return null;
    }
  }

  // --- Rhythm Beatmaps & Scores Persistence ---

  public saveBeatmap(trackId: string, difficulty: string, bpm: number, beatmapJson: string) {
    try {
      this.db
        .prepare(`
          INSERT INTO rhythm_beatmaps (track_id, difficulty, bpm, beatmap_json, created_at)
          VALUES (?, ?, ?, ?, ?)
          ON CONFLICT(track_id, difficulty) DO UPDATE SET
            bpm = excluded.bpm,
            beatmap_json = excluded.beatmap_json,
            created_at = excluded.created_at
        `)
        .run(trackId, difficulty, bpm, beatmapJson, Date.now());
    } catch (err) {
      console.error(`[db] Error saving beatmap for ${trackId}:`, err);
    }
  }

  public getBeatmap(trackId: string, difficulty: string): RhythmBeatmap | null {
    try {
      const row = this.db
        .prepare("SELECT * FROM rhythm_beatmaps WHERE track_id = ? AND difficulty = ?")
        .get(trackId, difficulty) as any;
      if (!row || !row.beatmap_json) return null;
      return JSON.parse(row.beatmap_json) as RhythmBeatmap;
    } catch (err) {
      console.error(`[db] Error reading beatmap for ${trackId}:`, err);
      return null;
    }
  }

  public saveRhythmScore(data: RhythmScoreSubmission): RhythmScoreEntry {
    const now = Date.now();
    const info = this.db
      .prepare(`
        INSERT INTO rhythm_scores (
          track_id, track_title, track_artist, track_thumbnail,
          client_id, nickname, score, accuracy, max_combo, grade,
          hits_300, hits_200, hits_100, hits_50, misses, difficulty, created_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `)
      .run(
        data.trackId,
        data.trackTitle,
        data.trackArtist,
        data.trackThumbnail || null,
        data.clientId,
        data.nickname || "Anonymous",
        data.score,
        data.accuracy,
        data.maxCombo,
        data.grade,
        data.hits300,
        data.hits200,
        data.hits100,
        data.hits50,
        data.misses,
        data.difficulty || "normal",
        now
      );

    return {
      ...data,
      id: Number(info.lastInsertRowid),
      createdAt: now,
    };
  }

  public getTrackLeaderboard(trackId: string, limit = 10): RhythmScoreEntry[] {
    try {
      const rows = this.db
        .prepare(`
          SELECT * FROM rhythm_scores
          WHERE track_id = ?
          ORDER BY score DESC, accuracy DESC, created_at ASC
          LIMIT ?
        `)
        .all(trackId, limit) as any[];

      return rows.map((r) => ({
        id: r.id,
        trackId: r.track_id,
        trackTitle: r.track_title,
        trackArtist: r.track_artist,
        trackThumbnail: r.track_thumbnail || undefined,
        clientId: r.client_id,
        nickname: r.nickname,
        score: r.score,
        accuracy: r.accuracy,
        maxCombo: r.max_combo,
        grade: r.grade,
        hits300: r.hits_300,
        hits200: r.hits_200,
        hits100: r.hits_100,
        hits50: r.hits_50,
        misses: r.misses,
        difficulty: r.difficulty,
        createdAt: r.created_at,
      }));
    } catch (err) {
      console.error(`[db] Error getting leaderboard for ${trackId}:`, err);
      return [];
    }
  }

  public getAllRankedSongs(searchQuery = "", limit = 50): RankedSongSummary[] {
    try {
      const q = searchQuery.trim();
      const pattern = `%${q}%`;

      const rows = this.db
        .prepare(`
          SELECT 
            s.track_id,
            s.track_title,
            s.track_artist,
            s.track_thumbnail,
            MAX(s.score) as top_score,
            COUNT(s.id) as total_plays,
            (SELECT nickname FROM rhythm_scores WHERE track_id = s.track_id ORDER BY score DESC LIMIT 1) as top_player,
            (SELECT grade FROM rhythm_scores WHERE track_id = s.track_id ORDER BY score DESC LIMIT 1) as top_grade
          FROM rhythm_scores s
          WHERE (? = '' OR s.track_title LIKE ? OR s.track_artist LIKE ?)
            AND lower(s.track_id) NOT LIKE 'test%'
            AND lower(s.track_title) NOT IN ('office chill anthem', 'synthwave beats to focus', 'lagu test')
            AND lower(s.track_title) NOT LIKE '%lagu test%'
            AND lower(s.track_title) NOT LIKE '%test track%'
            AND lower(s.track_title) NOT LIKE '%testing%'
          GROUP BY s.track_id
          ORDER BY top_score DESC
          LIMIT ?
        `)
        .all(q, pattern, pattern, limit) as any[];

      return rows.map((r) => ({
        trackId: r.track_id,
        trackTitle: r.track_title,
        trackArtist: r.track_artist,
        trackThumbnail: r.track_thumbnail || undefined,
        topScore: r.top_score,
        topPlayer: r.top_player || "Anonymous",
        topGrade: r.top_grade || "D",
        totalPlays: r.total_plays,
      }));
    } catch (err) {
      console.error("[db] Error getting all ranked songs:", err);
      return [];
    }
  }

  public getGlobalUserRankings(limit = 20): GlobalUserRanking[] {
    try {
      // Find crowns (#1 player per track)
      const topSongRows = this.db
        .prepare(`
          SELECT track_id, (SELECT nickname FROM rhythm_scores WHERE track_id = s.track_id ORDER BY score DESC LIMIT 1) as winner
          FROM rhythm_scores s
          GROUP BY track_id
        `)
        .all() as Array<{ track_id: string; winner: string }>;

      const crownsMap = new Map<string, number>();
      for (const row of topSongRows) {
        if (row.winner) {
          crownsMap.set(row.winner, (crownsMap.get(row.winner) || 0) + 1);
        }
      }

      const rows = this.db
        .prepare(`
          SELECT
            nickname,
            client_id,
            SUM(score) as total_score,
            COUNT(id) as total_plays,
            ROUND(AVG(accuracy), 2) as avg_accuracy
          FROM rhythm_scores
          GROUP BY nickname
          ORDER BY total_score DESC
          LIMIT ?
        `)
        .all(limit) as any[];

      return rows.map((r) => ({
        nickname: r.nickname,
        clientId: r.client_id,
        totalScore: r.total_score,
        totalPlays: r.total_plays,
        crownsCount: crownsMap.get(r.nickname) || 0,
        avgAccuracy: r.avg_accuracy,
        bestGrade: "S",
      }));
    } catch (err) {
      console.error("[db] Error getting global user rankings:", err);
      return [];
    }
  }

  // --- Track Metadata Cache (Source of Truth) ---

  public getTrackMetadata(id?: string, artist?: string, title?: string): CachedTrackMetadata | null {
    try {
      let row: any = null;
      if (id) {
        row = this.getMetadataStmt.get(id);
      }
      if (!row && artist && title) {
        row = this.getMetadataByArtistTitleStmt.get(artist.trim().toLowerCase(), title.trim().toLowerCase());
      }
      if (!row) return null;
      let tags: string[] = [];
      try {
        tags = JSON.parse(row.tags_json || "[]");
      } catch {}
      return {
        id: row.id,
        provider: row.provider,
        title: row.title,
        artist: row.artist,
        genre: row.genre || undefined,
        mood: row.mood as any,
        tags,
        source: row.source,
        updatedAt: row.updated_at,
      };
    } catch (err) {
      console.warn("[db] getTrackMetadata error:", err);
      return null;
    }
  }

  public saveTrackMetadata(item: CachedTrackMetadata): void {
    try {
      const id = item.id || `${item.provider || "custom"}:${item.artist.trim().toLowerCase()}:${item.title.trim().toLowerCase()}`;
      const provider = item.provider || "youtube";
      this.saveMetadataStmt.run(
        id,
        provider,
        item.title,
        item.artist,
        item.genre || null,
        item.mood,
        JSON.stringify(item.tags || []),
        item.source,
        item.updatedAt || Date.now()
      );
    } catch (err) {
      console.warn("[db] saveTrackMetadata error:", err);
    }
  }

  // --- Trivia Presets Management ---

  private seedDefaultTriviaPresets(): void {
    try {
      const check = this.db.prepare("SELECT COUNT(*) as count FROM trivia_presets").get() as { count: number };
      if (check && check.count > 0) return;

      const seedPath = join(process.cwd(), "data", "trivia-presets.json");
      if (!existsSync(seedPath)) return;

      const content = readFileSync(seedPath, "utf-8");
      const list = JSON.parse(content);
      if (!Array.isArray(list)) return;

      const insertStmt = this.db.prepare(`
        INSERT INTO trivia_presets (
          id, name, description, icon, type, playlist_id,
          is_builtin, is_enabled, sort_order, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);

      const now = Date.now();
      for (const item of list) {
        insertStmt.run(
          item.id,
          item.name,
          item.description || "",
          item.icon || "music",
          item.type || "playlist",
          item.playlistId || null,
          item.isBuiltin ? 1 : 0,
          item.isEnabled !== false ? 1 : 0,
          item.sortOrder || 0,
          now
        );
      }
      console.log(`[db] Seeded ${list.length} default trivia presets into database.`);
    } catch (err) {
      console.warn("[db] seedDefaultTriviaPresets error:", err);
    }

    this.migrateBuiltinTriviaPresetsToEnglish();
  }

  private migrateBuiltinTriviaPresetsToEnglish(): void {
    const englishPresets: Array<{ id: string; name: string; description: string }> = [
      {
        id: "room-vibe",
        name: "Room Queue & Vibe 🎧",
        description: "Built from your current queue and related Auto DJ picks!",
      },
      {
        id: "pop-indo",
        name: "2000s Indo Pop (Nostalgia) 🎸",
        description: "Classic 2000s Indonesian pop anthems (Sheila On 7, Dewa 19, Padi).",
      },
      {
        id: "indie-indo",
        name: "Modern Indo & Indie ✨",
        description: "Popular modern Indonesian & indie favorites (Hindia, Tulus, Bernadya).",
      },
      {
        id: "rock-indo",
        name: "Indonesian Rock Legends ⚡",
        description: "High-energy Indonesian rock classics (Slank, Jamrud, Kotak).",
      },
      {
        id: "western-classics",
        name: "Rock & Western Classics 🌍",
        description: "Timeless global chart-toppers (Queen, Nirvana, Coldplay, Bruno Mars).",
      },
      {
        id: "hits-00s",
        name: "2000s Global Throwbacks 💿",
        description: "Iconic 2000s international pop & rock hits (Maroon 5, Kelly Clarkson).",
      },
      {
        id: "kpop",
        name: "K-Pop Super Hits 💖",
        description: "Top K-Pop bangers across generations (BTS, BLACKPINK, NewJeans).",
      },
      {
        id: "anime-jp",
        name: "Anime OST & J-Pop 🌸",
        description: "Iconic anime openings & trending J-Pop (YOASOBI, Yorushika, Creepy Nuts).",
      },
      {
        id: "office-history",
        name: "Room History Favorites 🏢",
        description: "Guess the tracks your room plays the most!",
      },
    ];

    try {
      const updateStmt = this.db.prepare(
        "UPDATE trivia_presets SET name = ?, description = ?, updated_at = ? WHERE id = ? AND is_builtin = 1"
      );
      const now = Date.now();
      for (const preset of englishPresets) {
        updateStmt.run(preset.name, preset.description, now, preset.id);
      }
    } catch (err) {
      console.warn("[db] migrateBuiltinTriviaPresetsToEnglish error:", err);
    }
  }

  public getAllTriviaPresets(onlyEnabled = true): TriviaPresetItem[] {
    try {
      const selectCols = `id, name, description, icon, type, playlist_id, is_builtin, is_enabled, sort_order, 
        CASE WHEN cached_songs_json IS NOT NULL AND cached_songs_json != '' THEN COALESCE(json_array_length(cached_songs_json), 0) ELSE 0 END AS song_count, 
        last_synced_at, updated_at`;
      const query = onlyEnabled
        ? `SELECT ${selectCols} FROM trivia_presets WHERE is_enabled = 1 ORDER BY sort_order ASC, name ASC`
        : `SELECT ${selectCols} FROM trivia_presets ORDER BY sort_order ASC, name ASC`;
      const rows = this.db.prepare(query).all() as any[];

      return rows.map((r) => ({
        id: r.id,
        name: r.name,
        description: r.description || "",
        icon: r.icon || "music",
        type: r.type,
        playlistId: r.playlist_id || undefined,
        isBuiltin: Boolean(r.is_builtin),
        isEnabled: Boolean(r.is_enabled),
        sortOrder: r.sort_order || 0,
        songCount: r.song_count || 0,
        lastSyncedAt: r.last_synced_at || 0,
        updatedAt: r.updated_at || 0,
      }));
    } catch (err) {
      console.warn("[db] getAllTriviaPresets error:", err);
      return [];
    }
  }

  public getTriviaPreset(id: string): TriviaPresetItem | null {
    try {
      const selectCols = `id, name, description, icon, type, playlist_id, is_builtin, is_enabled, sort_order, 
        CASE WHEN cached_songs_json IS NOT NULL AND cached_songs_json != '' THEN COALESCE(json_array_length(cached_songs_json), 0) ELSE 0 END AS song_count, 
        last_synced_at, updated_at`;
      const row = this.db.prepare(`SELECT ${selectCols} FROM trivia_presets WHERE id = ?`).get(id) as any;
      if (!row) return null;
      return {
        id: row.id,
        name: row.name,
        description: row.description || "",
        icon: row.icon || "music",
        type: row.type,
        playlistId: row.playlist_id || undefined,
        isBuiltin: Boolean(row.is_builtin),
        isEnabled: Boolean(row.is_enabled),
        sortOrder: row.sort_order || 0,
        songCount: row.song_count || 0,
        lastSyncedAt: row.last_synced_at || 0,
        updatedAt: row.updated_at || 0,
      };
    } catch (err) {
      console.warn("[db] getTriviaPreset error:", err);
      return null;
    }
  }

  public saveTriviaPreset(preset: Partial<TriviaPresetItem> & { id: string; name: string }): void {
    try {
      const now = Date.now();
      const existing = this.getTriviaPreset(preset.id);
      if (existing) {
        this.db.prepare(`
          UPDATE trivia_presets SET
            name = ?,
            description = ?,
            icon = ?,
            type = ?,
            playlist_id = ?,
            is_enabled = ?,
            sort_order = ?,
            updated_at = ?
          WHERE id = ?
        `).run(
          preset.name,
          preset.description ?? existing.description,
          preset.icon ?? existing.icon,
          preset.type ?? existing.type,
          preset.playlistId ?? existing.playlistId ?? null,
          preset.isEnabled !== undefined ? (preset.isEnabled ? 1 : 0) : (existing.isEnabled ? 1 : 0),
          preset.sortOrder ?? existing.sortOrder,
          now,
          preset.id
        );
      } else {
        this.db.prepare(`
          INSERT INTO trivia_presets (
            id, name, description, icon, type, playlist_id,
            is_builtin, is_enabled, sort_order, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `).run(
          preset.id,
          preset.name,
          preset.description || "",
          preset.icon || "music",
          preset.type || "playlist",
          preset.playlistId || null,
          preset.isBuiltin ? 1 : 0,
          preset.isEnabled !== false ? 1 : 0,
          preset.sortOrder || 99,
          now
        );
      }
    } catch (err) {
      console.warn("[db] saveTriviaPreset error:", err);
      throw err;
    }
  }

  public deleteTriviaPreset(id: string): boolean {
    try {
      const row = this.getTriviaPreset(id);
      if (!row) return false;
      if (row.isBuiltin) {
        // Builtin cannot be permanently deleted, but can be disabled
        this.db.prepare("UPDATE trivia_presets SET is_enabled = 0, updated_at = ? WHERE id = ?").run(Date.now(), id);
        return true;
      }
      this.db.prepare("DELETE FROM trivia_presets WHERE id = ?").run(id);
      return true;
    } catch (err) {
      console.warn("[db] deleteTriviaPreset error:", err);
      return false;
    }
  }

  public updatePresetCache(id: string, songsJson: string, lastSyncedAt: number): void {
    try {
      this.db.prepare(`
        UPDATE trivia_presets SET
          cached_songs_json = ?,
          last_synced_at = ?,
          updated_at = ?
        WHERE id = ?
      `).run(songsJson, lastSyncedAt, Date.now(), id);
    } catch (err) {
      console.warn("[db] updatePresetCache error:", err);
    }
  }

  public getPresetCachedSongs(id: string): { cachedSongsJson: string; lastSyncedAt: number } | null {
    try {
      const row = this.db.prepare("SELECT cached_songs_json, last_synced_at FROM trivia_presets WHERE id = ?").get(id) as any;
      if (!row || !row.cached_songs_json) return null;
      return {
        cachedSongsJson: row.cached_songs_json,
        lastSyncedAt: row.last_synced_at || 0,
      };
    } catch (err) {
      console.warn("[db] getPresetCachedSongs error:", err);
      return null;
    }
  }

  public getTracksByArtist(artist: string, excludeTitle = "", limit = 5): Array<{ title: string; artist: string }> {
    try {
      const cleanArtist = artist.trim().toLowerCase();
      const cleanEx = excludeTitle.trim().toLowerCase();
      if (!cleanArtist) return [];

      const rows = this.db.prepare(`
        SELECT title, artist FROM (
          SELECT title, artist FROM track_stats WHERE lower(artist) LIKE ? AND ${NOT_TESTING_TRACK_SQL}
          UNION
          SELECT title, artist FROM track_metadata_cache WHERE lower(artist) LIKE ? AND lower(id) NOT LIKE 'test%'
          UNION
          SELECT track_title as title, track_artist as artist FROM rhythm_scores WHERE lower(track_artist) LIKE ? AND lower(track_id) NOT LIKE 'test%'
        )
        WHERE lower(title) NOT LIKE ?
        LIMIT ?
      `).all(`%${cleanArtist}%`, `%${cleanArtist}%`, `%${cleanArtist}%`, `%${cleanEx}%`, limit) as Array<{ title: string; artist: string }>;

      return rows || [];
    } catch (err) {
      console.warn("[db] getTracksByArtist error:", err);
      return [];
    }
  }

  // --- Chat Messages & Activity Log Persistence ---

  private normalizeChatMetadataForRead(
    rawMetadata: Record<string, any> | null | undefined,
    nowMs: number
  ): Record<string, any> {
    const metadata = rawMetadata && typeof rawMetadata === "object" ? { ...rawMetadata } : {};
    for (const key of ["ephemeralImage", "ephemeralVoice"] as const) {
      const entry = metadata[key];
      if (!entry || typeof entry !== "object") continue;
      const isExpired =
        entry.expired === true ||
        (typeof entry.expiresAt === "number" && entry.expiresAt <= nowMs);
      if (isExpired) {
        const cleaned = { ...entry, expired: true };
        delete cleaned.mediaUrl;
        delete cleaned.dataUrl;
        metadata[key] = cleaned;
      }
    }
    return metadata;
  }

  private mapChatMediaRow(r: any): ChatMediaRecord {
    return {
      id: r.id,
      messageId: typeof r.message_id === "number" ? r.message_id : null,
      kind: r.kind === "voice" ? "voice" : "image",
      fileName: r.file_name,
      mimeType: r.mime_type,
      sizeBytes: Number(r.size_bytes) || 0,
      createdAt: Number(r.created_at) || 0,
      expiresAt: Number(r.expires_at) || 0,
      deletedAt: typeof r.deleted_at === "number" ? r.deleted_at : null,
    };
  }

  public insertChatMedia(rec: Omit<ChatMediaRecord, "deletedAt">): void {
    this.db
      .prepare(`
        INSERT INTO chat_media (
          id, message_id, kind, file_name, mime_type, size_bytes, created_at, expires_at, deleted_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL)
      `)
      .run(
        rec.id,
        rec.messageId ?? null,
        rec.kind,
        rec.fileName,
        rec.mimeType,
        rec.sizeBytes,
        rec.createdAt,
        rec.expiresAt
      );
  }

  public attachChatMediaMessageId(mediaId: string, messageId: number): void {
    this.db
      .prepare("UPDATE chat_media SET message_id = ? WHERE id = ?")
      .run(messageId, mediaId);
  }

  public getActiveChatMedia(mediaId: string): ChatMediaRecord | null {
    const r = this.db
      .prepare("SELECT * FROM chat_media WHERE id = ? AND deleted_at IS NULL LIMIT 1")
      .get(mediaId) as any;
    return r ? this.mapChatMediaRow(r) : null;
  }

  public listExpiredChatMedia(nowMs: number = Date.now()): ChatMediaRecord[] {
    const rows = this.db
      .prepare("SELECT * FROM chat_media WHERE deleted_at IS NULL AND expires_at <= ? ORDER BY expires_at ASC")
      .all(nowMs) as any[];
    return rows.map((r) => this.mapChatMediaRow(r));
  }

  public listOldestActiveChatMedia(excludeId?: string): ChatMediaRecord[] {
    const rows = excludeId
      ? (this.db
          .prepare("SELECT * FROM chat_media WHERE deleted_at IS NULL AND id != ? ORDER BY created_at ASC")
          .all(excludeId) as any[])
      : (this.db
          .prepare("SELECT * FROM chat_media WHERE deleted_at IS NULL ORDER BY created_at ASC")
          .all() as any[]);
    return rows.map((r) => this.mapChatMediaRow(r));
  }

  public listAllActiveChatMedia(): ChatMediaRecord[] {
    const rows = this.db
      .prepare("SELECT * FROM chat_media WHERE deleted_at IS NULL ORDER BY created_at ASC")
      .all() as any[];
    return rows.map((r) => this.mapChatMediaRow(r));
  }

  public markChatMediaDeleted(mediaIds: string[], deletedAt: number = Date.now()): number[] {
    if (!mediaIds || mediaIds.length === 0) return [];
    const deletedSet = new Set(mediaIds);
    const affectedMessageIds = new Set<number>();

    const tx = this.db.transaction(() => {
      const selectMediaStmt = this.db.prepare(
        "SELECT message_id FROM chat_media WHERE id = ? AND deleted_at IS NULL LIMIT 1"
      );
      const markMediaStmt = this.db.prepare(
        "UPDATE chat_media SET deleted_at = ? WHERE id = ? AND deleted_at IS NULL"
      );

      for (const id of deletedSet) {
        const row = selectMediaStmt.get(id) as { message_id?: number | null } | null;
        if (!row) continue;
        markMediaStmt.run(deletedAt, id);
        if (typeof row.message_id === "number" && row.message_id > 0) {
          affectedMessageIds.add(row.message_id);
        }
      }

      if (affectedMessageIds.size > 0) {
        const selectMsgStmt = this.db.prepare(
          "SELECT metadata_json FROM chat_messages WHERE id = ? LIMIT 1"
        );
        const updateMsgStmt = this.db.prepare(
          "UPDATE chat_messages SET metadata_json = ? WHERE id = ?"
        );

        for (const msgId of affectedMessageIds) {
          const msgRow = selectMsgStmt.get(msgId) as { metadata_json?: string } | null;
          if (!msgRow) continue;
          let meta: Record<string, any> = {};
          try {
            meta = msgRow.metadata_json ? JSON.parse(msgRow.metadata_json) : {};
          } catch {
            meta = {};
          }

          let modified = false;
          for (const key of ["ephemeralImage", "ephemeralVoice"] as const) {
            const entry = meta[key];
            if (!entry || typeof entry !== "object") continue;
            if (!entry.mediaId || deletedSet.has(entry.mediaId)) {
              const cleaned = { ...entry, expired: true };
              delete cleaned.mediaUrl;
              delete cleaned.dataUrl;
              meta[key] = cleaned;
              modified = true;
            }
          }

          if (modified) {
            updateMsgStmt.run(JSON.stringify(meta), msgId);
          }
        }
      }
    });

    tx();
    return Array.from(affectedMessageIds);
  }

  public getChatMediaStats(nowMs: number = Date.now()): {
    activeCount: number;
    activeBytes: number;
    nextExpiryAt: number | null;
  } {
    try {
      const row = this.db
        .prepare(`
          SELECT
            COUNT(*) AS cnt,
            COALESCE(SUM(size_bytes), 0) AS total_bytes,
            MIN(expires_at) AS next_exp
          FROM chat_media
          WHERE deleted_at IS NULL AND expires_at > ?
        `)
        .get(nowMs) as { cnt?: number; total_bytes?: number; next_exp?: number | null } | null;
      return {
        activeCount: Number(row?.cnt || 0),
        activeBytes: Number(row?.total_bytes || 0),
        nextExpiryAt: typeof row?.next_exp === "number" ? row.next_exp : null,
      };
    } catch (err) {
      console.error("[db] Error reading chat media stats:", err);
      return { activeCount: 0, activeBytes: 0, nextExpiryAt: null };
    }
  }

  public getReactionsForMessages(messageIds: number[]): Map<number, ChatMessageReactionSummary[]> {
    const result = new Map<number, ChatMessageReactionSummary[]>();
    const validIds = Array.from(new Set(messageIds.filter((id) => Number.isFinite(id) && id > 0)));
    if (validIds.length === 0) return result;

    try {
      const placeholders = validIds.map(() => "?").join(", ");
      const rows = this.db
        .prepare(`
          SELECT message_id, emoji, client_id, nickname, created_at
          FROM chat_message_reactions
          WHERE message_id IN (${placeholders})
          ORDER BY created_at ASC
        `)
        .all(...validIds) as Array<{
        message_id: number;
        emoji: string;
        client_id: string;
        nickname: string;
        created_at: number;
      }>;

      const perMsgEmoji = new Map<number, Map<string, ChatMessageReactionSummary>>();
      for (const r of rows) {
        let emojiMap = perMsgEmoji.get(r.message_id);
        if (!emojiMap) {
          emojiMap = new Map();
          perMsgEmoji.set(r.message_id, emojiMap);
        }
        let summary = emojiMap.get(r.emoji);
        if (!summary) {
          summary = { emoji: r.emoji, count: 0, clientIds: [], nicknames: [] };
          emojiMap.set(r.emoji, summary);
        }
        summary.count++;
        summary.clientIds.push(r.client_id);
        summary.nicknames.push(r.nickname);
      }

      for (const [msgId, emojiMap] of perMsgEmoji) {
        result.set(msgId, Array.from(emojiMap.values()));
      }
      return result;
    } catch (err) {
      console.error("[db] Error loading chat reactions:", err);
      return result;
    }
  }

  public toggleChatReaction(input: {
    messageId: number;
    emoji: string;
    clientId: string;
    nickname: string;
  }): { ok: boolean; added: boolean; reactions: ChatMessageReactionSummary[] } {
    try {
      if (!Number.isFinite(input.messageId) || input.messageId <= 0 || !input.clientId || !input.emoji) {
        return { ok: false, added: false, reactions: [] };
      }

      const exists = this.db
        .prepare("SELECT id FROM chat_messages WHERE id = ? LIMIT 1")
        .get(input.messageId) as { id: number } | null;
      if (!exists) {
        return { ok: false, added: false, reactions: [] };
      }

      const existing = this.db
        .prepare(
          "SELECT 1 FROM chat_message_reactions WHERE message_id = ? AND emoji = ? AND client_id = ? LIMIT 1"
        )
        .get(input.messageId, input.emoji, input.clientId);

      let added = false;
      if (existing) {
        this.db
          .prepare("DELETE FROM chat_message_reactions WHERE message_id = ? AND emoji = ? AND client_id = ?")
          .run(input.messageId, input.emoji, input.clientId);
        added = false;
      } else {
        this.db
          .prepare(
            "INSERT INTO chat_message_reactions (message_id, emoji, client_id, nickname, created_at) VALUES (?, ?, ?, ?, ?)"
          )
          .run(input.messageId, input.emoji, input.clientId, input.nickname || "Anonymous", Date.now());
        added = true;
      }

      const reactions = this.getReactionsForMessages([input.messageId]).get(input.messageId) ?? [];
      return { ok: true, added, reactions };
    } catch (err) {
      console.error("[db] Error toggling chat reaction:", err);
      return { ok: false, added: false, reactions: [] };
    }
  }

  public saveChatMessage(msg: {
    clientId?: string;
    nickname: string;
    role?: MemberRole;
    category: "chat" | "song" | "game" | "system";
    type: string;
    text: string;
    metadata?: Record<string, any>;
  }): ChatMessage {
    const now = Date.now();
    const resolvedRole = msg.role || "member";
    const info = this.saveChatMessageStmt.run(
      msg.clientId || null,
      msg.nickname,
      resolvedRole,
      msg.category,
      msg.type,
      msg.text,
      JSON.stringify(msg.metadata || {}),
      now
    );

    return {
      id: Number(info.lastInsertRowid),
      clientId: msg.clientId,
      nickname: msg.nickname,
      role: resolvedRole,
      category: msg.category,
      type: msg.type,
      text: msg.text,
      metadata: msg.metadata || {},
      reactions: [],
      createdAt: now,
    };
  }

  public getChatHistory(options: {
    beforeId?: number;
    limit?: number;
    category?: string;
  }): { messages: ChatMessage[]; hasMore: boolean } {
    try {
      const limit = Math.min(Math.max(Number(options.limit) || 30, 1), 100);
      const beforeId = options.beforeId ? Number(options.beforeId) : null;
      const cat = (options.category || "all").toLowerCase();

      let query = `SELECT * FROM chat_messages WHERE 1=1`;
      const params: any[] = [];

      if (beforeId !== null && !isNaN(beforeId) && beforeId > 0) {
        query += ` AND id < ?`;
        params.push(beforeId);
      }

      if (cat === "chat") {
        query += ` AND category = 'chat'`;
      } else if (cat === "log" || cat === "activity") {
        query += ` AND category IN ('song', 'game', 'system')`;
      } else if (cat !== "all") {
        query += ` AND category = ?`;
        params.push(cat);
      }

      query += ` ORDER BY id DESC LIMIT ?`;
      params.push(limit + 1);

      const rows = this.db.prepare(query).all(...params) as any[];
      const hasMore = rows.length > limit;
      const pagedRows = hasMore ? rows.slice(0, limit) : rows;
      const nowMs = Date.now();
      const orderedRows = pagedRows.reverse();
      const reactionsMap = this.getReactionsForMessages(orderedRows.map((r) => r.id));

      // Map rows to ChatMessage and sort chronologically (oldest to newest for feed display)
      const messages: ChatMessage[] = orderedRows.map((r) => {
        const parsedMeta = r.metadata_json ? JSON.parse(r.metadata_json) : {};
        return {
          id: r.id,
          clientId: r.client_id || undefined,
          nickname: r.nickname,
          role: r.role || "member",
          category: r.category,
          type: r.type,
          text: r.text,
          metadata: this.normalizeChatMetadataForRead(parsedMeta, nowMs),
          reactions: reactionsMap.get(r.id) ?? [],
          createdAt: r.created_at,
        };
      });

      return { messages, hasMore };
    } catch (err) {
      console.error("[db] Error getting chat history:", err);
      return { messages: [], hasMore: false };
    }
  }

  public getChatMessageById(id: number): ChatMessage | null {
    try {
      if (!Number.isFinite(id) || id <= 0) return null;
      const r = this.db.prepare("SELECT * FROM chat_messages WHERE id = ? LIMIT 1").get(id) as any;
      if (!r) return null;
      const nowMs = Date.now();
      const parsedMeta = r.metadata_json ? JSON.parse(r.metadata_json) : {};
      const reactions = this.getReactionsForMessages([r.id]).get(r.id) ?? [];
      return {
        id: r.id,
        clientId: r.client_id || undefined,
        nickname: r.nickname,
        role: r.role || "member",
        category: r.category,
        type: r.type,
        text: r.text,
        metadata: this.normalizeChatMetadataForRead(parsedMeta, nowMs),
        reactions,
        createdAt: r.created_at,
      };
    } catch (err) {
      console.error("[db] Error getting chat message by id:", err);
      return null;
    }
  }

  public upsertRoomGif(input: {
    url: string;
    previewUrl?: string;
    title?: string;
    tags?: string;
    provider?: string;
    addedBy?: string;
  }): RoomGifItem | null {
    try {
      const cleanUrl = (input.url || "").trim();
      if (!cleanUrl) return null;
      const now = Date.now();
      const title = (input.title || "").trim().slice(0, 120);
      const tags = (input.tags || "").trim().slice(0, 180);
      const provider = (input.provider || "link").trim().slice(0, 32);

      this.db
        .prepare(
          `
          INSERT INTO room_gifs (url, preview_url, title, tags, provider, added_by, use_count, last_used_at, created_at)
          VALUES (?, ?, ?, ?, ?, ?, 1, ?, ?)
          ON CONFLICT(url) DO UPDATE SET
            use_count = room_gifs.use_count + 1,
            last_used_at = excluded.last_used_at,
            preview_url = COALESCE(NULLIF(excluded.preview_url, ''), room_gifs.preview_url),
            title = CASE WHEN length(trim(excluded.title)) > 0 THEN excluded.title ELSE room_gifs.title END,
            tags = CASE WHEN length(trim(excluded.tags)) > 0 THEN excluded.tags ELSE room_gifs.tags END
        `
        )
        .run(cleanUrl, input.previewUrl || null, title, tags, provider, input.addedBy || null, now, now);

      const r = this.db.prepare("SELECT * FROM room_gifs WHERE url = ? LIMIT 1").get(cleanUrl) as any;
      if (!r) return null;
      return {
        id: r.id,
        url: r.url,
        previewUrl: r.preview_url || undefined,
        title: r.title || "",
        tags: r.tags || "",
        provider: r.provider || "link",
        addedBy: r.added_by || undefined,
        useCount: r.use_count,
        lastUsedAt: r.last_used_at,
        createdAt: r.created_at,
      };
    } catch (err) {
      console.error("[db] Error upserting room GIF:", err);
      return null;
    }
  }

  public searchRoomGifs(query = "", limit = 30): RoomGifItem[] {
    return this.searchRoomGifsPaginated(query, limit, 0).items;
  }

  public searchRoomGifsPaginated(
    query = "",
    limit = 12,
    offset = 0
  ): { items: RoomGifItem[]; total: number; hasMore: boolean } {
    try {
      const safeLimit = Math.min(Math.max(Number(limit) || 12, 1), 60);
      const safeOffset = Math.max(0, Math.floor(Number(offset) || 0));
      const q = query.trim().toLowerCase();
      let rows: any[];
      let total = 0;

      if (q) {
        const pattern = `%${q}%`;
        const countRow = this.db
          .prepare(
            `SELECT COUNT(*) as cnt FROM room_gifs
             WHERE lower(title) LIKE ? OR lower(tags) LIKE ? OR lower(url) LIKE ? OR lower(COALESCE(added_by, '')) LIKE ?`
          )
          .get(pattern, pattern, pattern, pattern) as { cnt: number } | undefined;
        total = Number(countRow?.cnt || 0);

        rows = this.db
          .prepare(
            `SELECT * FROM room_gifs
             WHERE lower(title) LIKE ? OR lower(tags) LIKE ? OR lower(url) LIKE ? OR lower(COALESCE(added_by, '')) LIKE ?
             ORDER BY use_count DESC, last_used_at DESC
             LIMIT ? OFFSET ?`
          )
          .all(pattern, pattern, pattern, pattern, safeLimit, safeOffset) as any[];
      } else {
        const countRow = this.db.prepare("SELECT COUNT(*) as cnt FROM room_gifs").get() as { cnt: number } | undefined;
        total = Number(countRow?.cnt || 0);

        rows = this.db
          .prepare(
            `SELECT * FROM room_gifs
             ORDER BY last_used_at DESC, use_count DESC
             LIMIT ? OFFSET ?`
          )
          .all(safeLimit, safeOffset) as any[];
      }

      const items: RoomGifItem[] = rows.map((r) => ({
        id: r.id,
        url: r.url,
        previewUrl: r.preview_url || undefined,
        title: r.title || "",
        tags: r.tags || "",
        provider: r.provider || "link",
        addedBy: r.added_by || undefined,
        useCount: r.use_count,
        lastUsedAt: r.last_used_at,
        createdAt: r.created_at,
      }));

      return {
        items,
        total,
        hasMore: safeOffset + items.length < total,
      };
    } catch (err) {
      console.error("[db] Error searching room GIFs:", err);
      return { items: [], total: 0, hasMore: false };
    }
  }

  public deleteRoomGif(id: number): boolean {
    try {
      if (!Number.isFinite(id) || id <= 0) return false;
      const res = this.db.prepare("DELETE FROM room_gifs WHERE id = ?").run(id);
      return res.changes > 0;
    } catch (err) {
      console.error("[db] Error deleting room GIF:", err);
      return false;
    }
  }

  // --- Role Session Persistence ---

  private hashSessionToken(token: string): string {
    return createHash("sha256").update(token).digest("hex");
  }

  private tokensEqual(aHex: string, bHex: string): boolean {
    if (aHex.length !== bHex.length) return false;
    try {
      return timingSafeEqual(Buffer.from(aHex, "hex"), Buffer.from(bHex, "hex"));
    } catch {
      return false;
    }
  }

  public upsertRoleSession(params: {
    clientId: string;
    sessionToken: string;
    role: MemberRole;
    source: RoleSessionSource;
    bootId?: string | null;
    now?: number;
    ttlMs?: number;
  }): void {
    const now = params.now ?? Date.now();
    const ttlMs = params.ttlMs ?? ROLE_INACTIVITY_TTL_MS;
    const tokenHash = this.hashSessionToken(params.sessionToken);
    try {
      this.db
        .prepare(
          `
          INSERT INTO role_sessions (
            client_id, session_token_hash, role, source, boot_id,
            granted_at, last_active_at, expires_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
          ON CONFLICT(client_id) DO UPDATE SET
            session_token_hash = excluded.session_token_hash,
            role = excluded.role,
            source = excluded.source,
            boot_id = excluded.boot_id,
            granted_at = excluded.granted_at,
            last_active_at = excluded.last_active_at,
            expires_at = excluded.expires_at
        `
        )
        .run(
          params.clientId,
          tokenHash,
          params.role,
          params.source,
          params.bootId || null,
          now,
          now,
          now + ttlMs
        );
    } catch (err) {
      console.error("[db] Error upserting role session:", err);
    }
  }

  public getRoleSession(
    clientId: string,
    sessionToken?: string | null,
    now: number = Date.now()
  ): { exists: boolean; valid: boolean; tokenMismatch: boolean; session: RoleSessionRecord | null } {
    try {
      const row = this.db
        .prepare("SELECT * FROM role_sessions WHERE client_id = ? LIMIT 1")
        .get(clientId) as any;
      if (!row) {
        return { exists: false, valid: false, tokenMismatch: false, session: null };
      }

      if (row.expires_at <= now) {
        this.db.prepare("DELETE FROM role_sessions WHERE client_id = ?").run(clientId);
        return { exists: false, valid: false, tokenMismatch: false, session: null };
      }

      if (!sessionToken || typeof sessionToken !== "string") {
        return { exists: true, valid: false, tokenMismatch: true, session: null };
      }

      const candidateHash = this.hashSessionToken(sessionToken);
      if (!this.tokensEqual(candidateHash, row.session_token_hash)) {
        return { exists: true, valid: false, tokenMismatch: true, session: null };
      }

      return {
        exists: true,
        valid: true,
        tokenMismatch: false,
        session: {
          clientId: row.client_id,
          role: row.role as MemberRole,
          source: row.source as RoleSessionSource,
          bootId: row.boot_id || undefined,
          grantedAt: row.granted_at,
          lastActiveAt: row.last_active_at,
          expiresAt: row.expires_at,
        },
      };
    } catch (err) {
      console.error("[db] Error reading role session:", err);
      return { exists: false, valid: false, tokenMismatch: false, session: null };
    }
  }

  public touchRoleSession(
    clientId: string,
    now: number = Date.now(),
    ttlMs: number = ROLE_INACTIVITY_TTL_MS
  ): boolean {
    try {
      const res = this.db
        .prepare(
          "UPDATE role_sessions SET last_active_at = ?, expires_at = ? WHERE client_id = ? AND expires_at > ?"
        )
        .run(now, now + ttlMs, clientId, now);
      return res.changes > 0;
    } catch (err) {
      console.error("[db] Error touching role session:", err);
      return false;
    }
  }

  public deleteRoleSession(clientId: string): boolean {
    try {
      const res = this.db.prepare("DELETE FROM role_sessions WHERE client_id = ?").run(clientId);
      return res.changes > 0;
    } catch (err) {
      console.error("[db] Error deleting role session:", err);
      return false;
    }
  }

  public revokeRoleSessionsBySource(source: RoleSessionSource, role?: MemberRole): string[] {
    try {
      const rows = (
        role
          ? this.db
              .prepare("SELECT client_id FROM role_sessions WHERE source = ? AND role = ?")
              .all(source, role)
          : this.db.prepare("SELECT client_id FROM role_sessions WHERE source = ?").all(source)
      ) as Array<{ client_id: string }>;

      if (rows.length === 0) return [];

      if (role) {
        this.db.prepare("DELETE FROM role_sessions WHERE source = ? AND role = ?").run(source, role);
      } else {
        this.db.prepare("DELETE FROM role_sessions WHERE source = ?").run(source);
      }

      return rows.map((r) => r.client_id);
    } catch (err) {
      console.error("[db] Error revoking role sessions by source:", err);
      return [];
    }
  }

  public clearAllNonHostRoleSessions(): string[] {
    try {
      const rows = this.db
        .prepare("SELECT client_id FROM role_sessions WHERE role != 'host'")
        .all() as Array<{ client_id: string }>;
      if (rows.length === 0) return [];
      this.db.prepare("DELETE FROM role_sessions WHERE role != 'host'").run();
      return rows.map((r) => r.client_id);
    } catch (err) {
      console.error("[db] Error clearing non-host role sessions:", err);
      return [];
    }
  }

  public pruneExpiredRoleSessions(now: number = Date.now()): string[] {
    try {
      const rows = this.db
        .prepare("SELECT client_id FROM role_sessions WHERE expires_at <= ?")
        .all(now) as Array<{ client_id: string }>;
      if (rows.length === 0) return [];
      this.db.prepare("DELETE FROM role_sessions WHERE expires_at <= ?").run(now);
      return rows.map((r) => r.client_id);
    } catch (err) {
      console.error("[db] Error pruning expired role sessions:", err);
      return [];
    }
  }

  // --- Office Charts, Wrapped & Unified Arcade Hall of Fame ---

  public recordArcadeMatch(input: {
    gameType: "trivia" | "lyricbomb" | "beatsprinter";
    players: Array<{
      clientId: string;
      nickname: string;
      placement: number;
      score: number;
      isWinner?: boolean;
      stats?: Record<string, unknown>;
    }>;
    playedAt?: number;
  }): string | null {
    const seen = new Set<string>();
    const uniquePlayers = (input.players || []).filter((p) => {
      const cid = (p.clientId || "").trim();
      if (!cid || seen.has(cid)) return false;
      seen.add(cid);
      return true;
    });

    const playerCount = uniquePlayers.length;
    if (playerCount === 0) return null;

    const matchId = randomUUID();
    const playedAt =
      typeof input.playedAt === "number" && Number.isFinite(input.playedAt)
        ? Math.round(input.playedAt)
        : Date.now();

    const insertStmt = this.db.prepare(`
      INSERT INTO arcade_match_results (
        match_id, game_type, client_id, nickname, placement,
        score, trophy_points, is_winner, player_count, stats_json, played_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    const tx = this.db.transaction(() => {
      for (const p of uniquePlayers) {
        const placement = Math.max(1, Math.round(p.placement || 1));
        const trophyPoints =
          playerCount >= 2
            ? placement === 1
              ? 3
              : placement === 2
              ? 2
              : placement === 3
              ? 1
              : 0
            : 0;
        const isWinner =
          typeof p.isWinner === "boolean"
            ? p.isWinner
              ? 1
              : 0
            : playerCount >= 2 && placement === 1
            ? 1
            : 0;

        insertStmt.run(
          matchId,
          input.gameType,
          p.clientId.trim(),
          (p.nickname || "Anonymous").trim().slice(0, 60) || "Anonymous",
          placement,
          Math.max(0, Math.round(p.score || 0)),
          trophyPoints,
          isWinner,
          playerCount,
          JSON.stringify(p.stats || {}),
          playedAt
        );
      }
    });

    try {
      tx();
      return matchId;
    } catch (err) {
      console.error("[db] Error recording arcade match:", err);
      return null;
    }
  }

  public getTrackPlayRows(
    sinceMs: number = 0,
    clientId?: string
  ): Array<{
    id: string;
    provider: string;
    permalink: string | null;
    title: string;
    artist: string;
    thumbnail: string | null;
    duration: number;
    requested_by: string | null;
    client_id: string | null;
    played_at: number;
    votes_count: number;
    reactions_count: number;
    was_vibe_skipped: number;
    was_auto_dj: number;
    mood: string | null;
    cached_mood: string | null;
    cached_genre: string | null;
    star_count: number;
  }> {
    try {
      const safeSince = Math.max(0, Math.round(sinceMs || 0));
      const trimmedClient = clientId?.trim() || "";
      const clientFilter = trimmedClient ? " AND client_id = ?" : "";
      const sql = `
        SELECT
          ts.id,
          ts.provider,
          ts.permalink,
          ts.title,
          ts.artist,
          ts.thumbnail,
          ts.duration,
          ts.requested_by,
          ts.client_id,
          ts.played_at,
          ts.votes_count,
          ts.reactions_count,
          ts.was_vibe_skipped,
          ts.was_auto_dj,
          ts.mood,
          tm.mood AS cached_mood,
          tm.genre AS cached_genre,
          COALESCE(cf.star_count, 0) AS star_count
        FROM (
          SELECT *
          FROM track_stats
          WHERE ${NOT_TESTING_TRACK_SQL}
            AND played_at >= ?${clientFilter}
        ) ts
        LEFT JOIN track_metadata_cache tm ON tm.id = ts.id
        LEFT JOIN (
          SELECT track_id, COUNT(*) AS star_count
          FROM client_favorites
          GROUP BY track_id
        ) cf ON cf.track_id = ts.id
        ORDER BY ts.played_at DESC
      `;
      const stmt = this.db.prepare(sql);
      return (trimmedClient ? stmt.all(safeSince, trimmedClient) : stmt.all(safeSince)) as any[];
    } catch (err) {
      console.error("[db] Error getting track play rows:", err);
      return [];
    }
  }

  public getArcadeMatchRows(
    sinceMs: number = 0,
    gameType?: string,
    clientId?: string
  ): Array<{
    id: number;
    match_id: string;
    game_type: string;
    client_id: string;
    nickname: string;
    placement: number;
    score: number;
    trophy_points: number;
    is_winner: number;
    player_count: number;
    stats_json: string;
    played_at: number;
  }> {
    try {
      const safeSince = Math.max(0, Math.round(sinceMs || 0));
      const clauses = ["played_at >= ?"];
      const params: Array<string | number> = [safeSince];

      if (gameType && gameType !== "all") {
        clauses.push("game_type = ?");
        params.push(gameType);
      }
      if (clientId && clientId.trim()) {
        clauses.push("client_id = ?");
        params.push(clientId.trim());
      }

      const sql = `
        SELECT
          id, match_id, game_type, client_id, nickname, placement,
          score, trophy_points, is_winner, player_count, stats_json, played_at
        FROM arcade_match_results
        WHERE ${clauses.join(" AND ")}
        ORDER BY played_at DESC, placement ASC
      `;
      return this.db.prepare(sql).all(...params) as any[];
    } catch (err) {
      console.error("[db] Error getting arcade match rows:", err);
      return [];
    }
  }

  public getRhythmScoresSince(
    sinceMs: number = 0,
    limit: number = 250
  ): Array<{
    id: number;
    track_id: string;
    track_title: string;
    track_artist: string;
    client_id: string;
    nickname: string;
    score: number;
    accuracy: number;
    grade: string;
    created_at: number;
  }> {
    try {
      const safeSince = Math.max(0, Math.round(sinceMs || 0));
      return this.db
        .prepare(`
          SELECT id, track_id, track_title, track_artist, client_id, nickname, score, accuracy, grade, created_at
          FROM rhythm_scores
          WHERE created_at >= ?
          ORDER BY score DESC, created_at DESC
          LIMIT ?
        `)
        .all(safeSince, limit) as any[];
    } catch (err) {
      console.error("[db] Error getting rhythm scores since:", err);
      return [];
    }
  }

  public close() {
    this.db.close();
  }
}

export const jukeboxDb = new JukeboxDatabase();
