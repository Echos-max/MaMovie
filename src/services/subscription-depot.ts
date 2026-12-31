import { resolveSourceHttpUrl } from './source-http-url';
import { splitPlaylistAddress } from './playlist-headers';
import { normalizeSubscriptionUrl } from './subscription-url';

export interface DepotEntry {
  name: string;
  url: string;
}

type Json = Record<string, unknown>;

function object(input: unknown): Json {
  return input && typeof input === 'object' && !Array.isArray(input) ? input as Json : {};
}

function text(value: unknown) {
  return typeof value === 'string' ? value.trim() : '';
}

/** A depot is a list of independent subscriptions. Keep the final URL of each
 * child as its own base for scripts, relative VOD APIs and plugin archives. */
export class SubscriptionDepot extends Error {
  constructor(readonly entries: DepotEntry[], readonly origin: string | null) {
    super('这是多仓配置，请从添加订阅页面选择要导入的线路。');
  }
}

export function readDepot(input: unknown, origin: string | null) {
  const wrapper = object(input);
  const roots = [wrapper, object(wrapper.data), object(wrapper.config), object(wrapper.video)];
  if (roots.some(root => Array.isArray(root.sites) && root.sites.length || Array.isArray(root.lives) && root.lives.length)) return;
  const lists = Array.isArray(input) ? [input] : roots.flatMap(root =>
    [root.urls, root.storeHouse, root.storehouse, root.depots].filter(Array.isArray),
  );
  if (!lists.length) return;

  const entries = new Map<string, DepotEntry>();
  for (const row of lists.flat()) {
    const record = object(row);
    const address = text(row) || text(record.url) || text(record.sourceUrl) || text(record.link);
    if (!address) continue;
    const reference = splitPlaylistAddress(address);
    let url: URL;
    try { url = resolveSourceHttpUrl(reference.address, origin); } catch { continue; }
    if (url.username || url.password) continue;
    url.hash = '';
    const suffix = Object.entries(reference.headers).map(([name, value]) => name + '=' + encodeURIComponent(value)).join('&');
    const importUrl = normalizeSubscriptionUrl(url.href + (suffix ? '|' + suffix : ''));
    if (entries.has(importUrl) || url.href === origin) continue;
    const name = text(record.name) || text(record.sourceName) || text(record.title) || url.hostname;
    entries.set(importUrl, { url: importUrl, name });
  }
  if (entries.size) return new SubscriptionDepot([...entries.values()], origin);
  throw new Error('多仓中没有可导入的订阅地址。本地文件中的相对地址需要 configOriginUrl。');
}
