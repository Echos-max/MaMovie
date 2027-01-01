import { openDatabaseAsync } from 'expo-sqlite';
import { normalizeSubscriptionUrl } from './subscription-url';
import { normalizeOptions, normalizeSkipTimes, type PlayerOptions, type SkipTimes } from './player-options';

type Database = Awaited<ReturnType<typeof openDatabaseAsync>>;

let databasePromise: Promise<Database> | null = null;

async function createDatabase(): Promise<Database> {
  const database = await openDatabaseAsync('marco-movie.db');

  await database.execAsync(`
    PRAGMA foreign_keys = ON;
    PRAGMA journal_mode = WAL;

    CREATE TABLE IF NOT EXISTS subscriptions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      url TEXT NOT NULL UNIQUE,
      url_key TEXT,
      enabled INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'ready',
      source_count INTEGER NOT NULL DEFAULT 0,
      sort_order INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      last_synced_at TEXT,
      last_error TEXT,
      yingxia_ports_json TEXT,
      config_origin_url TEXT,
      parse_services_json TEXT
    );

    CREATE TABLE IF NOT EXISTS movie_sources (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      subscription_id INTEGER NOT NULL,
      site_key TEXT NOT NULL,
      name TEXT NOT NULL,
      api TEXT NOT NULL,
      site_type INTEGER,
      api_kind TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      searchable INTEGER NOT NULL DEFAULT 0,
      pinned INTEGER NOT NULL DEFAULT 0,
      search_enabled INTEGER NOT NULL DEFAULT 1,
      custom_group TEXT,
      quick_search INTEGER NOT NULL DEFAULT 0,
      filterable INTEGER NOT NULL DEFAULT 0,
      ext_json TEXT,
      raw_json TEXT NOT NULL,
      sort_order INTEGER NOT NULL DEFAULT 0,
      FOREIGN KEY (subscription_id)
        REFERENCES subscriptions(id)
        ON DELETE CASCADE,
      UNIQUE(subscription_id, site_key)
    );

    CREATE INDEX IF NOT EXISTS idx_movie_sources_subscription
    ON movie_sources(subscription_id);

    CREATE INDEX IF NOT EXISTS idx_movie_sources_api_kind
    ON movie_sources(api_kind);

    CREATE TABLE IF NOT EXISTS subscription_archives (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      subscription_id INTEGER NOT NULL REFERENCES subscriptions(id) ON DELETE CASCADE,
      bytes BLOB NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_subscription_archives_subscription
    ON subscription_archives(subscription_id);

    CREATE TABLE IF NOT EXISTS subscription_script_bundles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      subscription_id INTEGER NOT NULL UNIQUE REFERENCES subscriptions(id) ON DELETE CASCADE,
      files_json TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS source_verification (
      source_id INTEGER PRIMARY KEY REFERENCES movie_sources(id) ON DELETE CASCADE,
      revision TEXT NOT NULL,
      checked_at TEXT NOT NULL,
      result TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS adapter_packs (
      id TEXT PRIMARY KEY,
      config TEXT NOT NULL,
      enabled INTEGER NOT NULL DEFAULT 1,
      priority INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS playback_skip (
      source_id INTEGER NOT NULL REFERENCES movie_sources(id) ON DELETE CASCADE,
      movie_id TEXT NOT NULL,
      intro INTEGER NOT NULL DEFAULT 0,
      outro INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (source_id, movie_id)
    );

    CREATE TABLE IF NOT EXISTS player_preferences (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      settings TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS subscription_preferences (
      id INTEGER PRIMARY KEY CHECK (id = 1),
      refresh_mode TEXT NOT NULL
    );

    CREATE TABLE IF NOT EXISTS recent_searches (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      term TEXT NOT NULL COLLATE NOCASE UNIQUE
    );
    CREATE TRIGGER IF NOT EXISTS limit_recent_searches AFTER INSERT ON recent_searches
    BEGIN
      DELETE FROM recent_searches WHERE id NOT IN (
        SELECT id FROM recent_searches ORDER BY id DESC LIMIT 12
      );
    END;

  `);

  const siteColumns = await database.getAllAsync<{ name: string }>('PRAGMA table_info(movie_sources)');
  if (!siteColumns.some(column => column.name === 'enabled')) {
    await database.execAsync('ALTER TABLE movie_sources ADD COLUMN enabled INTEGER NOT NULL DEFAULT 1');
  }
  if (!siteColumns.some(column => column.name === 'script_override_json')) {
    await database.execAsync('ALTER TABLE movie_sources ADD COLUMN script_override_json TEXT');
  }
  if (!siteColumns.some(column => column.name === 'script_override_revision')) {
    await database.execAsync('ALTER TABLE movie_sources ADD COLUMN script_override_revision INTEGER NOT NULL DEFAULT 0');
  }
  if (!siteColumns.some(column => column.name === 'custom_name')) {
    await database.execAsync('ALTER TABLE movie_sources ADD COLUMN custom_name TEXT');
  }
  if (!siteColumns.some(column => column.name === 'pinned')) {
    await database.execAsync('ALTER TABLE movie_sources ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0');
  }
  if (!siteColumns.some(column => column.name === 'search_enabled')) {
    await database.execAsync('ALTER TABLE movie_sources ADD COLUMN search_enabled INTEGER NOT NULL DEFAULT 1');
  }
  if (!siteColumns.some(column => column.name === 'custom_group')) {
    await database.execAsync('ALTER TABLE movie_sources ADD COLUMN custom_group TEXT');
  }

  const historySchema = `
    CREATE TABLE IF NOT EXISTS watch_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source_id INTEGER NOT NULL,
      movie_id TEXT NOT NULL,
      movie_title TEXT NOT NULL,
      poster_url TEXT,
      year TEXT,
      episode_id TEXT NOT NULL,
      episode_name TEXT NOT NULL,
      line_id TEXT NOT NULL DEFAULT '',
      detail_url TEXT,
      line_name TEXT,
      current_time REAL NOT NULL DEFAULT 0,
      duration REAL NOT NULL DEFAULT 0,
      completed INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      UNIQUE(source_id, movie_id, episode_id, line_id)
    );

    CREATE INDEX IF NOT EXISTS idx_watch_history_updated
    ON watch_history(updated_at DESC);

    CREATE INDEX IF NOT EXISTS idx_watch_history_movie
    ON watch_history(source_id, movie_id);
  `;
  const historyColumns = await database.getAllAsync<{ name: string }>('PRAGMA table_info(watch_history)');
  if (historyColumns.length && !historyColumns.some(column => column.name === 'detail_url')) {
    // The previous unique key could merge two lines that both used episode "1".
    await database.withTransactionAsync(async () => {
      await database.execAsync(`
        ALTER TABLE watch_history RENAME TO old_watch_history;
        DROP INDEX IF EXISTS idx_watch_history_updated;
        DROP INDEX IF EXISTS idx_watch_history_movie;
        ${historySchema}
        INSERT INTO watch_history (id, source_id, movie_id, movie_title, poster_url, year,
          episode_id, episode_name, line_id, line_name, current_time, duration, completed, updated_at)
        SELECT id, source_id, movie_id, movie_title, poster_url, year, episode_id, episode_name,
          COALESCE(line_id, ''), line_name, old_watch_history.current_time, duration, completed, updated_at FROM old_watch_history;
        DROP TABLE old_watch_history;
      `);
    });
  } else {
    await database.execAsync(historySchema);
  }


  const columns = await database.getAllAsync<{ name: string }>(
    'PRAGMA table_info(subscriptions)',
  );

  if (!columns.some((column) => column.name === 'url_key')) {
    await database.execAsync(
      'ALTER TABLE subscriptions ADD COLUMN url_key TEXT',
    );
  }

  if (!columns.some((column) => column.name === 'yingxia_ports_json')) {
    await database.execAsync(
      'ALTER TABLE subscriptions ADD COLUMN yingxia_ports_json TEXT',
    );
  }

  if (!columns.some((column) => column.name === 'config_origin_url')) {
    await database.execAsync(
      'ALTER TABLE subscriptions ADD COLUMN config_origin_url TEXT',
    );
  }

  if (!columns.some((column) => column.name === 'parse_services_json')) {
    await database.execAsync('ALTER TABLE subscriptions ADD COLUMN parse_services_json TEXT');
  }

  if (!columns.some((column) => column.name === 'sort_order')) {
    await database.execAsync(
      'ALTER TABLE subscriptions ADD COLUMN sort_order INTEGER NOT NULL DEFAULT 0',
    );

    const oldRecords = await database.getAllAsync<{ id: number }>(
      `SELECT id FROM subscriptions
       ORDER BY created_at DESC, id DESC`,
    );

    for (let index = 0; index < oldRecords.length; index += 1) {
      await database.runAsync(
        'UPDATE subscriptions SET sort_order = ? WHERE id = ?',
        index,
        oldRecords[index].id,
      );
    }
  }

  const records = await database.getAllAsync<{
    id: number;
    url: string;
    url_key: string | null;
  }>(
    'SELECT id, url, url_key FROM subscriptions',
  );

  for (const record of records) {
    if (record.url_key) {
      continue;
    }

    let urlKey: string;

    try {
      urlKey = normalizeSubscriptionUrl(record.url);
    } catch {
      urlKey = record.url.trim();
    }

    await database.runAsync(
      'UPDATE subscriptions SET url_key = ? WHERE id = ?',
      urlKey,
      record.id,
    );
  }

  await database.execAsync(`
    CREATE TRIGGER IF NOT EXISTS prevent_duplicate_subscription_url_insert
    BEFORE INSERT ON subscriptions
    WHEN EXISTS (
      SELECT 1 FROM subscriptions
      WHERE url_key = NEW.url_key
    )
    BEGIN
      SELECT RAISE(ABORT, 'duplicate_subscription_url');
    END;

    CREATE TRIGGER IF NOT EXISTS prevent_duplicate_subscription_url_update
    BEFORE UPDATE OF url_key ON subscriptions
    WHEN EXISTS (
      SELECT 1 FROM subscriptions
      WHERE url_key = NEW.url_key
        AND id != NEW.id
    )
    BEGIN
      SELECT RAISE(ABORT, 'duplicate_subscription_url');
    END;
  `);

  return database;
}

