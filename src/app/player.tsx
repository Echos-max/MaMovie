import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  AppState,
  BackHandler,
  Image,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import * as ScreenOrientation from 'expo-screen-orientation';
import { StatusBar } from 'expo-status-bar';
import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';

import { getSourceMovieDetail, getSourcePlayback } from '@/services/source-adapter-runtime';
import { listMovieSourceRuntimeInfo } from '@/services/source-library';
import { adjacentEpisode, findEpisode } from '@/services/episode-navigation';
import { readPlayerOptions, readSkipTimes, readWatchProgress, savePlayerOptions, saveSkipTimes, saveWatchProgress } from '@/services/database';
import type { MovieEpisode, MovieItem, PlaybackResult, PlaybackVariant } from '@/types/source-adapter';
import { playbackForRoute, releasePlayback, type MediaPlayback } from '../services/playback-session';
import { movieAliasesFromRoute, parseWorkTitle } from '@/services/movie-identity';
import { availableEngine, defaultOptions, normalizeOptions, normalizeSkipTimes, playbackEngineNames, playbackRates, skipMarkers, skipWindow, type PlayerOptions, type PlaybackEngine, type SkipTimes } from '@/services/player-options';
import { PlayerEpisodes } from '@/components/player/episodes';
import { PlayerGestures } from '@/components/player/gestures';
import { GlassSurface } from '@/components/liquid-glass';
import { mediaDescription, OptionsPanel, type ResizeMode } from '@/components/player/options-panel';
import { TimedOverlay, type TextLayer } from '@/components/player/timed-overlay';
import { TrackPanel } from '@/components/player/track-panel';
import { resolveAlternateSource, resolveFallback, searchAlternates, type AlternateSource, type ResolvedEpisode } from '../services/playback-routing';

import {
  MarcoAVPlayerView,
  MarcoRoutePicker,
  aetherSupported,
  mpvSupported,
  type MarcoAVPlayerError,
  type MarcoAVPlayerRef,
  type PlayerMediaInfo,
  type PlayerPictureState,
} from 'marco-avplayer';

function parseRouteHeaders(
    value: string | string[] | undefined,
): Record<string, string> {
  const raw = Array.isArray(value) ? value[0] : value;

  if (!raw?.trim()) {
    return {};
  }

  try {
    const parsed: unknown = JSON.parse(raw);

    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return {};
    }

    return Object.fromEntries(
        Object.entries(parsed).filter(
            (entry): entry is [string, string] =>
                typeof entry[1] === 'string',
        ),
    );
  } catch {
    return {};
  }
}

function getRouteString(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value)?.trim() ?? '';
}

function routeList(value: string | string[] | undefined) {
  try {
    const items = JSON.parse(getRouteString(value) || '[]');
    return Array.isArray(items) ? items : [];
  } catch { return []; }
}

function formatTime(value: number): string {
  if (!Number.isFinite(value) || value < 0) {
    return '00:00';
  }

  const total = Math.floor(value);
  const hours = Math.floor(total / 3600);
  const minutes = Math.floor((total % 3600) / 60);
  const seconds = total % 60;

  if (hours > 0) {
    return `${hours}:${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
  }

  return `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;
}


type EpisodeChange = {
  url: string;
  headers: string;
  variants?: PlaybackVariant[];
  episodeId: string;
  episodeName: string;
  lineId?: string;
  lineName?: string;
  triedLines?: string[];
  triedSources?: number[];
  movie?: MovieItem;
  resumePosition: string;
  playbackRate: number;
  autoNext: boolean;
  pauseOnOpen?: boolean;
};

export default function PlayerScreen() {
  useFocusEffect(useCallback(() => {
    if (Platform.OS !== 'android') return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => true);
    return () => subscription.remove();
  }, []));

  const playbackId = getRouteString(useLocalSearchParams<{ playbackId?: string }>().playbackId);
  const [initialMedia] = useState(() => playbackForRoute(playbackId));
  useEffect(() => () => releasePlayback(playbackId), [playbackId]);
  const [change, setChange] = useState<EpisodeChange>();
  const [options, setOptions] = useState<PlayerOptions>();
  const [sleep, setSleep] = useState(0);
  const [light, setLight] = useState(1);
  const [volume, setVolume] = useState(1);
  const [resize, setResize] = useState<ResizeMode>('fit');
  const optionQueue = useRef(Promise.resolve());
  useEffect(() => {
    let active = true;
    void readPlayerOptions().catch(() => defaultOptions).then(value => { if (active) setOptions(value); });
    void ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE).catch(console.warn);
    return () => {
      active = false;
      void ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(console.warn);
    };
  }, []);
  const update = (patch: Partial<PlayerOptions>) => {
    const next = normalizeOptions({ ...options, ...patch });
    setOptions(next);
    optionQueue.current = optionQueue.current.then(() => savePlayerOptions(next))
      .catch(() => Alert.alert('无法保存播放偏好', '本次播放仍会应用当前设置。'));
  };
  const key = change ? JSON.stringify([change.movie?.sourceId, change.movie?.id, change.lineId,
    change.lineName, change.episodeId, change.episodeName]) : 'initial';
  return <EpisodePlayer key={options ? key : 'waiting'} change={change} onChange={setChange}
    session={{ options, update, sleep, setSleep, light, setLight, volume, setVolume, resize, setResize, initialMedia }} />;
}

type Session = {
  initialMedia?: MediaPlayback;
  options?: PlayerOptions; update: (patch: Partial<PlayerOptions>) => void;
  sleep: number; setSleep: (deadline: number) => void;
  light: number; setLight: (level: number) => void; volume: number; setVolume: (level: number) => void;
  resize: ResizeMode; setResize: (mode: ResizeMode) => void;
};

