import type { MovieSourceRecord } from '../types/subscription';
import { resolveSourceHttpUrl } from './source-http-url';
import { scriptByteLength } from './source-adapters/script-download';
import { asCspSource } from './source-adapters/csp-jvm-plugins';
import { dataSource, isFormat, isEndpoint, isRouteMode, validateDataExtension, type DataMode, type RouteMode } from './data-extension';
import { activePacks, packSource } from './adapter-packs';
import { readZipExtAssets } from './source-adapters/zip-ext';

export type ScriptRuntime = 'javascript' | 'python' | 'drpy' | DataMode | RouteMode;
export function isScript(runtime: string): runtime is 'javascript' | 'python' | 'drpy' {
  return runtime === 'javascript' || runtime === 'python' || runtime === 'drpy';
}
export type ScriptExtension = {
  runtime: ScriptRuntime;
  url: string;
  ext?: unknown;
  rule?: string;
  t4Mode?: 'standard' | 'legacy';
  localFile?: { name: string; text: string };
};
export type ScriptOverride = ScriptExtension & { enabled: boolean };

export const MAX_LOCAL_SCRIPT_SIZE = 2 * 1024 * 1024;

function object(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function parse(value: string | null | undefined) {
  try {
    return object(JSON.parse(value ?? 'null'));
  } catch {
    return {};
  }
}

function checkedUrl(value: string, configOrigin?: string | null) {
  const url = resolveSourceHttpUrl(value, configOrigin);
  if (url.username || url.password) throw new Error('扩展地址不能包含账号密码。');
  return url;
}

function scriptSuffix(runtime: ScriptRuntime) {
  return runtime === 'python' ? /\.py$/i : /\.(?:js|mjs|cjs)$/i;
}

export function validateScriptExtension(input: ScriptExtension, configOrigin?: string | null): ScriptExtension {
  if (isRouteMode(input.runtime)) return { runtime:input.runtime, url:'' };
  if (isFormat(input.runtime) || isEndpoint(input.runtime)) {
    if (input.localFile) throw new Error('请使用规则 JSON 或接口地址。');
    if (input.ext && scriptByteLength(JSON.stringify(input.ext)) > MAX_LOCAL_SCRIPT_SIZE) throw new Error('规则文件超过 2 MB。');
    const validated = validateDataExtension(input.runtime,input.url,input.ext,configOrigin);
    if (input.runtime !== 't4') return validated;
    return { ...validated, t4Mode: input.t4Mode === 'legacy' ? 'legacy' : 'standard' };
  }
  if (!isScript(input.runtime)) throw new Error('未知的扩展运行时。');
  const local = input.localFile;
  if (local && !scriptSuffix(input.runtime).test(local.name)) {
    throw new Error('本地扩展请选择与运行时匹配的 JS、Drpy 规则或 Python 文件。');
  }
  if (local) {
    const script = local.text.replace(/^\uFEFF/, '');
    if (!script.trim() || /^\s*<(?:!doctype|html)\b/i.test(script)) throw new Error('选中的文件没有有效的脚本内容。');
    if (scriptByteLength(script) > MAX_LOCAL_SCRIPT_SIZE) throw new Error('脚本文件超过 2 MB。');
  }
  const configuredUrl = input.url.trim();
  if (!configuredUrl && !local) throw new Error('请填写扩展入口地址。');
  const base = checkedUrl(configuredUrl || 'https://local-spider.invalid/', configOrigin);
  const url = local && base.pathname.endsWith('/') ? resolveSourceHttpUrl(encodeURIComponent(local.name), base) : base;
  if (!scriptSuffix(input.runtime).test(url.pathname)) throw new Error('扩展地址与所选运行时不匹配。');
  const ruleAddress = input.rule?.trim();
  if (input.runtime === 'drpy' && !local && !ruleAddress) throw new Error('请填写 Drpy 规则地址。');
  const rule = input.runtime === 'drpy' && ruleAddress ? checkedUrl(ruleAddress, configOrigin).href : undefined;
  return { runtime: input.runtime, url: url.href, rule, ext: input.ext, localFile: local };
}

export function readScriptOverride(source: MovieSourceRecord): ScriptOverride | undefined {
  const data = parse(source.script_override_json);
  if (typeof data.url !== 'string' || typeof data.enabled !== 'boolean' ||
      typeof data.runtime !== 'string' || (!isScript(data.runtime) && !isEndpoint(data.runtime) &&
        !isFormat(data.runtime) && !isRouteMode(data.runtime))) return;
  if (data.localFile) {
    const file = object(data.localFile);
    if (typeof file.name !== 'string' || typeof file.text !== 'string') return;
  }
  return data as ScriptOverride;
}

function declaredExtension(source: MovieSourceRecord): ScriptExtension | undefined {
  const entry = object(parse(source.raw_json).script);
  if (typeof entry.url !== 'string' ||
      (entry.runtime !== 'javascript' && entry.runtime !== 'python' && entry.runtime !== 'drpy')) return;
  try {
    return validateScriptExtension({
      url: entry.url, runtime: entry.runtime, ext: entry.ext, rule: typeof entry.rule === 'string' ? entry.rule : undefined,
    }, source.subscription_config_origin_url);
  } catch {
    return;
  }
}

export function effectiveScriptSource(source: MovieSourceRecord): MovieSourceRecord {
  const override = readScriptOverride(source);
  if (!override?.enabled) {
    const raw = parse(source.raw_json);
    const file = object(raw.marcoPackageScript);
    if (typeof file.name === 'string' && typeof file.text === 'string' &&
        (file.runtime === 'javascript' || file.runtime === 'python' || file.runtime === 'drpy')) {
      return {
        ...source, api: 'https://local-spider.invalid/' + (typeof file.path === 'string' ? file.path : file.name)
          .split('/').map(encodeURIComponent).join('/'), api_kind: file.runtime,
        site_type: 3, ext_json: JSON.stringify(file.ext ?? null), local_script_text: file.text,
        local_engine_text: typeof file.engine === 'string' ? file.engine : undefined,
        local_engine_path: typeof file.enginePath === 'string' ? file.enginePath : undefined,
        local_script_path: typeof file.path === 'string' ? file.path : undefined,
        local_script_bundle_id: typeof raw.marcoPackageScriptBundleId === 'number' ? raw.marcoPackageScriptBundleId : undefined,
      };
    }
  }
  const extension = override?.enabled ? override : declaredExtension(source);
  if (!extension) {
    const normalized = asCspSource(source);
    return packSource(normalized, activePacks()) ?? normalized;
  }

  if (isRouteMode(extension.runtime)) return { ...asCspSource(source), csp_route:extension.runtime };
  if (isFormat(extension.runtime) || isEndpoint(extension.runtime)) {
    const config: Record<string, unknown> = {};
    if (extension.runtime === 't4') {
      config.t4Mode = extension.t4Mode === 'legacy' ? 'legacy' : 'standard';
      if (source.site_type === 4 && source.api_kind === 'http-api' && source.api === extension.url) {
        const original = parse(source.raw_json);
        config.headers = original.headers ?? original.header;
      }
    }
    const mapped = dataSource(source,extension.runtime,extension.url,extension.ext,config);
    if (extension.runtime === 't4' && source.api === extension.url) {
      mapped.subscription_config_origin_url = source.subscription_config_origin_url || extension.url;
    }
    return mapped;
  }
  const ext = extension.runtime === 'drpy' ? extension.rule : extension.ext;
  const assets = override?.enabled ? {} : readZipExtAssets(source);
  // Script hosts can differ from a subscription's original provider. Keep its
  // credentials and custom headers out of requests made by the replacement.
  return {
    ...source,
    api: extension.url,
    api_kind: extension.runtime,
    site_type: 3,
    ext_json: ext === undefined ? null : JSON.stringify(ext),
    raw_json: JSON.stringify({ marcoPackageExt: Object.keys(assets).length ? assets : undefined }),
    local_script_text: extension.localFile?.text.replace(/^\uFEFF/, ''),
  };
}