export async function getDatabase(): Promise<Database> {
  if (!databasePromise) {
    databasePromise = createDatabase();
  }

  try {
    return await databasePromise;
  } catch (error) {
    databasePromise = null;
    throw error;
  }
}

export async function initializeDatabase(): Promise<void> {
  await getDatabase();
}

export async function readSkipTimes(sourceId: number, movieId: string): Promise<SkipTimes> {
  const db = await getDatabase();
  const value = await db.getFirstAsync<SkipTimes>(
    'SELECT intro, outro FROM playback_skip WHERE source_id = ? AND movie_id = ?', sourceId, movieId);
  return normalizeSkipTimes(value);
}

export async function saveSkipTimes(sourceId: number, movieId: string, value: SkipTimes) {
  if (!Number.isSafeInteger(sourceId) || sourceId <= 0 || !movieId) throw new Error('缺少片源或影片编号。');
  const db = await getDatabase();
  const { intro, outro } = normalizeSkipTimes(value);
  await db.runAsync(`INSERT INTO playback_skip (source_id, movie_id, intro, outro) VALUES (?, ?, ?, ?)
    ON CONFLICT(source_id, movie_id) DO UPDATE SET intro = excluded.intro, outro = excluded.outro`,
    sourceId, movieId, intro, outro);
}

