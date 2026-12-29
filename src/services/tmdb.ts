import { episodeCoordinates } from './episode-navigation';
import { parseWorkTitle, workSearchTerms } from './movie-identity';

const TOKEN_KEY = 'marco.tmdb.read-token';
const BASE_URL = 'https://api.themoviedb.org/3';
const IMAGE_BASE = 'https://image.tmdb.org/t/p/';
const ENV_TOKEN = process.env.EXPO_PUBLIC_TMDB_TOKEN?.trim();
const ENV_KEY = process.env.EXPO_PUBLIC_TMDB_API_KEY?.trim();

async function storedToken() {
    try {
        const store = await import('expo-secure-store');
        return await store.getItemAsync(TOKEN_KEY);
    } catch {
        return null;
    }
}

export async function tmdbAccount() {
    if (await storedToken()) return 'device';
    return ENV_TOKEN || ENV_KEY ? 'build' : 'none';
}

export async function setTmdbToken(value: string) {
    const store = await import('expo-secure-store');
    const token = value.trim().replace(/^Bearer\s+/i, '');
    if (!token) {
        await store.deleteItemAsync(TOKEN_KEY);
        return;
    }
    if (/\s/.test(token) || token.length > 2048) throw new Error('请检查 TMDB 读取令牌格式。');
    await tmdbFetch('/authentication', {}, undefined, token);
    await store.setItemAsync(TOKEN_KEY, token);
}

export interface TMDBMovie {
    id: number;
    title: string;
    overview: string;
    poster_path: string | null;
    backdrop_path: string | null;
    release_date: string;
    vote_average: number;
}

async function tmdbFetch(endpoint: string, params: Record<string, string> = {}, signal?: AbortSignal, tokenOverride?: string) {
    const token = tokenOverride || await storedToken() || ENV_TOKEN;
    if (!token && !ENV_KEY) throw new Error('请在设置的「影视资料」中添加 TMDB 读取令牌。');
    const url = new URL(BASE_URL + endpoint);
    url.searchParams.set('language', 'zh-CN');
    for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);
    const headers: Record<string, string> = { Accept: 'application/json' };
    if (token) headers.Authorization = 'Bearer ' + token;
    else if (ENV_KEY) url.searchParams.set('api_key', ENV_KEY);
    const controller = new AbortController();
    const abort = () => controller.abort();
    const timer = setTimeout(abort, 12000);
    signal?.addEventListener('abort', abort);
    if (signal?.aborted) abort();
    try {
        const response = await fetch(url.toString(), { signal: controller.signal, headers });
        if (response.status === 401) throw new Error('TMDB 读取令牌无效，请在设置中更新。');
        if (!response.ok) throw new Error('TMDB 请求失败，HTTP ' + response.status);
        return await response.json();
    } finally {
        clearTimeout(timer);
        signal?.removeEventListener('abort', abort);
    }
}

// 1. 获取热门电影 (用于海报墙)
export const fetchTrendingMovies = async (timeWindow: 'day' | 'week' = 'week'): Promise<{ results: TMDBMovie[] }> => {
    return tmdbFetch(`/trending/movie/${timeWindow}`);
};

// 2. 获取正在上映 (用于横向列表)
export const fetchNowPlaying = async (region = 'CN'): Promise<{ results: TMDBMovie[] }> => {
    return tmdbFetch('/movie/now_playing', { region });
};

// 3. 搜索电影
export const searchMovies = async (query: string, page = 1): Promise<{ results: TMDBMovie[] }> => {
    return tmdbFetch('/search/movie', { query, page: String(page) });
};

