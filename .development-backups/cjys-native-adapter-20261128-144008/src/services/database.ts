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