export async function readPlayerOptions(): Promise<PlayerOptions> {
  const db = await getDatabase();
  const row = await db.getFirstAsync<{ settings: string }>('SELECT settings FROM player_preferences WHERE id = 1');
  try { return normalizeOptions(row && JSON.parse(row.settings)); }
  catch { return normalizeOptions(); }
}

export async function savePlayerOptions(options: PlayerOptions) {
  const db = await getDatabase();
  await db.runAsync('INSERT OR REPLACE INTO player_preferences(id, settings) VALUES (1, ?)',
    JSON.stringify(normalizeOptions(options)));
}

export interface WatchProgressInput {
  sourceId: number;
  movieId: string;
  movieTitle: string;
  detailUrl?: string | null;
  posterUrl?: string | null;
  year?: string | null;
  episodeId: string;
  episodeName: string;
  lineId?: string | null;
  lineName?: string | null;
  currentTime: number;
  duration: number;
  completed?: boolean;
}

export interface WatchHistoryRecord {
  id: number;
  source_id: number;
  movie_id: string;
  movie_title: string;
  detail_url: string | null;
  poster_url: string | null;
  year: string | null;
  episode_id: string;
  episode_name: string;
  line_id: string | null;
  line_name: string | null;
  current_time: number;
  duration: number;
  completed: number;
  updated_at: string;
}

export async function saveWatchProgress(
  input: WatchProgressInput,
): Promise<void> {
  const database = await getDatabase();

  // Ignore a failed native timing sample rather than erasing a valid resume point.
  if (!Number.isFinite(input.currentTime) && !input.completed) return;
  const duration = Number.isFinite(input.duration) ? Math.max(0, input.duration) : 0;
  const position = Number.isFinite(input.currentTime) ? Math.max(0, input.currentTime) : duration;
  const currentTime = duration > 0 ? Math.min(position, duration) : position;

  const completed = Boolean(input.completed)
    || (duration > 0 && currentTime >= duration * 0.95);

  await database.runAsync(
    `INSERT INTO watch_history (
      source_id,
      movie_id,
      movie_title,
      detail_url,
      poster_url,
      year,
      episode_id,
      episode_name,
      line_id,
      line_name,
      current_time,
      duration,
      completed,
      updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(source_id, movie_id, episode_id, line_id)
    DO UPDATE SET
      movie_title = excluded.movie_title,
      detail_url = COALESCE(excluded.detail_url, watch_history.detail_url),
      poster_url = COALESCE(excluded.poster_url, watch_history.poster_url),
      year = COALESCE(excluded.year, watch_history.year),
      episode_name = excluded.episode_name,
      line_id = excluded.line_id,
      line_name = excluded.line_name,
      current_time = excluded.current_time,
      duration = excluded.duration,
      completed = excluded.completed,
      updated_at = excluded.updated_at`,
    input.sourceId,
    input.movieId,
    input.movieTitle,
    input.detailUrl ?? null,
    input.posterUrl ?? null,
    input.year ?? null,
    input.episodeId,
    input.episodeName,
    input.lineId ?? '',
    input.lineName ?? null,
    currentTime,
    duration,
    completed ? 1 : 0,
    new Date().toISOString(),
  );
}

