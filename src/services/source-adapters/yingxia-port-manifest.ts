import type { MovieSourceRecord } from '../../types/subscription';
import { resolveSourceHttpUrl } from '../source-http-url';

type JsonRecord = Record<string, unknown>;

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseExt(source: MovieSourceRecord): unknown {
  if (!source.ext_json) return null;
  try {
    return JSON.parse(source.ext_json) as unknown;
  } catch {
    return null;
  }
}

function extIsScript(source: MovieSourceRecord): boolean {
  const ext = parseExt(source);
  if (typeof ext !== 'string') return false;
  const path = ext.trim().toLowerCase().split(/[?#]/, 1)[0];
  return /\.(?:js|mjs|cjs|py)$/.test(path);
}

/**
 * Resolve the subscription-provided Yingxia port using the exact upstream
 * contract: top-level map key is the CSP class without `csp_`; values are
 * HTTP(S) URLs resolved against the final subscription response URL.
 */
export function resolveYingxiaPortScriptUrl(
  source: MovieSourceRecord,
): string | null {
  if (source.site_type !== 3 || !/^csp_/.test(source.api.trim()) || extIsScript(source)) {
    return null;
  }

  let ports: unknown;
  try {
    ports = JSON.parse(source.subscription_yingxia_ports_json ?? 'null') as unknown;
  } catch {
    return null;
  }
  if (!isRecord(ports)) return null;

  const className = source.api.trim().slice(4);
  const script = ports[className];
  if (typeof script !== 'string' || !script || script !== script.trim()) return null;

  try {
    const origin = source.subscription_config_origin_url;
    const resolved = resolveSourceHttpUrl(script, origin);
    if (!/^https?:$/.test(resolved.protocol) || resolved.username || resolved.password) return null;
    return resolved.toString();
  } catch {
    return null;
  }
}

export function hasYingxiaPortDeclaration(source: MovieSourceRecord): boolean {
  return resolveYingxiaPortScriptUrl(source) !== null;
}
