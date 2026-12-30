import { resolveSourceHttpUrl } from '../source-http-url';
import type { PlaybackVariant } from '../../types/source-adapter';

type Dict = Record<string, unknown>;
const record = (value: unknown): Dict =>
  value && typeof value === 'object' && !Array.isArray(value) ? value as Dict : {};
const text = (value: unknown) => typeof value === 'string' ? value.trim() : '';
const active = (value: unknown) => value === true || value === 1 || value === '1' || value === 'true';

export function playbackHeaders(value: unknown): Record<string, string> {
  const output: Record<string,string> = {};
  function put(k: string, v: unknown) {
    const key = k.trim();
    if (typeof v !== 'string' && typeof v !== 'number') return;
    const entry = String(v).trim();
    if (!/^[A-Za-z0-9_-]{1,96}$/.test(key) || !entry || /[\r\n\0]/.test(entry) ||
        /^(host|connection|content-length|transfer-encoding|__proto__|constructor|prototype)$/i.test(key)) return;
    output[key] = entry;
  }
  if (typeof value === 'string') {
    if (value.trim().startsWith('{')) {
      try { value = JSON.parse(value); } catch { return output; }
    } else {
      for (const part of value.split('#')) {
        const separator = part.indexOf('$');
        if (separator > 0) put(part.slice(0, separator), part.slice(separator + 1));
      }
      return output;
    }
  }
  for (const [k, v] of Object.entries(record(value))) put(k,v);
  return output;
}

function looksLikeUrl(input: string) {
  return /^(?:https?:\/\/|\/|\.\.?\/)|\.(?:m3u8?|mp4|mkv|mov|ts|webm|avi|flv|m4v)(?:$|[?#])/i.test(input);
}

/** Accept CatVod's {values:[{n,v}],position}, flat [quality,url] pairs, and T4 envelopes. */
export function playbackPayload(value: unknown, base?: URL | string | null) {
  if (typeof value === 'string' && /^[\[{]/.test(value.trim())) {
    try { value = JSON.parse(value); } catch { /* Let URL validation report the failure. */ }
  }
  const root = record(value);
  const nested = root.data ?? root.result;
  const data = { ...record(nested), ...root };
  const headers = playbackHeaders(data.header ?? data.headers);
  const agent = text(data['user-agent'] ?? data['User-Agent'] ?? data.ua);
  if (agent) Object.assign(headers, playbackHeaders({ 'User-Agent': agent }));
  const playerPrefix = text(data.playUrl ?? data.play_url);
  const parser = /^(?:json|parse):/i.test(playerPrefix) ? playerPrefix : '';
  const requiresWebParse = Boolean(parser) || active(data.parse) || active(data.jx);
  const page = parser || (requiresWebParse && text(data.url) && playerPrefix)
    ? (parser ? '' : playerPrefix) + text(data.url)
    : text(data.url ?? data.v ?? data.value ?? data.playUrl ?? data.play_url ?? value);
  const variants: PlaybackVariant[] = [];
  const seen = new Set<string>();
  function visit(node: unknown, label = '', depth = 0, inherited = headers) {
    if (depth > 6 || variants.length >= 32) return;
    if (typeof node === 'string') {
      const input = node.trim();
      if (!input || /^[\[{]/.test(input)) return;
      try {
        const url = resolveSourceHttpUrl(input, base);
        if (url.username || url.password || seen.has(url.href)) return;
        seen.add(url.href);
        variants.push({ url: url.href, label: label || '线路 ' + (variants.length + 1), headers: inherited });
      } catch { /* Skip malformed alternatives and try the next quality. */ }
      return;
    }
    if (Array.isArray(node)) {
      for (let i = 0; i < Math.min(node.length,128); i++) {
        const first = text(node[i]);
        if (first && !looksLikeUrl(first) && (looksLikeUrl(text(node[i+1])) ||
            (node.length % 2 === 0 && i % 2 === 0 && text(node[i+1]) && !first.includes('/')))) {
          visit(node[++i], first, depth + 1, inherited);
        } else if (typeof node[i] !== 'string' || looksLikeUrl(first) || node.length === 1) {
          visit(node[i], label, depth + 1, inherited);
        }
      }
      return;
    }
    if (!node || typeof node !== 'object') return;
    const entry = record(node);
    if (active(entry.parse) || active(entry.jx)) return;
    const name = text(entry.n ?? entry.label ?? entry.name ?? entry.quality ?? entry.title) || label;
    const nextHeaders = { ...inherited, ...playbackHeaders(entry.header ?? entry.headers) };
    const values = entry.values ?? entry.urls;
    if (Array.isArray(values)) {
      const position = Number(entry.position);
      if (Number.isInteger(position) && position > 0 && position < values.length && typeof values[position] === 'object') {
        visit(values[position], name, depth + 1, nextHeaders);
      } else if (position > 0 && position < values.length && looksLikeUrl(text(values[position]))) {
        visit(values[position], name, depth + 1, nextHeaders);
      }
      visit(values, name, depth + 1, nextHeaders);
    }
    visit(entry.url ?? entry.v ?? entry.value ?? entry.playUrl ?? entry.play_url, name, depth + 1, nextHeaders);
  }
  if (typeof value === 'string' || Array.isArray(value)) visit(value);
  else if (data.url || data.v || data.value || data.playUrl || data.play_url || data.urls || data.values) visit(data);
  else visit(nested);
  return { url: variants[0]?.url ?? null, headers: variants[0]?.headers ?? headers,
    requiresWebParse, variants, page, parser, detect: active(data.detect) };
}

export function mediaResult(payload: ReturnType<typeof playbackPayload>,
  defaults: Record<string,string> | ((url: string) => Record<string,string>) = {}) {
  if (payload.requiresWebParse) throw new Error('此播放线路需要额外解析服务，请选择可直接播放的线路。');
  if (!payload.url) throw new Error('片源未返回有效的 HTTP/HTTPS 播放地址。');
  const merge = (url: string, custom?: Record<string,string>) => {
    const site = typeof defaults === 'function' ? defaults(url) : defaults;
    const next = playbackHeaders({ ...site, ...custom });
    return Object.keys(next).length ? next : undefined;
  };
  return {
    url: payload.url, headers: merge(payload.url, payload.headers),
    ...(payload.variants.length > 1 ? { variants: payload.variants.map(v => ({ ...v, headers: merge(v.url, v.headers) })) } : {}),
  };
}
