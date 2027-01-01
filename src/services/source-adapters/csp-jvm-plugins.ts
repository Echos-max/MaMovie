import type { MovieSourceRecord } from '../../types/subscription';
import { archiveDeclaration, resolveCspArchive } from './csp-archive';
import { serializeSpiderExtension } from './spider-extension';
import { readZipExtFileIds, resolveZipExtConfig } from './zip-ext';
import { scriptByteLength } from './script-download';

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
  supportsZipExtFiles?(): boolean;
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

type PreparationState = { phase: 'checking' | 'ready' | 'failed'; at: number; summary: string };
const preparationStates = new Map<string, PreparationState>();
const retryDelay = 15_000;
function rememberPreparation(binding: string, phase: PreparationState['phase'], summary: string) {
  preparationStates.delete(binding);
  preparationStates.set(binding, { phase, at: Date.now(), summary });
  if (preparationStates.size > 256) preparationStates.delete(preparationStates.keys().next().value!);
}
export function cspPreparationState(source: MovieSourceRecord) {
  const target = pluginTarget(source);
  return target && preparationStates.get(target.binding);
}
function autoPrepareAllowed(target: NonNullable<ReturnType<typeof pluginTarget>>) {
  return Boolean(target.packageArchiveId || (target.archiveUrl && /^[a-f0-9]{32}$/i.test(target.md5)));
}
function safePreparationError(error: unknown) {
  const message = error instanceof Error ? error.message : '';
  if (/缺少此片源入口/.test(message)) return '订阅声明的插件包缺少此片源入口。';
  if (/MD5|SHA-256|校验|checksum/i.test(message)) return '插件校验失败，请检查订阅版本。';
  if (/timeout|超时/i.test(message)) return '插件准备超时，请稍后重试。';
  if (/HTTP\s*([45]\d{2})/i.test(message)) return '插件下载失败，请检查订阅地址。';
  return '插件准备失败，请在插件管理中重新检查。';
}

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
  const packageArchiveId = declared && Number.isSafeInteger(site?.marcoPackageArchiveId) && site.marcoPackageArchiveId > 0
    ? Number(site.marcoPackageArchiveId) : undefined;
  const localPackage = !archive && !source.subscription_config_origin_url && declared?.expectedMd5 &&
    /^(?:\.\/)?[\w.-]+(?:\/[\w.-]+)*$/u.test(declared.address);
  if (!archive && !localPackage && !packageArchiveId && site?.jar && (/^https?:/i.test(String(site.jar)) || /;md5;/i.test(String(site.jar)))) return;
  const className = unknown ? '' : prefix + name;
  const archiveUrl = packageArchiveId ? '' : archive?.archiveUrl ?? '';
  const md5 = archive?.expectedMd5 ?? (localPackage || packageArchiveId ? declared?.expectedMd5 : '') ?? '';
  const packageLocation = packageArchiveId ? 'subscription-zip:' + packageArchiveId : archiveUrl ||
    (localPackage ? declared?.address ?? '' : '');
  const files = readZipExtFileIds(record);
  const extFiles = Object.keys(files).length ? files : undefined;
  const inlineConfig = serializeSpiderExtension(record, true);
  const config = extFiles && (site.extMode === 'file' || scriptByteLength(inlineConfig) > 48 * 1024)
    ? serializeSpiderExtension(record) : inlineConfig;
  const binding = JSON.stringify({ subscriptionId: record.subscription_id, sourceId: record.id, siteKey: record.site_key,
    className, archiveUrl: packageArchiveId ? packageLocation : archiveUrl || String(site?.jar ?? 'local'), md5, config, extFiles,
    subscriptionOrigin: record.subscription_config_origin_url ?? '' });
  return { className, archiveUrl, md5, binding, packageLocation, packageArchiveId, config, extFiles };
}

export function pluginState(source: MovieSourceRecord) {
  const target = pluginTarget(source);
  const module = jvmModule();
  if (!target || !module || !target.className) return;
  const { className, archiveUrl, md5, binding, config, extFiles } = target;
  const hash = module.trustedPluginFingerprint?.(binding);
  if (hash && module.invokeTrustedPlugin && (!extFiles || module.supportsZipExtFiles?.())) return {
    origin: 'device' as const, fingerprint: hash,
    invoke: async (...args: CallArgs) => {
      if (!extFiles) return module.invokeTrustedPlugin!(binding, ...args);
      await (await import('./jvm-zip-ext')).prepareJvmZipExt(source, extFiles);
      return module.invokeTrustedPlugin!(binding, ...args);
    },
  };
  if (module.invokeBundledPlugin && module.supportsBundledPlugin?.(className, archiveUrl, md5)) return {
    origin: 'bundle' as const,
    invoke: async (...args: CallArgs) => {
      const extension = extFiles
        ? resolveZipExtConfig(config, await (await import('./jvm-zip-ext')).prepareJvmZipExt(source, extFiles))
        : config;
      return module.invokeBundledPlugin!(className, archiveUrl, md5, extension, ...args);
    },
  };
}

