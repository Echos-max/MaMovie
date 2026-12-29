import type { MovieSourceRecord } from '../types/subscription';
import { parseConfigJson } from './config-json';
import { resolveSourceHttpUrl } from './source-http-url';

const formats = {
  xyq:'csp_XYQHiker',xpath:'csp_XPath',xbpq:'csp_XBPQ',xbiubiu:'csp_XBiubiu',hiker:'csp_Hiker',
} as const;
export type Format = keyof typeof formats;
export type Endpoint = 'json' | 'xml' | 't4' | 'maccms-html';
export type RouteMode = 'builtin' | 'gateway' | 'jvm';
export type DataMode = Format | Endpoint;

export const isFormat = (runtime:string):runtime is Format => Object.hasOwn(formats,runtime);
export const isEndpoint = (runtime:string):runtime is Endpoint =>
  runtime === 'json' || runtime === 'xml' || runtime === 't4' || runtime === 'maccms-html';
export const isRouteMode = (runtime:string):runtime is RouteMode =>
  runtime === 'gateway' || runtime === 'jvm' || runtime === 'builtin';

export function parseDataRule(text:string) {
  let parsed:unknown;
  try { parsed = parseConfigJson(text.trim()); }
  catch { throw new Error('请输入有效的规则 JSON。'); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || !Object.keys(parsed).length) {
    throw new Error('规则必须是非空的 JSON 对象。');
  }
  return parsed as Record<string,unknown>;
}

function checked(input:string, origin?:string | null) {
  const url = resolveSourceHttpUrl(input, origin);
  if (url.username || url.password) throw new Error('请移除地址中的账户和密码。');
  return url.href;
}

export function validateDataExtension(runtime:DataMode, input:string, ext:unknown, origin?:string | null) {
  const text = input.trim();
  if (isFormat(runtime)) {
    if (ext !== undefined) {
      if (typeof ext !== 'object' || !ext || Array.isArray(ext) || !Object.keys(ext).length) {
        throw new Error('请提供该站点的 JSON 规则对象。');
      }
      const url = text ? checked(text,origin) : origin || '';
      return {runtime,url,ext};
    }
    if (!text) throw new Error('请粘贴一份规则，或输入规则文件的地址。');
  }
  if (!text) throw new Error('请填写接口或网站地址。');
  const url = checked(text,origin);
  if (runtime === 'maccms-html') {
    const web = new URL(url);
    if (web.pathname !== '/' || web.search || web.hash) throw new Error('请输入 MacCMS 网站首页地址，不含路径和查询参数。');
  }
  return {runtime,url,ext};
}

export function dataSource(record:MovieSourceRecord, mode:DataMode, url:string, ext:unknown, raw:Record<string,unknown> = {}):MovieSourceRecord {
  const source = { ...record, raw_json:JSON.stringify(raw), local_script_text:undefined,
    subscription_yingxia_ports_json:null, subscription_config_origin_url:url || record.subscription_config_origin_url };
  if (isFormat(mode) || mode === 'maccms-html') {
    const config = isFormat(mode) ? (ext ?? url) : {protocol:'maccms-html',url,
      playback:(ext as {playback?:unknown}|undefined)?.playback === 'web-page' ? 'web-page' : 'direct'};
    return { ...source, api_kind:'csp-plugin', site_type:3, csp_route:'builtin',
      api:isFormat(mode)?formats[mode]:'csp_MacCmsHtml', ext_json:JSON.stringify(config) };
  }
  return {
    ...source, api_kind:'http-api', api:url, site_type:mode==='xml' ? 0 : mode==='t4' ? 4 : 1,
    ext_json:ext === undefined ? null : JSON.stringify(ext),
  };
}
