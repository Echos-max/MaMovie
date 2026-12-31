import { parse } from 'node-html-parser';
import { resolveSourceHttpUrl } from './source-http-url';
import { playlistHeaders, splitPlaylistAddress } from './playlist-headers';

interface MediaEntry {
  title: string;
  group: string;
  url: string;
  poster?: string;
  headers?: Record<string, string>;
}

export interface MediaPlaylist {
  name: string | null;
  entries: MediaEntry[];
  live: boolean;
}

function httpAddress(value: string | undefined, base: string | null) {
  if (!value?.trim()) return;
  try {
    const url = resolveSourceHttpUrl(value, base);
    if (!url.username && !url.password) return url.href;
  } catch { /* This entry has no supported media address. */ }
}

function attribute(line: string, name: string) {
  return new RegExp('(?:^|\\s)' + name + '="([^"]*)"', 'i').exec(line)?.[1]?.trim();
}

export function isHlsManifest(text: string) {
  return /^#EXTM3U\b/i.test(text) && /^#EXT-X-(?:TARGETDURATION|STREAM-INF|MEDIA-SEQUENCE|VERSION|PART-INF):/im.test(text);
}

export function readMediaPlaylist(text: string, base: string | null): MediaPlaylist | null {
  const name = base ? new URL(base).hostname : null;
  const entries: MediaEntry[] = [];
  if (/^#EXTM3U\b/i.test(text)) {
    if (isHlsManifest(text)) throw new Error('这是单条 HLS 播放地址，请添加包含频道的 M3U 列表。');
    let info: Omit<MediaEntry, 'url'> | undefined;
    let headers: Record<string, string> = {};
    for (const raw of text.split(/\r?\n/)) {
      const line = raw.trim();
      if (/^#EXTINF:/i.test(line)) {
        headers = {};
        const metadata = line.match(/^#EXTINF:(?:[^",]|"[^"]*")*/i)?.[0] ?? '';
        const title = line.slice(metadata.length + 1).trim() || attribute(metadata, 'tvg-name');
        info = title ? {
          title,
          group: attribute(metadata, 'group-title') || '未分组',
          poster: httpAddress(attribute(metadata, 'tvg-logo'), base),
        } : undefined;
      } else if (info && /^#EXTVLCOPT:http-/i.test(line)) {
        const option = /^#EXTVLCOPT:http-(user-agent|referrer|referer|origin)=(.*)$/i.exec(line);
        if (option) Object.assign(headers, playlistHeaders({ [option[1].replace(/^referrer$/i, 'referer')]: option[2] }));
      } else if (info && /^#EXTHTTP:/i.test(line)) {
        try { Object.assign(headers, playlistHeaders(JSON.parse(line.slice('#EXTHTTP:'.length)))); } catch { /* Ignore malformed options. */ }
      } else if (line && !line.startsWith('#') && info) {
        const channel = splitPlaylistAddress(line);
        const url = httpAddress(channel.address, base);
        const requestHeaders = { ...headers, ...channel.headers };
        if (url) entries.push({ ...info, url, headers: Object.keys(requestHeaders).length ? requestHeaders : undefined });
        info = undefined;
      }
    }
    return { name, entries, live: true };
  }

  if (/^(?:<\?xml[^>]*>\s*)?<(?:rss|feed)\b/i.test(text)) {
    const document = parse(text, { voidTag: { tags: ['enclosure', 'link'] } });
    const atom = document.querySelector('feed');
    const channel = atom ?? document.querySelector('channel');
    if (!channel) return null;
    for (const item of channel.querySelectorAll(atom ? 'entry' : 'item')) {
      const title = item.querySelector('title')?.text.trim();
      if (!title) continue;
      for (const enclosure of item.querySelectorAll(atom ? 'link[rel="enclosure"]' : 'enclosure')) {
        const url = httpAddress(enclosure.getAttribute(atom ? 'href' : 'url'), base);
        const type = enclosure.getAttribute('type') ?? '';
        if (url && (/^video\//i.test(type) ||
          /^(?:application\/(?:vnd\.apple\.mpegurl|x-mpegurl|dash\+xml))$/i.test(type) ||
          (!type && /\.(?:m3u8|mp4|m4v|mov|mkv|webm|mpd)$/i.test(new URL(url).pathname)))) {
          const category = item.querySelector('category');
          entries.push({ title, group: category?.getAttribute('term')?.trim() || category?.text.trim() || '视频', url });
        }
      }
    }
    return { name: channel.querySelector('title')?.text.trim() || name, entries, live: false };
  }

  if (!/^(?!\s*[{[<])[^\r\n,]+,\s*(?:#genre#|https?:\/\/)/im.test(text)) return null;
  let group = '未分组';
  for (const raw of text.split(/\r?\n/)) {
    const [label, ...rest] = raw.split(',');
    const title = label.trim();
    const value = rest.join(',').trim();
    if (!title || !value) continue;
    if (value.toLowerCase() === '#genre#') { group = title; continue; }
    for (const address of value.split(/#(?=https?:\/\/)/i)) {
      const channel = splitPlaylistAddress(address);
      const url = httpAddress(channel.address, base);
      if (url) entries.push({ title, group, url, headers: Object.keys(channel.headers).length ? channel.headers : undefined });
    }
  }
  return { name, entries, live: true };
}
