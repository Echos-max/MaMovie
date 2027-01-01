import type { MovieSourceRecord } from '../types/subscription';
import { dataSource, isEndpoint, isFormat, parseDataRule, type DataMode } from './data-extension';
import { resolveSourceHttpUrl } from './source-http-url';
import { downloadSpiderScript, scriptByteLength } from './source-adapters/script-download';
import { readZipExtAssets } from './source-adapters/zip-ext';
import { catPawBundleRevision, catPawRuntimeAvailable, catPawSitePath, invokeCatPaw } from './script-runtimes/catpaw-runtime';

type Rule = {
  id: string; apis: string[]; namePattern: string; kind: 'javascript' | 'python' | 'drpy' | 'catpaw' | DataMode;
  t4Mode?: 'legacy'; scriptUrl: string; inlineScript?: string; headers: Record<string,string>; sha256: string; extOverride?: unknown;
  catPawSite?: string; catPawRevision?: string; sourceOrigin?: string; siteKey?: string;
};
export type AdapterPack = {
  id: string; name: string; author: string; version: string; description: string; sourceUrl: string;
  rules: Rule[]; enabled: boolean; updatedAt: number;
};
const MB = 1024 * 1024;
const text = (val: unknown) => typeof val === 'string' ? val.trim() : '';
function object(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('扩展包格式错误。');
  return value as Record<string, unknown>;
}
function checkedUrl(input: string, origin?: string) {
  const url = resolveSourceHttpUrl(input, origin);
  if (url.username || url.password) throw new Error('扩展包地址不能包含账户凭据。');
  return url.href;
}

function nameExpression(pattern: string) {
  if (!pattern) return;
  // Keep untrusted matching expressions short and avoid nested/backtracking
  // repetition. Common keywords, alternatives, anchors and wildcards work.
  if (pattern.length > 128 || /\\[1-9]|[{}]|\(\?|\)[*+?]|(?:[+*?]){2}/.test(pattern)
      || (pattern.match(/[+*?]/g)?.length ?? 0) > 2) throw new Error('请将片源名称匹配条件简化为关键词或简单正则表达式。');
  try { return new RegExp(pattern, 'i'); } catch { return; }
}

