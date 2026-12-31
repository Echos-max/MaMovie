import type { MovieQuery, MovieSourceAdapter } from '../../types/source-adapter';
import type { MovieSourceRecord } from '../../types/subscription';
import { fetchTelegramPreview, telegramChannel, type TelegramPost } from '../telegram-channel';

const supported = { status: 'supported', reason: null } as const;
const ttl = 60_000;
const pages = new Map<string, { expires: number; result: Promise<TelegramPost[]> }>();

function channelName(source: MovieSourceRecord) {
  const channel = telegramChannel(new URL(source.api));
  if (!channel) throw new Error('片源未提供 Telegram 公开频道。');
  return channel;
}

function preview(channel: string, before?: number, keyword?: string) {
  const key = JSON.stringify([channel, before, keyword]);
  const hit = pages.get(key);
  if (hit && hit.expires > Date.now()) return hit.result;
  if (pages.size >= 48) {
    const oldest = pages.keys().next().value;
    if (oldest) pages.delete(oldest);
  }
  const result = fetchTelegramPreview(channel, before, keyword);
  pages.set(key, { expires: Date.now() + ttl, result });
  void result.catch(() => { if (pages.get(key)?.result === result) pages.delete(key); });
  return result;
}

async function list(source: MovieSourceRecord, query: MovieQuery) {
  const channel = channelName(source);
  const keyword = query.keyword?.trim().slice(0, 160) || undefined;
  const page = Math.max(1, Math.min(100, Math.trunc(query.page ?? 1)));
  let posts: TelegramPost[] = [];
  let before: number | undefined;
  for (let index = 1; index <= page; index++) {
    posts = (await preview(channel, before, keyword)).filter(post => before === undefined || Number(post.id) < before);
    if (!posts.length) break;
    before = Math.min(...posts.map(post => Number(post.id)));
  }
  return {
    page, hasMore: posts.length > 0 && before !== 1 && page < 100,
    items: posts.map(post => ({
      id: post.id, sourceId: source.id, sourceKey: source.site_key, title: post.title, year: null,
      posterUrl: null, detailUrl: `https://t.me/${channel}/${post.id}`, remarks: 'Telegram',
    })),
  };
}

async function postById(source: MovieSourceRecord, id: string) {
  if (!/^\d{1,12}$/.test(id)) throw new Error('Telegram 帖子编号无效。');
  const channel = channelName(source);
  const posts = await preview(channel, Number(id) + 1);
  const post = posts.find(item => item.id === id);
  if (!post) throw new Error('公开预览中未找到这个帖子。');
  return post;
}

export const telegramAdapter: MovieSourceAdapter = {
  id: 'telegram',
  supports: source => source.api_kind === 'telegram',
  getCapabilities: () => ({ catalog: supported, search: supported, detail: supported, playback: supported }),
  getCategories: () => [{ id: 'latest', name: '频道帖子' }],
  getCatalog: list,
  search: list,
  async getDetail(source, item) {
    const post = await postById(source, item.id);
    return {
      ...item, title: post.title, overview: post.overview,
      episodes: post.media.map((url, index) => ({
        id: `${post.id}/${index + 1}`, name: `视频 ${index + 1}`, url,
      })),
    };
  },
  async getPlayback(source, episode) {
    const [id, index] = episode.id.split('/');
    const post = await postById(source, id);
    const url = post.media[Number(index) - 1];
    if (!url || url !== episode.url) throw new Error('公开预览未提供此视频地址。');
    return { url, kind: 'media' };
  },
};
