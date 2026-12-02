import { openDatabaseAsync } from 'expo-sqlite';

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
      enabled INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'ready',
      source_count INTEGER NOT NULL DEFAULT 0,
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