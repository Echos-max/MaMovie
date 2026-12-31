import type { MovieSourceRecord } from '../../types/subscription';
import { archiveDeclaration, resolveCspArchive } from './csp-archive';
import { serializeSpiderExtension } from './spider-extension';

type CallArgs = [operation: string, first: string, second: string, flag: boolean, filters: Record<string, string>, values: string[]];
export interface CspJvmModule {
  supportsBundledPlugin?(className: string, archiveUrl: string, expectedMd5: string): boolean;
  invokeBundledPlugin?(className: string, archiveUrl: string, expectedMd5: string, extension: string, ...args: CallArgs): Promise<string>;
  trustedPluginFingerprint?(binding: string): string;
  trustedPluginEntry?(sourceId: number): string;
  inspectPlugin?(location: string, expectedMd5: string): Promise<string>;
  enableTrustedPlugin?(fingerprint: string, bindings: string[]): Promise<void>;
  revokeTrustedPlugin?(sourceId: number, subscriptionId: number): Promise<void>;
  invokeTrustedPlugin?(binding: string, ...args: CallArgs): Promise<string>;
}

export interface CspPluginPreparationResult {
  enabled: number;
  skipped: number;
  failed: { sourceId: number; archiveUrl: string; error: string }[];
}

export type Inspection = { format: string; size: number; sha256: string; classes: string[]; androidNativeEntries?: number };
const prefix = 'com.github.catvod.spider.';
let loadModule: (() => CspJvmModule | null) | undefined;

export function setCspJvmModuleLoader(loader: () => CspJvmModule | null) { loadModule = loader; }
export function jvmModule() { return loadModule?.(); }

export function asCspSource(source: MovieSourceRecord, entry?: string) {
  if (source.api_kind !== 'java-plugin') return source;
  let site: Record<string, unknown> = {};
  try { site = JSON.parse(source.raw_json) || {}; } catch { /* An explicit user selection is still allowed. */ }
  const name = entry || site.className || site.spiderClass || site.class || jvmModule()?.trustedPluginEntry?.(source.id);
  if (typeof name !== 'string') return source;
  const short = name.replace(/^(?:com\.github\.catvod\.spider\.|csp_)/, '');
  if (!/^[A-Za-z_$][\w$]*$/.test(short)) return source;
  return {
    ...source, api_kind: 'csp-plugin' as const, api: 'csp_' + short,
    raw_json: JSON.stringify({ ...site, jar: source.api }),
  };
}

export function pluginTarget(record: MovieSourceRecord, selected?: string) {
  const source = asCspSource(record, selected);
  const unknown = source.api_kind === 'java-plugin';
  const candidate = unknown ? asCspSource(record, 'Pending') : source;
  const name = /^csp_([A-Za-z_$][\w$]*)$/i.exec(candidate.api)?.[1];
  if (!name || candidate.api_kind !== 'csp-plugin') return;
  const archive = resolveCspArchive(candidate);
  let site;
  try { site = JSON.parse(candidate.raw_json); } catch { return; }
  const declared = archiveDeclaration(site?.jar);
  const localPackage = !archive && !source.subscription_config_origin_url && declared?.expectedMd5 &&
    /^(?:\.\/)?[\w.-]+(?:\/[\w.-]+)*$/u.test(declared.address);
  if (!archive && !localPackage && site?.jar && (/^https?:/i.test(String(site.jar)) || /;md5;/i.test(String(site.jar)))) return;
  const className = unknown ? '' : prefix + name;
  const archiveUrl = archive?.archiveUrl ?? '';
  const md5 = archive?.expectedMd5 ?? (localPackage ? declared.expectedMd5 : '') ?? '';
  const binding = JSON.stringify({ subscriptionId: record.subscription_id, sourceId: record.id, siteKey: record.site_key,
    className, archiveUrl: archiveUrl || String(site?.jar ?? 'local'), md5, config: serializeSpiderExtension(record),
    subscriptionOrigin: record.subscription_config_origin_url ?? '' });
  return { className, archiveUrl, md5, binding, packageLocation: archiveUrl || (localPackage ? declared.address : '') };
}

export function pluginState(source: MovieSourceRecord) {
  const target = pluginTarget(source);
  const module = jvmModule();
  if (!target || !module || !target.className) return;
  const { className, archiveUrl, md5, binding } = target;
  const hash = module.trustedPluginFingerprint?.(binding);
  if (hash && module.invokeTrustedPlugin) return {
    origin: 'device' as const, fingerprint: hash,
    invoke: (...args: CallArgs) => module.invokeTrustedPlugin!(binding, ...args),
  };
  if (module.invokeBundledPlugin && module.supportsBundledPlugin?.(className, archiveUrl, md5)) return {
    origin: 'bundle' as const,
    invoke: (...args: CallArgs) => module.invokeBundledPlugin!(className, archiveUrl, md5, serializeSpiderExtension(source), ...args),
  };
}

/**
 * A remote archive can be prepared by the native plugin store. Capabilities use
 * this conservative prediction so a page opened during background preparation
 * can wait for that same work instead of requiring the viewer to reopen it.
 */