function parseRule(value: unknown, index: number, origin: string): Rule {
  const entry = object(value);
  const id = text(entry.id) || 'rule-' + (index + 1);
  const raw = entry.matchApis ?? entry.apis ?? entry.matchApi;
  const apis = (Array.isArray(raw) ? raw : [raw]).map(text).filter(Boolean).map(api => api.toLowerCase());
  if (apis.some(api => !/^csp_[\w$]*\*?$/.test(api))) throw new Error('无效的 CSP 接口匹配条件 ' + id);
  const namePattern = text(entry.matchNamePattern ?? entry.namePattern);
  nameExpression(namePattern);
  if (!apis.length && !namePattern) throw new Error('缺少接口或片源名称匹配条件 ' + id);
  const rawKind = text(entry.kind ?? entry.engine ?? 'js').toLowerCase();
  const kind = rawKind === 'js' ? 'javascript' : rawKind === 'py' ? 'python' : rawKind;
  if (kind === 'catpaw') {
    const scriptUrl = checkedUrl(text(entry.scriptUrl ?? entry.url), origin);
    const sourceOrigin = checkedUrl(text(entry.sourceOrigin));
    const catPawSite = catPawSitePath(entry.catPawSite);
    if (new URL(scriptUrl).protocol !== 'https:' || !/\.js\.md5$/i.test(new URL(scriptUrl).pathname) ||
        !catPawSite?.endsWith('/3') || !apis.length || apis.some(api => api.endsWith('*')) || namePattern) {
      throw new Error('CatPawOpen 扩展需要 HTTPS 校验入口、原订阅地址、精确 CSP 类名和点播站点路径。');
    }
    return { id, apis, namePattern, kind, scriptUrl, headers: {}, sha256: '', catPawSite, sourceOrigin,
      siteKey: text(entry.matchSiteKey) || undefined };
  }
  if (kind !== 'javascript' && kind !== 'python' && kind !== 'drpy' && !isFormat(kind) && !isEndpoint(kind)) {
    throw new Error('不支持的扩展类型 ' + rawKind);
  }
  const url = text(entry.scriptUrl ?? entry.url ?? entry.t4Url ?? entry.ruleUrl);
  const inline = entry.inlineScript ?? entry.script ?? (isFormat(kind) && entry.rule ? JSON.stringify(entry.rule) : undefined);
  const inlineScript = typeof inline === 'string' && inline.trim() ? inline : undefined;
  if ((!url && !inlineScript) || (isEndpoint(kind) && (!url || inlineScript))) throw new Error('缺少有效的扩展内容或点播接口 ' + id);
  if (isFormat(kind) && inlineScript) parseDataRule(inlineScript);
  const sha256 = text(entry.sha256).toLowerCase();
  if (sha256 && (!/^[a-f0-9]{64}$/.test(sha256) || isEndpoint(kind))) throw new Error('SHA-256 声明无效或不适用于点播接口。');
  const headers: Record<string,string> = {};
  for (const [name, value] of Object.entries(object(entry.headers ?? {}))) {
    if (/^[a-zA-Z0-9_-]{1,96}$/.test(name) && typeof value === 'string' && !/[\r\n]/.test(value)
        && !/^(?:host|content-length|connection|__proto__)$/i.test(name)) headers[name] = value;
  }
  const relative = './' + encodeURIComponent(id) + (kind === 'python' ? '.py' : isFormat(kind) ? '.json' : '.js');
  const scriptUrl = url ? checkedUrl(url, origin) : checkedUrl(relative, origin || 'https://local-spider.invalid/');
  return { id, apis, namePattern, kind, scriptUrl, inlineScript, headers, sha256, extOverride: entry.extOverride ?? undefined,
    ...(kind === 't4' && entry.t4Mode === 'legacy' ? { t4Mode: 'legacy' as const } : {}) };
}

export function parseAdapterPack(value: unknown, origin = ''): AdapterPack {
  const root = object(value);
  const rules = root.rules ?? root.adapters;
  if (root.schema !== 'marco-adapter-pack-v1' || !Array.isArray(rules) || !rules.length || rules.length > 128) {
    throw new Error('需要包含 1 到 128 条规则的 marco-adapter-pack-v1 扩展包。');
  }
  const id = text(root.id);
  const name = text(root.name);
  if (!id || !name || id.length > 128 || name.length > 160) throw new Error('请检查扩展包的 id 和 name。');
  const sourceUrl = origin ? checkedUrl(origin) : '';
  const parsed = rules.map((rule, index) => parseRule(rule, index, sourceUrl));
  if (new Set(parsed.map(rule => rule.id)).size !== parsed.length) throw new Error('扩展包中的规则 id 重复。');
  return {
    id, name, author: text(root.author), version: text(root.version) || '1.0.0', description: text(root.description),
    sourceUrl, enabled: root.enabled !== false && root.enabled !== 0, updatedAt: Date.now(), rules: parsed,
  };
}

export async function fetchAdapterPack(source: string) {
  const response = await downloadSpiderScript(new URL(checkedUrl(source)), {}, '扩展包', 3 * MB);
  return parseAdapterPack(JSON.parse(response.script), response.url.href);
}

