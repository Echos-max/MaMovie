"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.cjysAdapter = void 0;
const cjys_client_1 = require("./cjys-client");
const cjys_parser_1 = require("./cjys-parser");
const CATEGORY_IDS = new Set([
    '1',
    '15',
    '30',
    '47',
    '24',
    '63',
]);
const DEFAULT_PAGE_SIZE = 20;
const MAX_PAGE_SIZE = 60;
const PLAYBACK_USER_AGENT = 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) ' +
    'AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 ' +
    'Mobile/15E148 Safari/604.1';
function isCjysSource(source) {
    return (source.api_kind === 'external-code' &&
        source.api.trim().replace(/\\/g, '/') === './py/初见影视.py');
}
function normalizePage(value) {
    if (!Number.isFinite(value))
        return 1;
    return Math.max(1, Math.floor(value ?? 1));
}
function normalizePageSize(value) {
    if (!Number.isFinite(value))
        return DEFAULT_PAGE_SIZE;
    return Math.max(1, Math.min(MAX_PAGE_SIZE, Math.floor(value ?? DEFAULT_PAGE_SIZE)));
}
function encodeSegment(value) {
    return encodeURIComponent(value?.trim() ?? '');
}
function buildCategoryPath(query) {
    const categoryId = query.categoryId?.trim() || '1';
    if (!CATEGORY_IDS.has(categoryId)) {
        throw new Error(`初见影视暂不支持此分类：${categoryId}`);
    }
    const filters = query.filters ?? {};
    const segments = Array(12).fill('');
    segments[0] = categoryId;
    segments[1] = encodeSegment(filters.area);
    segments[2] = encodeSegment(filters.by || 'time');
    segments[3] = encodeSegment(filters.class);
    segments[4] = encodeSegment(filters.lang);
    segments[5] = encodeSegment(filters.letter);
    segments[8] = String(normalizePage(query.page));
    segments[11] = encodeSegment(filters.year);
    return `/vodshow/${segments.join('-')}.html`;
}
function buildSearchPath(query) {
    const keyword = query.keyword?.trim();
    if (!keyword) {
        throw new Error('请输入搜索关键词。');
    }
    const segments = Array(14).fill('');
    segments[0] = encodeSegment(keyword);
    segments[10] = String(normalizePage(query.page));
    return `/vodsearch/${segments.join('-')}.html`;
}
function toMovieItem(source, item) {
    return {
        id: item.id,
        sourceId: source.id,
        sourceKey: source.site_key,
        title: item.title,
        posterUrl: item.posterUrl,
        detailUrl: item.detailUrl,
        year: item.year,
        remarks: item.remarks,
    };
}
function createListResult(source, html, page, pageSize) {
    const parsed = (0, cjys_parser_1.parseCjysList)(html, cjys_client_1.cjysClient.origin);
    const items = parsed.map((item) => toMovieItem(source, item));
    return {
        items,
        page,
        hasMore: items.length >= pageSize,
    };
}
function readString(record, keys) {
    for (const key of keys) {
        const value = record[key];
        if (typeof value === 'string' && value.trim()) {
            return value.trim();
        }
        if (typeof value === 'number' && Number.isFinite(value)) {
            return String(value);
        }
    }
    return null;
}
function collectSuggestItems(value, output, depth = 0) {
    if (depth > 6 || output.length >= 100)
        return;
    if (Array.isArray(value)) {
        for (const item of value) {
            collectSuggestItems(item, output, depth + 1);
        }
        return;
    }
    if (!value || typeof value !== 'object')
        return;
    const record = value;
    const id = readString(record, ['id', 'vod_id', 'vodId']);
    const title = readString(record, ['name', 'vod_name', 'title']);
    if (id && title) {
        output.push(record);
        return;
    }
    for (const child of Object.values(record)) {
        collectSuggestItems(child, output, depth + 1);
    }
}
function parseSuggestResponse(source, responseText) {
    try {
        const payload = JSON.parse(responseText);
        const records = [];
        collectSuggestItems(payload, records);
        const results = new Map();
        for (const record of records) {
            const id = readString(record, ['id', 'vod_id', 'vodId']);
            const title = readString(record, ['name', 'vod_name', 'title']);
            if (!id || !title)
                continue;
            const rawUrl = readString(record, ['url', 'vod_url', 'detail_url']);
            const detailUrl = rawUrl
                ? (0, cjys_parser_1.resolveCjysUrl)(rawUrl, cjys_client_1.cjysClient.origin)
                : (0, cjys_parser_1.resolveCjysUrl)(`/voddetail/${id}.html`, cjys_client_1.cjysClient.origin);
            if (!detailUrl || !/\/voddetail\/[^/?#]+\.html/i.test(detailUrl)) {
                continue;
            }
            const posterRaw = readString(record, [
                'pic',
                'vod_pic',
                'cover',
                'poster',
            ]);
            results.set(id, {
                id,
                sourceId: source.id,
                sourceKey: source.site_key,
                title,
                posterUrl: (0, cjys_parser_1.resolveCjysUrl)(posterRaw, cjys_client_1.cjysClient.origin),
                detailUrl,
                year: null,
                remarks: readString(record, [
                    'remarks',
                    'vod_remarks',
                    'note',
                ]),
            });
        }
        return Array.from(results.values());
    }
    catch {
        return (0, cjys_parser_1.parseCjysList)(responseText, cjys_client_1.cjysClient.origin)
            .map((item) => toMovieItem(source, item));
    }
}
async function searchMovies(source, query) {
    const keyword = query.keyword?.trim();
    if (!keyword) {
        throw new Error('请输入搜索关键词。');
    }
    const page = normalizePage(query.page);
    const pageSize = normalizePageSize(query.pageSize);
    const html = await cjys_client_1.cjysClient.getHtml(buildSearchPath(query));
    let items = (0, cjys_parser_1.parseCjysList)(html, cjys_client_1.cjysClient.origin)
        .map((item) => toMovieItem(source, item));
    if (page === 1 && items.length === 0) {
        const suggestUrl = `/index.php/ajax/suggest?mid=1&wd=${encodeURIComponent(keyword)}&limit=30`;
        const suggestResponse = await cjys_client_1.cjysClient.getHtml(suggestUrl);
        items = parseSuggestResponse(source, suggestResponse);
    }
    return {
        items,
        page,
        hasMore: items.length >= pageSize,
    };
}
async function getCatalog(source, query) {
    const page = normalizePage(query.page);
    const pageSize = normalizePageSize(query.pageSize);
    const html = await cjys_client_1.cjysClient.getHtml(buildCategoryPath(query));
    return createListResult(source, html, page, pageSize);
}
async function getDetail(source, item) {
    if (item.sourceId !== source.id) {
        throw new Error('影片与当前片源不匹配。');
    }
    const detailUrl = item.detailUrl ||
        (0, cjys_parser_1.resolveCjysUrl)(`/voddetail/${item.id}.html`, cjys_client_1.cjysClient.origin);
    if (!detailUrl) {
        throw new Error('影片详情地址无效。');
    }
    const html = await cjys_client_1.cjysClient.getHtml(detailUrl);
    const detail = (0, cjys_parser_1.parseCjysDetail)(html, detailUrl, cjys_client_1.cjysClient.origin);
    if (!detail) {
        throw new Error('无法解析初见影视影片详情。');
    }
    const episodes = detail.episodes.map((episode) => ({
        id: episode.id,
        name: episode.name,
        url: episode.url,
        lineId: episode.lineId,
        lineName: episode.lineName,
    }));
    return {
        id: detail.id,
        sourceId: source.id,
        sourceKey: source.site_key,
        title: detail.title,
        posterUrl: detail.posterUrl,
        overview: detail.overview,
        year: detail.year,
        episodes,
    };
}
async function getPlayback(source, episode) {
    if (!episode.url || episode.url.trim() !== episode.url) {
        throw new Error('播放地址无效。');
    }
    const playUrl = (0, cjys_parser_1.resolveCjysUrl)(episode.url, cjys_client_1.cjysClient.origin);
    if (!playUrl) {
        throw new Error('播放页面地址无效。');
    }
    const html = await cjys_client_1.cjysClient.getHtml(playUrl);
    const player = (0, cjys_parser_1.parseCjysPlayer)(html);
    if (!player) {
        throw new Error('未能从初见影视播放页面读取播放器配置。');
    }
    const resolvedMediaUrl = (0, cjys_parser_1.resolveCjysUrl)(player.url, cjys_client_1.cjysClient.origin);
    if (!resolvedMediaUrl) {
        throw new Error('播放器返回的视频地址无效。');
    }
    let mediaUrl;
    try {
        mediaUrl = new URL(resolvedMediaUrl);
    }
    catch {
        throw new Error('播放器返回的视频地址无效。');
    }
    if (mediaUrl.protocol !== 'https:' && mediaUrl.protocol !== 'http:') {
        throw new Error('播放器返回了不受支持的视频协议。');
    }
    const pathname = mediaUrl.pathname.toLowerCase();
    const supportedMedia = /\.(m3u8|mp4|m4v|mov|ts)$/i.test(pathname);
    if (!supportedMedia) {
        throw new Error('当前播放线路返回的不是直接视频地址，暂不支持调用外部解析服务。');
    }
    return {
        url: mediaUrl.toString(),
        headers: {
            Referer: `${cjys_client_1.cjysClient.origin}/`,
            'User-Agent': PLAYBACK_USER_AGENT,
        },
    };
}
exports.cjysAdapter = {
    id: 'cjys',
    supports(source) {
        return isCjysSource(source);
    },
    getCapabilities(source) {
        if (!isCjysSource(source)) {
            const unavailable = {
                status: 'unsupported',
                reason: '当前片源不是初见影视。',
            };
            return {
                catalog: unavailable,
                search: unavailable,
                detail: unavailable,
                playback: unavailable,
            };
        }
        const supported = {
            status: 'supported',
            reason: null,
        };
        return {
            catalog: supported,
            search: supported,
            detail: supported,
            playback: supported,
        };
    },
    getCatalog,
    search: searchMovies,
    getDetail,
    getPlayback,
};
