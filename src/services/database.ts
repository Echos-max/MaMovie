import { openDatabaseAsync } from 'expo-sqlite';
import { normalizeSubscriptionUrl } from './subscription-url';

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
      last_error TEXT
    );

    CREATE TABLE IF NOT EXISTS movie_sources (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      subscription_id INTEGER NOT NULL,
      site_key TEXT NOT NULL,
      name TEXT NOT NULL,
      api TEXT NOT NULL,
      site_type INTEGER,
      api_kind TEXT NOT NULL,
      searchable INTEGER NOT NULL DEFAULT 0,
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

    CREATE TABLE IF NOT EXISTS watch_history (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      source_id INTEGER NOT NULL,
      movie_id TEXT NOT NULL,
      movie_title TEXT NOT NULL,
      poster_url TEXT,
      year TEXT,
      episode_id TEXT NOT NULL,
      episode_name TEXT NOT NULL,
      line_id TEXT,
      line_name TEXT,
      current_time REAL NOT NULL DEFAULT 0,
      duration REAL NOT NULL DEFAULT 0,
      completed INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL,
      UNIQUE(source_id, movie_id, episode_id)
    );

    CREATE INDEX IF NOT EXISTS idx_watch_history_updated
    ON watch_history(updated_at DESC);

    CREATE INDEX IF NOT EXISTS idx_watch_history_movie
    ON watch_history(source_id, movie_id);
  `);

  const columns = await database.getAllAsync<{ name: string }>(
    'PRAGMA table_info(subscriptions)',
  );

  if (!columns.some((column) => column.name === 'url_key')) {
    await database.execAsync(
      'ALTER TABLE subscriptions ADD COLUMN url_key TEXT',
    );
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

export interface WatchProgressInput {
  sourceId: number;
  movieId: string;
  movieTitle: string;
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

  const currentTime = Number.isFinite(input.currentTime)
    ? Math.max(0, input.currentTime)
    : 0;

  const duration = Number.isFinite(input.duration)
    ? Math.max(0, input.duration)
    : 0;

  const completed = Boolean(input.completed)
    || (duration > 0 && currentTime >= duration * 0.95);

  await database.runAsync(
    `INSERT INTO watch_history (
      source_id,
      movie_id,
      movie_title,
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
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(source_id, movie_id, episode_id)
    DO UPDATE SET
      movie_title = excluded.movie_title,
      poster_url = excluded.poster_url,
      year = excluded.year,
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
    input.posterUrl ?? null,
    input.year ?? null,
    input.episodeId,
    input.episodeName,
    input.lineId ?? null,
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
  const safeLimit = Math.max(1, Math.min(100, Math.floor(limit)));

  return database.getAllAsync<WatchHistoryRecord>(
    `SELECT history.*
     FROM watch_history AS history
     WHERE history.completed = 0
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