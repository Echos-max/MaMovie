import type { MovieSourceRecord, ParsedTvBoxConfig, TvBoxParseService, TvBoxPlaybackRule } from '../../types/subscription';
import { resolveSourceHttpUrl } from '../source-http-url';
import { playbackHeaders } from './playback-payload';

export function parserHttpUrl(address: string, base?: string, preserveHash = false): URL {
  const url = resolveSourceHttpUrl(address, base);
  const host = url.hostname.toLowerCase().replace(/\.$/, '');
  if (url.username || url.password || !host.includes('.') || host.includes(':') ||
      /^(?:localhost$|0\.|10\.|127\.|169\.254\.|172\.(?:1[6-9]|2\d|3[01])\.|192\.168\.)/.test(host) ||
      /\.(?:localhost|local)$/.test(host)) {
    throw new Error('解析地址必须是可公开访问的 HTTP/HTTPS 地址。');
  }
  if (!preserveHash) url.hash = '';
  return url;
}

export function readTvBoxParseServices(input: unknown, base?: string): TvBoxParseService[] {
  if (!Array.isArray(input)) return [];
  return input.slice(0, 64).flatMap((item): TvBoxParseService[] => {
    if (!item || typeof item !== 'object') return [];
    const type = typeof item.type === 'string' && /^[0-4]$/.test(item.type) ? Number(item.type) : item.type;
    if (!Number.isInteger(type) || type < 0 || type > 4) return [];

    const name = typeof item.name === 'string' ? item.name.trim() : '';
    let url = typeof item.url === 'string' ? item.url.trim() : '';
    if (type === 0 || type === 1) {
      if (!url) return [];
      try { url = parserHttpUrl(url, base).href; } catch { return []; }
    }
    if (!name && !url) return [];
    const rawFlags = item.ext?.flag ?? item.flags;
    const flags = (Array.isArray(rawFlags) ? rawFlags : [rawFlags])
      .filter((flag): flag is string => typeof flag === 'string' && Boolean(flag.trim()))
      .map(flag => flag.trim());
    return [{ name: name || url, type, url, flags, headers: playbackHeaders(item.ext?.header ?? item.headers) }];
  });
}

export function readPlaybackAdHosts(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  const hosts = new Set<string>();
  for (const entry of value.slice(0, 256)) {
    if (typeof entry !== 'string') continue;
    const host = entry.trim().toLowerCase().replace(/^\*?\./, '').replace(/\.$/, '');
    if (host.length <= 253 && /^(?:[a-z\d](?:[a-z\d-]*[a-z\d])?\.)+[a-z\d](?:[a-z\d-]*[a-z\d])?$/.test(host)) hosts.add(host);
  }
  return [...hosts];
}

export function playbackSettingsJson(config: ParsedTvBoxConfig): string {
  const services = config.parseServices ?? [];
  return JSON.stringify(config.playbackAdHosts?.length || config.playbackRules?.length
    ? { services, adHosts: config.playbackAdHosts, rules: config.playbackRules } : services);
}

const playableControls = new Set(['vjs-big-play-button', 'dplayer-play-icon', 'plyr__control--overlaid', 'art-icon-play', 'jw-icon-playback']);

