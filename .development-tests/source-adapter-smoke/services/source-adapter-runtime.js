"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.SourceAdapterError = void 0;
exports.getSourceCatalog = getSourceCatalog;
exports.searchSourceMovies = searchSourceMovies;
exports.getSourceMovieDetail = getSourceMovieDetail;
exports.getSourcePlayback = getSourcePlayback;
const source_adapters_1 = require("./source-adapters");
const source_capabilities_1 = require("./source-capabilities");
class SourceAdapterError extends Error {
    code;
    constructor(code, message) {
        super(message);
        this.code = code;
        this.name = 'SourceAdapterError';
    }
}
exports.SourceAdapterError = SourceAdapterError;
function requireAdapter(source, capability) {
    const adapterId = (0, source_capabilities_1.resolveAdapterId)(source.api_kind);
    const adapter = (0, source_adapters_1.getSourceAdapter)(adapterId);
    if (!adapter) {
        throw new SourceAdapterError('ADAPTER_NOT_FOUND', `片源「${source.name}」对应的 ${adapterId} 适配器尚未注册。`);
    }
    if (!adapter.supports(source)) {
        throw new SourceAdapterError('SOURCE_NOT_SUPPORTED', `当前适配器不支持片源「${source.name}」的配置。`);
    }
    const capabilityState = adapter.getCapabilities(source)[capability];
    if (capabilityState.status !== 'supported') {
        throw new SourceAdapterError('CAPABILITY_UNAVAILABLE', capabilityState.reason ??
            `片源「${source.name}」暂不支持此功能。`);
    }
    return adapter;
}
async function getSourceCatalog(source, query = {}) {
    const adapter = requireAdapter(source, 'catalog');
    if (!adapter.getCatalog) {
        throw new SourceAdapterError('OPERATION_NOT_IMPLEMENTED', '适配器声明了目录能力，但尚未实现目录查询。');
    }
    return adapter.getCatalog(source, query);
}
async function searchSourceMovies(source, query) {
    const adapter = requireAdapter(source, 'search');
    if (!adapter.search) {
        throw new SourceAdapterError('OPERATION_NOT_IMPLEMENTED', '适配器声明了搜索能力，但尚未实现搜索。');
    }
    return adapter.search(source, query);
}
async function getSourceMovieDetail(source, item) {
    const adapter = requireAdapter(source, 'detail');
    if (!adapter.getDetail) {
        throw new SourceAdapterError('OPERATION_NOT_IMPLEMENTED', '适配器声明了详情能力，但尚未实现详情查询。');
    }
    return adapter.getDetail(source, item);
}
async function getSourcePlayback(source, episode) {
    const adapter = requireAdapter(source, 'playback');
    if (!adapter.getPlayback) {
        throw new SourceAdapterError('OPERATION_NOT_IMPLEMENTED', '适配器声明了播放能力，但尚未实现播放地址解析。');
    }
    return adapter.getPlayback(source, episode);
}