export function cspJvmUnavailableReason(source: MovieSourceRecord): string | undefined {
  const target = pluginTarget(source);
  if (!target?.packageLocation) return;
  const module = jvmModule();
  if (!module) return '当前安装包未包含可执行 Android JAR/DEX 的 JVM 模块。';
  if (target.extFiles && !module.supportsZipExtFiles?.()) {
    return '此插件的 ZIP 附件需要新版 development-jvm 安装包。';
  }
  if (!module.trustedPluginFingerprint || !module.invokeTrustedPlugin ||
      !module.inspectPlugin || !module.enableTrustedPlugin) {
    return '当前 JVM 模块缺少执行订阅插件所需的接口。';
  }
  if (!target.archiveUrl && !target.packageArchiveId) return '请手动选择并信任此片源的本地插件。';
  if (!autoPrepareAllowed(target)) return '远程插件未声明完整校验值，请在插件管理中检查并手动信任。';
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
  return Boolean(target && autoPrepareAllowed(target) && (target.className || target.packageArchiveId) && (target.archiveUrl || target.packageArchiveId) &&
    module?.inspectPlugin && module.enableTrustedPlugin && module.trustedPluginFingerprint && module.invokeTrustedPlugin &&
    (!target.extFiles || module.supportsZipExtFiles?.()));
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
  if (!target || (!url && !target.packageArchiveId)) throw new Error('订阅没有提供可用的插件链接，请选择本地文件。');
  const inspect = (location: string) => module.inspectPlugin!(location, target.md5);
  let info: Inspection;
  try {
    const reply = url ? await inspect(url) : await (await import('../subscription-archive-storage'))
      .withSubscriptionArchive(source.subscription_id, target.packageArchiveId!, inspect);
    info = JSON.parse(reply) as Inspection;
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error;
    throw new Error('无效的插件检查结果。');
  }
  if (!info || !/^[a-f0-9]{64}$/i.test(info.sha256) || !Number.isSafeInteger(info.size) ||
      info.size <= 0 || !Array.isArray(info.classes) || !info.classes.length || info.classes.length > 4096 ||
      !info.classes.every(name => typeof name === 'string' && /^com\.github\.catvod\.spider\.[A-Za-z_$][\w$]*$/.test(name))) {
    throw new Error('无效的插件检查结果。');
  }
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
  if (!module?.inspectPlugin || !module.enableTrustedPlugin || !module.trustedPluginFingerprint || !module.invokeTrustedPlugin) {
    report.skipped = all.length;
    return report;
  }

  const groups = new Map<string, { source: MovieSourceRecord; target: NonNullable<ReturnType<typeof pluginTarget>> }[]>();
  for (const source of all) {
    if (source.csp_route === 'builtin' || source.csp_route === 'gateway') {
      report.skipped += 1;
      continue;
    }
    if (pluginState(source)) {
      report.skipped += 1;
      continue;
    }
    const target = pluginTarget(source);
    if (!target || !autoPrepareAllowed(target) || (!target.archiveUrl && !target.packageArchiveId) || (!target.className && !target.packageArchiveId)
      || (target.extFiles && !module.supportsZipExtFiles?.())) {
      report.skipped += 1;
      continue;
    }
    const key = `${target.packageArchiveId ? target.packageLocation : target.archiveUrl}\n${target.md5}`;
    const previous = preparationStates.get(target.binding);
    if (previous?.phase === 'failed' && Date.now() - previous.at < retryDelay) {
      report.failed.push({sourceId: source.id, archiveUrl: target.archiveUrl, error: previous.summary});
      continue;
    }
    const group = groups.get(key) ?? [];
    group.push({ source, target });
    groups.set(key, group);
  }

  for (const group of groups.values()) {
    for (const { target } of group) rememberPreparation(target.binding, 'checking', '正在下载并检查插件。');
    try {
      // The archive may contain only some of the classes listed in the subscription.
      const info = await inspectCspPlugin(group[0].source);
      const classes = new Set(info.classes);
      const bindings = [];
      for (const { source, target } of group) {
        const resolved = !target.className && info.classes.length === 1 ? pluginTarget(source, info.classes[0]) : target;
        if (resolved && classes.has(resolved.className)) bindings.push(resolved.binding);
        else {
          const error = '订阅声明的插件包缺少此片源入口。';
          rememberPreparation(target.binding, 'failed', error);
          report.failed.push({ sourceId: source.id, archiveUrl: target.archiveUrl, error });
        }
      }
      if (!bindings.length) continue;
      await enableCspPlugin(info, bindings);
      for (const binding of bindings) rememberPreparation(binding, 'ready', '插件校验和绑定成功，尚未试播。');
      report.enabled += bindings.length;
    } catch (error) {
      for (const { source, target } of group) {
        if (report.failed.some(failure => failure.sourceId === source.id)) continue;
        const summary = safePreparationError(error);
        rememberPreparation(target.binding, 'failed', summary);
        report.failed.push({ sourceId: source.id, archiveUrl: target.archiveUrl, error: summary });
      }
    }
  }
  return report;
}

export async function revokeCspPlugin(sourceId: number, subscriptionId = 0) {
  await jvmModule()?.revokeTrustedPlugin?.(sourceId, subscriptionId);
}
