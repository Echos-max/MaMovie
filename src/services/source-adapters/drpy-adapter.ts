import { checkSourceOperation, operationTimeout, sourceOperation } from '../source-operation';
import { installZipJavaScript, zipModuleUrl, zipScriptFiles } from './zip-script-modules';
import { installZipExt, readZipExt } from './zip-ext';
import { remoteScriptDependencies } from './remote-script-dependencies';
import { resolveVodPayload } from './vod-playback-resolver';
import { readMovieAliases, readMovieFields } from '../movie-identity';
import { downloadSpiderScript } from './script-download';
import { sourceCategories, categoryAliases } from './source-categories';
import { quickJSHelpers, quickJSBundledHost } from './quickjs-helpers';
import { spiderFilters } from './spider-filters';
import { SourceCache } from './source-cache';
import { resolveSourceHttpUrl } from '../source-http-url';
import type { MovieSourceRecord } from '../../types/subscription';
import type {
  MovieCategory,
  MovieDetail,
  MovieEpisode,
  MovieItem,
  MovieListResult,
  MovieQuery,
  MovieSourceAdapter,
  PlaybackResult,
  SourceCapabilities,
} from '../../types/source-adapter';
import { createQuickJSRuntimeSession, isQuickJSNativeAvailable } from '../script-runtimes/quickjs-runtime';
import { bindSourceQuickJS } from './source-quickjs-operation';
import { resolveSourceScriptUrl } from '../source-script-url';

const SCRIPT_TIMEOUT_MS = 45_000;
const SCRIPT_MAX_SIZE = 2 * 1024 * 1024;
// The native QuickJS bridge accepts at most 2 MiB per evaluation.
const ENGINE_MAX_SIZE = SCRIPT_MAX_SIZE;
const SCRIPT_CACHE_TTL_MS = 5 * 60 * 1000;

type JsonRecord = Record<string, unknown>;
type CachedDrpyScripts = {
  api: string;
  extJson: string | null;
  engineScript: string;
  ruleScript: string;
  engineUrl: URL;
  ruleUrl: URL;
  expiresAt: number;
};

const menus = new SourceCache<{ ids: Map<string, string>; filters: unknown }>();
const ruleCache = new SourceCache<CachedDrpyScripts>(12);

function isRecord(value: unknown): value is JsonRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readString(value: unknown): string | null {
  if (typeof value === 'string' && value.trim()) return value.trim();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return null;
}

function readNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim()) {
    const number = Number(value);
    return Number.isFinite(number) ? number : null;
  }
  return null;
}

function parseJson(value: string | null | undefined): unknown {
  if (!value) return null;
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return null;
  }
}

function rawSource(source: MovieSourceRecord): JsonRecord {
  const value = parseJson(source.raw_json);
  return isRecord(value) ? value : {};
}

function getExtPath(source: MovieSourceRecord): string {
  const ext = parseJson(source.ext_json);
  if (typeof ext === 'string') return ext.trim();
  if (isRecord(ext)) {
    return readString(ext.js ?? ext.url ?? ext.path ?? ext.rule) ?? '';
  }
  return '';
}

function configuredHeaders(source: MovieSourceRecord): Record<string, string> {
  const raw = rawSource(source);
  const value = raw.headers ?? raw.header;
  const output: Record<string, string> = {};
  if (isRecord(value)) {
    for (const [key, item] of Object.entries(value)) {
      const text = readString(item);
      if (text) output[key] = text;
    }
  } else if (typeof value === 'string') {
    for (const part of value.split('#')) {
      const index = part.indexOf('$');
      if (index > 0) output[part.slice(0, index).trim()] = part.slice(index + 1).trim();
    }
  }
  return output;
}

