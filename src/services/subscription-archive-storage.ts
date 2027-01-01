import { getDatabase } from './database';

let nextPreview = 0;

export async function readSubscriptionArchive(subscriptionId: number, archiveId: number) {
  const database = await getDatabase();
  const archive = await database.getFirstAsync<{ bytes: Uint8Array }>(
    'SELECT bytes FROM subscription_archives WHERE id = ? AND subscription_id = ?', archiveId, subscriptionId,
  );
  if (!archive) throw new Error('本地订阅附件已被替换或移除。');
  return archive.bytes;
}

export async function withSubscriptionArchive<T>(
  subscriptionId: number, archiveId: number, inspect: (uri: string) => Promise<T>,
): Promise<T> {
  const bytes = await readSubscriptionArchive(subscriptionId, archiveId);
  if (!bytes.length) throw new Error('本地订阅插件内容为空。');
  const { File, Paths } = await import('expo-file-system');
  const file = new File(Paths.cache, 'marco-subscription-' + archiveId + '-' + Date.now() + '-' + nextPreview++ + '.jar');
  file.create({ overwrite: true });
  try {
    file.write(bytes);
    return await inspect(file.uri);
  } finally {
    if (file.exists) file.delete();
  }
}
