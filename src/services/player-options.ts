export type PlaybackEngine = 'avplayer' | 'mpv' | 'aether';
export type SkipTimes = { intro: number; outro: number };
export type PlayerOptions = {
  autoNext: boolean;
  autoFallback: boolean;
  defaultEngine: PlaybackEngine | 'auto';
  rate: number;
  doubleTap: 'seek' | 'toggle';
  subtitleSize: number;
  danmakuOpacity: number;
  danmakuRows: number;
  danmakuEnabled: boolean;
  danmakuServer: string;
  subtitleServer: string;
  upscale: boolean;
  fullDolbyVision: boolean;
};

export const playbackRates = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3, 4] as const;

export const defaultOptions: PlayerOptions = {
  autoNext: true, autoFallback: true, defaultEngine: 'auto', rate: 1, doubleTap: 'seek',
  subtitleSize: 20, danmakuOpacity: 0.8, danmakuRows: 4, danmakuEnabled: true,
  danmakuServer: '', subtitleServer: '',
  upscale: false, fullDolbyVision: false,
};

export function bounded(value: unknown, min: number, max: number, fallback: number) {
  return typeof value === 'number' && Number.isFinite(value)
    ? Math.max(min, Math.min(max, value)) : fallback;
}

export function normalizeOptions(input?: Partial<PlayerOptions> | null): PlayerOptions {
  const preferred = input?.defaultEngine;
  return {
    autoNext: input?.autoNext !== false,
    autoFallback: input?.autoFallback !== false,
    defaultEngine: preferred === 'mpv' || preferred === 'avplayer' || preferred === 'aether' ? preferred : 'auto',
    rate: bounded(input?.rate, 0.5, 4, 1),
    doubleTap: input?.doubleTap === 'toggle' ? 'toggle' : 'seek',
    subtitleSize: Math.round(bounded(input?.subtitleSize, 14, 36, defaultOptions.subtitleSize)),
    danmakuOpacity: bounded(input?.danmakuOpacity, 0.1, 1, defaultOptions.danmakuOpacity),
    danmakuRows: Math.round(bounded(input?.danmakuRows, 1, 10, defaultOptions.danmakuRows)),
    danmakuEnabled: input?.danmakuEnabled !== false,
    danmakuServer: typeof input?.danmakuServer === 'string' ? input.danmakuServer.trim().slice(0, 2048) : '',
    subtitleServer: typeof input?.subtitleServer === 'string' ? input.subtitleServer.trim().slice(0, 2048) : '',
    upscale: input?.upscale === true,
    fullDolbyVision: input?.fullDolbyVision === true,
  };
}

export function normalizeSkipTimes(times?: Partial<SkipTimes> | null) {
  return {
    intro: Math.round(bounded(times?.intro, 0, 1800, 0)),
    outro: Math.round(bounded(times?.outro, 0, 1800, 0)),
  };
}

export function skipWindow(times: SkipTimes, duration: number) {
  if (!Number.isFinite(duration) || duration <= times.intro + times.outro + 10) return;
  return { start: times.intro, end: duration - times.outro };
}

export function skipMarkers(times: SkipTimes, duration: number) {
  const window = skipWindow(times, duration);
  if (!window) return [];
  return [
    ...(window.start > 0 ? [{ label: '片头结束', percent: 100 * window.start / duration }] : []),
    ...(times.outro > 0 ? [{ label: '片尾开始', percent: 100 * window.end / duration }] : []),
  ];
}

export function chooseEngine(preference: PlayerOptions['defaultEngine'], url: string): PlaybackEngine {
  if (preference !== 'auto') return preference;
  return /\.(?:mkv|avi|flv|webm|wmv|rmvb|mpd|ts|m2ts|ogv)(?:$|[?#])/i.test(url) ? 'mpv' : 'avplayer';
}

export function availableEngine(preference: PlayerOptions['defaultEngine'], url: string, mpv: boolean, aether: boolean): PlaybackEngine {
  const engine = chooseEngine(preference === 'aether' && !aether ? 'auto' : preference, url);
  return engine === 'mpv' && !mpv ? 'avplayer' : engine;
}

export const playbackEngineNames = { avplayer: 'AVPlayer', mpv: 'MPV', aether: 'AetherEngine' } as const;

export function dragRate(initial: number, dx: number) {
  return Math.max(1.25, Math.min(3, initial + Math.round(dx / 48) * 0.25));
}
