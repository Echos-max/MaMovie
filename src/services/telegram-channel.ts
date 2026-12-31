import { parse } from 'node-html-parser';
import { readSubscriptionBytes } from './subscription-http';

const hosts = new Set(['t.me', 'www.t.me', 'telegram.me', 'telegram.dog']);
const reserved = new Set(['joinchat', 'invite', 'contact', 'proxy', 'share', 'login', 'addemoji', 'addstickers', 'socks', 'iv', 'boost']);

export function telegramChannel(url: URL) {
  if (!hosts.has(url.hostname.toLowerCase())) return null;
  const match = /^\/(?:s\/)?([a-z][a-z\d_]{4,31})(?:\/(\d+))?\/?$/i.exec(url.pathname);
  if (!match || url.username || url.password || url.port || reserved.has(match[1].toLowerCase())) {
    throw new Error('请输入 Telegram 公开频道或公开帖子地址。');
  }
  return match[1].toLowerCase();
}

export type TelegramPost = {
  id: string;
  title: string;
  overview: string;
  media: string[];
};

function mediaUrl(value?: string) {
  if (!value) return;
  try {
    const url = new URL(value);
    if (url.protocol === 'https:' && !url.username && !url.password) return url.href;
  } catch { /* Ignore malformed attachment addresses. */ }
}

export function readTelegramPosts(html: string, channel: string): TelegramPost[] {
  const posts: TelegramPost[] = [];
  const seen = new Set<string>();
  const document = parse(html);
  for (const message of document.querySelectorAll('.tgme_widget_message[data-post]')) {
    const tag = message.getAttribute('data-post')?.toLowerCase().split('/');
    if (!tag || tag[0] !== channel || tag.length !== 2 || !/^\d{1,12}$/.test(tag[1]) || seen.has(tag[1])) continue;
    seen.add(tag[1]);
    const body = message.querySelector('.tgme_widget_message_text');
    const overview = (body?.structuredText || '').trim().slice(0, 5_000);
    const declared = message.querySelectorAll('video[src], video source[src]')
      .flatMap(node => mediaUrl(node.getAttribute('src')) ?? []);
    const linked = (body?.querySelectorAll('a[href]') ?? []).flatMap(node => {
      const url = mediaUrl(node.getAttribute('href'));
      return url && /\.(?:mp4|m4v|mov|mkv|webm|m3u8)$/i.test(new URL(url).pathname) ? [url] : [];
    });
    posts.push({
      id: tag[1],
      title: overview.split('\n').find(line => line.trim())?.trim().slice(0, 100) || `帖子 ${tag[1]}`,
      overview,
      media: [...new Set([...declared, ...linked])],
    });
  }
  return posts.reverse();
}

export async function fetchTelegramPreview(channel: string, before?: number, keyword?: string) {
  const url = new URL(`https://t.me/s/${channel}`);
  if (before !== undefined) url.searchParams.set('before', String(before));
  if (keyword) url.searchParams.set('q', keyword);
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 12_000);
  try {
    const response = await fetch(url.href, {
      signal: controller.signal, redirect: 'error', credentials: 'omit', headers: { Accept: 'text/html' },
    });
    if (!response.ok) throw new Error(`Telegram 预览请求失败，HTTP ${response.status}。`);
    const bytes = await readSubscriptionBytes(response, 2 * 1024 * 1024, 'Telegram 频道预览超过 2 MB。');
    return readTelegramPosts(new TextDecoder().decode(bytes), channel);
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') throw new Error('Telegram 公开预览请求超时。');
    throw error;
  } finally {
    clearTimeout(timer);
  }
}