function EpisodePlayer({ change, onChange, session }: {
  change?: EpisodeChange;
  onChange: (next: EpisodeChange) => void;
  session: Session;
}) {
  const { options = defaultOptions, update, sleep, setSleep, light, setLight, volume, setVolume, resize, setResize } = session;
  const router = useRouter();
  const insets = useSafeAreaInsets();

  const {
    detailUrl: routeDetailUrl,
    url: routeUrl,
    headers: routeHeaders,
    sourceId: routeSourceId,
    movieId: routeMovieId,
    movieTitle: routeMovieTitle,
    aliases: routeAliases,
    posterUrl: routePosterUrl,
    year: routeYear,
    episodeId: routeEpisodeId,
    episodeName: routeEpisodeName,
    lineId: routeLineId,
    lineName: routeLineName,
    triedSources: routeTriedSources,
    triedLines: routeTriedLines,
    resumePosition: routeResumePosition,
  } = useLocalSearchParams<{
    detailUrl?: string | string[];
    url?: string | string[];
    headers?: string | string[];
    sourceId?: string | string[];
    movieId?: string | string[];
    movieTitle?: string | string[];
    aliases?: string | string[];
    posterUrl?: string | string[];
    year?: string | string[];
    episodeId?: string | string[];
    episodeName?: string | string[];
    lineId?: string | string[];
    lineName?: string | string[];
    triedSources?: string | string[];
    triedLines?: string | string[];
    resumePosition?: string | string[];
  }>();

  const [renewedPlayback, setRenewedPlayback] = useState<MediaPlayback | undefined>(change ? undefined : session.initialMedia);
  const variants = renewedPlayback ? renewedPlayback.variants : change?.variants;
  const chosenQuality = useRef('');
  const videoUrl = renewedPlayback?.url || getRouteString(change?.url ?? routeUrl);
  const headers = renewedPlayback
    ? renewedPlayback.headers ?? {}
    : parseRouteHeaders(change?.headers ?? routeHeaders);

  const currentMovie = change?.movie;
  const sourceId = currentMovie?.sourceId ?? Number(getRouteString(routeSourceId));
  const movieId = currentMovie?.id ?? getRouteString(routeMovieId);
  const movieTitle = currentMovie?.title ?? getRouteString(routeMovieTitle);
  const posterUrl = currentMovie ? currentMovie.posterUrl ?? '' : getRouteString(routePosterUrl);
  const year = currentMovie ? currentMovie.year ?? '' : getRouteString(routeYear);
  const detailUrl = currentMovie ? currentMovie.detailUrl : getRouteString(routeDetailUrl);
  const episodeId = getRouteString(change?.episodeId ?? routeEpisodeId);
  const episodeName = getRouteString(change?.episodeName ?? routeEpisodeName);
  const lineId = getRouteString(change?.lineId ?? routeLineId);
  const lineName = getRouteString(change?.lineName ?? routeLineName);
  const parsedResumePosition = Number(getRouteString(change?.resumePosition ?? routeResumePosition));
  const resumePosition = Number.isFinite(parsedResumePosition)
    ? Math.max(0, parsedResumePosition)
    : 0;

  const playerRef = useRef<MarcoAVPlayerRef>(null);
  const autoPlayRequested = useRef(false);

  const [attempt, setAttempt] = useState(0);
  const retryTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const retries = useRef(0);
  const retryPosition = useRef(resumePosition);
  const retrying = useRef(false);
  const switching = useRef(false);
  const mounted = useRef(true);
  const ended = useRef(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(true);
  const [currentTime, setCurrentTime] = useState(0);
  const [scrubPercent, setScrubPercent] = useState<number | null>(null);
  const [frame, setFrame] = useState<{ bucket: number; uri: string; videoUrl: string }>();
  const [progressWidth, setProgressWidth] = useState(0);
  const [duration, setDuration] = useState(0);
  const [seekableStart, setSeekableStart] = useState(0);
  const [seekableEnd, setSeekableEnd] = useState(0);
  const [isLive, setIsLive] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(change?.playbackRate ?? options.rate);
  const autoNext = options.autoNext;
  const [playbackError, setPlaybackError] = useState('');
  const [hudVisible, setHudVisible] = useState(true);
  const [locked, setLocked] = useState(false);
  const [panel, setPanel] = useState<'episodes' | 'options' | 'subtitle' | 'danmaku'>();
  const [notice, setNotice] = useState('');
  const [interaction, setInteraction] = useState(0);
  const controlsVisible = !locked && (hudVisible || !!playbackError);
  const [layer, setLayer] = useState<TextLayer>({ subtitleDelay: 0, danmakuDelay: 0, subtitleVisible: true });
  const [moreControls, setMoreControls] = useState(false);
  const [picture, setPicture] = useState<PlayerPictureState>({ available: false, active: false });
  const [media, setMedia] = useState<PlayerMediaInfo>();
  const initialEngine = availableEngine(options.defaultEngine, videoUrl, mpvSupported, aetherSupported);
  const [engine, setEngine] = useState<PlaybackEngine>(initialEngine);
  const [detectingAudio, setDetectingAudio] = useState(false);
  const previewBucket = scrubPercent !== null && duration > 0 ? Math.floor(duration * scrubPercent / 200) : null;
  useEffect(() => {
    if (previewBucket === null || engine === 'mpv') return;
    let active = true;
    const task = setTimeout(() => {
      void playerRef.current?.previewFrame?.(previewBucket * 2).then(uri => {
        if (active && uri) setFrame({ bucket: previewBucket, uri, videoUrl });
      }).catch(() => {});
    }, 150);
    return () => { active = false; clearTimeout(task); };
  }, [engine, previewBucket, videoUrl]);
  const engineTried = useRef(false);
  const generation = useRef(0);
  const [skip, setSkip] = useState<SkipTimes>({ intro: 0, outro: 0 });
  const skipRef = useRef<SkipTimes>({ intro: 0, outro: 0 });
  const skipLoad = useRef<Promise<void> | undefined>(undefined);
  const skipWrites = useRef(Promise.resolve());
  const introDone = useRef(false);
  const ignoreTail = useRef(false);
  const userSeek = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [sourceChoices, setSourceChoices] = useState<AlternateSource[] | null>(null);
  const [sourceBusy, setSourceBusy] = useState(false);
  const [sourceError, setSourceError] = useState('');
  const sourceSearch = useRef(0);
  const [recoveryMessage, setRecoveryMessage] = useState('');
  const work: MovieItem = currentMovie ?? {
    id: movieId, sourceId, sourceKey: '', title: movieTitle, year, detailUrl, posterUrl, remarks: null,
    aliases: movieAliasesFromRoute(getRouteString(routeAliases)),
  };
  const episode = { id: episodeId, name: episodeName, lineId, lineName, url: videoUrl };

  const currentTimeRef = useRef(0);
  const durationRef = useRef(0);
  const isLiveRef = useRef(false);
  const lastSavedPositionRef = useRef(-10);
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve());
  const lastQueuedPositionRef = useRef(-10);
  const resumeAppliedRef = useRef(false);
  const saveProgressOnUnmountRef = useRef<(() => Promise<void>) | null>(null);
  const picturePlans = useRef<EpisodeChange[]>([]);
  const resumingPicture = useRef(false);
  const resumePictureRef = useRef<() => Promise<void>>(async () => {});

  useEffect(() => {
    if (!sourceId || !movieId || !session.options) return;
    let active = true;
    skipLoad.current = readSkipTimes(sourceId, movieId).then(value => {
      if (!active) return;
      skipRef.current = value;
      setSkip(value);
    }).catch(() => undefined);
    return () => { active = false; };
    // Each episode has a separate screen instance.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceId, movieId]);

  useEffect(() => {
    if (!hudVisible || !isPlaying || scrubPercent !== null || panel || sourceChoices || playbackError || moreControls) return;
    const timer = setTimeout(() => setHudVisible(false), 3600);
    return () => clearTimeout(timer);
  }, [hudVisible, interaction, isPlaying, scrubPercent, panel, sourceChoices, playbackError, moreControls]);
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''), 2800);
    return () => clearTimeout(timer);
  }, [notice]);
  useEffect(() => {
    if (!sleep) return;
    const timer = setTimeout(() => {
      if (!mounted.current) return;
      void playerRef.current?.pause().catch(() => undefined);
      setSleep(0);
      setNotice('定时暂停');
      setHudVisible(true);
    }, Math.max(0, sleep - Date.now()));
    return () => clearTimeout(timer);
  }, [sleep, setSleep]);

  function updateSkip(value: SkipTimes) {
    const sanitized = normalizeSkipTimes(value);
    skipRef.current = sanitized;
    setSkip(sanitized);
    // Marking the current position must not immediately jump to the next episode.
    ignoreTail.current = durationRef.current > 0 && currentTimeRef.current >= durationRef.current - sanitized.outro - 1;
    skipWrites.current = skipWrites.current.then(() => saveSkipTimes(sourceId, movieId, sanitized))
      .catch(() => { if (mounted.current) setNotice('无法保存跳过设置'); });
  }

  function requestEngine(next: PlaybackEngine, fallback: boolean) {
    if (!mounted.current || retrying.current || switching.current || (next === 'mpv' && !mpvSupported)) return;
    if (retryTimer.current) clearTimeout(retryTimer.current);
    retryTimer.current = null;
    engineTried.current = fallback;
    retries.current = 0;
    generation.current++;
    retryPosition.current = Math.max(0, retryPosition.current, currentTimeRef.current);
    autoPlayRequested.current = false;
    resumeAppliedRef.current = false;
    setPlaybackError('');
    setPicture({ available: false, active: false });
    setMedia(undefined);
    setIsBuffering(true);
    setIsPlaying(false);
    setEngine(next);
    setAttempt(value => value + 1);
    setNotice('切换至 ' + (next === 'mpv' ? 'MPV' : 'AVPlayer'));
  }

  function selectEngine(value: PlayerOptions['defaultEngine']) {
    const next = availableEngine(value, videoUrl, mpvSupported, aetherSupported);
    update({ defaultEngine: value });
    if (next !== engine || playbackError) requestEngine(next, false);
  }

  function toggleEnhancement(key: 'upscale' | 'fullDolbyVision') {
    if (engine !== 'aether') return;
    update({ [key]: !options[key] });
    requestEngine('aether', false);
  }

  function selectVariant(variant: PlaybackVariant) {
    if (retrying.current || switching.current || variant.url === videoUrl) return;
    chosenQuality.current = variant.label;
    setRenewedPlayback({ url: variant.url, headers: variant.headers, variants });
    requestEngine(availableEngine(options.defaultEngine, variant.url, mpvSupported, aetherSupported), false);
    setNotice('已选择 ' + variant.label);
    setPanel(undefined);
  }

  function setTrack(type: 'audio' | 'subtitle', id: number) {
    if (!playerRef.current?.selectTrack) return;
    void playerRef.current.selectTrack(type, id).catch(() => setNotice('无法切换该轨道'));
  }

  async function persistProgress(force = false): Promise<void> {
    if (
      !Number.isInteger(sourceId)
      || sourceId <= 0
      || !movieId
      || !movieTitle
      || !episodeId
      || !episodeName
      || isLiveRef.current
      || !resumeAppliedRef.current
      || durationRef.current <= 0
    ) {
      return;
    }

    const position = Math.max(0, currentTimeRef.current);
    if (position <= 0 && !ended.current) return;
    const totalDuration = Math.max(0, durationRef.current);

    if (
      !force
      && Math.abs(position - lastQueuedPositionRef.current) < 10
    ) {
      return;
    }

    const progress = {
      sourceId,
      movieId,
      movieTitle,
      detailUrl,
      completed: ended.current,
      posterUrl: posterUrl || null,
      year: year || null,
      episodeId,
      episodeName,
      lineId: lineId || null,
      lineName: lineName || null,
      currentTime: position,
      duration: totalDuration,
    };

    lastQueuedPositionRef.current = position;

    const saveTask = saveQueueRef.current
      .catch(() => undefined)
      .then(async () => {
        await saveWatchProgress(progress);
        lastSavedPositionRef.current = position;
      });

    saveQueueRef.current = saveTask;

    try {
      await saveTask;
    } catch (error) {
      if (lastQueuedPositionRef.current === position) {
        lastQueuedPositionRef.current = lastSavedPositionRef.current;
      }

      console.warn('保存观看进度失败：', error);
    }
  }
  useEffect(() => {
    mounted.current = true;
    saveProgressOnUnmountRef.current = () => persistProgress(true);
    const listener = AppState.addEventListener('change', state => {
      if (state === 'active') void resumePictureRef.current();
      else void persistProgress(true);
    });
    return () => {
      mounted.current = false;
      if (retryTimer.current) clearTimeout(retryTimer.current);
      clearTimeout(userSeek.current);
      listener.remove();
      void saveProgressOnUnmountRef.current?.();
    };
    // 当前播放器实例的路由元数据在挂载期间保持不变。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  async function loadEpisodeContext() {
    const entries = await listMovieSourceRuntimeInfo();
    const source = entries.find(entry => entry.source.id === sourceId)?.source;
    if (!source) throw new Error('当前影视源已停用。');
    const detail = await getSourceMovieDetail(source, {
      ...work, sourceKey: source.site_key,
    });
    return { source, detail, episodes: detail.episodes, current: findEpisode(detail.episodes, episodeId, episodeName, lineId) };
  }

  const canStagePicture = autoNext && engine === 'avplayer' && duration > 0 && !isLive;
  useEffect(() => {
    const player = playerRef.current;
    if (!player?.stagePictureEpisodes || !sourceId || !movieId) return;
    let cancelled = false;
    if (!canStagePicture) {
      void player.stagePictureEpisodes('[]').catch(() => undefined);
      return;
    }
    async function prepare() {
      if (!player) return;
      const { source, episodes, current } = await loadEpisodeContext();
      await skipLoad.current;
      const plans: EpisodeChange[] = [];
      const queue = [];
      let cursor = current;
      for (let index = 0; index < 2 && cursor && !cancelled; index++) {
        const next = adjacentEpisode(episodes, cursor, 1);
        if (!next) break;
        const playback = await getSourcePlayback(source, next).catch(() => undefined);
        if (!playback || playback.kind === 'web-page' || !/^https?:\/\//i.test(playback.url)) break;
        const saved = await readWatchProgress(sourceId, movieId, next.id, next.lineId).catch(() => null);
        const position = saved && !saved.completed && saved.episode_name === next.name ? saved.current_time : 0;
        const start = Math.max(position, skipWindow(skipRef.current, durationRef.current)?.start ?? 0);
        plans.push({
          url: playback.url, headers: JSON.stringify(playback.headers ?? {}), variants: playback.variants,
          episodeId: next.id, episodeName: next.name, lineId: next.lineId, lineName: next.lineName,
          resumePosition: String(start), playbackRate, autoNext: true,
        });
        queue.push({ token: String(plans.length), url: playback.url, headers: playback.headers, start });
        cursor = next;
        if (cancelled || playerRef.current !== player) return;
        picturePlans.current = [...plans];
        const outro = skipWindow(skipRef.current, durationRef.current) ? skipRef.current.outro : 0;
        await player.stagePictureEpisodes(JSON.stringify({ episodes: queue, outro }));
      }
    }
    void prepare().catch(() => undefined);
    return () => { cancelled = true; };
    // The episode context is stable for this player instance.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt, canStagePicture, movieId, skip.intro, skip.outro, sourceId, videoUrl]);

  async function resumePictureSequence() {
    if (resumingPicture.current || !mounted.current || AppState.currentState !== 'active') return;
    const player = playerRef.current;
    if (!player?.pictureHandoff) return;
    resumingPicture.current = true;
    try {
      const result = await player.pictureHandoff();
      const next = result && picturePlans.current[Number(result.token) - 1];
      if (!result || !next || !mounted.current || playerRef.current !== player) return;
      saveProgressOnUnmountRef.current = null;
      await saveQueueRef.current.catch(() => undefined);
      const lastCompleted = result.completed.some(item => item.token === result.token);
      for (const item of result.completed) {
        const played = picturePlans.current[Number(item.token) - 1];
        if (item.token !== 'initial' && !played) continue;
        await saveWatchProgress({
          sourceId, movieId, movieTitle, detailUrl, posterUrl: posterUrl || null, year: year || null,
          episodeId: played?.episodeId ?? episodeId, episodeName: played?.episodeName ?? episodeName,
          lineId: (played?.lineId ?? lineId) || null, lineName: (played?.lineName ?? lineName) || null,
          completed: true, currentTime: item.duration, duration: item.duration,
        }).catch(() => undefined);
      }
      if (mounted.current) onChange({
        ...next, resumePosition: String(lastCompleted ? 0 : result.position), playbackRate, autoNext,
        pauseOnOpen: lastCompleted,
      });
    } catch {
      if (mounted.current) setNotice('暂时无法同步画中画的续播进度');
    } finally {
      resumingPicture.current = false;
    }
  }
  useEffect(() => { resumePictureRef.current = resumePictureSequence; });

  async function detectClipBoundaries() {
    if (detectingAudio) return;
    setDetectingAudio(true);
    const attempt = generation.current;
    const active = () => mounted.current && generation.current === attempt;
    try {
      const { source, episodes, current } = await loadEpisodeContext();
      const neighbor = current && (adjacentEpisode(episodes, current, 1) ?? adjacentEpisode(episodes, current, -1));
      const alternate = neighbor && await getSourcePlayback(source, neighbor);
      if (!active()) return;
      if (!alternate || alternate.kind === 'web-page') {
        Alert.alert('无法识别片头片尾', '同一线路需要有另一集可以直接播放的视频。');
        return;
      }
      const result = await playerRef.current?.detectRepeatedAudio?.(alternate.url, alternate.headers ?? {});
      if (!active()) return;
      if (!result?.intro && !result?.outro) {
        Alert.alert('未识别到重复音频', '两集片头或片尾附近需要有至少 10 秒的相同音频。');
        return;
      }
      Alert.alert('识别到重复音频', [
        result.intro ? `片头约 ${result.intro} 秒` : '',
        result.outro ? `片尾约 ${result.outro} 秒` : '',
      ].filter(Boolean).join('\n'), [
        { text: '取消', style: 'cancel' },
        { text: '应用跳过时间', onPress: () => {
          if (active()) updateSkip({ intro: result.intro || skipRef.current.intro, outro: result.outro || skipRef.current.outro });
        } },
      ]);
    } catch (error) {
      if (active()) {
        const message = error instanceof Error ? error.message : '';
        const limit = message.includes('128 MB') || message.includes('完整视频文件');
        const explanation = limit ? '这个片源无法按时间读取音轨，下载分析的单集上限为 128 MB。'
          : message.includes('HLS') ? '这条 HLS 点播暂时无法读取音轨。' : '请检查片源连接，或试用另一条线路。';
        Alert.alert('无法读取剧集音轨', explanation);
      }
    } finally {
      if (mounted.current) setDetectingAudio(false);
    }
  }

  async function switchEpisode(step: -1 | 1 | MovieEpisode, automatic = false, keepPosition = false) {
    if (switching.current || retrying.current || !sourceId || !movieId) return;
    if (retryTimer.current) clearTimeout(retryTimer.current);
    retryTimer.current = null;
    switching.current = true;
    try {
      const { source, detail, episodes, current } = await loadEpisodeContext();
      const next = typeof step === 'number' ? current && adjacentEpisode(episodes, current, step)
        : findEpisode(episodes, step.id, step.name, step.lineId || step.lineName);
      if (!next || !mounted.current) {
        if (!next && mounted.current) {
          if (typeof step !== 'number') throw new Error('选中的剧集已失效，请重新选择。');
          setNotice(step > 0 ? '已是最后一集' : '已是第一集');
          setHudVisible(true);
        }
        return;
      }
      const saved = await readWatchProgress(sourceId, movieId, next.id, next.lineId).catch(() => null);
      const position = keepPosition ? Math.max(currentTimeRef.current, retryPosition.current)
        : saved && !saved.completed && saved.episode_name === next.name ? saved.current_time : 0;
      let playback: PlaybackResult;
      try {
        playback = await getSourcePlayback(source, next);
      } catch (error) {
        if (!options.autoFallback) throw error;
        const active = () => mounted.current && AppState.currentState === 'active';
        const route = await resolveFallback({ ...work, aliases: detail.aliases ?? work.aliases }, next,
          active, { source, detail });
        if (!route) throw error;
        if (active()) {
          await playerRef.current?.pause();
          await changeRoute(route, position);
        }
        return;
      }
      if (!mounted.current || (automatic && AppState.currentState !== 'active')) return;
      if (playback.kind === 'web-page') {
        if (automatic) return;
        throw new Error('该线路没有提供应用内播放地址。');
      }
      await playerRef.current?.pause();
      await persistProgress(true);
      if (!mounted.current) return;
      onChange({
        url: playback.url, headers: JSON.stringify(playback.headers || {}), variants: playback.variants,
        episodeId: next.id, episodeName: next.name,
        lineId: next.lineId || '', lineName: next.lineName || '',
        resumePosition: String(position),
        playbackRate,
        autoNext,
        movie: currentMovie,
      });
    } catch (error) {
      if (typeof step !== 'number') throw error;
      if (mounted.current) {
        await playerRef.current?.pause().catch(() => undefined);
        setPlaybackError(String(error));
      }
    } finally {
      switching.current = false;
    }
  }

  function closeSourceChoices() {
    if (switching.current) return;
    sourceSearch.current += 1;
    setSourceChoices(null);
    setSourceBusy(false);
  }

  async function openSourceChoices() {
    if (sourceBusy || switching.current || retrying.current || !movieTitle) return;
    const request = ++sourceSearch.current;
    const active = () => mounted.current && sourceSearch.current === request;
    setSourceChoices([]);
    setSourceError('');
    setSourceBusy(true);
    try {
      const context = await loadEpisodeContext().catch(() => undefined);
      if (!active()) return;
      const matchingWork = { ...work, aliases: context?.detail.aliases ?? work.aliases };
      const results = await searchAlternates(matchingWork, active, setSourceChoices);
      if (active()) setSourceChoices(results);
    } catch (error) {
      if (active()) setSourceError(error instanceof Error ? error.message : '无法检索其他片源。');
    } finally {
      if (active()) setSourceBusy(false);
    }
  }

  async function changeRoute(route: ResolvedEpisode, resume: number) {
    await persistProgress(true);
    if (!mounted.current || AppState.currentState !== 'active') return;
    const { episode: next, playback } = route;
    onChange({
      url: playback.url, headers: JSON.stringify(playback.headers || {}), variants: playback.variants,
      episodeId: next.id, episodeName: next.name,
      lineId: next.lineId || '', lineName: next.lineName || '',
      movie: route.movie, triedLines: route.triedLines, triedSources: route.triedSources,
      resumePosition: String(resume), playbackRate, autoNext,
    });
  }

  async function switchSource(option: AlternateSource) {
    if (switching.current || retrying.current) return;
    sourceSearch.current++;
    switching.current = true;
    setSourceBusy(true);
    setSourceError('');
    try {
      const context = await loadEpisodeContext().catch(() => undefined);
      const active = () => mounted.current && AppState.currentState === 'active';
      const route = await resolveAlternateSource(
        { ...work, aliases: context?.detail.aliases ?? work.aliases }, context?.current ?? episode, option, active,
      );
      if (!active()) return;
      if (!route) throw new Error('这个片源没有找到同一季、同一集的可用线路。');
      const position = Math.max(currentTimeRef.current, retryPosition.current);
      await playerRef.current?.pause();
      await changeRoute(route, position);
    } catch (error) {
      if (mounted.current) setSourceError(error instanceof Error ? error.message : '切换片源失败。');
    } finally {
      switching.current = false;
      if (mounted.current) setSourceBusy(false);
    }
  }

  async function tryAlternateLine(message: string) {
    if (switching.current || retrying.current || !mounted.current) return;
    const active = () => mounted.current && AppState.currentState === 'active';
    if (isLiveRef.current || !sourceId || !movieId || !active()) {
      setPlaybackError(message);
      return;
    }
    switching.current = true;
    setIsBuffering(true);
    setRecoveryMessage('正在尝试同一集的其他线路和片源…');
    const resume = Math.max(currentTimeRef.current, retryPosition.current);
    try {
      const context = await loadEpisodeContext().catch(() => undefined);
      const route = await resolveFallback(
        { ...work, aliases: context?.detail.aliases ?? work.aliases }, context?.current ?? episode,
        active, context,
        change ? change.triedLines : routeList(routeTriedLines).filter(item => typeof item === 'string'),
        change ? change.triedSources : routeList(routeTriedSources).filter(Number.isSafeInteger),
      );
      if (route && active()) await changeRoute(route, resume);
      else if (mounted.current) setPlaybackError(message);
    } catch {
      if (mounted.current) setPlaybackError(message);
    } finally {
      switching.current = false;
      if (mounted.current) {
        setRecoveryMessage('');
        setIsBuffering(false);
      }
    }
  }

  async function retryPlayback() {
    if (retryTimer.current) clearTimeout(retryTimer.current);
    retryTimer.current = null;
    if (!mounted.current || switching.current || retrying.current) return;
    retrying.current = true;
    setPlaybackError('');
    setIsBuffering(true);
    try {
      if (sourceId > 0 && movieId && episodeId && !isLiveRef.current) {
        const { source, current } = await loadEpisodeContext();
        if (!mounted.current) return;
        if (current) {
          const playback = await getSourcePlayback(source, current);
          if (!mounted.current) return;
          if (playback.kind !== 'web-page' && playback.url) {
            const match = playback.variants?.find(variant => variant.label === chosenQuality.current);
            setRenewedPlayback(match ? { ...playback, url: match.url, headers: match.headers } : playback);
          }
        }
      }
    } catch {
      // A transient catalogue failure can still leave the current media address usable.
    } finally {
      retrying.current = false;
      if (mounted.current) {
        generation.current++;
        if (resumeAppliedRef.current && currentTimeRef.current > 0) retryPosition.current = currentTimeRef.current;
        autoPlayRequested.current = false;
        resumeAppliedRef.current = false;
        setAttempt(value => value + 1);
      }
    }
  }

  function videoFailed(error: MarcoAVPlayerError) {
    if (!mounted.current || retrying.current || switching.current) return;
    void persistProgress(true);
    if (error.retryable && retries.current < 2 && AppState.currentState === 'active') {
      if (!retryTimer.current) {
        const delay = 1500 * (2 ** retries.current++);
        retryTimer.current = setTimeout(retryPlayback, delay);
      }
      setIsBuffering(true);
    } else if (error.engineFallback && (engine === 'aether' || (mpvSupported && options.defaultEngine === 'auto'))
        && !engineTried.current && AppState.currentState === 'active') {
      requestEngine((engine === 'avplayer' || engine === 'aether') && mpvSupported ? 'mpv' : 'avplayer', true);
    } else if (options.autoFallback) {
      void tryAlternateLine(error.message);
    } else {
      setIsBuffering(false);
      setPlaybackError(error.message);
    }
    setIsPlaying(false);
  }

  useEffect(() => {
    if (!session.options || !videoUrl || !isBuffering || playbackError || recoveryMessage) return;
    const timer = setTimeout(() => {
      if (AppState.currentState === 'active' && !ended.current) {
        videoFailed({ message: '播放加载超时，请更换线路或内核。', engineFallback: true });
      }
    }, 32_000);
    return () => clearTimeout(timer);
    // Do not restart the timeout on every progress tick.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [videoUrl, attempt, isBuffering, playbackError, recoveryMessage, engine, options.autoFallback]);

  async function handleBack() {
    mounted.current = false;
    await playerRef.current?.pause().catch(() => undefined);
    await persistProgress(true);

    void ScreenOrientation.lockAsync(
        ScreenOrientation.OrientationLock.PORTRAIT_UP,
    ).catch(() => undefined);

    if (router.canDismiss()) {
      router.dismiss();
      return;
    }

    router.replace('/(tabs)');
  }
  async function startPlayback() {
    try {
      setPlaybackError('');
      if (ended.current) {
        ended.current = false;
        retryPosition.current = 0;
        currentTimeRef.current = 0;
        introDone.current = false;
        ignoreTail.current = false;
        if (engine !== 'avplayer') { requestEngine(engine, engineTried.current); return; }
        await playerRef.current?.seekTo(0);
      }
      await playerRef.current?.play();
    } catch (error) {
      setIsPlaying(false);
      setPlaybackError(String(error));
    }
  }

  async function pausePlayback() {
    try {
      await playerRef.current?.pause();
      await persistProgress(true);
      setIsPlaying(false);
    } catch (error) {
      setPlaybackError(String(error));
    }
  }

  async function togglePlayback() {
    if (isPlaying) {
      await pausePlayback();
    } else {
      await startPlayback();
    }
  }

  function progressPosition(locationX: number) {
    return progressWidth > 0 ? Math.max(0, Math.min(100, locationX / progressWidth * 100)) : null;
  }

  async function seekToProgress(locationX: number) {
    const percent = progressPosition(locationX);
    setScrubPercent(null);
    if (percent === null || durationRef.current <= 0 || switching.current || retrying.current) return;
    try {
      await seek(durationRef.current * percent / 100);
    } catch (error) {
      if (mounted.current) setPlaybackError(error instanceof Error ? error.message : '无法定位播放进度。');
    }
  }

  async function seekBy(offset: number) {
    const lowerBound = isLive ? seekableStart : 0;
    const upperBound = duration > 0 ? duration : seekableEnd;

    if (!Number.isFinite(upperBound) || upperBound <= lowerBound) {
      return;
    }

    const target = Math.min(
        upperBound,
        Math.max(lowerBound, currentTime + offset),
    );

    try {
      await seek(target);
    } catch (error) {
      setPlaybackError(String(error));
    }
  }

  async function changePlaybackRate(value?: number, remember = true) {
    const currentIndex = playbackRates.findIndex(rate => rate === playbackRate);
    const nextRate = value ?? playbackRates[(currentIndex + 1) % playbackRates.length];
    try {
      await playerRef.current?.setPlaybackRate(nextRate);
      if (!mounted.current) return;
      setPlaybackRate(nextRate);
      if (remember) update({ rate: nextRate });
    } catch {
      setNotice('当前内核不支持该倍速');
    }
  }

  async function seek(seconds: number) {
    if (switching.current || retrying.current || !Number.isFinite(seconds)) return;
    retryPosition.current = 0;
    ended.current = false;
    introDone.current = true;
    clearTimeout(userSeek.current);
    userSeek.current = setTimeout(() => { userSeek.current = undefined; }, 1200);
    ignoreTail.current = durationRef.current > 0 && seconds >= durationRef.current - skipRef.current.outro;
    try {
      await playerRef.current?.seekTo(seconds);
    } catch {
      setNotice('无法定位播放进度');
    }
  }

  async function handleStatusChange(status: string, length?: number) {
    if (status === 'playing') {
      if (retryTimer.current) clearTimeout(retryTimer.current);
      retryTimer.current = null;
      setIsPlaying(true);
      setIsBuffering(false);
      setPlaybackError('');
    } else if (status === 'ended' || status === 'paused' || status === 'stopped') {
      setIsPlaying(false);
      if (status === 'paused') void persistProgress(true);
      if (status === 'ended' && !ended.current) {
        ended.current = true;
        currentTimeRef.current = durationRef.current || currentTimeRef.current;
        await persistProgress(true);
        if (autoNext && mounted.current && !isLiveRef.current && AppState.currentState === 'active') {
          await switchEpisode(1, true);
        }
      }
    } else if (status === 'buffering') setIsBuffering(true);

    if (status === 'ready' && !autoPlayRequested.current) {
      autoPlayRequested.current = true;
      const request = generation.current;
      await skipLoad.current;
      if (!mounted.current || request !== generation.current) return;
      if (length && length > 0) durationRef.current = length;
      const window = skipWindow(skipRef.current, durationRef.current);
      if (!introDone.current && window) {
        if (window.start > retryPosition.current) {
          retryPosition.current = window.start;
          setNotice('已跳过片头');
        }
        introDone.current = true;
      }
      if (retryPosition.current > 0 && !resumeAppliedRef.current) {
        try {
          await playerRef.current?.seekTo(
            durationRef.current > 0
              ? Math.min(retryPosition.current, durationRef.current)
              : retryPosition.current,
          );
        } catch (error) {
          setPlaybackError(`恢复观看位置失败：${String(error)}`);
          return;
        }
      }

      if (!mounted.current || request !== generation.current) return;
      resumeAppliedRef.current = true;
      if (playbackRate !== 1) {
        await playerRef.current?.setPlaybackRate(playbackRate).catch(() => setPlaybackRate(1));
      }
      if (!mounted.current) return;
      if (!change?.pauseOnOpen) void startPlayback();
      else setIsBuffering(false);
    }
  }

  if (!session.options) return <View style={styles.root}><ActivityIndicator color="#fff" /></View>;

  const progressPercent =
      duration > 0
          ? Math.min(100, Math.max(0, (currentTime / duration) * 100))
          : 0;

  const hasSeekRange =
      (duration > 0) ||
      (Number.isFinite(seekableEnd) && seekableEnd > seekableStart);

  return (
      <View style={styles.root} onTouchStart={() => setInteraction(value => value + 1)}>
        <StatusBar hidden />

        {videoUrl ? (
            <MarcoAVPlayerView
                key={attempt}
                ref={playerRef}
                source={videoUrl}
                headers={headers}
                engine={engine}
                upscale={options.upscale}
                fullDolbyVision={options.fullDolbyVision}
                resizeMode={resize}
                volume={volume}
                style={StyleSheet.absoluteFill}
                onStatusChange={(event) => {
                  if (mounted.current && attempt === generation.current) {
                    void handleStatusChange(event.nativeEvent.status, event.nativeEvent.duration);
                  }
                }}
                onProgress={(event) => {
                  if (!mounted.current || attempt !== generation.current || ended.current) return;
                  const progress = event.nativeEvent;
                  if (!Number.isFinite(progress.currentTime) || !Number.isFinite(progress.duration)) return;
                  if (resumeAppliedRef.current && retryPosition.current > 0) {
                    if (progress.currentTime < retryPosition.current - 2 && progress.duration > retryPosition.current) return;
                    retryPosition.current = 0;
                  }
                  currentTimeRef.current = progress.currentTime;
                  durationRef.current = progress.duration;
                  isLiveRef.current = progress.isLive;

                  setCurrentTime(progress.currentTime);
                  setDuration(progress.duration);
                  setSeekableStart(progress.seekableStart);
                  setSeekableEnd(progress.seekableEnd);
                  setIsLive(progress.isLive);
                  if (resumeAppliedRef.current && !progress.isLive && !switching.current && !retrying.current) {
                    const window = skipWindow(skipRef.current, progress.duration);
                    if (!introDone.current && window) {
                      introDone.current = true;
                      if (progress.currentTime + 1 < window.start) {
                        retryPosition.current = window.start;
                        void playerRef.current?.seekTo(window.start).catch(() => { retryPosition.current = 0; });
                        setNotice('已跳过片头');
                        return;
                      }
                    }
                    if (window && skipRef.current.outro > 0 && !ignoreTail.current &&
                        progress.currentTime >= window.end && !userSeek.current &&
                        !panel && !sourceChoices && AppState.currentState === 'active') {
                      void playerRef.current?.pause().catch(() => undefined);
                      void handleStatusChange('ended');
                      return;
                    }
                  }


                  if (
                    resumeAppliedRef.current
                    && !progress.isLive
                    && Math.abs(
                      progress.currentTime - lastSavedPositionRef.current
                    ) >= 10
                  ) {
                    void persistProgress();
                  }
                }}
                onBufferingChange={(event) => {
                  if (!mounted.current || attempt !== generation.current) return;
                  const state = event.nativeEvent;
                  setIsBuffering(state.isBuffering);
                }}
                onPlaybackError={event => {
                  if (attempt === generation.current) videoFailed(event.nativeEvent);
                }}
                onMediaInfo={event => {
                  if (attempt === generation.current) setMedia(event.nativeEvent);
                }}
                onPictureState={event => {
                  if (attempt !== generation.current) return;
                  setPicture(event.nativeEvent);
                  if (!event.nativeEvent.active) void resumePictureRef.current();
                  if (event.nativeEvent.message) setNotice(event.nativeEvent.message);
                }}
            />
        ) : null}
        {light < 1 && <View pointerEvents="none" style={[StyleSheet.absoluteFill, { backgroundColor: '#000', opacity: 1 - light }]} />}
        {(layer.subtitle || layer.secondarySubtitle || layer.danmaku) && <TimedOverlay layer={layer} current={currentTime} options={options}
          speed={isPlaying && !isBuffering ? playbackRate : 0} controlsVisible={controlsVisible} />}
        <PlayerGestures locked={locked} tap={() => setHudVisible(value => !value)}
          toggle={() => void togglePlayback()} seek={time => void seek(time)}
          rate={playbackRate} setRate={(rate, remember) => void changePlaybackRate(rate, remember)}
          time={currentTime} duration={duration} light={light} setLight={setLight}
          volume={volume} setVolume={setVolume} doubleTap={options.doubleTap} playing={isPlaying} />
        {!!notice && <View style={styles.noticeArea} pointerEvents="none"><Text style={styles.notice}>{notice}</Text></View>}
        <SafeAreaView
            style={styles.overlay}
            edges={[]}
            pointerEvents="box-none" // 允许点击穿透到播放器
        >

          <View
              style={[
                styles.topBar,
                {
                  paddingTop: Math.max(insets.top, 8),
                  paddingLeft: Math.max(insets.left, 16),
                  paddingRight: Math.max(insets.right, 16),
                },
                !controlsVisible && styles.hidden,
              ]}
              pointerEvents="box-none"
          >
            <View style={styles.topBarLeft} pointerEvents="box-none">
              <Pressable
                  onPress={handleBack}
                  style={styles.circleBtn}
                  accessibilityRole="button"
                  accessibilityLabel="返回详情"
              >
                <GlassSurface overMedia />
                <Text style={styles.backIcon}>‹</Text>
              </Pressable>
              <View style={{ flex: 1 }}>
                <Text style={styles.titleText} onLongPress={() => setMoreControls(value => !value)} numberOfLines={1}>{movieTitle || '正在播放'}{episodeName ? ` · ${episodeName}` : ''}</Text>
                {moreControls && <Text style={styles.media} numberOfLines={1}>{[lineName, playbackEngineNames[engine], mediaDescription(media)].filter(Boolean).join('  ·  ')}</Text>}
              </View>
            </View>
            {moreControls && <View style={styles.topActions}>
              <GlassSurface overMedia />
              {engine === 'avplayer' && MarcoRoutePicker && <MarcoRoutePicker accessibilityLabel="AirPlay 投屏" style={styles.circleBtn} />}
              {engine === 'avplayer' && (picture.available || picture.active) &&
                <Pressable style={styles.topAction} onPress={() => void playerRef.current?.togglePictureInPicture().catch(() => setNotice('暂时无法使用画中画'))}>
                  <Text style={styles.capsuleText}>{picture.active ? '退出画中画' : '画中画'}</Text>
                </Pressable>}
              <Pressable style={styles.topAction} onPress={() => setPanel('subtitle')}>
                <Text style={styles.capsuleText}>音轨字幕</Text>
              </Pressable>
              <Pressable style={styles.topAction} onPress={() => setPanel('danmaku')}>
                <Text style={styles.capsuleText}>弹幕</Text>
              </Pressable>
              <Pressable style={styles.topAction} onPress={() => setPanel('options')}>
                <Text style={styles.capsuleText}>设置</Text>
              </Pressable>
            </View>}
            <Pressable style={styles.circleBtn} accessibilityRole="button" accessibilityLabel={moreControls ? '收起播放工具' : '更多播放工具'}
              accessibilityState={{ expanded: moreControls }} onPress={() => setMoreControls(value => !value)}>
              <GlassSurface overMedia />
              <Text style={styles.moreIcon}>···</Text>
            </Pressable>
          </View>
          <View style={[styles.lockContainer, { left: Math.max(insets.left, 16) }, !hudVisible && !playbackError && styles.hidden]} pointerEvents="box-none">
            <Pressable style={styles.circleBtn} accessibilityRole="button" accessibilityLabel={locked ? '解锁' : '锁定播放控件'}
              onPress={() => { setLocked(value => !value); setHudVisible(locked); setNotice(locked ? '已解锁' : '已锁定，轻点屏幕可解锁'); }}>
              <GlassSurface overMedia />
              <Text style={styles.lockIcon}>{locked ? '🔒' : '🔓'}</Text>
            </Pressable>
          </View>
          <View style={styles.centerArea} pointerEvents="box-none">
            {!videoUrl ? (
                <View style={styles.messageContainer}>
                  <Text style={styles.errorTitle}>无法播放</Text>
                  <Text style={styles.errorText}>缺少有效的视频播放地址，请返回详情页重试。</Text>
                </View>
            ) : playbackError ? (
                <View style={styles.messageContainer}>
                  <Text style={styles.errorTitle}>播放失败</Text>
                  <Text style={styles.errorText}>{playbackError}</Text>
                  <Pressable
                      style={styles.retryButton}
                      onPress={() => void retryPlayback()}
                  >
                    <Text style={styles.retryText}>重试播放</Text>
                  </Pressable>
                </View>
            ) : isBuffering && !isPlaying ? (
                <View style={styles.loadingContainer}>
                  <ActivityIndicator size="large" color="#FFFFFF" />
                  {recoveryMessage ? <Text style={styles.sourceModalMessage}>{recoveryMessage}</Text> : null}
                </View>
            ) : null}

            {/* === 中间控制按钮：后退10s / 播放暂停 / 前进10s === */}
            {videoUrl && !playbackError ? (
                <View style={[styles.centerControls, !controlsVisible && styles.hidden]} pointerEvents="box-none">
                  <Pressable
                      onPress={() => void seekBy(-10)}
                      disabled={!hasSeekRange}
                      accessibilityRole="button"
                      accessibilityLabel="后退 10 秒"
                      style={styles.sideControlBtn}
                  >
                    <GlassSurface overMedia radius={25} />
                    <Text style={styles.sideControlText}>↶ 10</Text>
                  </Pressable>

                  <Pressable
                      onPress={() => void togglePlayback()}
                      accessibilityRole="button"
                      accessibilityLabel={isPlaying ? '暂停' : '播放'}
                      style={styles.playButton}
                  >
                    <GlassSurface overMedia radius={36} />
                    <Text style={styles.playButtonText}>
                      {isPlaying ? 'Ⅱ' : '▶'}
                    </Text>
                  </Pressable>

                  <Pressable
                      onPress={() => void seekBy(10)}
                      disabled={!hasSeekRange}
                      accessibilityRole="button"
                      accessibilityLabel="前进 10 秒"
                      style={styles.sideControlBtn}
                  >
                    <GlassSurface overMedia radius={25} />
                    <Text style={styles.sideControlText}>10 ↷</Text>
                  </Pressable>
                </View>
            ) : null}
          </View>

          {/* === 底部：进度条 + 底部控制栏 === */}
          <View
              style={[
                styles.bottomSection,
                {
                  paddingBottom: Math.max(insets.bottom, 16),
                  paddingLeft: Math.max(insets.left, 24),
                  paddingRight: Math.max(insets.right, 24),
                },
                !controlsVisible && styles.hidden,
              ]}
              pointerEvents="box-none"
          >
            {/* 进度条 */}


            {/* 底部信息与控制 */}
            <View style={styles.bottomRow} pointerEvents="box-none">
              {/* 左下角：时间 */}
              <View style={styles.timeCapsule} pointerEvents="box-none">
                <Text style={styles.timeText}>
                  {formatTime(scrubPercent === null ? currentTime : duration * scrubPercent / 100)} / {formatTime(duration)}
                </Text>
              </View>


              <View style={styles.rightBottomControls} pointerEvents="box-none">
                <View style={styles.actionRow} pointerEvents="box-none">
                  {/* 功能胶囊 */}
                  <View style={styles.actionCapsule} pointerEvents="box-none">
                    <GlassSurface overMedia />
                    <Pressable style={styles.capsuleBtn} onPress={() => void switchEpisode(-1)}>
                      <Text style={styles.capsuleIcon}>|◀</Text>
                    </Pressable>

                    <Pressable style={styles.capsuleBtn} onPress={() => void changePlaybackRate()}>
                      <Text style={styles.capsuleText}>{playbackRate}x</Text>
                    </Pressable>

                    <Pressable style={styles.capsuleBtn} onPress={() => setPanel('episodes')}>
                      <Text style={styles.capsuleIcon}>☰</Text>
                      <Text style={styles.capsuleText}>选集</Text>
                    </Pressable>

                    {sourceId > 0 && movieId ? (
                      <Pressable style={styles.capsuleBtn} onPress={() => void openSourceChoices()}>
                        <Text style={styles.capsuleText}>换源</Text>
                      </Pressable>
                    ) : null}

                    <Pressable
                      style={styles.capsuleBtn}
                      accessibilityRole="switch"
                      accessibilityState={{ checked: autoNext }}
                      onPress={() => update({ autoNext: !autoNext })}
                    >
                      <Text style={styles.capsuleText}>{autoNext ? '连播开' : '连播关'}</Text>
                    </Pressable>

                    <Pressable style={styles.capsuleBtn} onPress={() => void switchEpisode(1)}>
                      <Text style={styles.capsuleIcon}>▶|</Text>
                    </Pressable>
                  </View>


                </View>
              </View>
            </View>
            {hasSeekRange && !isLive ? (
                <View style={styles.progressContainer}>
                  {previewBucket !== null && frame?.bucket === previewBucket && frame.videoUrl === videoUrl && engine !== 'mpv' &&
                    <View pointerEvents="none" style={[styles.previewBubble, {
                      left: Math.max(0, Math.min(progressWidth - 152, progressWidth * (scrubPercent ?? 0) / 100 - 76)),
                    }]}>
                      <Image style={styles.previewFrame} source={{ uri: frame.uri }} resizeMode="contain" accessible={false} />
                      <Text style={styles.previewTime}>{formatTime(duration * (scrubPercent ?? 0) / 100)}</Text>
                    </View>}
                  <View
                    style={styles.progressTouchTarget}
                    accessibilityRole="adjustable"
                    accessibilityLabel="播放进度"
                    accessibilityValue={{ min: 0, max: 100, now: Math.round(scrubPercent ?? progressPercent) }}
                    accessibilityActions={[{ name: 'increment', label: '快进十秒' }, { name: 'decrement', label: '后退十秒' }]}
                    onAccessibilityAction={event => void seekBy(event.nativeEvent.actionName === 'increment' ? 10 : -10)}
                    onLayout={event => setProgressWidth(event.nativeEvent.layout.width)}
                    onStartShouldSetResponder={() => true}
                    onResponderGrant={event => setScrubPercent(progressPosition(event.nativeEvent.locationX))}
                    onResponderMove={event => setScrubPercent(progressPosition(event.nativeEvent.locationX))}
                    onResponderRelease={event => void seekToProgress(event.nativeEvent.locationX)}
                    onResponderTerminate={() => setScrubPercent(null)}
                  >
                    <View style={styles.progressTrack} pointerEvents="none">
                      <View style={[styles.progressFill, { width: `${scrubPercent ?? progressPercent}%` }]} />
                      {skipMarkers(skip, duration).map(marker => <View key={marker.label}
                        style={[styles.skipMarker, { left: `${marker.percent}%` }]} />)}
                      <View style={[styles.progressThumb, { left: `${scrubPercent ?? progressPercent}%` }]} />
                    </View>
                  </View>
                </View>
            ) : null}
          </View>
        </SafeAreaView>
        {panel === 'episodes' && <PlayerEpisodes load={loadEpisodeContext} close={() => setPanel(undefined)}
          defaultSeason={parseWorkTitle(movieTitle).season ?? 1}
          select={(entry, keep) => switchEpisode(entry, false, keep)} />}
        {panel === 'options' && <OptionsPanel close={() => setPanel(undefined)}
          media={media} options={options} update={update} engine={engine} mpv={mpvSupported} aether={aetherSupported}
          updateEnhancement={toggleEnhancement}
          variants={variants} videoUrl={videoUrl} selectVariant={selectVariant}
          changeEngine={selectEngine} resize={resize} fit={setResize} speed={playbackRate}
          changeRate={rate => void changePlaybackRate(rate)} skip={skip} setSkip={updateSkip}
          current={currentTime} duration={duration} canSkip={sourceId > 0 && !!movieId && !isLive}
          detectAudio={episodeId ? () => void detectClipBoundaries() : undefined}
          detectingAudio={detectingAudio}
          sleep={sleep} setSleep={minutes => setSleep(minutes > 0 ? Date.now() + minutes * 60000 : 0)}
          openTracks={setPanel} />}
        {(panel === 'subtitle' || panel === 'danmaku') && <TrackPanel kind={panel} title={movieTitle} episode={episodeName}
          options={options} update={update} media={media} track={setTrack} layer={layer}
          editLayer={patch => setLayer(current => ({ ...current, ...patch }))} close={() => setPanel(undefined)} />}
        {sourceChoices !== null ? (
          <Modal visible transparent animationType="fade" supportedOrientations={['landscape']} onRequestClose={closeSourceChoices}>
            <View style={styles.sourceModalBackdrop}>
              <View style={styles.sourceModal}>
                <View style={styles.sourceModalHeader}>
                  <Text style={styles.sourceModalTitle}>切换同名片源</Text>
                  <Pressable accessibilityRole="button" onPress={closeSourceChoices}>
                    <Text style={styles.capsuleText}>关闭</Text>
                  </Pressable>
                </View>
                {sourceBusy && <ActivityIndicator color="#fff" />}
                {sourceError ? <Text style={styles.sourceModalMessage}>{sourceError}</Text> : null}
                {!sourceBusy && !sourceError && sourceChoices.length === 0
                  ? <Text style={styles.sourceModalMessage}>未找到可切换的同名影片。</Text> : null}
                <ScrollView>
                  {sourceChoices.map(option => (
                    <Pressable
                      key={JSON.stringify([option.source.id, option.movie.id])}
                      style={styles.sourceOption}
                      onPress={() => void switchSource(option)}
                    >
                      <Text style={styles.sourceModalTitle}>{option.source.name}</Text>
                      <Text style={styles.sourceModalMessage}>{[option.movie.year, option.movie.remarks].filter(Boolean).join(' · ')}</Text>
                    </Pressable>
                  ))}
                </ScrollView>
              </View>
            </View>
          </Modal>
        ) : null}
      </View>
  );
}

const styles = StyleSheet.create({
  previewBubble: { position: 'absolute', bottom: 32, width: 152, borderRadius: 12, overflow: 'hidden',
    backgroundColor: '#14161DEB', zIndex: 1 },
  previewFrame: { width: 152, height: 86, backgroundColor: '#111' },
  previewTime: { color: '#fff', fontSize: 12, textAlign: 'center', paddingVertical: 4 },
  skipMarker: { position: 'absolute', top: -2, bottom: -2, width: 2, backgroundColor: '#FFD17C', borderRadius: 1 },
  noticeArea: { position: 'absolute', left: 0, right: 0, alignItems: 'center', top: '24%', zIndex: 3 },
  notice: { color: '#fff', fontSize: 14, paddingHorizontal: 18, paddingVertical: 9, borderRadius: 18, overflow: 'hidden', backgroundColor: '#000B' },
  topActions: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 5 },
  topAction: { minHeight: 44, borderRadius: 22, justifyContent: 'center', paddingHorizontal: 10 },
  moreIcon: { color: '#fff', fontSize: 25, fontWeight: '700' },
  media: { color: '#E1E6EF', fontSize: 12, marginTop: 2, textShadowColor: '#111', textShadowRadius: 2 },
  sourceModalBackdrop: { flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: '#0009' },
  sourceModal: { width: '70%', maxHeight: '80%', borderRadius: 18, backgroundColor: '#1C1C20', padding: 16 },
  sourceModalHeader: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 },
  sourceModalTitle: { color: '#fff', fontSize: 15, fontWeight: '600' },
  sourceModalMessage: { color: '#c7c7cc', fontSize: 13, marginTop: 5 },
  sourceOption: { minHeight: 44, paddingVertical: 7, borderBottomWidth: StyleSheet.hairlineWidth, borderColor: '#606065' },
  root: {
    flex: 1,
    backgroundColor: '#000000',
  },
  overlay: {
    flex: 1,
    justifyContent: 'space-between',
  },  hidden: {
    display: 'none',
  },

  // === 顶部样式 ===
  topBar: {
    minHeight: 48,
    gap: 10,
    flexDirection: 'row',
    alignItems: 'center',
  },
  topBarLeft: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  circleBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    justifyContent: 'center',
    alignItems: 'center',
    position: 'relative',
  },
  backIcon: {
    color: '#FFFFFF',
    fontSize: 36,
    lineHeight: 40,
    marginTop: -4,
  },
  titleText: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '500',
    textShadowColor: 'rgba(0,0,0,0.5)',
    textShadowOffset: { width: 1, height: 1 },
    textShadowRadius: 3,
  },

  // === 锁屏按钮 ===
  lockContainer: {
    position: 'absolute',
    left: 24,
    top: '50%',
    transform: [{ translateY: -22 }],
  },
  lockIcon: {
    color: '#FFFFFF',
    fontSize: 20,
  },

  // === 中间控制区 ===
  centerArea: {
    flex: 1,
    justifyContent: 'center',
    alignItems: 'center',
  },
  centerControls: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 40,
    marginTop: 20,
  },
  sideControlBtn: {
    width: 50,
    height: 50,
    borderRadius: 25,
    justifyContent: 'center',
    alignItems: 'center',
    position: 'relative',
  },
  sideControlText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '500',
  },
  playButton: {
    width: 72,
    height: 72,
    borderRadius: 36,
    justifyContent: 'center',
    alignItems: 'center',
    position: 'relative',
  },
  playButtonText: {
    color: '#FFFFFF',
    fontSize: 28,
    fontWeight: '600',
    marginLeft: 4, // 视觉居中修正
  },

  // === 加载/报错 ===
  loadingContainer: {
    position: 'absolute',
    top: '30%',
  },
  messageContainer: {
    maxWidth: 440,
    alignItems: 'center',
    paddingHorizontal: 24,
    gap: 12,
    position: 'absolute',
    top: '20%',
  },
  errorTitle: {
    color: '#FFFFFF',
    fontSize: 18,
    fontWeight: '600',
  },
  errorText: {
    color: '#D0D0D0',
    fontSize: 13,
    textAlign: 'center',
    lineHeight: 20,
  },
  retryButton: {
    marginTop: 6,
    paddingHorizontal: 20,
    paddingVertical: 10,
    borderRadius: 8,
    backgroundColor: '#303030',
  },
  retryText: {
    color: '#FFFFFF',
    fontSize: 13,
  },

  // === 底部区域 ===
  bottomSection: {
    paddingTop: 20,
  },
  progressContainer: {
    paddingHorizontal: 24,
    marginTop: 24,
    marginBottom: 16,
  },
  progressTouchTarget: { minHeight: 28, justifyContent: 'center' },
  progressTrack: {
    height: 4,
    borderRadius: 2,
    backgroundColor: 'rgba(255,255,255,0.3)',
    position: 'relative',
    justifyContent: 'center',
  },
  progressFill: {
    position: 'absolute',
    left: 0,
    height: '100%',
    backgroundColor: '#FFFFFF',
    borderRadius: 2,
  },
  progressThumb: {
    position: 'absolute',
    width: 12,
    height: 12,
    borderRadius: 6,
    backgroundColor: '#FFFFFF',
    marginLeft: -6, // 居中修正
  },
  bottomRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-end',
  },
  timeCapsule: {
    backgroundColor: 'rgba(0,0,0,0.45)',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 20,
    overflow: 'hidden',
    position: 'relative',
  },
  timeText: {
    color: '#FFFFFF',
    fontSize: 13,
    fontVariant: ['tabular-nums'],
  },
  rightBottomControls: {
    alignItems: 'flex-end',
    gap: 8,
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  actionCapsule: {
    flexDirection: 'row',
    alignItems: 'center',
    borderRadius: 22,
    paddingHorizontal: 5,
    minHeight: 44,
    position: 'relative',
  },
  capsuleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 44,
    minWidth: 44,
    paddingHorizontal: 8,
    gap: 4,
  },
  capsuleIcon: {
    color: '#FFFFFF',
    fontSize: 16,
  },
  capsuleText: {
    color: '#FFFFFF',
    fontSize: 14,
    fontWeight: '500',
  },
  fullscreenIcon: {
    color: '#FFFFFF',
    fontSize: 20,
  },
});
