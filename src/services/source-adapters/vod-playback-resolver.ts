import { attachOperationAbort, checkSourceOperation, sourceOperation } from '../source-operation';
import { parse } from 'node-html-parser';

import type { MovieEpisode } from '../../types/source-adapter';
import type { MovieSourceRecord, TvBoxParseService, TvBoxPlaybackRule } from '../../types/subscription';
import { resolveSourceHttpUrl } from '../source-http-url';
import { parseCjysPlayer } from './cjys-parser';
import { isPlaybackAd, parserHttpUrl, playbackRuleDecision, sourceParseServices, sourcePlaybackSettings } from './parse-services';
import { mediaResult, playbackHeaders, playbackPayload } from './playback-payload';
import { scriptByteLength } from './script-download';

const maxDocumentBytes = 1024 * 1024;
type ResolvedMedia = ReturnType<typeof mediaResult>;
export type VodWebProbeResult = { url: string; referer?: string; verifiedMedia?: string } | null;
type PlaybackRules = { adHosts: string[]; rules: TvBoxPlaybackRule[] };
export type VodWebProbeOptions = PlaybackRules & { headers: Record<string, string>; detect?: boolean };
type VodWebProbe = (address: string, signal: AbortSignal, options: VodWebProbeOptions) => Promise<VodWebProbeResult>;
let webProbe: VodWebProbe | undefined;
let interactiveProbe: VodWebProbe | undefined;

export function setVodWebProbe(probe?: VodWebProbe) { webProbe = probe; }
export function setInteractiveVodWebProbe(probe?: VodWebProbe) { interactiveProbe = probe; }
export function vodWebProbeAvailable() { return Boolean(webProbe); }

export class VodWebInteractionRequired extends Error {
  constructor(readonly host: string, readonly open: (signal: AbortSignal) => Promise<ResolvedMedia | undefined>) {
    super('此播放页需要手动操作。');
  }
}

export function isVodMediaUrl(url: URL): boolean {
  return /\.(?:m3u8|mp4|m4v|mov|mpd|ts|mkv|webm)(?:$|\/)/i.test(url.pathname) ||
    /(?:^|[?&])format=(?:m3u8|mp4|hls)(?:&|$)/i.test(url.search);
}

function isPlaybackPage(url: URL): boolean {
  return /\.html?(?:$|\/)|\/(?:vodplay|play)\//i.test(url.pathname);
}

async function readDocument(url: URL, headers: Record<string, string>, signal: AbortSignal) {
  const response = await fetch(url.href, { headers, signal, redirect: 'error', credentials: 'omit' });
  if (!response.ok || Number(response.headers?.get('content-length') ?? 0) > maxDocumentBytes) return;
  if (response.body) {
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let bytes = 0;
    let text = '';
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) return text + decoder.decode();
        bytes += value.byteLength;
        if (bytes > maxDocumentBytes) {
          void reader.cancel().catch(() => undefined);
          return;
        }
        text += decoder.decode(value, { stream: true });
      }
    } finally {
      reader.releaseLock();
    }
  }
  const text = await response.text();
  if (text.length <= maxDocumentBytes && scriptByteLength(text) <= maxDocumentBytes) return text;
}

function webPageHeaders(input: unknown) {
  return Object.fromEntries(Object.entries(playbackHeaders(input)).filter(([key]) => /^(?:referer|origin|user-agent)$/i.test(key)));
}

function declaredPlayback(url: string, referer: string, pageHeaders: Record<string, string>): ResolvedMedia {
  const userAgent = Object.entries(pageHeaders).find(([key]) => key.toLowerCase() === 'user-agent')?.[1];
  const headers: Record<string, string> = { Referer: referer };
  if (userAgent) headers['User-Agent'] = userAgent;
  return { url, headers };
}

function mediaAddress(value: string, base: string, settings: PlaybackRules): string | undefined {
  try {
    const url = parserHttpUrl(value, base);
    const rule = playbackRuleDecision(url, settings.rules);
    if (!isPlaybackAd(url, settings.adHosts) && rule !== 'exclude' && (rule === 'include' || isVodMediaUrl(url))) return url.href;
  } catch { /* Ignore invalid media references. */ }
}

async function readJsonMedia(service: TvBoxParseService, target: URL, page: URL, signal: AbortSignal, settings: PlaybackRules) {
  const body = await readDocument(target, service.headers, signal);
  if (!body) return;
  const payload = playbackPayload(body, target);
  if (payload.requiresWebParse) return;
  const variants = payload.variants.filter(variant => variant.url !== page.href && mediaAddress(variant.url, target.href, settings));
  if (variants.length) return mediaResult({ ...payload, url: variants[0].url, headers: variants[0].headers ?? {}, variants });
}