export async function prepareAdapterPack(pack: AdapterPack): Promise<AdapterPack> {
  const rules: Rule[] = [];
  const bundles = new Map<string, { revision: string; sites: Set<string> }>();
  let total = 0;
  for (const rule of pack.rules) {
    if (rule.kind === 'catpaw') {
      const sourceOrigin = rule.sourceOrigin!;
      const bundleKey = JSON.stringify([rule.scriptUrl, sourceOrigin]);
      let bundle = bundles.get(bundleKey);
      if (!bundle) {
        const config = object(await invokeCatPaw(rule.scriptUrl, sourceOrigin, { operation: 'config' }));
        const revision = catPawBundleRevision(config.marcoBundleRevision);
        const video = object(config.video);
        if (!revision || !Array.isArray(video.sites)) throw new Error('CatPawOpen 未返回可验证的节目配置。');
        const sites = new Set<string>();
        for (const entry of video.sites) {
          if (!entry || typeof entry !== 'object' || Number(entry.type) !== 3) continue;
          const site = catPawSitePath(entry.api);
          if (site) sites.add(site);
        }
        bundle = { revision, sites };
        bundles.set(bundleKey, bundle);
      }
      if (!bundle.sites.has(rule.catPawSite!)) throw new Error('CatPawOpen 未声明扩展指定的点播站点。规则 ' + rule.id);
      rules.push({ ...rule, catPawRevision: bundle.revision });
      continue;
    }
    if (isEndpoint(rule.kind)) { rules.push(rule); continue; }
    const file = rule.inlineScript ? { script: rule.inlineScript, url: new URL(rule.scriptUrl) }
      : await downloadSpiderScript(new URL(rule.scriptUrl), rule.headers, rule.id, 2 * MB);
    if (isFormat(rule.kind)) parseDataRule(file.script);
    const size = scriptByteLength(file.script);
    total += size;
    if (size > 2 * MB || total > 8 * MB || /^\s*<(?:!doctype|html)\b/i.test(file.script)) {
      throw new Error('脚本内容无效、单条超过 2 MB 或扩展包全部脚本超过 8 MB。');
    }
    if (rule.sha256) {
      const crypto = await import('expo-crypto');
      const actual = await crypto.digestStringAsync(crypto.CryptoDigestAlgorithm.SHA256, file.script);
      if (actual.toLowerCase() !== rule.sha256) throw new Error('脚本校验失败，未更新扩展包。规则 ' + rule.id);
    }
    rules.push({ ...rule, inlineScript: file.script, scriptUrl: file.url.href });
  }
  return { ...pack, rules, updatedAt: Date.now() };
}

export function matchAdapterRule(pack: AdapterPack, source: MovieSourceRecord) {
  if (source.api_kind !== 'csp-plugin') return;
  const api = source.api.trim().toLowerCase();
  return pack.rules.find(rule => {
    if (rule.kind === 'catpaw' && (source.subscription_config_origin_url !== rule.sourceOrigin ||
        (rule.siteKey && source.site_key !== rule.siteKey))) return false;
    if (rule.apis.some(p => p.endsWith('*') ? api.startsWith(p.slice(0,-1)) : api === p)) return true;
    if (!rule.namePattern) return false;
    return source.name.toLowerCase().includes(rule.namePattern.toLowerCase()) ||
      nameExpression(rule.namePattern)?.test(source.name.slice(0, 200));
  });
}

export function hasUnavailableCatPawPack(source: MovieSourceRecord, packs: AdapterPack[]): boolean {
  return !catPawRuntimeAvailable() && packs.some(pack => pack.enabled && matchAdapterRule(pack, source)?.kind === 'catpaw');
}

const ruleConfigs = new WeakMap<Rule, { text: string; data: ReturnType<typeof parseDataRule> }>();

function storedRuleConfig(rule: Rule) {
  if (!isFormat(rule.kind) || !rule.inlineScript) return rule.extOverride;
  const cached = ruleConfigs.get(rule);
  if (cached && cached.text === rule.inlineScript) return cached.data;
  const data = parseDataRule(rule.inlineScript);
  ruleConfigs.set(rule, { text: rule.inlineScript, data });
  return data;
}