export function isCspPluginPreparable(source: MovieSourceRecord): boolean {
  if (pluginState(source)) return true;
  const target = pluginTarget(source);
  const module = jvmModule();
  return Boolean(target?.className && target.archiveUrl && module?.inspectPlugin && module.enableTrustedPlugin);
}

export async function ensurePluginState(source: MovieSourceRecord) {
  const ready = pluginState(source);
  if (ready) return ready;
  if (!isCspPluginPreparable(source)) return;
  const report = await prepareCspPlugins([source]);
  const state = pluginState(source);
  if (state) return state;
  throw new Error(report.failed[0]?.error ?? '当前片源没有匹配的可执行 CSP 插件。');
}

export async function inspectCspPlugin(source: MovieSourceRecord, localUrl?: string) {
  const target = pluginTarget(source);
  const module = jvmModule();
  if (!module?.inspectPlugin) throw new Error('请安装支持插件管理的 development-jvm 开发包。');
  const url = localUrl || target?.archiveUrl;
  if (!target || !url) throw new Error('订阅没有提供可用的插件链接，请选择本地文件。');
  const info = JSON.parse(await module.inspectPlugin(url, target.md5)) as Inspection;
  if (!Array.isArray(info.classes) || !/^[a-f0-9]{64}$/i.test(info.sha256)) throw new Error('无效的插件检查结果。');
  return info;
}

export function matchingBindings(source: MovieSourceRecord, all: MovieSourceRecord[], info: Inspection, entry?: string) {
  const current = pluginTarget(source, entry);
  if (!current || !info.classes.includes(current.className)) return [];
  const bindings = [current.binding];
  for (const candidate of all) {
    if (!current.packageLocation || candidate.subscription_id !== source.subscription_id || candidate.id === source.id) continue;
    const target = pluginTarget(candidate);
    if (target && target.packageLocation === current.packageLocation && target.md5 === current.md5 && info.classes.includes(target.className)) {
      bindings.push(target.binding);
    }
  }
  return bindings;
}

export async function enableCspPlugin(info: Inspection, bindings: string[]) {
  const module = jvmModule();
  if (!module?.enableTrustedPlugin || !bindings.length) throw new Error('没有找到与片源匹配的入口。');
  await module.enableTrustedPlugin(info.sha256, bindings);
}

/**
 * Prepares one archive at a time, then binds every matching source in the
 * supplied snapshot. Native code already owns download, MD5 verification and
 * the durable trust record; this layer only coordinates the asynchronous
 * inspection and binding steps.
 */
let preparationQueue: Promise<unknown> = Promise.resolve();

export function prepareCspPlugins(all: MovieSourceRecord[]): Promise<CspPluginPreparationResult> {
  // The native store keeps one staged inspection at a time. Serialize complete
  // preparation passes so two subscriptions cannot replace each other's stage.
  const current = preparationQueue.catch(() => undefined).then(() => prepareCspPluginsSerial(all));
  preparationQueue = current;
  return current;
}

async function prepareCspPluginsSerial(all: MovieSourceRecord[]): Promise<CspPluginPreparationResult> {
  const report: CspPluginPreparationResult = { enabled: 0, skipped: 0, failed: [] };
  const module = jvmModule();
  if (!module?.inspectPlugin || !module.enableTrustedPlugin) {
    report.skipped = all.length;
    return report;
  }

  const groups = new Map<string, { source: MovieSourceRecord; target: NonNullable<ReturnType<typeof pluginTarget>> }[]>();
  for (const source of all) {
    if (pluginState(source)) {
      report.skipped += 1;
      continue;
    }
    const target = pluginTarget(source);
    if (!target?.className || !target.archiveUrl) {
      report.skipped += 1;
      continue;
    }
    const key = `${target.archiveUrl}\n${target.md5}`;
    const group = groups.get(key) ?? [];
    group.push({ source, target });
    groups.set(key, group);
  }

  for (const group of groups.values()) {
    try {
      // The archive may contain only some of the classes listed in the subscription.
      const info = await inspectCspPlugin(group[0].source);
      const classes = new Set(info.classes);
      const bindings = [];
      for (const { source, target } of group) {
        if (classes.has(target.className)) bindings.push(target.binding);
        else report.failed.push({ sourceId: source.id, archiveUrl: target.archiveUrl, error: '订阅声明的插件包缺少此片源入口。' });
      }
      if (!bindings.length) continue;
      await enableCspPlugin(info, bindings);
      report.enabled += bindings.length;
    } catch (error) {
      for (const { source, target } of group) {
        if (report.failed.some(failure => failure.sourceId === source.id)) continue;
        report.failed.push({ sourceId: source.id, archiveUrl: target.archiveUrl,
          error: error instanceof Error ? error.message : String(error) });
      }
    }
  }
  return report;
}

export async function revokeCspPlugin(sourceId: number, subscriptionId = 0) {
  await jvmModule()?.revokeTrustedPlugin?.(sourceId, subscriptionId);
}
