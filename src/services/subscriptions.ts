import { getDatabase } from './database';
import { normalizeSubscriptionUrl } from './subscription-url';
import { listAdapterPacks } from './adapter-packs';
import { effectiveScriptSource, readScriptOverride, validateScriptExtension, type ScriptOverride } from './script-extension-config';
import { fetchAndParseTvBoxConfig, parseLocalTvBoxConfig } from './subscription-parser';
import { playbackSettingsJson } from './source-adapters/parse-services';
import { SubscriptionDepot, type DepotEntry } from './subscription-depot';
import type { SubscriptionRefreshMode } from './subscription-refresh';
import { prepareCspPlugins, revokeCspPlugin } from './source-adapters/csp-jvm-plugins';
import type {
  AddSubscriptionInput,
  MovieSourceRecord,
  ParsedTvBoxConfig,
  SubscriptionRecord,
} from '../types/subscription';

const localSubscriptionPrefix = 'local-subscription:';
const localScriptPrefix = localSubscriptionPrefix + 'script/';
const localScriptKey = 'local-script';

/**
 * Device plugin preparation happens after subscription data is durable. A
 * failure must not turn a successfully imported subscription into an error,
 * and the next media operation can still retry the preparation.
 */
function scheduleCspPluginPreparation(subscriptionId: number): void {
  void (async () => {
    try {
      const record = await getSubscriptionById(subscriptionId);
      if (!record?.enabled) return;
      const [sources] = await Promise.all([listMovieSources(subscriptionId), listAdapterPacks()]);
      await prepareCspPlugins(sources.filter(source => source.enabled === 1).map(effectiveScriptSource));
    } catch {
      // The source remains usable on installations without the native JVM
      // module. User-triggered inspection reports a concrete error when needed.
    }
  })();
}

export function isLocalScriptSubscription(url: string) {
  return url.startsWith(localScriptPrefix);
}

export function localSubscriptionFileName(url: string): string | null {
  if (!url.startsWith(localSubscriptionPrefix)) return null;
  return decodeURIComponent(url.slice((isLocalScriptSubscription(url) ? localScriptPrefix : localSubscriptionPrefix).length));
}

let pendingWrites = Promise.resolve();