function playControl(value: string): string | undefined {
  const known = value.replace(/^\./, '');
  if (playableControls.has(known)) return known;
  if (/^(?:button)?[.#](?:play|btn[-_]?play|video[-_]?play)[\w-]{0,32}$/i.test(value) ||
      /^(?:button)?\[data-(?:action|control|role)=(?:"play"|'play'|play)\]$/i.test(value)) return value;
}

function ruleStrings(value: unknown, maximum = 192): string[] {
  const entries = Array.isArray(value) ? value.slice(0, 16) : [value];
  return [...new Set(entries.flatMap(entry => typeof entry === 'string' && entry.trim() && entry.length <= maximum
    ? [entry.trim()] : []))];
}

export function readPlaybackRules(value: unknown): TvBoxPlaybackRule[] {
  if (!Array.isArray(value)) return [];
  return value.slice(0, 32).flatMap((entry): TvBoxPlaybackRule[] => {
    if (!entry || typeof entry !== 'object') return [];
    const hosts = ruleStrings(entry.hosts).map(host => host.toLowerCase().replace(/^\*\./, '').replace(/\.$/, ''))
      .filter(host => /^[a-z\d]+(?:[.-][a-z\d]+)*$/.test(host));
    if (!hosts.length) return [];
    const include = ruleStrings(entry.include ?? entry.regex);
    const exclude = ruleStrings(entry.exclude);
    const clicks = ruleStrings(entry.playControls ?? entry.click);
    for (const script of ruleStrings(entry.script)) {
      const className = /^document\.getElementsByClassName\(['"]([\w-]+)['"]\)\[0\]\.click\(\);?$/.exec(script)?.[1];
      const selector = /^document\.querySelector\((['"])(.{1,80})\1\)\.click\(\);?$/.exec(script)?.[2];
      if (className) clicks.push('.' + className);
      if (selector) clicks.push(selector);
    }
    const playControls = [...new Set(clicks.map(playControl).filter((control): control is string => Boolean(control)))];
    return include.length || exclude.length || playControls.length ? [{ hosts, include, exclude, playControls }] : [];
  });
}

function ruleMatches(value: string, pattern: string): boolean {
  if (value.includes(pattern)) return true;
  const escaped = pattern.replace(/\\./g, '');
  // Accept simple URL patterns without repeated or nested regex groups.
  if ((escaped.match(/\.\*/g)?.length ?? 0) > 1 || /[()*+?{}]/.test(escaped.replace(/\.\*/, ''))) return false;
  try { return new RegExp(pattern, 'i').test(value); } catch { return false; }
}

export function playbackRuleMatchesHost(rule: TvBoxPlaybackRule, host: string): boolean {
  const name = host.toLowerCase().replace(/\.$/, '');
  return rule.hosts.some(pattern => name === pattern || name.endsWith(`.${pattern}`) ||
    !pattern.includes('.') && name.split('.').some(label => label.includes(pattern)));
}

export function playbackRuleDecision(url: URL, rules: readonly TvBoxPlaybackRule[]): 'include' | 'exclude' | undefined {
  let nestedHost = '';
  const nested = url.searchParams.get('url') ?? url.searchParams.get('v');
  if (nested && /^https?:\/\//i.test(nested)) {
    try { nestedHost = new URL(nested).hostname; } catch { /* Only the outer host matches. */ }
  }
  const rule = rules.find(candidate => playbackRuleMatchesHost(candidate, url.hostname) ||
    Boolean(nestedHost && playbackRuleMatchesHost(candidate, nestedHost)));
  if (rule?.exclude.some(pattern => ruleMatches(url.href, pattern))) return 'exclude';
  if (rule?.include.some(pattern => ruleMatches(url.href, pattern))) return 'include';
}

export function sourcePlaybackSettings(source: MovieSourceRecord): {
  services: TvBoxParseService[]; adHosts: string[]; rules: TvBoxPlaybackRule[];
} {
  try {
    const input = JSON.parse(source.subscription_parse_services_json ?? 'null');
    return {
      services: readTvBoxParseServices(Array.isArray(input) ? input : input?.services),
      adHosts: readPlaybackAdHosts(input?.adHosts),
      rules: readPlaybackRules(input?.rules),
    };
  } catch { return { services: [], adHosts: [], rules: [] }; }
}

export function sourceParseServices(source: MovieSourceRecord) { return sourcePlaybackSettings(source).services; }

export function isPlaybackAd(url: URL, hosts: readonly string[]): boolean {
  const name = url.hostname.toLowerCase().replace(/\.$/, '');
  return hosts.some(host => name === host || name.endsWith(`.${host}`));
}
