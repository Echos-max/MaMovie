import { parse } from 'node-html-parser';

export interface CjysListItem {
  id: string;
  title: string;
  posterUrl: string | null;
  detailUrl: string;
  remarks: string | null;
  year: string | null;
}

export interface CjysEpisode {
  id: string;
  name: string;
  url: string;
  lineId: string;
  lineName: string;
}

export interface CjysDetailData {
  id: string;
  title: string;
  posterUrl: string | null;
  overview: string | null;
  year: string | null;
  episodes: CjysEpisode[];
}

export interface CjysPlayerData {
  flag: string;
  encrypt: number;
  url: string;
  from: string;
  parse: boolean;
}

function cleanText(value: string | null | undefined): string {
  return (value ?? '').replace(/\s+/g, ' ').trim();
}

export function resolveCjysUrl(
  value: string | null | undefined,
  baseUrl = 'https://cjysw.cc/',
): string | null {
  const input = cleanText(value);
  if (!input || input.startsWith('javascript:') || input.startsWith('data:')) {
    return null;
  }

  try {
    return new URL(input, baseUrl).toString();
  } catch {
    return null;
  }
}

function firstAttribute(
  element: ReturnType<ReturnType<typeof parse>['querySelector']>,
  names: string[],
): string | null {
  if (!element) return null;

  for (const name of names) {
    const value = element.getAttribute(name);
    if (value) return value;
  }

  return null;
}

function firstText(
  root: ReturnType<typeof parse>,
  selectors: string[],
): string | null {
  for (const selector of selectors) {
    const element = root.querySelector(selector);
    const value = cleanText(element?.textContent);
    if (value) return value;
  }

  return null;
}

