import type { MovieSourceRecord } from '../../types/subscription';
import { resolveSourceHttpUrl } from '../source-http-url';

export function archiveDeclaration(value: unknown) {
  if (typeof value !== 'string') return null;
  const [address, integrity, ...extra] = value.trim().split(/\s*;md5;\s*/i);
  if (!address || extra.length || (integrity !== undefined && !/^[a-f\d]{32}$/i.test(integrity))) return null;
  return { address, expectedMd5: integrity?.toLowerCase() ?? null };
}

export function resolveCspArchive(source: MovieSourceRecord) {
  const match = /^csp_([A-Za-z_$][\w$]*)$/i.exec(source.api.trim());
  if (!match || source.api_kind !== 'csp-plugin') return null;

  try {
    const site = JSON.parse(source.raw_json) as { jar?: unknown } | null;
    const declaration = archiveDeclaration(site?.jar);
    if (!declaration) return null;

    const url = resolveSourceHttpUrl(declaration.address, source.subscription_config_origin_url);
    if (url.username || url.password) return null;
    return {
      className: `com.github.catvod.spider.${match[1]}`,
      archiveUrl: url.href.split('#', 1)[0],
      expectedMd5: declaration.expectedMd5,
    };
  } catch {
    return null;
  }
}
