import { downloadSpiderScript, scriptByteLength } from './source-adapters/script-download';
import { resolveSourceHttpUrl } from './source-http-url';

export const TEXT_BUDGET = 6 * 1024 * 1024;
const MAX_ENTRIES = 50_000;
export type Cue = { start: number; end: number; text: string };
export type Comment = Cue & { color: string; mode: 'scroll' | 'top' | 'bottom' };
export type TimedIndex<T extends Cue> = { entries: T[]; chunks: Map<number, T[]> };
export type TrackKind = 'subtitle' | 'danmaku';

function check(text: string) {
  if (text.length > TEXT_BUDGET || scriptByteLength(text) > TEXT_BUDGET) throw new Error('文件超过 6 MB。');
  return text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').trim();
}

function cleanText(raw: string, length = 800) {
  const entities: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
  return raw.slice(0, length * 3).replace(/<br\s*\/?>/gi, '\n').replace(/<[^<>\n]{1,256}>/g, '')
    .replace(/&(#x[\da-f]{1,6}|#\d{1,7}|[a-z]{2,6});/gi, (entity, key: string) => {
      if (!key.startsWith('#')) return entities[key] ?? entity;
      const code = key[1] === 'x' ? parseInt(key.slice(2), 16) : Number(key.slice(1));
      return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : '';
    }).trim().slice(0, length);
}

function time(value?: string) {
  const raw = value?.trim() ?? '';
  const offset = /^(\d+(?:\.\d+)?)(ms|s|m|h)$/.exec(raw);
  if (offset) return Number(offset[1]) * ({ ms: .001, s: 1, m: 60, h: 3600 }[offset[2]] ?? 1);
  const clock = /^(?:(\d{1,3}):)?(\d{1,2}):([0-5]\d)(?:[,.](\d{1,6}))?$/.exec(raw);
  return clock ? Number(clock[1] ?? 0) * 3600 + Number(clock[2]) * 60 + Number(clock[3]) + Number('0.' + (clock[4] ?? 0)) : NaN;
}

export function index<T extends Cue>(entries: T[]): TimedIndex<T> {
  const chunks = new Map<number, T[]>();
  if (entries.length > MAX_ENTRIES) throw new Error('单次最多载入 5 万条字幕或弹幕。');
  entries.sort((a, b) => a.start - b.start);
  for (const item of entries) {
    for (let i = Math.floor(item.start / 30); i <= Math.floor(item.end / 30); i++) {
      const list = chunks.get(i) ?? [];
      list.push(item);
      chunks.set(i, list);
    }
  }
  return { entries, chunks };
}

export function activeCues<T extends Cue>(track: TimedIndex<T> | undefined, seconds: number, max = 3) {
  const list = track?.chunks.get(Math.floor(seconds / 30));
  if (!list) return [];
  const items: T[] = [];
  for (const entry of list) {
    if (entry.start > seconds || items.length >= max) break;
    if (entry.end > seconds) items.push(entry);
  }
  return items;
}

export function parseSubtitles(input: string) {
  const text = check(input);
  const cues: Cue[] = [];
  const add = (start: number, end: number, value: string) => {
    if (!(Number.isFinite(start) && start >= 0 && start < 864000 && Number.isFinite(end) && end > start)) return;
    const text = cleanText(value);
    if (text) cues.push({ start, end: Math.min(end, start + 600), text });
  };
  if (/^\s*Dialogue\s*:/im.test(text)) {
    let startColumn = 1, endColumn = 2, textColumn = 9;
    for (const line of text.split('\n')) {
      if (/^\s*Format\s*:/i.test(line)) {
        const fields = line.slice(line.indexOf(':') + 1).toLowerCase().split(',').map(s => s.trim());
        if (fields.includes('text') && fields.includes('start') && fields.includes('end')) {
          startColumn = fields.indexOf('start');
          endColumn = fields.indexOf('end');
          textColumn = fields.indexOf('text');
        }
      }
      if (!/^\s*Dialogue\s*:/i.test(line)) continue;
      const parts = line.slice(line.indexOf(':') + 1).split(',');
      const dialogue = parts.slice(textColumn).join(',');
      if (/\{[^{}]{0,160}\\p[1-9]/.test(dialogue)) continue;
      add(time(parts[startColumn]), time(parts[endColumn]),
        dialogue.replace(/\{[^{}]{0,512}\}/g, '').replace(/\\[Nn]/g, '\n').replace(/\\h/g, ' '));
    }
  } else if (/<(?:\w+:)?tt\b/i.test(text)) {
    for (const item of text.matchAll(/<(?:\w+:)?p\s+([^<>]{1,1024})>([^]*?)<\/(?:\w+:)?p\s*>/gi)) {
      const attr = (key: string) => new RegExp('\\b' + key + '\\s*=\\s*["\\x27]([^"\\x27]+)', 'i').exec(item[1])?.[1];
      const start = time(attr('begin'));
      const end = attr('end');
      add(start, end ? time(end) : start + time(attr('dur')), item[2]);
    }
  } else {
    const lines = text.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const range = /^\s*([\d:,.]+)\s*-->\s*([\d:,.]+)/.exec(lines[i]);
      if (!range) continue;
      const body = [];
      while (i + 1 < lines.length && lines[i + 1].trim() && !lines[i + 1].includes('-->')) {
        body.push(lines[++i]);
      }
      add(time(range[1]), time(range[2]), body.join('\n'));
    }
  }
  if (!cues.length) throw new Error('没有识别到 SRT、VTT、ASS 或 TTML 字幕，请检查格式和 UTF-8 编码。');
  return index(cues);
}