async function readPageMedia(target: URL, signal: AbortSignal, options: VodWebProbeOptions, followFrames = true): Promise<ResolvedMedia | undefined> {
  const html = await readDocument(target, options.headers, signal);
  if (!html) return;
  const macCms = parseCjysPlayer(html);
  const declaredMedia = macCms && mediaAddress(macCms.url, target.href, options);
  if (declaredMedia) return declaredPlayback(declaredMedia, target.href, options.headers);
  const document = parse(html);
  for (const element of document.querySelectorAll('video, video source, meta[property="og:video"], meta[property="og:video:url"], meta[property="og:video:secure_url"]')) {
    const address = element.getAttribute('src') ?? element.getAttribute('data-src') ??
      element.getAttribute('data-url') ?? element.getAttribute('content');
    const url = address && mediaAddress(address, target.href, options);
    if (url) return declaredPlayback(url, target.href, options.headers);
  }
  if (!followFrames) return;
  const embedded = new Map<string, URL>();
  for (const frame of document.querySelectorAll('iframe[src]')) {
    const address = frame.getAttribute('src');
    if (!address) continue;
    try {
      const url = parserHttpUrl(address, target.href);
      if (url.href !== target.href && !isPlaybackAd(url, options.adHosts) && playbackRuleDecision(url, options.rules) !== 'exclude') {
        embedded.set(url.href, url);
        if (embedded.size === 3) break;
      }
    } catch { /* Allow the other public frames to provide media. */ }
  }
  if (!embedded.size) return;
  const headers = Object.fromEntries(Object.entries(options.headers).filter(([key]) => key.toLowerCase() === 'user-agent'));
  headers.Referer = target.href;
  return Promise.any([...embedded.values()].map(async url => {
    const result = await readPageMedia(url, signal, { ...options, headers }, false);
    if (result) return result;
    throw new Error('嵌入页面未声明可播放媒体。');
  })).catch(() => undefined);
}

function appendPage(service: TvBoxParseService, page: URL) {
  const endpoint = parserHttpUrl(service.url);
  // Keep the entire page URL in its parameter, including any ampersands.
  const encodedPage = encodeURIComponent(page.href);
  const template = /\{url\}|%7Burl%7D/i;
  return parserHttpUrl(template.test(endpoint.href)
    ? endpoint.href.replace(template, encodedPage)
    : endpoint.href + encodedPage);
}

function selectServices(services: TvBoxParseService[], type: number, flag: string) {
  const ofType = services.filter(service => service.type === type);
  const match = ofType.filter(service => service.flags.includes(flag));
  return match.length ? match : ofType;
}

function sitePlaybackPrefix(source: MovieSourceRecord): string {
  try {
    const prefix = JSON.parse(source.raw_json)?.playUrl;
    return typeof prefix === 'string' && /^(parse|json):/i.test(prefix) ? prefix : '';
  } catch { return ''; }
}

async function within<T>(milliseconds: number, operation: (signal: AbortSignal) => Promise<T>, parent?: AbortSignal) {
  const controller = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let resolveAbort: (() => void) | undefined;
  const deadline = new Promise<undefined>(resolve => { timer = setTimeout(resolve, milliseconds); resolveAbort = () => resolve(undefined); });
  const detach = attachOperationAbort(parent, () => { controller.abort(); resolveAbort?.(); });
  try {
    return await Promise.race([operation(controller.signal).catch(() => undefined), deadline]);
  } finally {
    clearTimeout(timer);
    detach();
    controller.abort();
  }
}

async function tryWebProbe(
  targets: { url: URL; headers: Record<string, string> }[], page: URL, settings: PlaybackRules, detect: boolean, parent?: AbortSignal,
): Promise<ResolvedMedia | undefined> {
  const probe = webProbe;
  if (!probe || !targets.length) return;
  return within(6_500, signal => {
    let next = 0;
    const worker = async () => {
      while (!signal.aborted && next < targets.length) {
        const target = targets[next++];
        try {
          const result = await readNativeMedia(probe, target, page, settings, detect, signal);
          if (result) return result;
        } catch { /* The next eligible page may load a usable media address. */ }
      }
      throw new Error('网页未加载可播放媒体。');
    };
    return Promise.any(Array.from({ length: Math.min(targets.length, 2) }, worker));
  }, parent);
}

async function readNativeMedia(
  probe: VodWebProbe, target: { url: URL; headers: Record<string, string> }, page: URL, settings: PlaybackRules,
  detect: boolean, signal: AbortSignal,
) {
  if (signal.aborted) return;
  const observed = await probe(target.url.href, signal, { ...settings, headers: target.headers, detect });
  if (!observed || signal.aborted) return;
  const url = parserHttpUrl(observed.url);
  const rule = playbackRuleDecision(url, settings.rules);
  const echoedPage = url.href === page.href.split('#', 1)[0] || url.href === target.url.href.split('#', 1)[0];
  if (isPlaybackAd(url, settings.adHosts) || rule === 'exclude' ||
      observed.verifiedMedia !== '1' && !isVodMediaUrl(url) && (echoedPage || rule !== 'include')) return;
  const referer = parserHttpUrl(observed.referer || target.url.href).href;
  return declaredPlayback(url.href, referer, target.headers);
}

