import type { MovieSourceRuntimeEntry } from './source-library';
import type { MovieItem } from '../types/source-adapter';
import {
  getSourceCatalog, getSourceCategories, getSourceFilters, searchSourceMovies, getSourceMovieDetail, getSourcePlayback,
} from './source-adapter-runtime';
import { resolveSourceHttpUrl } from './source-http-url';

export type SourceCheckStep = '分类' | '筛选' | '列表' | '详情' | '选集' | '地址' | '搜索';
export type SourceCheckResult = {
  status: 'checking' | 'skipped' | 'incomplete' | 'web' | 'media';
  stage: SourceCheckStep;
  summary: string;
  details: string[];
  sample?: MovieItem;
};

type Controls = {
  active: () => boolean;
  report: (result: SourceCheckResult) => void;
  timeoutMs?: number;
};

export function canCheckSource(entry: MovieSourceRuntimeEntry) {
  return !!entry.subscriptionEnabled && entry.source.enabled !== 0 &&
    entry.capabilities.catalog.status === 'supported';
}

export function describeCheckError(error: unknown) {
  if (!(error instanceof Error)) return '暂时无法获取结果';
  const reason = error.message;
  if (/UnsatisfiedLinkError|dlopen failed|requires Android native|Android 原生库/i.test(reason)) return '需要 Android 原生库';
  if (/NoClassDefFoundError|ClassNotFoundException/i.test(reason)) return '运行时缺少插件依赖类';
  if (/缺少此片源入口/.test(reason)) return '插件包缺少该片源入口';
  if (/Expected URL scheme[^\n]*\bnull\//i.test(reason)) return '插件缺少服务地址配置';
  if (/timeout|timed out|超时|abort/i.test(reason)) return '请求超时';
  if (/证书|certificate|\btls\b/i.test(reason)) return '证书验证失败';
  if (/App Transport Security/i.test(reason)) return '此地址需要 HTTPS';
  if (/网络|连接|fetch|network|connection/i.test(reason)) return '网络连接失败';
  const status = reason.match(/\bHTTP(?:\s+status)?\s*[:：]?\s*([45]\d{2})\b/i)?.[1];
  if (status) return '接口返回 HTTP ' + status;
  if (/parse|解析|JSON|格式/i.test(reason)) return '返回格式无法解析';
  // A plugin can put request URLs, cookies or token values into arbitrary error messages.
  return '本次未取得有效结果';
}

async function timed<T>(run: () => Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([run(), new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(new Error('timeout')), ms);
    })]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/** A user-initiated read through one source. Stop at address resolution and never start media or write history. */
export async function checkSource(entry: MovieSourceRuntimeEntry, controls: Controls): Promise<SourceCheckResult> {
  const { source, capabilities } = entry;
  const { active, report, timeoutMs = 16000 } = controls;
  let stage: SourceCheckStep = '分类';
  let sample: MovieItem | undefined;
  const details: string[] = [];
  const snapshot = (status: SourceCheckResult['status'], summary: string): SourceCheckResult =>
    ({ status, stage, summary, details: details.slice(), sample });
  const stop = () => snapshot('skipped', '已停止检测');
  const step = async <T>(name: SourceCheckStep, run: () => Promise<T>) => {
    if (!active()) throw new Error('cancelled');
    stage = name;
    report(snapshot('checking', '正在检测' + stage));
    const value = await timed(run, timeoutMs);
    if (!active()) throw new Error('cancelled');
    return value;
  };
  if (!canCheckSource(entry)) {
    const reason = entry.subscriptionEnabled && source.enabled !== 0 ? capabilities.catalog.reason : null;
    return snapshot('skipped', reason || '片源未启用或目录尚未适配');
  }
  try {
    const categories = await step('分类', () => getSourceCategories(source)).catch(error => {
      details.push('分类' + describeCheckError(error));
      return [];
    });
    if (categories.length) details.push(`${categories.length} 个分类`);
    const first = categories.find(item => /电视剧|剧集|连续剧|国产剧|国剧/.test(item.name)) ?? categories[0];
    if (first && source.filterable !== 0) {
      const filters = await step('筛选', () => getSourceFilters(source, first.id)).catch(() => null);
      if (filters?.length) details.push(`${filters.length} 组筛选`);
    }
    const load = (categoryId?: string) => step('列表', () => getSourceCatalog(source, { categoryId, page: 1, pageSize: 24 }));
    const list = await load(first?.id);
    const items = !list.items.length && first && active() ? (await load()).items : list.items;
    if (!items.length) return snapshot('incomplete', '列表为空');
    details.push(`首屏 ${items.length} 条`);
    sample = items[0];
    if (capabilities.search.status === 'supported' && sample.title && active()) {
      const title = sample.title;
      const search = await step('搜索', () => searchSourceMovies(source, { keyword: title, page: 1 })).catch(() => null);
      details.push(search ? `搜索 ${search.items.length} 条` : '搜索本次未返回');
    }
    if (!active()) return stop();
    if (capabilities.detail.status !== 'supported') return snapshot('incomplete', '仅有列表');
    const item = sample;
    const detail = await step('详情', () => getSourceMovieDetail(source, item));
    if (detail.title) details.push('《' + detail.title.slice(0, 45) + '》');
    stage = '选集';
    const episodes = detail.episodes;
    const firstLine = episodes.filter(episode => episode.lineId === episodes[0]?.lineId);
    if (firstLine.length) details.push(`首条线路 ${firstLine.length} 集`);
    if (!firstLine.length && detail.officialWatchUrl) return snapshot('web', '目录可用，可在片源官网观看');
    if (!firstLine.length && detail.webPlaylist) return snapshot('web', '该源只提供网页，应用内需匹配其他来源');
    const episode = firstLine[1] ?? firstLine[0];
    if (!episode) return snapshot('incomplete', '样本没有剧集');
    if (capabilities.playback.status !== 'supported') return snapshot('incomplete', '可选集，暂无播放接口');
    const result = await step('地址', () => getSourcePlayback(source, episode));
    const url = resolveSourceHttpUrl(result.url);
    if (url.username || url.password) return snapshot('incomplete', '地址包含登录信息');
    const web = result.kind === 'web-page';
    const label = web ? '网页' : /\.m3u8$/i.test(url.pathname) ? 'HLS' : '媒体';
    details.push(episode.name.slice(0, 30) + ' · ' + label);
    if (!active()) return stop();
    return snapshot(web ? 'web' : 'media', web ? '已返回播放网页' : '已返回媒体地址，待试播');
  } catch (error) {
    return active() ? snapshot('incomplete', stage + ' · ' + describeCheckError(error)) : stop();
  }
}