export function packSource(source: MovieSourceRecord, packs: AdapterPack[]) {
  for (const pack of packs) {
    if (!pack.enabled) continue;
    const rule = matchAdapterRule(pack, source);
    if (!rule) continue;
    const raw = {headers:rule.headers,t4Mode:rule.t4Mode,packId:pack.id,ruleId:rule.id,installed:pack.updatedAt};
    if (rule.kind === 'catpaw') {
      if (!rule.catPawRevision || !rule.catPawSite || !catPawRuntimeAvailable()) continue;
      return {
        ...source, api: rule.scriptUrl, api_kind: 'catpaw', site_type: 3, ext_json: null,
        subscription_parse_services_json: null,
        raw_json: JSON.stringify({ ...raw, catPawOpen: rule.catPawSite, catPawRevision: rule.catPawRevision }),
        adapter_pack_name: pack.name,
      } satisfies MovieSourceRecord;
    }
    if (isFormat(rule.kind) || isEndpoint(rule.kind)) {
      const config = storedRuleConfig(rule);
      const mapped = dataSource(source,rule.kind,rule.scriptUrl,config,raw);
      if (rule.kind === 't4' && config === undefined) mapped.ext_json = source.ext_json;
      return { ...mapped, adapter_pack_name:pack.name };
    }
    const ext = rule.extOverride === undefined ? source.ext_json : JSON.stringify(rule.extOverride);
    const attachments = rule.extOverride === undefined ? readZipExtAssets(source) : undefined;
    return {
      ...source,
      api: rule.scriptUrl,
      api_kind: rule.kind,
      site_type: 3,
      ext_json: ext,
      raw_json: JSON.stringify({ ...raw, marcoPackageExt: attachments }),
      local_script_text: rule.inlineScript,
      adapter_pack_name: pack.name,
    } satisfies MovieSourceRecord;
  }
}

let current: AdapterPack[] = [];
let loaded: Promise<AdapterPack[]> | undefined;
export function activePacks() { return current; }

export async function listAdapterPacks(refresh = false) {
  if (!refresh && loaded) return loaded;
  const job = (async () => {
    const { getDatabase } = await import('./database');
    const db = await getDatabase();
    const rows = await db.getAllAsync<{ config: string; enabled: number }>(
      'SELECT config, enabled FROM adapter_packs ORDER BY priority ASC, rowid DESC');
    return rows.map(row => ({ ...(JSON.parse(row.config) as AdapterPack), enabled: !!row.enabled }));
  })();
  loaded = job;
  try {
    const result = await job;
    if (loaded === job) current = result;
    return result;
  } catch (error) {
    if (loaded === job) loaded = undefined;
    throw error;
  }
}

export async function installAdapterPack(pack: AdapterPack) {
  const prepared = await prepareAdapterPack(pack);
  const { getDatabase } = await import('./database');
  const db = await getDatabase();
  await db.runAsync(`INSERT INTO adapter_packs(id,config,enabled,priority) VALUES (?,?,?,
    (SELECT COALESCE(MIN(priority), 1) - 1 FROM adapter_packs))
    ON CONFLICT(id) DO UPDATE SET config = excluded.config`,
    pack.id, JSON.stringify(prepared), prepared.enabled ? 1 : 0);
  return listAdapterPacks(true);
}

export async function updateAdapterPack(id: string, action: 'enable' | 'disable' | 'remove' | 'first') {
  const { getDatabase } = await import('./database');
  const db = await getDatabase();
  if (action === 'remove') await db.runAsync('DELETE FROM adapter_packs WHERE id = ?', id);
  else if (action === 'first') await db.runAsync(
    'UPDATE adapter_packs SET priority = (SELECT MIN(priority)-1 FROM adapter_packs) WHERE id = ?', id);
  else await db.runAsync('UPDATE adapter_packs SET enabled = ? WHERE id = ?', action === 'enable' ? 1 : 0, id);
  return listAdapterPacks(true);
}
