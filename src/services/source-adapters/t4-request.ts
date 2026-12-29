import type { MovieSourceRecord } from '../../types/subscription';
import { resolveSourceHttpUrl } from '../source-http-url';
import { scriptByteLength } from './script-download';
import { SourceCache } from './source-cache';
import { playbackHeaders } from './playback-payload';

type HeaderMap = Record<string, string>;
const maxExtension = 1024 * 1024;
const extensions = new SourceCache<{ until: number; text: Promise<string> }>(24);
const redirects = new Set([301, 302, 303, 307, 308]);

export function forwardedSiteHeaders(headers: HeaderMap, original: URL, target: URL) {
  if (original.origin === target.origin) return headers;
  return Object.fromEntries(Object.entries(headers).filter(([key]) =>
    /^(user-agent|accept|accept-language|referer)$/i.test(key)));
}

/** Follow redirects explicitly. A POST can contain a full site extension. */
async function send(start: URL, headers: HeaderMap, signal: AbortSignal, form?: string) {
  let url = start;
  const clean = playbackHeaders(headers);
  for (let hop = 0; hop <= 5; hop++) {
    const outgoing = { ...clean };
    if (url.username || url.password) throw new Error('T4 地址不能含账户信息。');
    for (const key of Object.keys(outgoing)) if (key.toLowerCase() === 'content-type') delete outgoing[key];
    if (form !== undefined) outgoing['Content-Type'] = 'application/x-www-form-urlencoded; charset=UTF-8';
    const response = await fetch(url.href, {
      method: form === undefined ? 'GET' : 'POST', headers: outgoing, body: form,
      signal, redirect: 'manual', credentials: 'omit',
    });
    if (!redirects.has(response.status)) return response;
    const location = response.headers.get('location');
    if (!location) throw new Error('T4 重定向缺少目标地址。');
    const next = resolveSourceHttpUrl(location, url);
    if (next.origin !== start.origin) throw new Error('T4 重定向跨越站点，已停止发送。');
    if (response.status !== 307 && response.status !== 308) form = undefined;
    url = next;
  }
  throw new Error('T4 重定向次数过多。');
}

function checkedExtension(text: string) {
  if (scriptByteLength(text) > maxExtension) throw new Error('T4 扩展超过 1 MB。');
  return text.trim();
}

async function loadExtension(url: URL, headers: HeaderMap) {
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), 12000);
  try {
    const response = await send(url, headers, timeout.signal);
    if (!response.ok) throw new Error('T4 扩展请求失败 HTTP ' + response.status);
    if (Number(response.headers.get('content-length')) > maxExtension) throw new Error('T4 扩展超过 1 MB。');
    const text = checkedExtension(await response.text());
    if (!text || /^<(?:!doctype\s+html|html)\b/i.test(text)) throw new Error('T4 远程扩展返回了空内容或网页。');
    return text;
  } finally {
    clearTimeout(timer);
  }
}

function siteExtension(source: MovieSourceRecord, endpoint: URL, input: string, headers: HeaderMap) {
  const value = checkedExtension(input);
  if (!/^(?:https?:\/\/|\.{1,2}\/)/i.test(value) || /\s/.test(value)) return value;
  const cached = extensions.get(source);
  if (cached && cached.until > Date.now()) return cached.text;
  const url = resolveSourceHttpUrl(value, source.subscription_config_origin_url || endpoint);
  if (url.origin !== endpoint.origin &&
    (/^(localhost|.*\.local|127\.|0\.|10\.|169\.254\.|192\.168\.|172\.(?:1[6-9]|2\d|3[01])\.|\[)/i.test(url.hostname) ||
      (!url.hostname.includes('.') && !url.hostname.includes(':')))) {
    throw new Error('T4 扩展不能从其他本地服务读取数据。');
  }
  const text = loadExtension(url, forwardedSiteHeaders(headers, endpoint, url)).catch(error => {
    if (extensions.get(source)?.text === text) extensions.delete(source);
    throw error;
  });
  extensions.set(source, { text, until: Date.now() + 300000 });
  return text;
}

export async function requestT4(source: MovieSourceRecord, endpoint: URL, params: Record<string, string>,
  raw: string | null, headers: HeaderMap, signal: AbortSignal) {
  const ext = raw ? await siteExtension(source, endpoint, raw, headers) : '';
  const post = scriptByteLength(ext) > 1000;
  const form = new URLSearchParams();
  const url = new URL(endpoint.href);
  const fields = ext ? { ...params, extend: ext } : params;
  for (const [key, value] of Object.entries(fields)) {
    url.searchParams.delete(key);
    (post ? form : url.searchParams).set(key, value);
  }
  return send(url, headers, signal, post ? form.toString() : undefined);
}
