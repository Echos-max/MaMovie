import type { MovieSourceRecord } from '../types/subscription';
import type {
  SourceAdapterId,
  SourceCapabilities,
  SourceCapability,
  SourceCapabilityState,
  SourceRuntimeInfo,
} from '../types/source-adapter';
import { getSourceAdapter } from './source-adapters';
import { effectiveScriptSource } from './script-extension-config';
import { activePacks, hasUnavailableCatPawPack } from './adapter-packs';

function createState(
  status: SourceCapabilityState['status'],
  reason: string | null = null,
): SourceCapabilityState {
  return { status, reason };
}

function createUnavailableCapabilities(
  status: SourceCapabilityState['status'],
  reason: string,
): SourceCapabilities {
  return {
    catalog: createState(status, reason),
    search: createState(status, reason),
    detail: createState(status, reason),
    playback: createState(status, reason),
  };
}

function getAdapterUnavailableReason(adapterId: SourceAdapterId): {
  status: SourceCapabilityState['status'];
  reason: string;
} {
  switch (adapterId) {
    case 'tvbox-http':
      return {
        status: 'pending',
        reason: 'TVBox HTTP API 适配器尚未注册。',
      };
    case 'javascript':
      return {
        status: 'pending',
        reason: 'JavaScript Spider 适配器尚未注册，无法调用 QuickJS。',
      };
    case 'catpaw':
      return { status: 'pending', reason: 'CatPawOpen 点播适配器尚未注册。' };
    case 'drpy':
      return {
        status: 'pending',
        reason: 'Drpy 适配器尚未注册或当前配置缺少远程 ext 规则地址。',
      };
    case 'python':
      return {
        status: 'pending',
        reason: 'Python Spider 适配器尚未注册，无法调用 CPython。',
      };
    case 'csp':
      return {
        status: 'pending',
        reason: 'CSP 插件尚未逐个移植到 iOS；请先选择具体 csp_ 类名进行独立移植，Android JAR/DEX 不会在 iPhone 上直接执行。',
      };
    case 'java-plugin':
      return {
        status: 'unsupported',
        reason: '请在影视源与扩展管理中检查 JAR/DEX，并选择可信的 CatVod 入口类。',
      };
    case 'external-code':
      return {
        status: 'unsupported',
        reason: '旧版未细分类型的外部代码不会自动执行，请重新导入明确类型的脚本地址。',
      };
    default:
      return {
        status: 'unsupported',
        reason: '无法识别此影视源类型。',
      };
  }
}

/**
 * 将订阅记录映射到统一的运行时适配器。
 * 初见影视的历史 Python 路径是一个已知特例，继续映射到专用 CJYS 适配器。
 */
export function resolveAdapterId(
  source: MovieSourceRecord,
): SourceAdapterId {
  if (
    (source.api_kind === 'python' || source.api_kind === 'external-code') &&
    source.api.trim().replace(/\\/g, '/') === './py/初见影视.py'
  ) {
    return 'cjys';
  }

  switch (source.api_kind) {
    case 'http-api':
      return 'tvbox-http';
    case 'media-playlist':
      return 'media-playlist';
    case 'telegram':
      return 'telegram';
    case 'csp-plugin':
      return 'csp';
    case 'javascript':
      return 'javascript';
    case 'catpaw':
      return 'catpaw';
    case 'drpy':
      return 'drpy';
    case 'python':
      return 'python';
    case 'java-plugin':
      return 'java-plugin';
    case 'external-code':
      return 'external-code';
    default:
      return 'unknown';
  }
}

function hasOperation(
  adapter: NonNullable<ReturnType<typeof getSourceAdapter>>,
  capability: SourceCapability,
): boolean {
  switch (capability) {
    case 'catalog':
      return typeof adapter.getCatalog === 'function';
    case 'search':
      return typeof adapter.search === 'function';
    case 'detail':
      return typeof adapter.getDetail === 'function';
    case 'playback':
      return typeof adapter.getPlayback === 'function';
  }
}

function reconcileAdapterCapabilities(
  adapter: NonNullable<ReturnType<typeof getSourceAdapter>>,
  source: MovieSourceRecord,
): SourceCapabilities {
  const declared = adapter.getCapabilities(source);
  const capabilities: SourceCapabilities = {
    catalog: { ...declared.catalog },
    search: { ...declared.search },
    detail: { ...declared.detail },
    playback: { ...declared.playback },
  };

  const capabilityNames: SourceCapability[] = [
    'catalog',
    'search',
    'detail',
    'playback',
  ];

  for (const capability of capabilityNames) {
    const state = capabilities[capability];
    if (state.status !== 'supported') continue;

    if (!hasOperation(adapter, capability)) {
      capabilities[capability] = createState(
        'unsupported',
        `适配器「${adapter.id}」声明支持${capability}，但没有实现对应操作。`,
      );
    }
  }

  return capabilities;
}

/**
 * 返回统一的运行时诊断信息。
 * 状态会同时校验适配器注册、配置支持情况、能力声明及实际方法是否存在，
 * 避免 UI 显示“支持”但调用时才发现操作没有实现。
 */
export function getSourceRuntimeInfo(
  record: MovieSourceRecord,
  source = effectiveScriptSource(record),
): SourceRuntimeInfo {
  const adapterId = resolveAdapterId(source);
  const adapter = getSourceAdapter(adapterId);
  let capabilities: SourceCapabilities;

  if (!adapter) {
    const unavailable = getAdapterUnavailableReason(adapterId);
    capabilities = createUnavailableCapabilities(
      unavailable.status,
      unavailable.reason,
    );
  } else {
    try {
      if (!adapter.supports(source)) {
        capabilities = createUnavailableCapabilities(
          'unsupported',
          `适配器「${adapterId}」已注册，但不支持当前片源配置。`,
        );
      } else {
        capabilities = reconcileAdapterCapabilities(adapter, source);
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      capabilities = createUnavailableCapabilities(
        'unsupported',
        `读取适配器能力失败：${message}`,
      );
    }
  }

  if (source.api_kind === 'csp-plugin' && !source.csp_route && !source.adapter_pack_name &&
      capabilities.catalog.status !== 'supported' &&
      hasUnavailableCatPawPack(record, activePacks())) {
    capabilities = createUnavailableCapabilities('pending', '扩展包已匹配此片源，需要安装包含 CatPawOpen Node 运行时的版本。');
  }

  return {
    sourceId: source.id,
    sourceName: source.name,
    adapterId,
    adapterRegistered: Boolean(adapter),
    capabilities,
  };
}
