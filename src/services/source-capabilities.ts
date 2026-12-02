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
  if (
    (source.api_kind === 'python' ||
      source.api_kind === 'external-code') &&
    source.api.trim().replace(/\\/g, '/') === './py/初见影视.py'
  ) {
    return 'cjys';
  }

  switch (source.api_kind) {
    case 'http-api':
      return 'tvbox-http';
    case 'csp-plugin':
      return 'csp';
    case 'javascript':
      return 'javascript';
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
  } else if (adapterId === 'javascript') {
    capabilities = createUnavailableCapabilities(
      'pending',
      'JavaScript \u{811a}\u{672c}\u{5df2}\u{8bc6}\u{522b}\u{ff0c}QuickJS \u{8fd0}\u{884c}\u{65f6}\u{5c1a}\u{672a}\u{63a5}\u{5165}\u{3002}',
    );
  } else if (adapterId === 'python') {
    capabilities = createUnavailableCapabilities(
      'pending',
      'Python \u{811a}\u{672c}\u{5df2}\u{8bc6}\u{522b}\u{ff0c}CPython \u{8fd0}\u{884c}\u{65f6}\u{5c1a}\u{672a}\u{63a5}\u{5165}\u{3002}',
    );
  } else if (adapterId === 'java-plugin') {
    capabilities = createUnavailableCapabilities(
      'unsupported',
      'JAR/CSP \u{63d2}\u{4ef6}\u{8fd0}\u{884c}\u{73af}\u{5883}\u{5c1a}\u{672a}\u{5b9e}\u{73b0}\u{3002}',
    );
  } else if (adapterId === 'external-code') {
    capabilities = createUnavailableCapabilities(
      'unsupported',
      '\u{65e7}\u{7248}\u{672a}\u{7ec6}\u{5206}\u{811a}\u{672c}\u{7c7b}\u{578b}\u{7684}\u{5916}\u{90e8}\u{4ee3}\u{7801}\u{5f53}\u{524d}\u{4e0d}\u{4f1a}\u{6267}\u{884c}\u{3002}',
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