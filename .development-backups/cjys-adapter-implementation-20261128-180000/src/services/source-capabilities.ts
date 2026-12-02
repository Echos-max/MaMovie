import type { MovieSourceRecord } from '../types/subscription';
import type {
  SourceAdapterId,
  SourceCapabilities,
  SourceCapabilityState,
  SourceRuntimeInfo,
} from '../types/source-adapter';
import { getSourceAdapter } from './source-adapters';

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

export function resolveAdapterId(
  source: MovieSourceRecord,
): SourceAdapterId {
  const normalizedApi = source.api.trim().replace(/\\/g, '/');

  if (
    source.api_kind === 'external-code' &&
    source.name.trim() === '初见影视.py' &&
    source.site_key.trim() === '初见影视.py' &&
    normalizedApi === './py/初见影视.py'
  ) {
    return 'cjys';
  }

  switch (source.api_kind) {
    case 'http-api':
      return 'tvbox-http';
    case 'csp-plugin':
      return 'csp';
    case 'external-code':
      return 'external-code';
    default:
      return 'unknown';
  }
}

export function getSourceRuntimeInfo(
  source: MovieSourceRecord,
): SourceRuntimeInfo {
  const adapterId = resolveAdapterId(source);
  const adapter = getSourceAdapter(adapterId);

  let capabilities: SourceCapabilities;

  if (adapter && adapter.supports(source)) {
    capabilities = adapter.getCapabilities(source);
  } else if (adapter) {
    capabilities = createUnavailableCapabilities(
      'unsupported',
      '当前适配器不支持此片源配置。',
    );
  } else if (adapterId === 'tvbox-http') {
    capabilities = createUnavailableCapabilities(
      'pending',
      'HTTP API 适配器尚未接入，正在等待真实接口协议样本。',
    );
  } else if (adapterId === 'csp') {
    capabilities = createUnavailableCapabilities(
      'unsupported',
      '当前版本尚未提供 CSP 插件运行环境。',
    );
  } else if (adapterId === 'external-code') {
    capabilities = createUnavailableCapabilities(
      'unsupported',
      '当前版本不会执行外部 JavaScript、Python 或其他脚本。',
    );
  } else {
    capabilities = createUnavailableCapabilities(
      'unsupported',
      '无法识别此片源类型。',
    );
  }

  return {
    sourceId: source.id,
    sourceName: source.name,
    adapterId,
    adapterRegistered: Boolean(adapter),
    capabilities,
  };
}