export function parseDanmaku(input: string) {
  const text = check(input);
  const comments: Comment[] = [];
  const add = (start: number, type: number, rawColor: unknown, value: unknown) => {
    if (!Number.isFinite(start) || start < 0 || start >= 864000 || typeof value !== 'string') return;
    const text = cleanText(value, 96).replace(/\s+/g, ' ');
    if (!text || type >= 7) return;
    const color = typeof rawColor === 'string' && /^#[0-9a-f]{6}$/i.test(rawColor)
      ? rawColor : '#' + (Number.isInteger(Number(rawColor)) && Number(rawColor) >= 0 && Number(rawColor) <= 0xffffff
        ? Number(rawColor).toString(16).padStart(6, '0') : 'ffffff');
    const mode = type === 4 ? 'bottom' : type === 5 ? 'top' : 'scroll';
    comments.push({ start, end: start + (mode === 'scroll' ? 7 : 4), text, color, mode });
    if (comments.length > MAX_ENTRIES) throw new Error('单次最多载入 5 万条弹幕。');
  };
  if (text.startsWith('<')) {
    for (const match of text.matchAll(/<d\s+[^<>]{0,256}?\bp=["']([^"']{1,256})["'][^<>]{0,256}>([^<]{1,2048})<\/d\s*>/gi)) {
      const [start, type, , color] = match[1].split(',');
      add(Number(start), Number(type), color, match[2]);
    }
  } else {
    const json = JSON.parse(text);
    const list = Array.isArray(json) ? json : json?.comments ?? json?.danmaku ?? json?.data;
    if (Array.isArray(list)) for (const item of list) {
      if (Array.isArray(item)) {
        add(Number(item[0]), Number(item[1]), item[2], item[4] ?? item[3]);
      } else if (item && typeof item === 'object') {
        const p = typeof item.p === 'string' ? item.p.split(',') : [];
        add(Number(item.time ?? item.start ?? p[0]), Number(item.mode ?? item.type ?? p[1]),
          item.color ?? p[p.length >= 7 ? 3 : 2], item.m ?? item.text ?? item.content);
      }
    }
  }
  if (!comments.length) throw new Error('未识别到 XML 或 JSON 弹幕。');
  return index(comments);
}

export function timedTextUrl(value: string) {
  const url = resolveSourceHttpUrl(value);
  if (url.username || url.password) throw new Error('请使用不含账号密码的服务地址。');
  return url;
}

export async function loadTimedText(url: string, kind: TrackKind) {
  const label = kind === 'subtitle' ? '字幕' : '弹幕';
  const result = await downloadSpiderScript(timedTextUrl(url), {}, label, TEXT_BUDGET);
  return result.script;
}

export type TrackCandidate = { label: string; url: string };

export async function searchTimedText(server: string, kind: TrackKind, title: string, episode: string) {
  const query = title.trim();
  if (!query || !server.trim()) throw new Error('请填写服务地址和片名。');
  const danmaku = kind === 'danmaku';
  const url = timedTextUrl(server.trim());
  if (danmaku) {
    url.pathname = url.pathname.replace(/\/+$/, '') + '/api/v2/search/episodes';
    url.searchParams.set('anime', query);
  } else {
    url.searchParams.set('q', query);
    if (episode) url.searchParams.set('episode', episode);
  }
  const response = JSON.parse(await loadTimedText(url.toString(), kind));
  const candidates: TrackCandidate[] = [];
  const items = danmaku ? response?.animes : Array.isArray(response) ? response : response?.results ?? response?.data ?? response?.list;
  if (!Array.isArray(items)) throw new Error('服务返回的搜索结果格式不兼容。');
  for (const item of items) {
    if (danmaku && Array.isArray(item?.episodes)) {
      for (const ep of item.episodes) {
        if (candidates.length >= 1000) break;
        if (!/^[\w-]{1,128}$/.test(String(ep?.episodeId ?? ''))) continue;
        const link = timedTextUrl(server.trim());
        link.pathname = link.pathname.replace(/\/+$/, '') + '/api/v2/comment/' + ep.episodeId;
        link.searchParams.set('withRelated', 'true');
        link.searchParams.set('chConvert', '1');
        candidates.push({ label: [item.animeTitle, ep.episodeTitle || ep.episodeId].join(' · '), url: link.toString() });
      }
    } else if (!danmaku) {
      const path = item?.url ?? item?.downloadUrl ?? item?.download_url;
      if (typeof path !== 'string') continue;
      try {
        const link = timedTextUrl(resolveSourceHttpUrl(path, url).toString());
        candidates.push({ label: String(item.name ?? item.title ?? link.pathname).slice(0, 160), url: link.toString() });
      } catch { /* Drop invalid download links. */ }
    }
    if (candidates.length >= 1000) break;
  }
  return candidates.slice(0, 1000);
}
