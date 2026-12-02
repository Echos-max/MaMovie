import { getDatabase } from './database';
import { normalizeSubscriptionUrl } from './subscription-url';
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
      id, name, url, enabled, status, source_count, sort_order,
      created_at, updated_at, last_synced_at, last_error
    FROM subscriptions
    WHERE id = ?`,
    id,
  );
}

export async function addSubscription(
  input: AddSubscriptionInput,
): Promise<SubscriptionRecord> {
  const url = normalizeSubscriptionUrl(input.url);
  const urlKey = url;
  const database = await getDatabase();

  const existing = await database.getFirstAsync<{
    id: number;
    name: string;
  }>(
    'SELECT id, name FROM subscriptions WHERE url_key = ? OR url = ?',
    urlKey,
    url,
  );

  if (existing) {
    throw new Error(`这个订阅地址已经添加过了，现有名称：${existing.name}。`);
  }

  const config = await fetchAndParseTvBoxConfig(url);
  const name = input.name?.trim() || config.name || getDefaultName(url);
  const timestamp = now();
  let subscriptionId = 0;

  try {
    await database.withTransactionAsync(async () => {
      const duplicate = await database.getFirstAsync<{
        id: number;
        name: string;
      }>(
        'SELECT id, name FROM subscriptions WHERE url_key = ? OR url = ?',
        urlKey,
        url,
      );

      if (duplicate) {
        throw new Error(
          `这个订阅地址已经添加过了，现有名称：${duplicate.name}。`,
        );
      }

      const order = await database.getFirstAsync<{ next_order: number }>(
        'SELECT COALESCE(MAX(sort_order), -1) + 1 AS next_order FROM subscriptions',
      );

      const result = await database.runAsync(
        `INSERT INTO subscriptions (
          name, url, url_key, enabled, status, source_count,
          sort_order, created_at, updated_at, last_synced_at
        ) VALUES (?, ?, ?, 1, 'ready', ?, ?, ?, ?, ?)`,
        name,
        url,
        urlKey,
        config.sites.length,
        order?.next_order ?? 0,
        timestamp,
        timestamp,
        timestamp,
      );

      subscriptionId = result.lastInsertRowId;
      await replaceMovieSources(database, subscriptionId, config);
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);

    if (
      message.includes('duplicate_subscription_url') ||
      message.includes('UNIQUE constraint failed: subscriptions.url')
    ) {
      throw new Error('这个订阅地址已经添加过了，请勿重复添加。');
    }

    throw error;
  }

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
      id, name, url, enabled, status, source_count, sort_order,
      created_at, updated_at, last_synced_at, last_error
    FROM subscriptions
    ORDER BY sort_order ASC, created_at DESC`,
  );
}

export async function listMovieSources(
  subscriptionId?: number,
): Promise<MovieSourceRecord[]> {
  const database = await getDatabase();

  if (subscriptionId !== undefined) {
    return database.getAllAsync<MovieSourceRecord>(
      `SELECT * FROM movie_sources
       WHERE subscription_id = ?
       ORDER BY sort_order ASC`,
      subscriptionId,
    );
  }

  return database.getAllAsync<MovieSourceRecord>(
    `SELECT * FROM movie_sources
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

export async function moveSubscription(
  id: number,
  direction: 'up' | 'down',
): Promise<void> {
  const database = await getDatabase();
  const records = await listSubscriptions();
  const currentIndex = records.findIndex((item) => item.id === id);

  if (currentIndex < 0) {
    throw new Error('没有找到对应的订阅。');
  }

  const targetIndex =
    direction === 'up' ? currentIndex - 1 : currentIndex + 1;

  if (targetIndex < 0 || targetIndex >= records.length) {
    return;
  }

  const current = records[currentIndex];
  const target = records[targetIndex];

  await database.withTransactionAsync(async () => {
    await database.runAsync(
      'UPDATE subscriptions SET sort_order = -1 WHERE id = ?',
      current.id,
    );

    await database.runAsync(
      'UPDATE subscriptions SET sort_order = ? WHERE id = ?',
      current.sort_order,
      target.id,
    );

    await database.runAsync(
      'UPDATE subscriptions SET sort_order = ?, updated_at = ? WHERE id = ?',
      target.sort_order,
      now(),
      current.id,
    );
  });
}

export async function editSubscription(input: {
  id: number;
  name: string;
  url: string;
}): Promise<SubscriptionRecord> {
  const database = await getDatabase();
  const existing = await database.getFirstAsync<{
    id: number;
    name: string;
    url: string;
    url_key: string | null;
  }>(
    'SELECT id, name, url, url_key FROM subscriptions WHERE id = ?',
    input.id,
  );

  if (!existing) {
    throw new Error('没有找到对应的订阅。');
  }

  const name = input.name.trim();
  const url = normalizeSubscriptionUrl(input.url);

  if (!name) {
    throw new Error('订阅名称不能为空。');
  }

  const urlKey = url;
  const oldUrlKey = existing.url_key || normalizeSubscriptionUrl(existing.url);

  if (urlKey === oldUrlKey) {
    await database.runAsync(
      'UPDATE subscriptions SET name = ?, updated_at = ? WHERE id = ?',
      name,
      now(),
      input.id,
    );
  } else {
    const duplicate = await database.getFirstAsync<{ name: string }>(
      `SELECT name FROM subscriptions
       WHERE id != ? AND (url_key = ? OR url = ?)`,
      input.id,
      urlKey,
      url,
    );

    if (duplicate) {
      throw new Error(`这个地址已被订阅「${duplicate.name}」使用。`);
    }

    // 先下载并解析，成功后才替换数据库中的旧地址和来源。
    const config = await fetchAndParseTvBoxConfig(url);
    const timestamp = now();

    try {
      await database.withTransactionAsync(async () => {
        await database.runAsync(
          `UPDATE subscriptions
           SET name = ?,
               url = ?,
               url_key = ?,
               status = 'ready',
               source_count = ?,
               updated_at = ?,
               last_synced_at = ?,
               last_error = NULL
           WHERE id = ?`,
          name,
          url,
          urlKey,
          config.sites.length,
          timestamp,
          timestamp,
          input.id,
        );

        await replaceMovieSources(database, input.id, config);
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);

      if (
        message.includes('duplicate_subscription_url') ||
        message.includes('UNIQUE constraint failed: subscriptions.url')
      ) {
        throw new Error('这个订阅地址已经被其他订阅使用。');
      }

      throw error;
    }
  }

  const saved = await getSubscriptionById(input.id);

  if (!saved) {
    throw new Error('订阅保存后无法读取。');
  }

  return saved;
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