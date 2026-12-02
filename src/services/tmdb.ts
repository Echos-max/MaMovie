// src/services/tmdb.ts

const TMDB_TOKEN = process.env.EXPO_PUBLIC_TMDB_TOKEN;
// 使用 DemoJameson 代理，并补全 /3 路径
const BASE_URL = 'https://tmdb.demojameson.de5.net/3';
const IMAGE_BASE = 'https://image.tmdb.org/t/p/';

// 基础电影数据结构接口（供 TypeScript 提示使用）
export interface TMDBMovie {
    id: number;
    title: string;
    overview: string;
    poster_path: string | null;
    backdrop_path: string | null;
    release_date: string;
    vote_average: number;
}

// 通用请求函数
async function tmdbFetch(endpoint: string, params: Record<string, string> = {}) {
    const url = new URL(`${BASE_URL}${endpoint}`);
    url.searchParams.append('language', 'zh-CN'); // 默认获取中文数据

    Object.entries(params).forEach(([key, value]) => {
        url.searchParams.append(key, value);
    });

    const response = await fetch(url.toString(), {
        method: 'GET',
        headers: {
            accept: 'application/json',
            // 最新 v4 鉴权方式
            Authorization: `Bearer ${TMDB_TOKEN}`,
        },
    });

    if (!response.ok) {
        if (response.status === 401) {
            console.error('TMDB Token 无效或未配置，请检查 .env 文件');
        }
        throw new Error(`TMDB API Error: ${response.status}`);
    }
    return response.json();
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
    return path ? `${IMAGE_BASE}${size}${path}` : 'https://via.placeholder.com/500x750?text=No+Image';
};
// src/services/tmdb.ts 追加以下代码

// 5. 获取电影详情 (包含演职员、预告片)
export const fetchMovieDetails = async (id: string) => {
    // append_to_response=credits,videos 可以一次性把演员和预告片数据拿回来，避免多次请求
    return tmdbFetch(`/movie/${id}`, { append_to_response: 'credits,videos' });
};

// 6. 获取推荐电影
export const fetchRecommendations = async (id: string) => {
    return tmdbFetch(`/movie/${id}/recommendations`);
};