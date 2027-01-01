import { decodeCjysPlayerUrl } from './cjys-parser';
import { parse, type HTMLElement } from 'node-html-parser';
import type { MovieSourceRecord } from '../../types/subscription';
import { resolveSourceHttpUrl } from '../source-http-url';
import { parseConfigJson } from '../config-json';
import { readZipExt } from './zip-ext';
import { attachOperationAbort, checkSourceOperation, operationTimeout, sourceOperation } from '../source-operation';
import { readBoundedSourceText } from '../source-response';

export type Rule = Record<string, unknown>;
export const record = (v: unknown): Rule => v && typeof v === 'object' && !Array.isArray(v) ? v as Rule : {};
export const str = (v: unknown) => typeof v === 'string' || typeof v === 'number' ? String(v).trim() : '';
const maxSize = 8 * 1024 * 1024;

export function address(value: string, base?: string): string {
  const url = resolveSourceHttpUrl(value, base);
  if (!/^https?:$/.test(url.protocol) || url.username || url.password) throw new Error('网页规则 仅支持 HTTP/HTTPS 地址。');
  return url.toString();
}
export function safeAddress(value: string, base: string): string | null {
  if (!value || /^(?:javascript|data|magnet|file):/i.test(value) || value.startsWith('#')) return null;
  try { return address(value.replace(/&amp;/gi,'&'),base); } catch { return null; }
}
export function parsedExt(source: MovieSourceRecord): unknown {
  try { return JSON.parse(source.ext_json || 'null'); } catch { return null; }
}
export function headers(source: MovieSourceRecord, rule: Rule = {}, referer?: string): Record<string,string> {
  const result: Record<string,string> = { Accept: 'text/html,application/json,*/*', 'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1' };
  let raw: Rule = {};
  try { raw = record(JSON.parse(source.raw_json)); } catch { /* no headers */ }
  for (const obj of [raw.header,raw.headers,rule.header,rule.headers,rule['请求头']]) {
    for (const [key,value] of Object.entries(record(obj))) if (str(value)) result[key]=str(value);
  }
  const rawHeader = str(rule['请求头']);
  if (rawHeader.includes('$')) for (const entry of rawHeader.split('#')) {
    const at = entry.indexOf('$');
    if (at > 0) result[entry.slice(0,at).trim()] = entry.slice(at+1).trim();
  }
  const ua = str(rule['UA'] || rule.ua || rule.userAgent || rule['User-Agent']) || (rawHeader.includes('$') ? '' : rawHeader);
  if (ua && !ua.startsWith('{') && !ua.includes('&&') && !ua.includes('$')) {
    result['User-Agent'] = ua === 'MOBILE_UA' ? result['User-Agent'] : ua === 'PC_UA' ? 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/120 Safari/537.36' : ua;
  }
  for (const [key, value] of Object.entries(result)) {
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(key) || /^(?:host|content-length|connection|transfer-encoding|proxy-authorization)$/i.test(key)
      || /[\r\n]/.test(value) || value.length > 8192) delete result[key];
  }
  if (referer) result.Referer = referer;
  return result;
}
export async function fetchText(url: string, requestHeaders: Record<string,string>, form?: string, source?: MovieSourceRecord) {
  const controller = new AbortController();
  const timer = setTimeout(()=>controller.abort(), source ? operationTimeout(source,15000) : 15000);
  const detach = attachOperationAbort(source && sourceOperation(source)?.signal, () => controller.abort());
  try {
    const response = await fetch(url, {
      signal: controller.signal, credentials: 'omit',
      ...(Object.keys(requestHeaders).some(name => /^(authorization|cookie|proxy-authorization|x-api-key|x-auth-token)$/i.test(name)) ? { redirect:'error' as const } : {}),
      ...(form === undefined ? { headers: requestHeaders } : {
        method:'POST', body:form, headers:{'Content-Type':'application/x-www-form-urlencoded; charset=UTF-8', ...requestHeaders},
      }),
    });
    if (!response.ok) throw new Error(`网页规则 HTTP ${response.status}`);
    const body = await readBoundedSourceText(response,maxSize,'网页规则 响应超过限制。');
    if (source) checkSourceOperation(source);
    return {body,url:response.url || url};
  } finally {clearTimeout(timer);detach();}
}
export function parseRule(value: string): Rule {
  const parsed = record(parseConfigJson(value.replace(/^\uFEFF/,'')));
  if (!Object.keys(parsed).length) throw new Error('网页规则 ext 不是有效的 JSON 规则。');
  return parsed;
}