function extractId(detailUrl: string): string | null {
  return detailUrl.match(/\/voddetail\/([^/?#]+)\.html/i)?.[1] ?? null;
}

function parseListCard(
  card: ReturnType<ReturnType<typeof parse>['querySelector']>,
): CjysListItem | null {
  if (!card) return null;

  const anchors = card.querySelectorAll('a[href*="/voddetail/"]');
  const anchor = anchors[0] ?? (
    card.matches('a[href*="/voddetail/"]') ? card : null
  );

  if (!anchor) return null;

  const detailUrl = resolveCjysUrl(anchor.getAttribute('href'));
  if (!detailUrl) return null;

  const id = extractId(detailUrl);
  if (!id) return null;

  const image = card.querySelector('img');
  const posterUrl = resolveCjysUrl(
    firstAttribute(image, [
      'data-original',
      'data-src',
      'data-lazy-src',
      'src',
    ]),
  );

  const title = cleanText(
    firstAttribute(anchor, ['title', 'data-original-title']) ??
    firstAttribute(image, ['alt', 'title']) ??
    anchor.textContent ??
    card.textContent,
  );

  if (!title) return null;

  const remarks = firstText(card, [
    '.module-item-note',
    '.module-card-item-note',
    '.module-item-caption',
    '.module-card-item-caption',
    '.video-serial',
  ]);

  const yearText = firstText(card, [
    '.module-item-year',
    '.module-card-item-year',
    '.video-year',
  ]);

  const year = yearText?.match(/\b(?:19|20)\d{2}\b/)?.[0] ?? null;

  return {
    id,
    title,
    posterUrl,
    detailUrl,
    remarks,
    year,
  };
}

export function parseCjysList(
  html: string,
  baseUrl = 'https://cjysw.cc/',
): CjysListItem[] {
  const root = parse(html);
  const cards = root.querySelectorAll(
    '.module-card-item, .module-item',
  );

  const results = new Map<string, CjysListItem>();

  for (const card of cards) {
    const item = parseListCard(card);
    if (item) {
      item.detailUrl = resolveCjysUrl(item.detailUrl, baseUrl) ?? item.detailUrl;
      item.posterUrl = resolveCjysUrl(item.posterUrl, baseUrl);
      results.set(item.id, item);
    }
  }

  if (results.size === 0) {
    for (const anchor of root.querySelectorAll('a[href*="/voddetail/"]')) {
      const item = parseListCard(anchor);
      if (item) {
        item.detailUrl = resolveCjysUrl(item.detailUrl, baseUrl) ?? item.detailUrl;
        item.posterUrl = resolveCjysUrl(item.posterUrl, baseUrl);
        results.set(item.id, item);
      }
    }
  }

  return Array.from(results.values());
}

function extractYear(value: string | null): string | null {
  return value?.match(/\b(?:19|20)\d{2}\b/)?.[0] ?? null;
}

function extractEpisodes(
  root: ReturnType<typeof parse>,
  baseUrl: string,
): CjysEpisode[] {
  const tabs = root.querySelectorAll('.module-heading .module-tab-item');
  const panels = root.querySelectorAll('.module-list.his-tab-list');
  const results = new Map<string, CjysEpisode>();

  panels.forEach((panel, panelIndex) => {
    const tab = tabs[panelIndex];
    const lineName =
      cleanText(tab?.getAttribute('data-dropdown-value')) ||
      cleanText(tab?.querySelector('span')?.textContent) ||
      `线路 ${panelIndex + 1}`;

    const anchors = panel.querySelectorAll(
      '.module-play-list-link[href*="/vodplay/"]',
    );

    for (const anchor of anchors) {
      const url = resolveCjysUrl(anchor.getAttribute('href'), baseUrl);
      if (!url) continue;

      const match = url.match(/\/vodplay\/(\d+)-(\d+)-(\d+)\.html/i);
      if (!match) continue;

      const [, videoId, lineId, episodeIndex] = match;
      const id = `${videoId}-${lineId}-${episodeIndex}`;

      const name =
        cleanText(anchor.querySelector('span')?.textContent) ||
        cleanText(anchor.textContent) ||
        cleanText(anchor.getAttribute('title')).replace(/^播放/, '');

      if (!name || results.has(id)) continue;

      results.set(id, {
        id,
        name,
        url,
        lineId,
        lineName,
      });
    }
  });

  return Array.from(results.values());
}
export function parseCjysDetail(
  html: string,
  detailUrl: string,
  baseUrl = 'https://cjysw.cc/',
): CjysDetailData | null {
  const root = parse(html);
  const resolvedDetailUrl = resolveCjysUrl(detailUrl, baseUrl);
  if (!resolvedDetailUrl) return null;

  const id = extractId(resolvedDetailUrl);
  if (!id) return null;

  const title = firstText(root, [
    '.module-info-heading h1',
    '.module-info-heading',
    '.page-title',
    'h1',
  ]) ??
    cleanText(root.querySelector('meta[property="og:title"]')?.getAttribute('content'));

  if (!title) return null;

  const posterElement =
    root.querySelector('.module-info-poster img') ??
    root.querySelector('.module-info-cover img') ??
    root.querySelector('.module-item-pic img');

  const posterRaw =
    firstAttribute(posterElement, [
      'data-original',
      'data-src',
      'src',
    ]) ??
    root.querySelector('meta[property="og:image"]')?.getAttribute('content');

  const overview = firstText(root, [
    '.module-info-introduction-content',
    '.module-info-introduction',
    '.module-info-content',
    '.module-info-desc',
    '.vod_content',
  ]);

  const explicitYear = root
    .querySelectorAll('.module-info-tag a, .module-info-tag span')
    .map((element) => cleanText(element.textContent))
    .find((value) => /^(?:19|20)\d{2}$/.test(value));

  const infoText = firstText(root, [
    '.module-info-content',
    '.module-info-items',
  ]);

  const year = explicitYear ?? extractYear(infoText);

  return {
    id,
    title,
    posterUrl: resolveCjysUrl(posterRaw, baseUrl),
    overview,
    year,
    episodes: extractEpisodes(root, baseUrl),
  };
}

function findJsonObject(source: string, start: number): string | null {
  const opening = source.indexOf('{', start);
  if (opening < 0) return null;

  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let index = opening; index < source.length; index += 1) {
    const character = source[index];

    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (character === '\\') {
        escaped = true;
      } else if (character === '"') {
        inString = false;
      }
      continue;
    }

    if (character === '"') {
      inString = true;
    } else if (character === '{') {
      depth += 1;
    } else if (character === '}') {
      depth -= 1;
      if (depth === 0) {
        return source.slice(opening, index + 1);
      }
    }
  }

  return null;
}

export function decodeCjysPlayerUrl(
  value: string,
  encrypt: number,
): string {
  if (encrypt === 0) return value;

  if (encrypt === 1) {
    return decodeURIComponent(value);
  }

  if (encrypt === 2) {
    const alphabet =
      'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

    const input = value.replace(/\s+/g, '').replace(/-/g, '+').replace(/_/g, '/');

    if (!/^[A-Za-z0-9+/]*={0,2}$/.test(input)) {
      throw new Error('播放器 Base64 URL 格式无效。');
    }

    const normalized = input.replace(/=+$/, '');
    const bytes: number[] = [];

    let buffer = 0;
    let bitCount = 0;

    for (const character of normalized) {
      const digit = alphabet.indexOf(character);

      if (digit < 0) {
        throw new Error('播放器 Base64 URL 包含无效字符。');
      }

      buffer = (buffer << 6) | digit;
      bitCount += 6;

      if (bitCount >= 8) {
        bitCount -= 8;
        bytes.push((buffer >> bitCount) & 0xff);
      }
    }

    const encoded = bytes
      .map((byte) => `%${byte.toString(16).padStart(2, '0')}`)
      .join('');

    return decodeURIComponent(encoded).replace(/\\\//g, '/');
  }

  throw new Error(`暂不支持播放器 URL 加密类型：${encrypt}`);
}

export function parseCjysPlayer(
  html: string,
): CjysPlayerData | null {
  const marker = html.indexOf('player_aaaa');
  if (marker < 0) return null;

  const json = findJsonObject(html, marker);
  if (!json) return null;

  let raw: Record<string, unknown>;

  try {
    raw = JSON.parse(json) as Record<string, unknown>;
  } catch {
    return null;
  }

  const rawUrl = typeof raw.url === 'string' ? raw.url : '';
  const encrypt = Number(raw.encrypt ?? 0);

  if (!rawUrl || !Number.isFinite(encrypt)) return null;

  let url: string;

  try {
    url = decodeCjysPlayerUrl(rawUrl, encrypt);
  } catch {
    return null;
  }

  return {
    flag: typeof raw.flag === 'string' ? raw.flag : '',
    encrypt,
    url,
    from: typeof raw.from === 'string' ? raw.from : '',
    parse: false,
  };
}
/** Read actual MacCMS navigation links in document order; exclude non-category links. */
export function parseCjysCategories(html: string, baseUrl: string): {id:string;name:string}[] {
  const result = new Map<string,string>();
  const root = parse(html);
  for (const link of root.querySelectorAll('a[href]')) {
    const address = resolveCjysUrl(link.getAttribute('href'),baseUrl);
    if (!address) continue;
    const url = new URL(address);
    const origin = new URL(baseUrl);
    if (url.protocol !== origin.protocol || url.hostname.replace(/^www\./,'') !== origin.hostname.replace(/^www\./,'')) continue;
    const id = url.pathname.match(/^\/(?:vodtype|vodshow)\/(\d+)(?:-[^/]*)?(?:\.html|\/)?$/)?.[1];
    const name = cleanText(link.textContent);
    if (!id || !name || name.length > 32 || result.has(id)) continue;
    result.set(id,name);
  }
  return [...result].map(([id,name])=>({id,name}));
}
