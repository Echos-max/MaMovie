import type { MovieSourceRecord } from '../../types/subscription';
import { getDatabase } from '../database';
import { readSubscriptionArchive } from '../subscription-archive-storage';
import { readZipExtAssets, resolveZipExtConfig, zipExtSegments } from './zip-ext';

const pending = new Map<string, Promise<Record<string, string>>>();

export function prepareJvmZipExt(source: MovieSourceRecord, ids: Record<string, number>) {
  const revision = Math.min(...Object.values(ids));
  const scope = [source.subscription_id, source.id, revision].join('-');
  const active = pending.get(scope);
  if (active) return active;
  const job = stage(source, ids, scope, revision).finally(() => pending.delete(scope));
  pending.set(scope, job);
  return job;
}

async function stage(source: MovieSourceRecord, ids: Record<string, number>, scope: string, revision: number) {
  const database = await getDatabase();
  const active = await database.getFirstAsync<{ id: number }>(
    'SELECT id FROM subscription_archives WHERE id = ? AND subscription_id = ?', revision, source.subscription_id,
  );
  if (!active) throw new Error('本地订阅附件已被替换或移除。');
  const { Directory, File, Paths } = await import('expo-file-system');
  const directory = new Directory(Paths.cache, 'MarcoZipExt', scope);
  const complete = new File(directory, '.ready');
  const entries = Object.entries(ids).map(([url, id]) => {
    const segments = zipExtSegments(url);
    const name = segments.pop()!;
    const parent = new Directory(directory, 'files', ...segments);
    return { url, id, parent, file: new File(parent, name) };
  });
  const files = Object.fromEntries(entries.map(({ url, file }) => [url, file.uri]));
  if (complete.exists && entries.every(({ file }) => file.exists)) return files;
  if (complete.exists) complete.delete();
  const text = readZipExtAssets(source);
  for (const { url, id, parent, file } of entries) {
    const bytes = await readSubscriptionArchive(source.subscription_id, id);
    const original = Object.hasOwn(text, url) ? text[url] : undefined;
    const prepared = original === undefined ? undefined : resolveZipExtConfig(original, files);
    parent.create({ intermediates: true, idempotent: true });
    file.create({ overwrite: true });
    file.write(prepared !== undefined && prepared !== original ? prepared : bytes);
  }
  complete.create();
  return files;
}