function transaction(db: Awaited<ReturnType<typeof getDatabase>>, action: () => Promise<void>) {
  const next = pendingWrites.then(() => db.withTransactionAsync(action));
  pendingWrites = next.catch(() => undefined);
  return next;
}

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
  await database.runAsync('DELETE FROM subscription_archives WHERE subscription_id = ?', subscriptionId);
  await database.runAsync('DELETE FROM subscription_script_bundles WHERE subscription_id = ?', subscriptionId);
  const scriptBundle = config.packageScriptFiles ? await database.runAsync(
    'INSERT INTO subscription_script_bundles (subscription_id, files_json) VALUES (?, ?)',
    subscriptionId, JSON.stringify(config.packageScriptFiles),
  ) : undefined;
  const archiveIds = new Map<string, number>();
  for (const [path, bytes] of config.packageArchives ?? []) {
    const result = await database.runAsync('INSERT INTO subscription_archives (subscription_id, bytes) VALUES (?, ?)',
      subscriptionId, bytes);
    archiveIds.set(path, result.lastInsertRowId);
  }
  // 使用 UPSERT 更新已有站点，保留稳定的 movie_sources.id。
  // 观看记录以 source_id 关联；刷新时不应因为重建源记录而丢失关联。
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
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(subscription_id, site_key) DO UPDATE SET
        name = COALESCE(movie_sources.custom_name, excluded.name),
        api = excluded.api,
        site_type = excluded.site_type,
        api_kind = excluded.api_kind,
        searchable = excluded.searchable,
        quick_search = excluded.quick_search,
        filterable = excluded.filterable,
        ext_json = excluded.ext_json,
        raw_json = excluded.raw_json,
        sort_order = excluded.sort_order`,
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
      JSON.stringify({ ...site.raw, marcoPackageScript: site.packagedScript,
        marcoPackageExt: site.packagedExt,
        marcoPackageExtFiles: site.packagedExtFiles ? Object.fromEntries(
          Object.entries(site.packagedExtFiles).map(([url, path]) => [url, archiveIds.get(path)]),
        ) : undefined,
        marcoPackageScriptBundleId: site.packagedScript ? scriptBundle?.lastInsertRowId : undefined,
        marcoPackageArchiveId: archiveIds.get(site.packagedArchive ?? '') }),
      index,
    );
  }

  // 只删除本次配置中已不存在的站点；保留仍存在站点的数据库 ID。
  const placeholders = config.sites.map(() => '?').join(', ');
  await database.runAsync(
    `DELETE FROM movie_sources
     WHERE subscription_id = ?
       AND site_key NOT IN (${placeholders})`,
    subscriptionId,
    ...config.sites.map((site) => site.siteKey),
  );
}

async function getSubscriptionById(
  id: number,
): Promise<SubscriptionRecord | null> {
  const database = await getDatabase();

  return database.getFirstAsync<SubscriptionRecord>(
    `SELECT
      id, name, url, enabled, status, source_count, sort_order,
      created_at, updated_at, last_synced_at, last_error,
      yingxia_ports_json, config_origin_url, parse_services_json
    FROM subscriptions
    WHERE id = ?`,
    id,
  );
}

export async function addSubscription(
  input: AddSubscriptionInput,
  review?: SubscriptionImportReview,
): Promise<SubscriptionRecord> {
  const url = normalizeSubscriptionUrl(input.url);
  return insertSubscription(url, input.name, () => fetchAndParseTvBoxConfig(url), undefined, review);
}

export type SubscriptionImportReview = (
  config: ParsedTvBoxConfig, name: string, script?: ScriptOverride,
) => Promise<boolean>;

export class SubscriptionImportCancelled extends Error {}

export async function importDepotEntries(
  entries: DepotEntry[], onProgress?: (count: number) => void, review?: SubscriptionImportReview,
) {
  const existing = new Set((await listSubscriptions()).map(record => record.url));
  const report = {
    added: [] as SubscriptionRecord[],
    skipped: 0,
    cancelled: 0,
    failed: [] as { entry: DepotEntry; error: string }[],
    nested: [] as DepotEntry[],
  };
  const seen = new Set<string>();
  const nested = new Map<string, DepotEntry>();
  let processed = 0;
  // Process in the order chosen by the user, keeping each child transactional.
  for (const entry of entries) {
    if (existing.has(entry.url) || seen.has(entry.url)) {
      report.skipped++;
    } else {
      seen.add(entry.url);
      try {
        report.added.push(await addSubscription(entry, review));
      } catch (error) {
        if (error instanceof SubscriptionImportCancelled) {
          report.cancelled++;
        } else if (error instanceof SubscriptionDepot) {
          for (const next of error.entries) nested.set(next.url, next);
        } else {
          report.failed.push({ entry, error: error instanceof Error ? error.message : '导入失败' });
        }
      }
    }
    onProgress?.(++processed);
  }
  report.nested = [...nested.values()].filter(item => !seen.has(item.url) && !existing.has(item.url));
  return report;
}

export async function addLocalSubscription(
  file: { name: string; bytes: Uint8Array }, name?: string, review?: SubscriptionImportReview,
): Promise<SubscriptionRecord> {
  const fileName = file.name.trim();
  if (!fileName) throw new Error('找不到订阅文件名。');
  const url = localSubscriptionPrefix + encodeURIComponent(fileName.normalize('NFC'));
  return insertSubscription(url, name, async () => parseLocalTvBoxConfig(file.bytes), undefined, review);
}

type LocalScriptFile = NonNullable<ScriptOverride['localFile']>;

function localScriptOverride(file: LocalScriptFile, existing?: ScriptOverride): ScriptOverride {
  const runtime = /\.py$/i.test(file.name) ? 'python' : 'javascript';
  const matchingRuntime = existing?.runtime === runtime;
  const url = matchingRuntime && !existing.url.startsWith('https://local-spider.invalid/') ? existing.url : '';
  return {
    ...validateScriptExtension({ runtime, url, localFile: file, ext: matchingRuntime ? existing.ext : undefined }),
    enabled: existing?.enabled ?? true,
  };
}

export async function addLocalScriptSubscription(
  file: LocalScriptFile, name?: string, review?: SubscriptionImportReview,
): Promise<SubscriptionRecord> {
  const override = localScriptOverride(file);
  const displayName = file.name.replace(/\.(?:js|mjs|cjs|py)$/i, '');
  const url = localScriptPrefix + encodeURIComponent(file.name.normalize('NFC'));
  return insertSubscription(url, name, async () => ({
    name: displayName,
    configOriginUrl: null,
    yingxiaPorts: {},
    sites: [{
      siteKey: localScriptKey, name: displayName, api: localScriptKey, siteType: 3,
      apiKind: 'external-code', searchable: true, quickSearch: true, filterable: true, ext: null,
      raw: { key: localScriptKey, name: displayName },
    }],
  }), override, review);
}

export async function replaceLocalScriptSubscription(id: number, file: LocalScriptFile): Promise<void> {
  const database = await getDatabase();
  await transaction(database, async () => {
    const record = await getSubscriptionById(id);
    if (!record || !isLocalScriptSubscription(record.url)) throw new Error('没有找到要替换的本地脚本。');
    const [source] = await listMovieSources(id);
    if (!source || source.site_key !== localScriptKey) throw new Error('没有找到本地脚本对应的片源。');
    const override = localScriptOverride(file, readScriptOverride(source));
    await database.runAsync(
      'UPDATE movie_sources SET script_override_json = ?, script_override_revision = script_override_revision + 1 WHERE id = ?',
      JSON.stringify(override), source.id,
    );
    const timestamp = now();
    await database.runAsync('UPDATE subscriptions SET updated_at = ?, last_synced_at = ? WHERE id = ?', timestamp, timestamp, id);
  });
}

async function insertSubscription(
  url: string,
  requestedName: string | undefined,
  readConfig: () => Promise<ParsedTvBoxConfig>,
  localScript?: ScriptOverride,
  review?: SubscriptionImportReview,
): Promise<SubscriptionRecord> {
  const urlKey = url;
  const fileName = localSubscriptionFileName(url);
  const duplicateMessage = fileName
    ? (localScript ? '同名本地脚本已导入。请在订阅管理中选择「替换脚本」。' : '同名本地配置已导入。请在订阅管理中选择「替换配置文件」。')
    : '这个订阅地址已经添加过了。';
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
    throw new Error(`${duplicateMessage}现有名称：${existing.name}。`);
  }

  const config = await readConfig();
  const name = requestedName?.trim() || config.name || fileName?.replace(/\.json$/i, '') || getDefaultName(url);
  if (review && !await review(config, name, localScript)) throw new SubscriptionImportCancelled('已取消导入。');
  const timestamp = now();
  let subscriptionId = 0;

  try {
    await transaction(database, async () => {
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
          `${duplicateMessage}现有名称：${duplicate.name}。`,
        );
      }

      const order = await database.getFirstAsync<{ next_order: number }>(
        'SELECT COALESCE(MAX(sort_order), -1) + 1 AS next_order FROM subscriptions',
      );

      const result = await database.runAsync(
        `INSERT INTO subscriptions (
          name, url, url_key, enabled, status, source_count,
          sort_order, created_at, updated_at, last_synced_at,
          yingxia_ports_json, config_origin_url, parse_services_json
        ) VALUES (?, ?, ?, 1, 'ready', ?, ?, ?, ?, ?, ?, ?, ?)`,
        name,
        url,
        urlKey,
        config.sites.length,
        order?.next_order ?? 0,
        timestamp,
        timestamp,
        timestamp,
        JSON.stringify(config.yingxiaPorts ?? {}),
        config.configOriginUrl ?? (fileName ? null : url),
        playbackSettingsJson(config),
      );

      subscriptionId = result.lastInsertRowId;
      await replaceMovieSources(database, subscriptionId, config);
      if (localScript) {
        await database.runAsync('UPDATE movie_sources SET script_override_json = ?, script_override_revision = 1 WHERE subscription_id = ? AND site_key = ?',
          JSON.stringify(localScript), subscriptionId, localScriptKey);
      }
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);

    if (
      message.includes('duplicate_subscription_url') ||
      message.includes('UNIQUE constraint failed: subscriptions.url')
    ) {
      throw new Error(duplicateMessage);
    }

    throw error;
  }

  const saved = await getSubscriptionById(subscriptionId);

  if (!saved) {
    throw new Error('订阅已写入，但读取记录失败。');
  }

  scheduleCspPluginPreparation(subscriptionId);
  return saved;
}

export async function listSubscriptions(): Promise<SubscriptionRecord[]> {
  const database = await getDatabase();

  return database.getAllAsync<SubscriptionRecord>(
    `SELECT
      id, name, url, enabled, status, source_count, sort_order,
      created_at, updated_at, last_synced_at, last_error,
      yingxia_ports_json, config_origin_url, parse_services_json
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
      `SELECT movie_sources.*,
              subscriptions.last_synced_at AS subscription_synced_at,
              subscriptions.yingxia_ports_json AS subscription_yingxia_ports_json,
              subscriptions.config_origin_url AS subscription_config_origin_url,
              subscriptions.parse_services_json AS subscription_parse_services_json
       FROM movie_sources
       INNER JOIN subscriptions ON subscriptions.id = movie_sources.subscription_id
       WHERE movie_sources.subscription_id = ?
       ORDER BY movie_sources.pinned DESC, movie_sources.sort_order ASC`,
      subscriptionId,
    );
  }

  return database.getAllAsync<MovieSourceRecord>(
    `SELECT movie_sources.*,
            subscriptions.last_synced_at AS subscription_synced_at,
            subscriptions.yingxia_ports_json AS subscription_yingxia_ports_json,
            subscriptions.config_origin_url AS subscription_config_origin_url,
            subscriptions.parse_services_json AS subscription_parse_services_json
     FROM movie_sources
     INNER JOIN subscriptions ON subscriptions.id = movie_sources.subscription_id
     ORDER BY movie_sources.pinned DESC, subscriptions.sort_order ASC, movie_sources.subscription_id ASC, movie_sources.sort_order ASC`,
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
  if (!Number.isSafeInteger(id) || id <= 0) throw new Error('无效订阅编号。');
  await revokeCspPlugin(0, id);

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

  await transaction(database, async () => {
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
  const isLocal = localSubscriptionFileName(existing.url) !== null;
  const url = isLocal ? existing.url : normalizeSubscriptionUrl(input.url);

  if (!name) {
    throw new Error('订阅名称不能为空。');
  }

  const urlKey = url;
  const oldUrlKey = existing.url_key || (isLocal ? existing.url : normalizeSubscriptionUrl(existing.url));
  const sourceChanged = urlKey !== oldUrlKey;

  if (!sourceChanged) {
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
      await transaction(database, async () => {
        await database.runAsync(
          `UPDATE subscriptions
           SET name = ?,
               url = ?,
               url_key = ?,
               status = 'ready',
               source_count = ?,
               updated_at = ?,
               last_synced_at = ?,
               last_error = NULL,
               yingxia_ports_json = ?,
               config_origin_url = ?,
               parse_services_json = ?
           WHERE id = ?`,
          name,
          url,
          urlKey,
          config.sites.length,
          timestamp,
          timestamp,
          JSON.stringify(config.yingxiaPorts ?? {}),
          config.configOriginUrl ?? url,
          playbackSettingsJson(config),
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

  if (sourceChanged) {
    // A name-only edit keeps the existing trust records. URL changes above
    // replace the source rows and therefore need a fresh preparation pass.
    scheduleCspPluginPreparation(input.id);
  }
  return saved;
}

export async function replaceLocalSubscription(id: number, bytes: Uint8Array): Promise<SubscriptionRecord> {
  const config = parseLocalTvBoxConfig(bytes);
  const database = await getDatabase();
  await transaction(database, async () => {
    const current = await getSubscriptionById(id);
    if (!current || localSubscriptionFileName(current.url) === null || isLocalScriptSubscription(current.url)) {
      throw new Error('找不到要替换的本地 JSON 订阅。');
    }
    await replaceMovieSources(database, id, config);
    const timestamp = now();
    await database.runAsync(
      `UPDATE subscriptions SET status = 'ready', source_count = ?, updated_at = ?, last_synced_at = ?,
       last_error = NULL, yingxia_ports_json = ?, config_origin_url = ?, parse_services_json = ? WHERE id = ?`,
      config.sites.length, timestamp, timestamp, JSON.stringify(config.yingxiaPorts), config.configOriginUrl,
      playbackSettingsJson(config), id,
    );
  });
  const saved = await getSubscriptionById(id);
  if (!saved) throw new Error('订阅替换后无法读取。');

  scheduleCspPluginPreparation(id);
  return saved;
}

const refreshing = new Map<number, Promise<SubscriptionRecord>>();

export function refreshSubscription(id: number): Promise<SubscriptionRecord> {
  const running = refreshing.get(id);
  if (running) return running;
  const task = performRefresh(id).finally(() => refreshing.delete(id));
  refreshing.set(id, task);
  return task;
}

async function performRefresh(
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

  if (localSubscriptionFileName(existing.url) !== null) throw new Error('请重新选择配置文件以更新本地订阅。');

  try {
    const config = await fetchAndParseTvBoxConfig(existing.url);
    const timestamp = now();
    await transaction(database, async () => {
      const current = await getSubscriptionById(id);
      if (!current || current.url !== existing.url) throw new Error('订阅已变更，忽略旧地址的结果。');
      const name = current.name || config.name || existing.url;
      await replaceMovieSources(database, id, config);

      await database.runAsync(
        `UPDATE subscriptions
         SET name = ?,
             status = 'ready',
             source_count = ?,
             updated_at = ?,
             last_synced_at = ?,
             last_error = NULL,
             yingxia_ports_json = ?,
             config_origin_url = ?,
             parse_services_json = ?
         WHERE id = ?`,
        name,
        config.sites.length,
        timestamp,
        timestamp,
        JSON.stringify(config.yingxiaPorts ?? {}),
        config.configOriginUrl ?? existing.url,
        playbackSettingsJson(config),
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
       WHERE id = ? AND url = ?`,
      now(),
      message,
      id,
      existing.url,
    );

    throw error;
  }

  const saved = await getSubscriptionById(id);

  if (!saved) {
    throw new Error('订阅刷新完成，但读取记录失败。');
  }

  scheduleCspPluginPreparation(id);
  return saved;
}

export interface RefreshAllSubscriptionsResult {
  succeeded: SubscriptionRecord[];
  failed: { id: number; name: string; error: string }[];
  localSkipped: number;
}

export async function saveSubscriptionRefreshMode(mode: SubscriptionRefreshMode): Promise<void> {
  const database = await getDatabase();
  await transaction(database, async () => {
    await database.runAsync(`INSERT INTO subscription_preferences (id, refresh_mode) VALUES (1, ?)
      ON CONFLICT(id) DO UPDATE SET refresh_mode = excluded.refresh_mode`, mode);
  });
}

/** 顺序刷新全部订阅，避免同时向大量第三方配置站发起请求。 */
export async function refreshAllSubscriptions(
  include: (subscription: SubscriptionRecord) => boolean = () => true,
): Promise<RefreshAllSubscriptionsResult> {
  const subscriptions = await listSubscriptions();
  const result: RefreshAllSubscriptionsResult = { succeeded: [], failed: [], localSkipped: 0 };

  for (const subscription of subscriptions) {
    if (!include(subscription)) continue;
    if (localSubscriptionFileName(subscription.url) !== null) {
      result.localSkipped += 1;
      continue;
    }
    try {
      result.succeeded.push(await refreshSubscription(subscription.id));
    } catch (error) {
      result.failed.push({
        id: subscription.id,
        name: subscription.name,
        error: error instanceof Error ? error.message : '订阅刷新失败。',
      });
    }
  }

  return result;
}


export async function setMovieSourceScriptOverride(id: number, override: ScriptOverride | null): Promise<void> {
  const value = override ? JSON.stringify({ ...validateScriptExtension(override), enabled: override.enabled }) : null;
  const database = await getDatabase();
  const result = await database.runAsync(
    `UPDATE movie_sources SET script_override_json = ?, script_override_revision = script_override_revision + 1
     WHERE id = ?`, value, id,
  );
  if (!result.changes) throw new Error('没有找到对应的影视源。');
}

export async function setMovieSourceEnabled(id: number, enabled: boolean): Promise<void> {
  const db = await getDatabase();
  const result = await db.runAsync('UPDATE movie_sources SET enabled = ? WHERE id = ?', enabled ? 1 : 0, id);
  if (!result.changes) throw new Error('没有找到对应的影视源。');
}

export async function setMovieSourceOrganization(id: number, group: string, pinned: boolean, search: boolean) {
  const custom_group = group.trim().slice(0, 60) || null;
  const values = { custom_group, pinned: pinned ? 1 : 0, search_enabled: search ? 1 : 0 };
  const db = await getDatabase();
  const result = await db.runAsync('UPDATE movie_sources SET custom_group = ?, pinned = ?, search_enabled = ? WHERE id = ?',
    values.custom_group, values.pinned, values.search_enabled, id);
  if (!result.changes) throw new Error('没有找到对应的影视源。');
  return values;
}

export async function setMovieSourceName(id: number, value: string): Promise<void> {
  const db = await getDatabase();
  const site = await db.getFirstAsync<MovieSourceRecord>('SELECT * FROM movie_sources WHERE id = ?', id);
  if (!site) throw new Error('没有找到对应的影视源。');
  const custom = value.trim() || null;
  const original = JSON.parse(site.raw_json);
  const fallback = typeof original.name === 'string' ? original.name.trim() : '';
  await db.runAsync('UPDATE movie_sources SET name = ?, custom_name = ? WHERE id = ?',
    custom || fallback || site.site_key, custom, id);
}
