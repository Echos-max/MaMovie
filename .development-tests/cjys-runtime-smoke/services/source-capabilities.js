"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.resolveAdapterId = resolveAdapterId;
exports.getSourceRuntimeInfo = getSourceRuntimeInfo;
const source_adapters_1 = require("./source-adapters");
function createState(status, reason = null) {
    return { status, reason };
}
function createUnavailableCapabilities(status, reason) {
    return {
        catalog: createState(status, reason),
        search: createState(status, reason),
        detail: createState(status, reason),
        playback: createState(status, reason),
    };
}
function resolveAdapterId(source) {
    const normalizedApi = source.api.trim().replace(/\\/g, '/');
    if (source.api_kind === 'external-code' &&
        normalizedApi === './py/初见影视.py') {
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
function getSourceRuntimeInfo(source) {
    const adapterId = resolveAdapterId(source);
    const adapter = (0, source_adapters_1.getSourceAdapter)(adapterId);
    let capabilities;
    if (adapter && adapter.supports(source)) {
        capabilities = adapter.getCapabilities(source);
    }
    else if (adapter) {
        capabilities = createUnavailableCapabilities('unsupported', '当前适配器不支持此片源配置。');
    }
    else if (adapterId === 'tvbox-http') {
        capabilities = createUnavailableCapabilities('pending', 'HTTP API 适配器尚未接入，正在等待真实接口协议样本。');
    }
    else if (adapterId === 'csp') {
        capabilities = createUnavailableCapabilities('unsupported', '当前版本尚未提供 CSP 插件运行环境。');
    }
    else if (adapterId === 'external-code') {
        capabilities = createUnavailableCapabilities('unsupported', '当前版本不会执行外部 JavaScript、Python 或其他脚本。');
    }
    else {
        capabilities = createUnavailableCapabilities('unsupported', '无法识别此片源类型。');
    }
    return {
        sourceId: source.id,
        sourceName: source.name,
        adapterId,
        adapterRegistered: Boolean(adapter),
        capabilities,
    };
}
