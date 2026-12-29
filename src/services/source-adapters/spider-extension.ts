import type { MovieSourceRecord } from '../../types/subscription';
import { resolveSourceHttpUrl } from '../source-http-url';

export function serializeSpiderExtension(source: MovieSourceRecord): string {
  let value: unknown;
  try { value = JSON.parse(source.ext_json ?? 'null'); }
  catch { return source.ext_json ?? ''; }

  if (value == null) return source.ext_json ?? '';
  if (typeof value !== 'string') return JSON.stringify(value);

  const reference = value.trim();
  if (!source.subscription_config_origin_url || !/^(?:\.\.?\/|\/)/.test(reference)) return value;
  try { return resolveSourceHttpUrl(reference, source.subscription_config_origin_url).href; }
  catch { return value; }
}
