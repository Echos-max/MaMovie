import { getDatabase } from './database';
import { fetchAndParseTvBoxConfig } from './subscription-parser';
import type {
  AddSubscriptionInput,
  MovieSourceRecord,
  ParsedTvBoxConfig,
  SubscriptionRecord,
} from '../types/subscription';

function now(): string {
  return new Date().toISOString();
}

function normalizeUrl(value: string): string {
  const url = value.trim();

  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error('请输入有效的订阅地址。');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('订阅地址只支持 HTTP 或 HTTPS。');
  }

  return url;
}

function getDefaultName(url: string): string {
  try {
    return new URL(url).hostname;
  } catch {
    return '影视订阅';
  }
}

async function replaceMovieSources(
  database: Awaited<ReturnType<typeof getDatabase>>,
  subscriptionId: number,
  config: ParsedTvBoxConfig,
): Promise<void> {
  await database.runAsync(
    'DELETE FROM movie_sources WHERE subscription_id = ?',
    subscriptionId,
  );

  for (let index = 0; index < config.sites.length; index += 1) {
    const site = config.sites[index];

    await database.runAsync(
      `INSERT INTO movie_sources (
        subscription_id,
        site_key,
        name,
        api,
        site_type,
        api_kind,
        searchable,
        quick_search,
        filterable,
        ext_json,
        raw_json,
        sort_order
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      subscriptionId,
      site.siteKey,
      site.name,
      site.api,
      site.siteType,
      site.apiKind,
      site.searchable ? 1 : 0,
      site.quickSearch ? 1 : 0,
      site.filterable ? 1 : 0,
      JSON.stringify(site.ext),
      JSON.stringify(site.raw),
      index,
    );
  }
}

async function getSubscriptionById(
  id: number,
): Promise<SubscriptionRecord | null> {
  const database = await getDatabase();

  return database.getFirstAsync<SubscriptionRecord>(
    `SELECT
      id,
      name,
      url,
      enabled,
      status,
      source_count,
      created_at,
      updated_at,
      last_synced_at,
      last_error
    FROM subscriptions
    WHERE id = ?`,
    id,
  );
}

export async function addSubscription(
  input: AddSubscriptionInput,
): Promise<SubscriptionRecord> {
  const url = normalizeUrl(input.url);
  const config = await fetchAndParseTvBoxConfig(url);
  const name =
    input.name?.trim() ||
    config.name ||
    getDefaultName(url);

  const database = await getDatabase();
  const timestamp = now();
  let subscriptionId = 0;

  await database.withTransactionAsync(async () => {
    const existing = await database.getFirstAsync<{ id: number }>(
      'SELECT id FROM subscriptions WHERE url = ?',
      url,
    );

    if (existing) {
      subscriptionId = existing.id;

      await database.runAsync(
        `UPDATE subscriptions
         SET name = ?,
             status = 'ready',
             source_count = ?,
             updated_at = ?,
             last_synced_at = ?,
             last_error = NULL
         WHERE id = ?`,
        name,
        config.sites.length,
        timestamp,
        timestamp,
        subscriptionId,
      );
    } else {
      const result = await database.runAsync(
        `INSERT INTO subscriptions (
          name,
          url,
          enabled,
          status,
          source_count,
          created_at,
          updated_at,
          last_synced_at
        ) VALUES (?, ?, 1, 'ready', ?, ?, ?, ?)`,
        name,
        url,
        config.sites.length,
        timestamp,
        timestamp,
        timestamp,
      );

      subscriptionId = result.lastInsertRowId;
    }

    await replaceMovieSources(database, subscriptionId, config);
  });

  const saved = await getSubscriptionById(subscriptionId);

  if (!saved) {
    throw new Error('订阅已写入，但读取记录失败。');
  }

  return saved;
}

export async function listSubscriptions(): Promise<SubscriptionRecord[]> {
  const database = await getDatabase();

  return database.getAllAsync<SubscriptionRecord>(
    `SELECT
      id,
      name,
      url,
      enabled,
      status,
      source_count,
      created_at,
      updated_at,
      last_synced_at,
      last_error
    FROM subscriptions
    ORDER BY created_at DESC`,
  );
}

export async function listMovieSources(
  subscriptionId?: number,
): Promise<MovieSourceRecord[]> {
  const database = await getDatabase();

  if (subscriptionId !== undefined) {
    return database.getAllAsync<MovieSourceRecord>(
      `SELECT *
       FROM movie_sources
       WHERE subscription_id = ?
       ORDER BY sort_order ASC`,
      subscriptionId,
    );
  }

  return database.getAllAsync<MovieSourceRecord>(
    `SELECT *
     FROM movie_sources
     ORDER BY subscription_id ASC, sort_order ASC`,
  );
}

export async function setSubscriptionEnabled(
  id: number,
  enabled: boolean,
): Promise<void> {
  const database = await getDatabase();

  const result = await database.runAsync(
    `UPDATE subscriptions
     SET enabled = ?, updated_at = ?
     WHERE id = ?`,
    enabled ? 1 : 0,
    now(),
    id,
  );

  if (result.changes === 0) {
    throw new Error('没有找到对应的订阅。');
  }
}

export async function removeSubscription(id: number): Promise<void> {
  const database = await getDatabase();

  const result = await database.runAsync(
    'DELETE FROM subscriptions WHERE id = ?',
    id,
  );

  if (result.changes === 0) {
    throw new Error('没有找到对应的订阅。');
  }
}

export async function refreshSubscription(
  id: number,
): Promise<SubscriptionRecord> {
  const database = await getDatabase();

  const existing = await database.getFirstAsync<{
    id: number;
    name: string;
    url: string;
  }>(
    'SELECT id, name, url FROM subscriptions WHERE id = ?',
    id,
  );

  if (!existing) {
    throw new Error('没有找到对应的订阅。');
  }

  try {
    const config = await fetchAndParseTvBoxConfig(existing.url);
    const timestamp = now();
    const name = config.name || existing.name;

    await database.withTransactionAsync(async () => {
      await replaceMovieSources(database, id, config);

      await database.runAsync(
        `UPDATE subscriptions
         SET name = ?,
             status = 'ready',
             source_count = ?,
             updated_at = ?,
             last_synced_at = ?,
             last_error = NULL
         WHERE id = ?`,
        name,
        config.sites.length,
        timestamp,
        timestamp,
        id,
      );
    });
  } catch (error) {
    const message =
      error instanceof Error ? error.message : '订阅刷新失败。';

    await database.runAsync(
      `UPDATE subscriptions
       SET status = 'error',
           updated_at = ?,
           last_error = ?
       WHERE id = ?`,
      now(),
      message,
      id,
    );

    throw error;
  }

  const saved = await getSubscriptionById(id);

  if (!saved) {
    throw new Error('订阅刷新完成，但读取记录失败。');
  }

  return saved;
}