export async function getContinueWatching(
  limit = 30,
): Promise<WatchHistoryRecord[]> {
  const database = await getDatabase();
  const safeLimit = Number.isFinite(limit) ? Math.max(1, Math.min(100, Math.floor(limit))) : 30;

  return database.getAllAsync<WatchHistoryRecord>(
    `SELECT history.*
     FROM watch_history AS history
     JOIN movie_sources AS source ON source.id = history.source_id
     JOIN subscriptions AS sub ON sub.id = source.subscription_id AND sub.enabled = 1
     WHERE source.enabled = 1 AND history.completed = 0 AND history.current_time > 0
       AND NOT EXISTS (
         SELECT 1
         FROM watch_history AS newer
         WHERE newer.source_id = history.source_id
           AND newer.movie_id = history.movie_id
           AND (
             newer.updated_at > history.updated_at
             OR (
               newer.updated_at = history.updated_at
               AND newer.id > history.id
             )
           )
       )
     ORDER BY history.updated_at DESC
     LIMIT ?`,
    safeLimit,
  );
}
export async function readWatchProgress(sourceId: number, movieId: string, episodeId?: string, lineId = '') {
  const db = await getDatabase();
  return db.getFirstAsync<WatchHistoryRecord>(
    `SELECT * FROM watch_history WHERE source_id = ? AND movie_id = ?
      AND (? IS NULL OR (episode_id = ? AND line_id = ?))
      ORDER BY updated_at DESC, id DESC LIMIT 1`,
    sourceId, movieId, episodeId ?? null, episodeId ?? null, lineId,
  );
}

export async function listRecentSearches() {
  const database = await getDatabase();
  const rows = await database.getAllAsync<{ term: string }>('SELECT term FROM recent_searches ORDER BY id DESC LIMIT 12');
  return rows.map(row => row.term);
}

export async function rememberSearch(term: string) {
  const text = term.trim();
  if (!text || text.length > 160 || /(?:https?|file):\/\//i.test(text)) return;
  const database = await getDatabase();
  await database.runAsync('INSERT OR REPLACE INTO recent_searches(term) VALUES (?)', text);
}

export async function removeSearch(term?: string) {
  const database = await getDatabase();
  if (term === undefined) await database.runAsync('DELETE FROM recent_searches');
  else await database.runAsync('DELETE FROM recent_searches WHERE term = ?', term);
}

export type HistoryScope = 'all' | 'watching' | 'completed';
export type HistoryItem = WatchHistoryRecord & { source_name: string | null; available: number };
export async function listWatchHistory(scope: HistoryScope, term = '', offset = 0, limit = 36) {
  const database = await getDatabase();
  const pageSize = Math.max(1, Math.min(100, Math.floor(limit) || 36));
  const completed = scope === 'all' ? null : Number(scope === 'completed');
  const query = term.trim().slice(0, 160);
  const items = await database.getAllAsync<HistoryItem>(
    `SELECT h.*, COALESCE(NULLIF(s.custom_name, ''), s.name) AS source_name,
       CASE WHEN s.enabled = 1 AND sub.enabled = 1 THEN 1 ELSE 0 END AS available
       FROM watch_history h
       LEFT JOIN movie_sources s ON s.id = h.source_id
       LEFT JOIN subscriptions sub ON sub.id = s.subscription_id
       WHERE (? IS NULL OR h.completed = ?)
         AND (? = '' OR instr(lower(h.movie_title), lower(?)) > 0
           OR instr(lower(h.episode_name), lower(?)) > 0
           OR instr(lower(COALESCE(NULLIF(s.custom_name, ''), s.name)), lower(?)) > 0)
       ORDER BY h.updated_at DESC, h.id DESC LIMIT ? OFFSET ?`,
    completed, completed, query, query, query, query, pageSize + 1, Math.max(0, Math.floor(offset) || 0),
  );
  return { items: items.slice(0, pageSize), hasMore: items.length > pageSize };
}

export async function removeWatchHistory(id: number) {
  const database = await getDatabase();
  await database.runAsync('DELETE FROM watch_history WHERE id = ?', id);
}

export async function clearWatchHistory() {
  const database = await getDatabase();
  await database.runAsync('DELETE FROM watch_history');
}