export async function loadRule(source: MovieSourceRecord) {
  const ext = parsedExt(source);
  const origin = source.subscription_config_origin_url || undefined;
  if (typeof ext !== 'string') return { rule: record(ext), origin };
  const text = ext.trim();
  const attached = readZipExt(source, text);
  if (attached !== undefined) return { rule: parseRule(attached), origin };
  if (text.startsWith('{')) return { rule: parseRule(text), origin };
  const reply = await fetchText(address(text, origin), headers(source), undefined, source);
  return { rule: parseRule(reply.body), origin: reply.url };
}

export const direct = (url: string) => /\.(?:m3u8|mp4|m4v|mov|webm|mkv|flv|mpd|ts)(?:$|[?#])/i.test(url);

export function mediaHeaders(source: MovieSourceRecord, rule: Rule, base: string, target: string, referer: string) {
  const result = headers(source, rule, referer);
  if (new URL(base).origin !== new URL(target).origin) {
    for (const key of Object.keys(result)) {
      if (!/^(?:accept|accept-language|user-agent|referer|origin|range)$/i.test(key)) delete result[key];
    }
  }
  return result;
}

/** Read public media declarations without evaluating any page script. */
function playerDeclaration(script: string) {
  const start = /(?:^|;)\s*(?:(?:var|let|const)\s+)?player_\w+\s*=\s*(?=\{)/.exec(script);
  if (!start) return null;
  const offset = start.index + start[0].length;
  // Braces inside JSON strings are data. Stop at the end of the assigned object.
  let depth = 0;
  let quoted = false;
  for (let i = offset; i < script.length; i++) {
    const char = script[i];
    if (quoted && char === '\\') i++;
    else if (char === '"') quoted = !quoted;
    else if (!quoted && char === '{') depth++;
    else if (!quoted && char === '}' && --depth === 0) {
      if (!/^\s*(?:;|$)/.test(script.slice(i + 1))) return null;
      return script.slice(offset, i + 1);
    }
  }
  return null;
}

export function pageMedia(body: string | HTMLElement, base: string) {
  const doc = typeof body === 'string' ? parse(body) : body;
  const candidates = doc.querySelectorAll('video[src], video source[src], audio[src]').map(el => el.getAttribute('src') || '');
  for (const script of doc.querySelectorAll('script')) {
    const declaration = playerDeclaration(script.rawText);
    if (!declaration) continue;
    try {
      const player = record(JSON.parse(declaration));
      const input = str(player.url);
      if (!input || input.length > 32768 || Number(player.parse ?? 0) !== 0 || Number(player.jx ?? 0) !== 0) continue;
      let url = decodeCjysPlayerUrl(input, Number(player.encrypt ?? 0));
      if (/^https?%3a/i.test(url) || /^%2f/i.test(url)) url = decodeURIComponent(url);
      if (/^(?:https?:\/\/|\/|\.\.?\/)/i.test(url)) candidates.unshift(url);
    } catch { /* Other tags may contain ordinary media. */ }
  }
  for (const candidate of candidates) {
    const value = safeAddress(candidate, base);
    if (value && direct(value)) return value;
  }
  return null;
}

export function searchTemplate(template: string, expand: (value: string) => string, base: string) {
  const split = template.split(/;(?:post|body);?/i);
  const main = expand(split[0].split(/;get(?:;|$)/i)[0]);
  const url = address(main, base);
  if (split.length <= 1) return { url, form: undefined };
  const body = split[1].replace(/^(?:utf-?8;|body=)/i, '');
  if (body && !/^utf-?8$/i.test(body)) return {url, form:expand(body)};
  const pos = url.indexOf('?');
  return pos < 0 ? {url, form:''} : {url:url.slice(0,pos), form:url.slice(pos+1)};
}
