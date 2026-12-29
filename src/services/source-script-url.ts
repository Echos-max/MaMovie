import type { MovieSourceRecord } from '../types/subscription';
import { listSubscriptions, localSubscriptionFileName } from './subscriptions';
import { resolveSourceHttpUrl } from './source-http-url';

/**
 * Resolve a Spider path against the subscription document URL.
 * TVBox configurations commonly use relative paths such as ./py/site.py.
 */
export async function resolveSourceScriptUrl(
  source: MovieSourceRecord,
): Promise<URL> {
  try {
    const absolute = resolveSourceHttpUrl(source.api);
    if (absolute.protocol === 'http:' || absolute.protocol === 'https:') {
      return absolute;
    }
  } catch {
    // Resolve below against the parent subscription URL.
  }

  if (source.subscription_config_origin_url) {
    const resolved = resolveSourceHttpUrl(source.api, source.subscription_config_origin_url);
    if (/^https?:$/.test(resolved.protocol)) return resolved;
    throw new Error('Spider 脚本只允许使用 HTTP/HTTPS 地址。');
  }

  const subscriptions = await listSubscriptions();
  const subscription = subscriptions.find(
    (item) => item.id === source.subscription_id,
  );

  if (!subscription?.url) {
    throw new Error(
      `无法解析片源「${source.name}」的相对脚本路径：找不到所属订阅地址。`,
    );
  }

  if (localSubscriptionFileName(subscription.url)) {
    throw new Error(`本地片源「${source.name}」的相对脚本地址需要在 JSON 中声明 configOriginUrl。`);
  }

  let resolved: URL;
  try {
    resolved = resolveSourceHttpUrl(source.api, subscription.url);
  } catch {
    throw new Error(`片源「${source.name}」的脚本路径无效：${source.api}`);
  }

  if (resolved.protocol !== 'http:' && resolved.protocol !== 'https:') {
    throw new Error('Spider 脚本只允许使用 HTTP/HTTPS 地址。');
  }

  return resolved;
}

export function isRemoteScriptPath(value: string): boolean {
  return /\.(?:js|mjs|cjs|py)(?:$|[?#])/i.test(value.trim());
}