function getRuleUrl(source: MovieSourceRecord): string {
  const ext = getExtPath(source);
  if (!ext) {
    throw new Error(`Drpy 影视源「${source.name}」缺少 ext 规则地址。`);
  }
  if (/^(?:https?:)?\/\//i.test(ext)) return ext;
  if (/^(?:data:|file:|assets:)/i.test(ext)) {
    throw new Error('Drpy 规则目前只支持 HTTP/HTTPS 远程 ext 地址。');
  }
  return ext;
}

async function downloadDrpyScript(
  source: MovieSourceRecord,
  url: URL,
  label: 'DRPY 引擎' | 'DRPY ext 规则',
  maxSize: number,
) {
  return downloadSpiderScript(url, {
    Accept: 'application/javascript, text/javascript, text/plain, */*',
    'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1',
    ...configuredHeaders(source),
  }, label, maxSize, operationTimeout(source, 15000), sourceOperation(source)?.signal);
}

async function loadDrpyScripts(source: MovieSourceRecord): Promise<CachedDrpyScripts> {
  const cached = ruleCache.get(source);
  if (
    cached && cached.api === source.api && cached.extJson === source.ext_json &&
    cached.expiresAt > Date.now()
  ) return cached;

  if (source.local_script_text) {
    const ruleUrl = await resolveSourceScriptUrl(source);
    return {
      api: source.api, extJson: source.ext_json,
      ruleScript: source.local_script_text, ruleUrl,
      engineScript: source.local_engine_text ?? '',
      engineUrl: source.local_engine_path ? new URL(zipModuleUrl(source.local_engine_path)) : ruleUrl,
      expiresAt: Date.now() + SCRIPT_CACHE_TTL_MS,
    };
  }
  if (!source.api.trim()) {
    throw new Error(`Drpy 影视源「${source.name}」缺少 DRPY 引擎地址。`);
  }

  const engineUrl = await resolveSourceScriptUrl(source);
  const extSource: MovieSourceRecord = { ...source, api: getRuleUrl(source) };
  const ruleUrl = await resolveSourceScriptUrl(extSource);

  // TVBox DRPY entries use api for the shared drpy2 engine and ext for
  // the site-specific rule. Download both independently and preserve that
  // distinction when creating the QuickJS execution context.
  const engine = await downloadDrpyScript(
    source,
    engineUrl,
    'DRPY 引擎',
    ENGINE_MAX_SIZE,
  );
  const localRule = readZipExt(source, ruleUrl.href);
  const rule = localRule === undefined ? await downloadDrpyScript(
    source,
    ruleUrl,
    'DRPY ext 规则',
    SCRIPT_MAX_SIZE,
  ) : { script: localRule, url: ruleUrl };
  const entry: CachedDrpyScripts = {
    api: source.api,
    extJson: source.ext_json,
    engineScript: engine.script,
    ruleScript: rule.script,
    engineUrl: engine.url,
    ruleUrl: rule.url,
    expiresAt: Date.now() + SCRIPT_CACHE_TTL_MS,
  };
  ruleCache.set(source, entry);
  return entry;
}

function toJson(value: unknown): string {
  return JSON.stringify(value ?? null);
}

const DRPY_HOST_BOOTSTRAP = String.raw`
(function () {
  const nativeRequest = globalThis.__marcoNativeRequest;
  if (typeof nativeRequest !== 'function') throw new Error('QuickJS native HTTP bridge is unavailable.');
  const defaultHeaders = globalThis.__marcoDefaultHeaders || {};
  const mergeHeaders = (headers) => Object.assign({}, defaultHeaders, headers || {});
  const rawRequest = (url, options) => nativeRequest(String(url), Object.assign({}, options || {}, {
    headers: mergeHeaders(options && options.headers),
  }));
  const textOf = (value) => String(value == null ? '' : value);
  globalThis.request = function (url, options) {
    const response = rawRequest(url, options);
    if (!response.ok) throw new Error('HTTP ' + response.status + ': ' + String(url));
    return response.body || '';
  };
  globalThis.post = function (url, body, options) {
    const config = Object.assign({}, options || {}, { method: 'POST', body });
    return globalThis.request(url, config);
  };
  globalThis.fetch = async function (url, options) {
    const response = rawRequest(url, options);
    const headers = response.headers || {};
    return {
      ok: !!response.ok, status: response.status || 0, url: response.url || String(url),
      headers: { get: (name) => headers[String(name).toLowerCase()] || headers[name] || null },
      text: async () => response.body || '',
      json: async () => JSON.parse(response.body || 'null'),
    };
  };
  globalThis.net = {
    req: async (url, options) => {
      const response = rawRequest(url, options);
      return { error: !response.ok, code: response.status || 0, status: response.status || 0,
        body: response.body || '', content: response.body || '', headers: response.headers || {},
        url: response.url || String(url) };
    },
    get: (url, headers) => globalThis.request(url, { headers: headers || {} }),
    post: (url, body, headers) => globalThis.post(url, body, { headers: headers || {} }),
  };
  globalThis.log = globalThis.log || function () {};
  globalThis.print = globalThis.print || globalThis.log;
  if (!globalThis.console) {
    const noop = function () {};
    globalThis.console = { log: noop, info: noop, warn: noop, error: noop, debug: noop };
  }
  globalThis.MOBILE_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile';
  globalThis.PC_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/120 Safari/537.36';
  globalThis.UA = globalThis.MOBILE_UA;
  globalThis.IOS_UA = globalThis.MOBILE_UA;
  globalThis.rule_fetch_params = { headers: Object.assign({}, defaultHeaders) };
  globalThis.__drpy = globalThis.__drpy || {};
  globalThis.fetch_params = globalThis.rule_fetch_params;
  globalThis.oheaders = globalThis.rule_fetch_params.headers;
  globalThis.$js = globalThis.$js || { toString: (fn) => String(fn) };
  globalThis.urljoin = function (base, target) {
    try { return new URL(String(target), String(base)).toString(); }
    catch (_) { return globalThis.joinUrl(base, target); }
  };
  globalThis.urlJoin = globalThis.urljoin;
  globalThis.join = globalThis.urljoin;
  globalThis.urlencode = (value) => encodeURIComponent(String(value == null ? '' : value));
  globalThis.base64Encode = (value) => {
    const input = unescape(encodeURIComponent(String(value)));
    if (typeof btoa === 'function') return btoa(input);
    const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/=';
    let output = '', index = 0;
    while (index < input.length) {
      const a = input.charCodeAt(index++), b = input.charCodeAt(index++), c = input.charCodeAt(index++);
      const e1 = a >> 2, e2 = ((a & 3) << 4) | (b >> 4);
      const e3 = isNaN(b) ? 64 : (((b & 15) << 2) | (c >> 6));
      const e4 = isNaN(c) ? 64 : (c & 63);
      output += chars.charAt(e1) + chars.charAt(e2) + chars.charAt(e3) + chars.charAt(e4);
    }
    return output;
  };
  const decodeEntities = (value) => textOf(value)
    .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>').replace(/&quot;/gi, '"').replace(/&#39;|&apos;/gi, "'")
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16)));
  const stripTags = (value) => decodeEntities(textOf(value).replace(/<script\b[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[\s\S]*?<\/style>/gi, '').replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ').trim());
  const parseSelector = (selector) => {
    const source = textOf(selector).trim();
    const eq = source.match(/:eq\((\d+)\)/i);
    const has = source.match(/:has\(([^)]+)\)/i);
    const clean = source.replace(/:eq\(\d+\)/ig, '').replace(/:has\([^)]+\)/ig, '').trim();
    const simple = clean.split(/\s+|>/).filter(Boolean).pop() || '*';
    const attr = simple.match(/^([a-z0-9_-]+|\*)?\[([\w:-]+)(?:([*^$]?=)["']?([^\]"']+)["']?)?\]$/i);
    const tag = (attr ? attr[1] : simple.match(/^[a-z0-9_-]+/i)?.[0]) || '*';
    const id = simple.match(/#([\w-]+)/)?.[1];
    const classes = Array.from(simple.matchAll(/\.([\w-]+)/g)).map((x) => x[1]);
    return { tag: tag.toLowerCase(), id, classes, attr: attr ? { name: attr[2], op: attr[3], value: attr[4] } : null,
      index: eq ? Number(eq[1]) : null, has: has ? has[1] : null };
  };
  const readAttributes = (text) => {
    const attrs = {};
    const regex = /([\w:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/g;
    let match;
    while ((match = regex.exec(text))) attrs[match[1].toLowerCase()] = match[2] ?? match[3] ?? match[4] ?? '';
    return attrs;
  };
  const selectElements = (html, selector) => {
    const parsed = parseSelector(selector);
    const tagPattern = parsed.tag === '*' ? '[a-z][\\w:-]*' : parsed.tag.replace(/[|\\{}()[\]\^$+*?.]/g, '\\$&');
    const regex = new RegExp('<(' + tagPattern + ')\\b([^>]*)>([\\s\\S]*?)<\\/\\1\\s*>|<(' + tagPattern + ')\\b([^>]*)\\/?>', 'gi');
    const found = [];
    let match;
    while ((match = regex.exec(textOf(html)))) {
      const attrsText = match[2] ?? match[5] ?? '';
      const inner = match[3] ?? '';
      const attrs = readAttributes(attrsText);
      if (parsed.id && attrs.id !== parsed.id) continue;
      if (parsed.classes.length && !parsed.classes.every((name) => (attrs.class || '').split(/\s+/).includes(name))) continue;
      if (parsed.attr) {
        const actual = attrs[parsed.attr.name.toLowerCase()];
        if (actual === undefined) continue;
        if (parsed.attr.op === '=' && actual !== parsed.attr.value) continue;
        if (parsed.attr.op === '^=' && !actual.startsWith(parsed.attr.value || '')) continue;
        if (parsed.attr.op === '*=' && !actual.includes(parsed.attr.value || '')) continue;
      }
      if (parsed.has && !new RegExp('<' + parsed.has.replace(/[|\\{}()[\]\^$+*?.]/g, '\\$&') + '\\b', 'i').test(inner)) continue;
      found.push({ html: match[0], inner, attrs });
    }
    if (parsed.index !== null) return found[parsed.index] ? [found[parsed.index]] : [];
    return found;
  };
  globalThis.pdfa = function (html, selector) {
    const parts = textOf(selector).split('&&').map((x) => x.trim()).filter(Boolean);
    let current = textOf(html);
    if (!parts.length) return [];
    for (let index = 0; index < parts.length - 1; index++) {
      const match = selectElements(current, parts[index])[0];
      if (!match) return [];
      current = match.inner;
    }
    return selectElements(current, parts[parts.length - 1]).map((item) => item.html);
  };
  globalThis.pdfh = function (html, selector) {
    const parts = textOf(selector).split('&&').map((x) => x.trim()).filter(Boolean);
    let current = textOf(html);
    if (!parts.length) return stripTags(current);
    for (let index = 0; index < parts.length - 1; index++) {
      const match = selectElements(current, parts[index])[0];
      if (!match) return '';
      const next = parts[index + 1];
      const wantsAttribute = /^(?:@)?[\w:-]+$/.test(next) || /^(?:text|textContent)$/i.test(next);
      current = wantsAttribute ? match.html : match.inner;
    }
    const field = parts[parts.length - 1];
    if (/^(?:text|textContent)$/i.test(field)) return stripTags(current);
    const attrMatch = field.match(/^(?:@)?([\w:-]+)$/);
    if (attrMatch) {
      const tagMatch = current.match(/<([a-z][\w:-]*)\b([^>]*)>/i);
      if (tagMatch) return readAttributes(tagMatch[2])[attrMatch[1].toLowerCase()] || '';
      return '';
    }
    const match = selectElements(current, field)[0];
    return match ? stripTags(match.inner) : '';
  };
  globalThis.pd = globalThis.pdfh;
  globalThis.__marcoDrpyHtml = { decodeEntities, stripTags, selectElements };
})();
`;

function jsString(value: unknown): string {
  return JSON.stringify(value ?? null);
}

function parseRuntimeValue(value: unknown): unknown {
  if (typeof value !== 'string') return value;
  const trimmed = value.trim();
  if (!trimmed) return value;
  try { return JSON.parse(trimmed) as unknown; } catch { return value; }
}

async function withDrpy<T>(
  source: MovieSourceRecord,
  action: (invoke: (operation: string, args: unknown[]) => Promise<unknown>) => Promise<T>,
): Promise<T> {
  checkSourceOperation(source);
  const scripts = await loadDrpyScripts(source);
  checkSourceOperation(source);
  const session = bindSourceQuickJS(source, await createQuickJSRuntimeSession());
  try {
    await session.execute(`globalThis.__marcoDefaultHeaders = ${toJson(configuredHeaders(source))}; globalThis.__marcoRuleUrl = ${jsString(scripts.ruleUrl.toString())}; globalThis.__marcoDrpyEngineUrl = ${jsString(scripts.engineUrl.toString())};`, { timeoutMs: SCRIPT_TIMEOUT_MS });
    await installZipExt(source, code => session.execute(code, { timeoutMs: SCRIPT_TIMEOUT_MS }));
    await session.execute(quickJSHelpers + DRPY_HOST_BOOTSTRAP, { timeoutMs: SCRIPT_TIMEOUT_MS });
    await session.execute(quickJSBundledHost + remoteScriptDependencies, { timeoutMs: SCRIPT_TIMEOUT_MS });
    const files = await zipScriptFiles(source);
    if (files) await installZipJavaScript(files, code => session.execute(code, { timeoutMs: SCRIPT_TIMEOUT_MS }));
    const evaluateFile = async (code: string, url: URL, isRule: boolean) => {
      if (files) {
        const entry = jsString(url.toString());
        await session.execute(`globalThis.__marcoZipRequire(${entry}); globalThis.__marcoZipDrpyDependencies(${entry});`, { timeoutMs: SCRIPT_TIMEOUT_MS });
      } else if (url.hostname !== 'local-spider.invalid') {
        await session.execute(`globalThis.__marcoInstallRemoteDependencies(${jsString(url.toString())}, true);`, { timeoutMs: SCRIPT_TIMEOUT_MS });
      }
      if (!/\.mjs$/i.test(url.pathname) && !/^\s*(?:import\b\s*(?:[\w*{]|['"])|export\b\s*(?:default|\*|\{|const|let|var|class|function|async))/m.test(code)) {
        await session.execute(code, { timeoutMs: SCRIPT_TIMEOUT_MS });
        return;
      }
      const entry = isRule
        ? code + '\n;if (typeof rule !== "undefined") globalThis.rule = rule;'
        : code;
      await session.executeModule(entry, url.toString(), { timeoutMs: SCRIPT_TIMEOUT_MS });
      if (isRule) {
        await session.execute(
          'globalThis.rule = __marcoModuleNamespace.default || __marcoModuleNamespace.rule || globalThis.rule; true;',
          { timeoutMs: SCRIPT_TIMEOUT_MS },
        );
      }
    };
    if (scripts.engineScript) await evaluateFile(scripts.engineScript, scripts.engineUrl, false);
    await session.execute('globalThis.__marcoDrpyEngineLoaded = true;', { timeoutMs: SCRIPT_TIMEOUT_MS });
    await evaluateFile(scripts.ruleScript, scripts.ruleUrl, true);
    await session.execute(String.raw`
      (async function () {
        if (!globalThis.rule && typeof rule !== 'undefined') globalThis.rule = rule;
        if (!globalThis.rule && globalThis.__drpy &&
            ['home', 'homeVod', 'category', 'search', 'detail', 'play'].some(key => typeof globalThis.__drpy[key] === 'function')) {
          globalThis.rule = { host: globalThis.__marcoRuleUrl };
        }
        if (!globalThis.rule || typeof globalThis.rule !== 'object') {
          throw new Error('Drpy ext 脚本没有定义全局 rule 对象。');
        }
        const currentRule = globalThis.rule;
        if (!currentRule.host) currentRule.host = globalThis.__marcoRuleUrl;
        if (typeof currentRule.host === 'string') currentRule.host = currentRule.host.replace(/\/$/, '');
        if (currentRule.headers && typeof currentRule.headers === 'object') {
          Object.assign(globalThis.rule_fetch_params.headers, currentRule.headers);
        }
        if (typeof currentRule.hostJs === 'string' && currentRule.hostJs.startsWith('js:')) { globalThis.HOST = currentRule.host; const result = (0, eval)(currentRule.hostJs.slice(3)); if (typeof result === 'string' && /^https?:\/\//i.test(result)) currentRule.host = result; else if (typeof globalThis.HOST === 'string') currentRule.host = globalThis.HOST; }
        if (typeof currentRule.预处理 === 'function') await currentRule.预处理();
        if (typeof currentRule.预处理 === 'string' && currentRule.预处理.trim()) {
          const code = currentRule.预处理.trim().replace(/^js:/, '');
          try { (0, eval)(code); } catch (error) { throw new Error('Drpy 预处理执行失败：' + String(error)); }
        }
        return true;
      })()
    `, { timeoutMs: SCRIPT_TIMEOUT_MS });

    const invoke = async (operation: string, args: unknown[]) => {
      const code = `globalThis.__marcoDrpyInvoke(${jsString(operation)}, ${jsString(args)})`;
      return parseRuntimeValue(await session.execute(code, { timeoutMs: SCRIPT_TIMEOUT_MS }));
    };

    await session.execute(DRPY_OPERATION_BRIDGE, { timeoutMs: SCRIPT_TIMEOUT_MS });
    return await action(invoke);
  } catch (error) {
    ruleCache.delete(source);
    throw error;
  } finally {
    try {
      await session.execute('(async () => { if (globalThis.rule && typeof globalThis.rule.destroy === "function") await globalThis.rule.destroy(); return true; })()', { timeoutMs: 3_000 });
    } catch { /* Do not mask the original result. */ }
    await session.dispose();
  }
}

const DRPY_OPERATION_BRIDGE = String.raw`
globalThis.__marcoDrpyInvoke = async function (operation, args) {
  const r = globalThis.rule || {};
  const text = (value) => String(value == null ? '' : value);
  const direct = globalThis.__drpy || {};
  const alias = {home:'home',recommend:'homeVod',catalog:'category',search:'search',detail:'detail',playback:'play'}[operation];
  if (alias && typeof direct[alias] === 'function') {
    const params = {
      home:[true],recommend:[],catalog:[args[0],args[1],true,args[2]||{}],
      search:[args[0],false,args[1]],detail:[args[0]?.id],playback:[args[1],args[0],[]],
    };
    return await direct[alias](...params[operation]);
  }
  if (operation === 'recommend' && typeof direct.category === 'function') return {list:[]};
  const parseFunction = (value) => {
    if (typeof value === 'function') return value;
    if (typeof value === 'string' && /^\s*(?:async\s*)?(?:function\b|\(?[\w\s,]*\)?\s*=>)/.test(value)) {
      try { return (0, eval)('(' + value + ')'); } catch (_) { return null; }
    }
    return null;
  };
  const listFrom = (value) => {
    if(typeof value==='string'){try{value=JSON.parse(value);}catch{return [];}}
    if (Array.isArray(value)) return value;
    if (value && Array.isArray(value.list)) return value.list;
    if (value && Array.isArray(value.data)) return value.data;
    if (value && value.data && Array.isArray(value.data.list)) return value.data.list;
    return [];
  };
  const categories = () => {
    const names = text(r.class_name || r.className || '').split(/[&#]/).map((x) => x.trim()).filter(Boolean);
    const ids = text(r.class_url || r.classUrl || '').split(/[&#]/).map((x) => x.trim());
    return names.map((name, index) => ({ id: ids[index] || name, name }));
  };
  const replaceTemplate = (template, values) => {
    let url = text(template);
    const firstPage = /^([^\[\]]+)\[([^\[\]]+)\]$/.exec(url);
    if (firstPage) url = values.fypage === 1 ? firstPage[2] : firstPage[1];
    Object.keys(values).forEach((key) => {
      url = url.split(key).join(encodeURIComponent(text(values[key])));
    });
    return globalThis.urljoin(r.host || globalThis.__marcoRuleUrl, url);
  };
  const resultItems = (result, fallbackUrl) => listFrom(result).map((item, index) => {
    if (!item || typeof item !== 'object') return null;
    const id = item.vod_id ?? item.id ?? item.url ?? item.vod_url ?? String(index + 1);
    const title = item.vod_name ?? item.name ?? item.title ?? '';
    if (!text(title)) return null;
    const poster = item.vod_pic ?? item.pic ?? item.cover ?? item.poster ?? null;
    const detail = item.vod_url ?? item.url ?? item.detailUrl ??
      (r.detailUrl ? replaceTemplate(r.detailUrl, {fyid:id}) : /^https?:\/\/|^\/|^\.\.?\//.test(text(id)) ? id : null);
    return { id: text(id), title: text(title), posterUrl: poster ? globalThis.urljoin(r.host || globalThis.__marcoRuleUrl, poster) : null,
      detailUrl: detail ? globalThis.urljoin(r.host || globalThis.__marcoRuleUrl, detail) : null,
      year: item.vod_year ?? item.year ?? null, remarks: item.vod_remarks ?? item.remarks ?? item.note ?? item.desc ?? null,
      vod_sub: item.vod_sub ?? item.alias };
  }).filter(Boolean);
  const extractByFields = (html, selector, fallbackUrl) => {
    if (typeof selector !== 'string' || !selector.trim()) return [];
    const fields = selector.split(';').map((item) => item.trim());
    if (/^json:/i.test(fields[0])) {
      const doc = typeof html === 'string' ? JSON.parse(html) : html;
      const pick = (obj,path) => {
        if (!path) return '';
        const keys = path.replace(/^\$\.?/, '').replace(/\[(\d+)\]/g,'.$1').split('.').filter(Boolean);
        for (const key of keys) {
          if (obj == null || !Object.prototype.hasOwnProperty.call(obj,key)) return '';
          obj = obj[key];
        }
        return obj;
      };
      const rows = pick(doc, fields[0].slice(5));
      return resultItems((Array.isArray(rows) ? rows : []).map(entry => ({
        vod_name:pick(entry,fields[1]), vod_pic:pick(entry,fields[2]),
        vod_remarks:pick(entry,fields[3]), vod_id:pick(entry,fields[4]), vod_year:pick(entry,fields[5]),
      })),fallbackUrl);
    }
    if(fields.length >= 5) {
      return globalThis.pdfa(html,fields[0]).map(node=>{
        const title=globalThis.pdfh(node,fields[1]);
        const pic=fields[2]?globalThis.pd(node,fields[2],fallbackUrl||r.host):'';
        const remark=fields[3]?globalThis.pdfh(node,fields[3]):'';
        const href=globalThis.pdfh(node,fields[4]);
        return title&&href?{vod_id:href,vod_name:title,vod_pic:pic,vod_remarks:remark,vod_url:r.detailUrl ?
          replaceTemplate(r.detailUrl,{fyid:href}):globalThis.urljoin(fallbackUrl||r.host||globalThis.__marcoRuleUrl,href)}:null;
      }).filter(Boolean);
    }
    const firstParts = fields[0].split('&&');
    const outerSelector = firstParts.length > 1 ? firstParts[0] : firstParts[0];
    const titleSelector = firstParts.length > 1 ? firstParts.slice(1).join('&&') : 'Text';
    const nodes = globalThis.pdfa(html, outerSelector);
    return nodes.map((node, index) => {
      const values = [globalThis.pdfh(node, titleSelector)];
      for (let i = 1; i < fields.length; i++) values.push(globalThis.pdfh(node, fields[i]));
      const title = text(values[0]);
      const findField = (pattern) => fields.findIndex((field, fieldIndex) => fieldIndex > 0 && pattern.test(field));
      const imageField = findField(/(?:img|image).*(?:src|data-src|alt)|(?:src|data-src).*(?:img|image)/i);
      const altField = findField(/(?:img|image).*alt/i);
      const remarkField = findField(/(?:span|p|small|em|strong).*&&.*(?:Text|text)/i);
      const hrefField = findField(/(?:a|link).*&&.*(?:href|url)|(?:href|url).*&&/i);
      const image = (imageField >= 0 ? values[imageField] : '') || (altField >= 0 ? values[altField] : '');
      const remark = remarkField >= 0 ? values[remarkField] : '';
      const href = hrefField >= 0 ? values[hrefField] : '';
      if (!title) return null;
      return { vod_id: href || String(index + 1), vod_name: title,
        vod_pic: image ? globalThis.urljoin(r.host || globalThis.__marcoRuleUrl, image) : '',
        vod_remarks: remark, vod_url: href ? globalThis.urljoin(r.host || globalThis.__marcoRuleUrl, href) : fallbackUrl };
    }).filter(Boolean);
  };
  const callRuleFunction = async (name, args) => {
    const value = r[name];
    const fn = parseFunction(value);
    if (!fn && (typeof value !== 'string' || !value.trim().startsWith('js:'))) return null;
    globalThis.VODS = []; globalThis.VOD = undefined; globalThis.TABS = []; globalThis.LISTS = [];
    globalThis.setResult = list => { globalThis.VODS = list; return list; };
    globalThis.setResult2 = globalThis.setResult;
    globalThis.html = args[0]; globalThis.KEY = args[1]; globalThis.MY_PAGE = Number(args[2]) || 1;
    globalThis.MY_CATE = args[3] || ''; globalThis.MY_FL = args[4] || {};
    globalThis.input = globalThis.MY_URL;
    const returned = fn ? await fn.apply(r, args) : await (0, eval)(value.trim().slice(3));
    if(name==='二级') return globalThis.VOD || returned || null;
    return Array.isArray(globalThis.VODS) && globalThis.VODS.length ? globalThis.VODS : returned ?? (fn ? null : []);

  };
  const requestHtml = async (url) => {
    globalThis.MY_URL = text(url);
    globalThis.HOST = text(r.host || globalThis.__marcoRuleUrl);
    return globalThis.request(url, { headers: Object.assign({}, globalThis.rule_fetch_params.headers, r.headers || {}) });
  };
  if (operation === 'home') {
    let classes = categories();
    if (!classes.length && typeof r.class_parse === 'string' && r.class_parse.trim()) {
      const fields = r.class_parse.split(';');
      const html = await requestHtml(globalThis.urljoin(r.host || globalThis.__marcoRuleUrl, r.homeUrl || '/'));
      classes = globalThis.pdfa(html,fields[0]).map(node=>{
        const name=globalThis.pdfh(node,fields[1]||'Text'); let id=globalThis.pdfh(node,fields[2]||'href');
        if(fields[3]) {const match=id.match(new RegExp(fields[3])); id=match?(match[1]||match[0]):'';}
        return {id,name};
      }).filter(x=>x.id&&x.name);
    }
    if (r.cate_exclude) {
      const excluded = new RegExp(r.cate_exclude);
      classes = classes.filter(item => !excluded.test(item.name));
    }
    return { class: classes, filters: r.filter || r.filters || {} };
  }
  if (operation === 'catalog' || operation === 'search') {
    const page = Math.max(1, Number(args[1] || 1));
    const isSearch = operation === 'search';
    const keyword = text(args[0]);
    const category = text(args[0] || categories()[0]?.id);
    const filter = args[2] || {};
    let template = isSearch ? (r.searchUrl || r.url) : r.url;
    if (!template) throw new Error('Drpy 规则缺少 url/searchUrl。');
    if (!isSearch) {
      const selected = Object.assign({}, (r.filter_def || {})[category], filter);
      template = String(template).split('fyfilter').join(r.filter_url || '')
        .replace(/\{\{\s*fl\.([\w-]+)(?:\s*(?:or|\|\|)\s*['"]?([^'"}]*?)['"]?)?\s*\}\}/g, (_, key, fallback) =>
          encodeURIComponent(text((Object.prototype.hasOwnProperty.call(selected, key) && selected[key]) || fallback || '')));
    }
    const values = { fyclass: category, fyid: category, fypage: page };
    if (isSearch) {
      if (String(template).includes('**')) values['**'] = keyword;
      else if (String(template).includes('wd=wd')) template = String(template).replace('wd=wd', 'wd=' + encodeURIComponent(keyword));
      else if (String(template).includes('wd')) values.wd = keyword;
      else template += (template.includes('?') ? '&' : '?') + 'wd=' + encodeURIComponent(keyword);
    }
    const url = replaceTemplate(template, values);
    const html = await requestHtml(url);
    const customSearch = isSearch && r['搜索'] && r['搜索'] !== '*';
    const selector = customSearch ? r['搜索'] : r['一级'];
    const custom = await callRuleFunction(customSearch ? '搜索' : '一级', [html, keyword, String(page), category, filter]);
    const normalized = custom !== null ? resultItems(custom, url) : extractByFields(html, selector, url);
    return { list: normalized, page, pagecount: custom && custom.pagecount != null ? custom.pagecount : normalized.length >= Number(r.limit || 20) ? page + 1 : page };
  }
  if (operation === 'detail') {
    const item = args[0] || {};
    const target = text(item.detailUrl || item.url || (r.detailUrl ? replaceTemplate(r.detailUrl,{fyid:item.id}) : item.id));
    if (!target) throw new Error('Drpy 详情缺少影片地址。');
    const url = globalThis.urljoin(r.host || globalThis.__marcoRuleUrl, target);
    if (r['二级'] === '*') return { title:item.title, episodes:[{name:'播放',url}] };
    const html = await requestHtml(url);
    const custom = await callRuleFunction('二级', [html, item.id, url]);
    if (custom && typeof custom === 'object') return custom;
    const config = r['二级'] && typeof r['二级'] === 'object' ? r['二级'] : {};
    const titles = text(config.title || 'title&&Text').split(';');
    const title = globalThis.pdfh(html, titles[0]) || text(item.title);
    const poster = globalThis.pd(html, config.img || 'img&&src', url);
    const content = globalThis.pdfh(html, config.content || 'body&&Text');
    const desc = text(config.desc || '').split(';').map((selector) => selector ? globalThis.pdfh(html, selector) : '');
    const listSelector = config.lists || config.list || '';
    const urlSelector = config.list_url || 'a&&href';
    const textSelector = config.list_text || 'a&&Text';
    const tabsSelector = config.tabs || '';
    let tabs = tabsSelector ? globalThis.pdfa(html, tabsSelector) : [];
    const numbered = /#id\b/.test(listSelector);
    if (!tabs.length) {
      const group = /^(.*?):eq\(#id\)/.exec(listSelector);
      const count = group ? Math.min(64,globalThis.pdfa(html,group[1]).length) : 0;
      tabs = Array(Math.max(1,count)).fill(html);
    }
    const episodes = [];
    tabs.forEach((tab, tabIndex) => {
      const tabName = tabsSelector && tab !== html ? globalThis.pdfh(tab, config.tab_text || 'Text') : '';
      if (r.tab_exclude && new RegExp(r.tab_exclude).test(tabName)) return;
      const selector = text(listSelector).replace(/#id\b/g, String(tabIndex));
      const episodeNodes = selector ? globalThis.pdfa(numbered ? html : tab, selector) : [];
      episodeNodes.forEach((episodeNode, index) => {
        const episodeUrl = globalThis.pdfh(episodeNode, urlSelector);
        if (!episodeUrl) return;
        episodes.push({ id: 'drpy-' + tabIndex + '-' + index, name: globalThis.pdfh(episodeNode, textSelector) || ('第 ' + (index + 1) + ' 集'),
          url: globalThis.urljoin(url, episodeUrl), lineId: 'line-' + tabIndex,
          lineName: tabName || ('线路 ' + (tabIndex + 1)) });
      });
    });
    return { title, poster, overview: content, year: desc[1] || null, episodes,
      vod_class: titles[1] ? globalThis.pdfh(html, titles[1]) : '', vod_remarks:desc[0],
      vod_area: desc[2], vod_actor:desc[3], vod_director:desc[4] };
  }
  if (operation === 'playback') {
    let input = text(args[0]);
    const flag = text(args[1]);
    const lazy = parseFunction(r.lazy);
    if (lazy) {
      globalThis.input = input;
      const output = await lazy.call(r, input, flag);
      if (output !== undefined && output !== null) return output;
      return globalThis.input;
    }
    if (typeof r.lazy === 'string' && r.lazy.trim().startsWith('js:')) {
      globalThis.input=input; globalThis.flag=flag;
      const returned=await (0,eval)(r.lazy.trim().slice(3));
      return returned ?? globalThis.input;
    }
    if (typeof r.play === 'function') return await r.play(flag, input);
    return { parse: 0, url: input };
  }
  if (operation === 'recommend') {
    const template = r.homeUrl || r.url;
    if (!template) return { list: [] };
    const html = await requestHtml(globalThis.urljoin(r.host || globalThis.__marcoRuleUrl, text(template).replace(/fypage/g, '1')));
    const custom = await callRuleFunction('推荐', [html]);
    return { list: custom !== null ? resultItems(custom) : extractByFields(html, r['推荐'] || r['一级']) };
  }
  throw new Error('Unsupported Drpy operation: ' + operation);
};
`;

function toRecord(value: unknown): JsonRecord {
  if (isRecord(value)) return value;
  if (typeof value === 'string') {
    try { const parsed = JSON.parse(value) as unknown; return isRecord(parsed) ? parsed : {}; }
    catch { return {}; }
  }
  return {};
}

function normalizeItems(source: MovieSourceRecord, value: unknown, baseUrl: string): MovieItem[] {
  const record = toRecord(value);
  const data = isRecord(record.data) ? record.data : record;
  const list = Array.isArray(value) ? value : Array.isArray(data.list) ? data.list : [];
  return list.filter(isRecord).map((item) => {
    const id = readString(item.vod_id ?? item.id ?? item.vod_url ?? item.url);
    const title = readString(item.vod_name ?? item.name ?? item.title);
    if (!id || !title) return null;
    const poster = readString(item.vod_pic ?? item.pic ?? item.cover ?? item.poster ?? item.posterUrl);
    let posterUrl: string | null = null;
    if (poster) { try { posterUrl = resolveSourceHttpUrl(poster, baseUrl).toString(); } catch { /* ignore */ } }
    const detail = readString(item.vod_url ?? item.url ?? item.detailUrl);
    let detailUrl: string | null = null;
    if (detail) { try { detailUrl = resolveSourceHttpUrl(detail, baseUrl).toString(); } catch { detailUrl = detail; } }
    return {
      id, sourceId: source.id, sourceKey: source.site_key, title, posterUrl, detailUrl,
      ...readMovieAliases(item),
      year: readString(item.vod_year ?? item.year), remarks: readString(item.vod_remarks ?? item.remarks ?? item.note),
    } satisfies MovieItem;
  }).filter((item): item is MovieItem => item !== null);
}

function episodeInput(value: string, base: string) {
  // A Spider's play(flag, id) may expect an opaque id. Rewriting that id changes the lookup.
  if (!/^(?:\/|\.{1,2}\/)|\.(?:m3u8?|mp4|mkv|flv|ts|mov|webm|mpd|html?)(?:[?#]|$)/i.test(value) ||
      /^[a-z][a-z\d+.-]*:/i.test(value)) return value;
  try { return resolveSourceHttpUrl(value, base).toString(); } catch { return value; }
}

function parseEpisodes(value: unknown, sourceUrl: string): MovieEpisode[] {
  const record = toRecord(value);
  const direct = Array.isArray(record.episodes) ? record.episodes : [];
  if (direct.length) {
    const episodes: (MovieEpisode | null)[] = direct.filter(isRecord).map((item, index) => {
      const url = readString(item.url ?? item.link);
      if (!url) return null;
      return {
        id: readString(item.id) ?? `drpy-${index + 1}`,
        name: readString(item.name ?? item.title) ?? `第 ${index + 1} 集`,
        url: episodeInput(url, sourceUrl),
        lineId: readString(item.lineId) ?? 'line-1',
        lineName: readString(item.lineName) ?? '默认线路',
      };
    });
    return episodes.filter((item): item is MovieEpisode => item !== null);
  }
  const from = readString(record.vod_play_from ?? record.play_from) ?? '';
  const playUrl = readString(record.vod_play_url ?? record.play_url) ?? '';
  if (!playUrl) return [];
  const lines = playUrl.split('$$$');
  const lineNames = from.split('$$$');
  const episodes: MovieEpisode[] = [];
  lines.forEach((line, lineIndex) => {
    line.split('#').forEach((entry, episodeIndex) => {
      const separator = entry.indexOf('$');
      const url = separator >= 0 ? entry.slice(separator + 1).trim() : entry.trim();
      if (!url) return;
      episodes.push({
        id: `drpy-${lineIndex}-${episodeIndex}`, name: separator >= 0 ? entry.slice(0, separator).trim() : `第 ${episodeIndex + 1} 集`,
        url: episodeInput(url, sourceUrl), lineId: `line-${lineIndex + 1}`, lineName: lineNames[lineIndex]?.trim() || `线路 ${lineIndex + 1}`,
      });
    });
  });
  return episodes;
}

function listHasMore(result: unknown, page: number, pageSize: number, count: number): boolean {
  const value = toRecord(result);
  const pageCount = readNumber(value.pagecount ?? value.page_count ?? value.totalPages);
  const total = readNumber(value.total ?? value.totalCount);
  if (pageCount !== null) return page < pageCount;
  if (total !== null) return page * pageSize < total;
  return count >= pageSize;
}

function hasRemoteDrpyScripts(source: MovieSourceRecord): boolean {
  if (source.local_script_text) return true;
  const ext = getExtPath(source);
  const api = source.api.trim();
  const supportedPath = (value: string) => /^(?:https?:\/\/|\.\.?\/|\/)/i.test(value) ||
    (/\.m?js(?:$|[?#])/i.test(value) && !/^[a-z][a-z\d+.-]*:/i.test(value));
  return supportedPath(api) && supportedPath(ext);
}

const supported = { status: 'supported' as const, reason: null };

export const drpyAdapter: MovieSourceAdapter = {
  id: 'drpy',

  supports(source) {
    // Drpy is a recognized adapter type even before its engine/ext are configured.
    // Missing/invalid script paths are reported as pending, not unsupported.
    return source.api_kind === 'drpy';
  },

  getCapabilities(source): SourceCapabilities {
    if (!hasRemoteDrpyScripts(source)) {
      const pending = { status: 'pending' as const, reason: 'Drpy 影视源需要配置远程 ext 规则地址，并提供 DRPY 引擎 api 地址。' };
      return { catalog: pending, search: pending, detail: pending, playback: pending };
    }
    if (typeof isQuickJSNativeAvailable === 'function' && !isQuickJSNativeAvailable()) {
      const pending = {status:'pending' as const,reason:'当前安装包未包含 QuickJS 原生模块；需要重新编译并安装 iOS Development Build。'};
      return {catalog:pending,search:pending,detail:pending,playback:pending};
    }
    return {
      catalog: supported,
      search: source.searchable === 1 ? supported : { status: 'unsupported', reason: '此 Drpy 规则未声明 searchable。' },
      detail: supported,
      playback: supported,
    };
  },

  async getCategories(source): Promise<MovieCategory[]> {
    return withDrpy(source, async (invoke) => {
      const result = toRecord(await invoke('home', []));
      const raw = Array.isArray(result.class) ? result.class : [];
      const categories = sourceCategories(raw.filter(isRecord).flatMap(row => {
        const name = readString(row.type_name ?? row.name);
        const id = readString(row.type_id ?? row.id);
        return id && name ? [{ id, name }] : [];
      }));
      menus.set(source, { ids: categoryAliases(categories), filters: result.filters });
      return categories;
    });
  },

  getFilters(source, category) {
    const menu = menus.get(source);
    return spiderFilters(menu?.filters, menu?.ids.get(category) ?? category);
  },

  async getCatalog(source, query: MovieQuery): Promise<MovieListResult> {
    const page = Math.max(1, Math.floor(query.page ?? 1));
    const pageSize = Math.max(1, Math.min(100, Math.floor(query.pageSize ?? 24)));
    const categoryId = query.categoryId ?? menus.get(source)?.ids.get(query.categoryKey ?? '') ?? '';
    const raw = await withDrpy(source, async (invoke) => {
      if (!categoryId && !query.categoryKey && page === 1) {
        const recommended = await invoke('recommend', []);
        if (normalizeItems(source, recommended, source.api).length) return recommended;
      }
      return invoke('catalog', [categoryId, page, query.filters ?? {}]);
    });
    const rule = await loadDrpyScripts(source);
    const items = normalizeItems(source, raw, rule.ruleUrl.toString());
    return { items, page, hasMore: listHasMore(raw, page, pageSize, items.length) };
  },

  async search(source, query: MovieQuery): Promise<MovieListResult> {
    const keyword = query.keyword?.trim();
    if (!keyword) throw new Error('请输入搜索关键词。');
    if (source.searchable !== 1) throw new Error(`Drpy 影视源「${source.name}」未启用搜索。`);
    const page = Math.max(1, Math.floor(query.page ?? 1));
    const pageSize = Math.max(1, Math.min(100, Math.floor(query.pageSize ?? 24)));
    const raw = await withDrpy(source, (invoke) => invoke('search', [keyword, page]));
    const rule = await loadDrpyScripts(source);
    const items = normalizeItems(source, raw, rule.ruleUrl.toString());
    return { items, page, hasMore: listHasMore(raw, page, pageSize, items.length) };
  },

  async getDetail(source, item): Promise<MovieDetail> {
    const rule = await loadDrpyScripts(source);
    const raw = await withDrpy(source, (invoke) => invoke('detail', [item]));
    const detail = toRecord(raw);
    const list = Array.isArray(detail.list) && isRecord(detail.list[0]) ? detail.list[0] as JsonRecord : detail;
    const title = readString(list.vod_name ?? list.title) ?? item.title;
    const posterText = readString(list.poster ?? list.vod_pic);
    let posterUrl = item.posterUrl;
    if (posterText) { try { posterUrl = resolveSourceHttpUrl(posterText, rule.ruleUrl).toString(); } catch { /* keep current */ } }
    const rawEpisodes = parseEpisodes(raw, rule.ruleUrl.toString());
    const episodes = rawEpisodes.length
      ? rawEpisodes
      : parseEpisodes(list, rule.ruleUrl.toString());
    return {
      id: item.id, sourceId: source.id, sourceKey: source.site_key, title, posterUrl,
      overview: readString(list.overview ?? list.vod_content ?? list.content),
      aliases: readMovieAliases(list).aliases ?? item.aliases,
      ...readMovieFields(list),
      year: readString(list.year ?? list.vod_year) ?? item.year, episodes,
    };
  },

  async getPlayback(source, episode): Promise<PlaybackResult> {
    const rule = await loadDrpyScripts(source);
    const result = await withDrpy(source, (invoke) => invoke('playback', [episode.url, episode.lineName ?? episode.lineId ?? '']));
    return resolveVodPayload(result, source, episode, rule.ruleUrl, configuredHeaders(source));
  },
};