// 4. 拼接完整海报 URL
export const getPosterUrl = (path: string | null | undefined, size: string = 'w500') => {
    if (!path) return '';
    if (/^https?:\/\//i.test(path)) return path;
    return `${IMAGE_BASE}${size}${path}`;
};

// 5. 获取电影详情 (包含演职员、预告片)
export const fetchMovieDetails = async (id: string) => {
    // append_to_response=credits,videos 可以一次性把演员和预告片数据拿回来，避免多次请求
    return tmdbFetch(`/movie/${id}`, { append_to_response: 'credits,videos' });
};

type TmdbPerson = { id: number; name: string; profile_path: string | null; job?: string; character?: string };

export interface TmdbVodMetadata {
    id: number;
    mediaType: 'movie' | 'tv';
    logoPath?: string;
    seasons?: { season_number: number; name: string; episode_count: number; air_date?: string }[];
    overview?: string;
    release_date?: string;
    first_air_date?: string;
    poster_path?: string | null;
    backdrop_path?: string | null;
    production_countries?: { name: string }[];
    vote_average?: number;
    credits?: { cast: TmdbPerson[]; crew: TmdbPerson[] };
}

type Candidate = {
    id: number;
    media_type: 'movie' | 'tv';
    title?: string;
    name?: string;
    original_title?: string;
    original_name?: string;
    release_date?: string;
    first_air_date?: string;
};

type Logo = { file_path?: string; iso_639_1?: string; vote_average?: number; width?: number };

export function preferredTitleLogo(logos?: Logo[]) {
    if (!Array.isArray(logos)) return;
    const rank = (item: Logo) => {
        if (item.iso_639_1 === 'zh') return 3;
        if (item.iso_639_1 === 'en') return 2;
        return item.iso_639_1 ? 0 : 1;
    };
    return logos.filter(item => item && /^\/[^/]+\.(?:png|webp)$/i.test(item.file_path ?? ''))
        .sort((a, b) => rank(b) - rank(a) || (b.vote_average ?? 0) - (a.vote_average ?? 0)
            || (b.width ?? 0) - (a.width ?? 0))[0]?.file_path;
}

export async function fetchVodMetadata(
    title: string, year?: string | null, aliases?: string[], signal?: AbortSignal,
): Promise<TmdbVodMetadata> {
    const work = parseWorkTitle(title);
    const terms = workSearchTerms({ title, aliases });
    const normalized = new Set(terms.map(name => name.toLowerCase()));
    const expectedYear = year || work.year;
    for (const query of terms.slice(0, 3)) {
        const data = await tmdbFetch('/search/multi', { query }, signal);
        const candidates: Candidate[] = Array.isArray(data.results) ? data.results : [];
        const matches = candidates.filter(item => {
            if (!Number.isSafeInteger(item?.id) || (item.media_type !== 'movie' && item.media_type !== 'tv')) return false;
            if (work.season !== null && item.media_type !== 'tv') return false;
            const date = item.release_date || item.first_air_date;
            // A season can be released later than the premiere of the series.
            if (expectedYear && (work.season ?? 1) <= 1 && date?.slice(0, 4) !== expectedYear) return false;
            return [item.title, item.name, item.original_title, item.original_name].some(name =>
                typeof name === 'string' && normalized.has(name.normalize('NFKC').trim().replace(/\s+/g, ' ').toLowerCase()));
        });
        if (!matches.length) continue;
        if (matches.length > 1) throw new Error('TMDB 找到多个同名作品，无法确定要采用的资料。');
        const [match] = matches;
        const detail = await tmdbFetch('/' + match.media_type + '/' + match.id, {
            append_to_response: 'credits,images', include_image_language: 'zh,en,null',
        }, signal);
        const seasons: TmdbVodMetadata['seasons'] = Array.isArray(detail.seasons)
            ? detail.seasons.filter((season: { season_number: number }) => Number.isSafeInteger(season?.season_number))
            : undefined;
        if (work.season && work.season > 1) {
            const season = seasons?.find(item => item.season_number === work.season);
            if (!season || (expectedYear && ![season.air_date, match.first_air_date]
                .some(date => date?.slice(0, 4) === expectedYear))) continue;
        }
        return { ...detail, seasons, id: match.id, mediaType: match.media_type, logoPath: preferredTitleLogo(detail.images?.logos) };
    }
    throw new Error('TMDB 没有找到匹配片名和年份的作品。');
}

export interface TmdbEpisode {
    name?: string;
    overview?: string;
    still_path?: string;
    season_number: number;
    episode_number: number;
    air_date?: string;
    runtime?: number;
}

export async function fetchVodSeason(seriesId: number, season: number, signal?: AbortSignal) {
    if (!Number.isSafeInteger(seriesId) || seriesId <= 0 || !Number.isSafeInteger(season) || season < 0) {
        throw new Error('剧集参数无效。');
    }
    const result = await tmdbFetch('/tv/' + seriesId + '/season/' + season, {}, signal);
    const entries: TmdbEpisode[] = Array.isArray(result.episodes) ? result.episodes : [];
    return entries.filter(item => item?.season_number === season && Number.isSafeInteger(item.episode_number));
}

export function matchEpisodeInfo(label: string, season: number, details: TmdbEpisode[]) {
    const info = episodeCoordinates(label, season);
    if (!info) return;
    return details.find(item => info.season === item.season_number && info.episode === item.episode_number);
}

// 6. 获取推荐电影
export const fetchRecommendations = async (id: string) => {
    return tmdbFetch(`/movie/${id}/recommendations`);
};