export async function resolveVodPage(
  source: MovieSourceRecord, episode: MovieEpisode, address: string, parser = '', requestHeaders?: unknown, detect = false,
): Promise<ResolvedMedia | undefined> {
  if (!address) return;
  checkSourceOperation(source);
  const parent = sourceOperation(source)?.signal;
  function budget<T>(ms: number, work: (signal: AbortSignal) => Promise<T>) { checkSourceOperation(source); return within(ms, work, parent); }
  const { services, adHosts, rules } = sourcePlaybackSettings(source);
  const settings = { adHosts, rules };
  const pageHeaders = webPageHeaders(requestHeaders);
  let page: URL;
  try { page = parserHttpUrl(address, undefined, true); } catch { return; }
  const format = parser.slice(0, parser.indexOf(':')).toLowerCase();
  const selection = parser.slice(parser.indexOf(':') + 1).trim();
  const flag = episode.lineName ?? episode.lineId ?? '';
  const named = format === 'parse' ? services.find(service => service.name === selection) : undefined;
  const explicit = format === 'json' ? { name: selection, type: 1, url: selection, flags: [], headers: {} } : named;
  const candidates = explicit?.type === 4
    ? [...selectServices(services, 1, flag), ...selectServices(services, 0, flag)]
    : explicit ? [explicit] : !parser ? selectServices(services, 1, flag) : [];

  if (!parser) {
    const declared = await budget(2_500, signal => readPageMedia(page, signal, { ...settings, headers: pageHeaders }));
    if (declared) return declared;
  }

  const eligible = candidates.filter(service => service.type === 0 || service.type === 1).slice(0, 24);
  const resolved = eligible.length ? await budget(5_000, signal => {
    let next = 0;
    const worker = async () => {
      while (!signal.aborted && next < eligible.length) {
        const service = eligible[next++];
        try {
          const target = appendPage(service, page);
          const result = service.type === 1
            ? await readJsonMedia(service, target, page, signal, settings)
            : await readPageMedia(target, signal, { ...settings, headers: webPageHeaders(service.headers) });
          if (result) return result;
        } catch { /* A failed endpoint does not prevent the other parsers from answering. */ }
      }
      throw new Error('没有解析到直接播放地址。');
    };
    return Promise.any(Array.from({ length: Math.min(eligible.length, 6) }, worker));
  }) : undefined;
  if (resolved) return resolved;

  const htmlServices = parser ? eligible.filter(service => service.type === 0) : selectServices(services, 0, flag).slice(0, 8);
  const webTargets = htmlServices.flatMap(service => {
    try { return [{ url: appendPage(service, page), headers: webPageHeaders(service.headers) }]; } catch { return []; }
  });
  if (!parser && webTargets.length) {
    const declared = await budget(2_500, signal => Promise.any(webTargets.map(async target => {
      const result = await readPageMedia(target.url, signal, { ...settings, headers: target.headers });
      if (result) return result;
      throw new Error('网页解析服务未声明可播放媒体。');
    })));
    if (declared) return declared;
  }
  if (!parser) webTargets.unshift({ url: page, headers: pageHeaders });
  checkSourceOperation(source);
  const detected = await tryWebProbe(webTargets, page, settings, detect, parent);
  checkSourceOperation(source);
  if (detected) return detected;
  const probe = interactiveProbe;
  const target = webTargets.find(({ url }) => !isPlaybackAd(url, settings.adHosts) && playbackRuleDecision(url, settings.rules) !== 'exclude');
  if (probe && target) {
    throw new VodWebInteractionRequired(target.url.hostname, async signal => {
      try { return await readNativeMedia(probe, target, page, settings, false, signal); }
      catch { return undefined; }
    });
  }
}

export async function resolveVodPayload(
  value: unknown, source: MovieSourceRecord, episode: MovieEpisode, base: URL | string | null | undefined,
  headers: Parameters<typeof mediaResult>[1],
) {
  const payload = playbackPayload(value, base);
  const parser = payload.parser || sitePlaybackPrefix(source);
  let target: URL | undefined;
  try {
    if (payload.page) target = resolveSourceHttpUrl(payload.page, base);
  } catch { /* An invalid page must not be sent to an external parser. */ }
  const hasPageServices = target && isPlaybackPage(target) && (vodWebProbeAvailable() || sourceParseServices(source).length > 0);
  if (!payload.requiresWebParse && !parser && !hasPageServices && !(target && payload.detect)) return mediaResult(payload, headers);
  if (target && isVodMediaUrl(target)) {
    return mediaResult(playbackPayload({ url: target.href, headers: payload.headers }), headers);
  }
  const result = target && await resolveVodPage(source, episode, target.href, parser, payload.headers, payload.detect);
  if (result) return result;
  throw new Error('解析服务未返回可直接播放的地址，请选择其他线路。');
}
