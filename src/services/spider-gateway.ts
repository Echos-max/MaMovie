import type { MovieSourceRecord } from '../types/subscription';
import { resolveSourceHttpUrl } from './source-http-url';
import { resolveCspArchive } from './source-adapters/csp-archive';
import { readBoundedSourceText } from './source-response';
import { attachOperationAbort, operationTimeout, sourceOperation, checkSourceOperation } from './source-operation';

const protocol = 'marco-spider-gateway-v1';
const storageKey = 'marco.spider.gateway.v1';
const maxResponse = 8 * 1024 * 1024;
export type GatewaySettings = {
  baseUrl: string; enabled: boolean; deviceName: string; engine: string;
  supportsNativeSo: boolean; hasToken: boolean;
};
type GatewayConnection = Omit<GatewaySettings, 'hasToken'> & { token: string; verificationId: string };
type GatewayAction = 'home' | 'homeVod' | 'category' | 'search' | 'detail' | 'play';
const text = (value: unknown) => typeof value === 'string' ? value.trim() : '';
const object = (value: unknown) => value && typeof value === 'object' && !Array.isArray(value)
  ? value as Record<string,unknown> : {};
const empty: GatewayConnection = {
  baseUrl: '', enabled: false, deviceName: '', engine: '', supportsNativeSo: false, token: '', verificationId: '',
};
let connection = empty;
let loading: Promise<void> | undefined;
let revision = 0;
const pending = new Set<AbortController>();

export function gatewayBaseUrl(address: string) {
  const url = resolveSourceHttpUrl(address);
  const host = url.hostname.toLowerCase();
  if (url.username || url.password || /[?#]/.test(address) || address.length > 512) {
    throw new Error('网关地址不能包含账户、参数或片段。');
  }
  const local = host === 'localhost' || host === '[::1]' || host.endsWith('.local') ||
    /^(?:127|10|192\.168|172\.(?:1[6-9]|2\d|3[01]))\./.test(host) && /^\d+\.\d+\.\d+\.\d+$/.test(host);
  if (url.protocol !== 'https:' && !local) throw new Error('请为公网网关使用 HTTPS。');
  return url.href.replace(/\/+$/, '');
}

export function gatewayRevision() { return revision; }
const newVerificationId = () => Date.now().toString(36) + '-' + Math.random().toString(36).slice(2);
export function gatewayVerificationRevision() { return connection.enabled ? connection.verificationId : 'disabled'; }

export function gatewaySettings(): GatewaySettings {
  const { token, verificationId: _verificationId, ...settings } = connection;
  return { ...settings, hasToken: !!token };
}

function switchConnection(value: GatewayConnection) {
  ++revision;
  connection = value;
  for (const controller of pending) controller.abort();
  pending.clear();
}

export async function loadGatewaySettings(): Promise<GatewaySettings> {
  if (!loading) {
    const start = revision;
    loading = (async () => {
      try {
        const store = await import('expo-secure-store');
        const value = await store.getItemAsync(storageKey);
        if (!value || start !== revision) return;
        const saved = object(JSON.parse(value));
        const baseUrl = gatewayBaseUrl(text(saved.baseUrl));
        switchConnection({
          baseUrl, enabled: saved.enabled === true, token: text(saved.token),
          deviceName: text(saved.deviceName), engine: text(saved.engine),
          supportsNativeSo: saved.supportsNativeSo === true,
          verificationId: /^[a-z0-9-]{1,64}$/.test(text(saved.verificationId)) ? text(saved.verificationId) : newVerificationId(),
        });
      } catch {
        // Older development clients have no SecureStore. Local ports still work.
        if (start === revision) connection = empty;
      }
    })();
  }
  await loading;
  return gatewaySettings();
}

async function persist(value: GatewayConnection) {
  value = { ...value, verificationId: value.baseUrl ? newVerificationId() : '' };
  const store = await import('expo-secure-store');
  if (!value.baseUrl) await store.deleteItemAsync(storageKey);
  else await store.setItemAsync(storageKey, JSON.stringify(value), { keychainAccessible: store.WHEN_UNLOCKED_THIS_DEVICE_ONLY });
  switchConnection(value);
  return gatewaySettings();
}

async function request(config: GatewayConnection, body?: Record<string,unknown>, source?: MovieSourceRecord) {
  const address = config.baseUrl + '/marco-gateway/v1/' + (body ? 'invoke' : 'health');
  const headers: Record<string,string> = { Accept: 'application/json', 'X-Marco-Gateway-Protocol': protocol };
  if (config.token) headers.Authorization = 'Bearer ' + config.token;
  if (body) headers['Content-Type'] = 'application/json; charset=utf-8';
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), source ? operationTimeout(source,20000) : body ? 20000 : 6500);
  pending.add(controller);
  const detach = attachOperationAbort(source && sourceOperation(source)?.signal, () => controller.abort());
  try {
    const response = await fetch(address, {
      headers, method: body ? 'POST' : 'GET', body: body ? JSON.stringify(body) : undefined,
      signal: controller.signal, redirect: 'error', credentials: 'omit',
    }).catch(() => { throw new Error('无法连接 Spider 网关，请检查地址、网络和本地网络权限。'); });
    if (response.redirected || (response.url && response.url !== address)) throw new Error('网关不允许重定向。');
    if (!response.ok) throw new Error('网关请求失败，HTTP ' + response.status + '。');
    const result = await readBoundedSourceText(response,maxResponse,'网关响应超过 8 MB。');
    if (controller.signal.aborted) throw new Error();
    let value: unknown;
    try { value = JSON.parse(result); } catch { throw new Error('网关返回的内容不是 JSON。'); }
    const doc = object(value);
    if (doc.ok === false || doc.success === false || (doc.error && !doc.result && !doc.data)) {
      throw new Error('网关未能处理本次请求，请在网关端查看原因。');
    }
    if (doc.protocol !== undefined && doc.protocol !== protocol) throw new Error('网关协议版本不匹配。');
    if (!body && doc.protocol !== protocol) throw new Error('该地址未声明 marco-spider-gateway-v1 协议。');
    return value;
  } catch (error) {
    if (controller.signal.aborted) throw new Error('网关请求已取消或超时。');
    throw error;
  } finally {
    pending.delete(controller);
    clearTimeout(timer);
    detach();
  }
}

/** Health checks only contact the chosen gateway, never send subscription data. */
export async function checkGateway(address: string, inputToken: string, enable = false) {
  await loadGatewaySettings();
  const baseUrl = gatewayBaseUrl(address);
  const token = inputToken.trim() || (connection.baseUrl === baseUrl ? connection.token : '');
  if (token.length > 768 || /[^\x21-\x7E]/.test(token)) throw new Error('请检查网关令牌。');
  const next = { ...empty, baseUrl, token, enabled: enable };
  const start = Date.now();
  const health = object(await request(next));
  const elapsed = Date.now() - start;
  next.deviceName = text(health.deviceName ?? health.name).slice(0, 60) || new URL(baseUrl).hostname;
  next.engine = text(health.engine).slice(0, 48);
  next.supportsNativeSo = health.supportsNativeSo === true;
  if (enable) await persist(next);
  return { deviceName: next.deviceName, engine: next.engine, supportsNativeSo: next.supportsNativeSo, elapsed };
}

export async function disconnectGateway(forget = false) {
  await loadGatewaySettings();
  return persist(forget ? empty : { ...connection, enabled: false });
}

function decode(value: string | null) {
  try { return JSON.parse(value || 'null') as unknown; } catch { return value; }
}

export function gatewayAvailable(source: MovieSourceRecord) {
  return connection.enabled && source.api_kind === 'csp-plugin' && /^csp_[\w$]+$/i.test(source.api) &&
    (!/Guard$/i.test(source.api) || connection.supportsNativeSo);
}

export async function invokeGateway(source: MovieSourceRecord, action: GatewayAction, params: Record<string,unknown>) {
  checkSourceOperation(source);
  if (!gatewayAvailable(source)) throw new Error('当前片源没有可用的 Spider 网关。');
  const config = connection;
  const raw = object(decode(source.raw_json));
  const archive = resolveCspArchive(source);
  const jar = archive ? archive.archiveUrl + (archive.expectedMd5 ? ';md5;' + archive.expectedMd5 : '') : text(raw.jar);
  const value = await request(config, {
    protocol, action,
    site: {
      key: source.site_key, name: source.name, api: source.api, type: source.site_type ?? 3,
      ext: decode(source.ext_json) ?? '', jar, spider: text(raw.spider) || jar, playUrl: text(raw.playUrl),
    }, params,
  }, source);
  checkSourceOperation(source);
  if (config !== connection) throw new Error('网关设置已更改，请重新加载。');
  const doc = object(value);
  const result = doc.result ?? (doc.list || doc.class ? value : doc.data) ?? value;
  return typeof result === 'string' ? decode(result) : result;
}
