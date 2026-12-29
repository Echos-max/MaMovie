import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context';
import { BlurView } from 'expo-blur';
import { LinearGradient } from 'expo-linear-gradient';
import * as ScreenOrientation from 'expo-screen-orientation';
import { StatusBar } from 'expo-status-bar';
import { useLocalSearchParams, useRouter } from 'expo-router';

import {
  MarcoAVPlayerView,
  type MarcoAVPlayerRef,
  type MarcoAVPlayerBuffering,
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

const PLAYBACK_RATES = [1, 1.25, 1.5, 2, 0.5, 0.75];

function GlassSurface({ radius = 22 }: { radius?: number }) {
  return (
    <>
      <BlurView
        intensity={48}
        tint="dark"
        style={[StyleSheet.absoluteFill, { borderRadius: radius }]}
        pointerEvents="none"
      />
      <LinearGradient
        colors={[
          'rgba(255,255,255,0.24)',
          'rgba(255,255,255,0.08)',
          'rgba(255,255,255,0.02)',
        ]}
        locations={[0, 0.48, 1]}
        start={{ x: 0.1, y: 0 }}
        end={{ x: 0.9, y: 1 }}
        style={[StyleSheet.absoluteFill, { borderRadius: radius }]}
        pointerEvents="none"
      />
    </>
  );
}

export default function PlayerScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();

  const { url: routeUrl, headers: routeHeaders } =
      useLocalSearchParams<{ url?: string; headers?: string }>();

  const videoUrl = (
      Array.isArray(routeUrl) ? routeUrl[0] : routeUrl
  )?.trim() ?? '';

  const headers = parseRouteHeaders(routeHeaders);

  const playerRef = useRef<MarcoAVPlayerRef>(null);
  const autoPlayRequested = useRef(false);

  const [playerStatus, setPlayerStatus] = useState('loading');
  const [isPlaying, setIsPlaying] = useState(false);
  const [isBuffering, setIsBuffering] = useState(true);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [seekableStart, setSeekableStart] = useState(0);
  const [seekableEnd, setSeekableEnd] = useState(0);
  const [isLive, setIsLive] = useState(false);
  const [playbackRate, setPlaybackRate] = useState(1);
  const [playbackError, setPlaybackError] = useState('');
  const [controlsVisible, setControlsVisible] = useState(true);

  const [bufferingState, setBufferingState] =
      useState<MarcoAVPlayerBuffering>({
        isBuffering: true,
        isPlaybackLikelyToKeepUp: false,
        isPlaybackBufferEmpty: false,
        isPlaybackBufferFull: false,
      });

  useEffect(() => {
    let mounted = true;

    void ScreenOrientation.lockAsync(
        ScreenOrientation.OrientationLock.LANDSCAPE,
    ).catch((error: unknown) => {
      if (mounted) {
        setPlaybackError(`无法切换横屏：${String(error)}`);
      }
    });

    return () => {
      mounted = false;

      void ScreenOrientation.lockAsync(
          ScreenOrientation.OrientationLock.PORTRAIT_UP,
      ).catch(() => undefined);
    };
  }, []);

  function handleBack() {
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
      await playerRef.current?.play();
      setIsPlaying(true);
    } catch (error) {
      setIsPlaying(false);
      setPlaybackError(String(error));
    }
  }

  async function pausePlayback() {
    try {
      await playerRef.current?.pause();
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
      await playerRef.current?.seekTo(target);
    } catch (error) {
      setPlaybackError(String(error));
    }
  }

  async function changePlaybackRate() {
    const currentIndex = PLAYBACK_RATES.indexOf(playbackRate);
    const nextRate =
        PLAYBACK_RATES[(currentIndex + 1) % PLAYBACK_RATES.length];

    try {
      await playerRef.current?.setPlaybackRate(nextRate);
      setPlaybackRate(nextRate);
    } catch (error) {
      setPlaybackError(String(error));
    }
  }

  function handleStatusChange(status: string) {
    setPlayerStatus(status);

    if (status === 'ready' && !autoPlayRequested.current) {
      autoPlayRequested.current = true;
      void startPlayback();
    }
  }

  const progressPercent =
      duration > 0
          ? Math.min(100, Math.max(0, (currentTime / duration) * 100))
          : 0;

  const hasSeekRange =
      (duration > 0) ||
      (Number.isFinite(seekableEnd) && seekableEnd > seekableStart);

  const statusLabel = playbackError
      ? '播放出错'
      : isBuffering
          ? '正在缓冲'
          : isPlaying
              ? '正在播放'
              : playerStatus === 'ready'
                  ? '已暂停'
                  : '正在加载';

  return (
      <View style={styles.root}>
        <StatusBar hidden />

        {videoUrl ? (
            <MarcoAVPlayerView
                ref={playerRef}
                source={videoUrl}
                headers={headers}
                style={StyleSheet.absoluteFill}
                onStatusChange={(event) => {
                  handleStatusChange(event.nativeEvent.status);
                }}
                onProgress={(event) => {
                  const progress = event.nativeEvent;
                  setCurrentTime(progress.currentTime);
                  setDuration(progress.duration);
                  setSeekableStart(progress.seekableStart);
                  setSeekableEnd(progress.seekableEnd);
                  setIsLive(progress.isLive);
                }}
                onBufferingChange={(event) => {
                  const state = event.nativeEvent;
                  setBufferingState(state);
                  setIsBuffering(state.isBuffering);
                }}
                onPlaybackError={(event) => {
                  setPlaybackError(event.nativeEvent.message);
                  setIsPlaying(false);
                }}
            />
        ) : null}

        <SafeAreaView
            style={styles.overlay}
            edges={['top', 'right', 'bottom', 'left']}
            pointerEvents="box-none" // 允许点击穿透到播放器
        >
          <Pressable
            style={StyleSheet.absoluteFill}
            onPress={() => setControlsVisible((visible) => !visible)}
          />
          {/* === 顶部：返回按钮 + 剧名集数 === */}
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
              >
                <GlassSurface radius={22} />
                <Text style={styles.backIcon}>‹</Text>
              </Pressable>
              {/* 剧名和集数，这里用固定文本占位，可替换为实际数据 */}
              <Text style={styles.titleText}>两京十五日 · 第7集</Text>
            </View>
          </View>

          {/* === 左侧居中：锁屏按钮 === */}
          <View style={[styles.lockContainer, !controlsVisible && styles.hidden]} pointerEvents="box-none">
            <Pressable style={styles.circleBtn} accessibilityRole="button">
              <GlassSurface radius={22} />
              <Text style={styles.lockIcon}>🔓</Text>
            </Pressable>
          </View>

          {/* === 中间：加载/错误提示区域 === */}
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
                      onPress={() => void startPlayback()}
                  >
                    <Text style={styles.retryText}>重试播放</Text>
                  </Pressable>
                </View>
            ) : isBuffering && !isPlaying ? (
                <View style={styles.loadingContainer}>
                  <ActivityIndicator size="large" color="#FFFFFF" />
                </View>
            ) : null}

            {/* === 中间控制按钮：后退10s / 播放暂停 / 前进10s === */}
            {videoUrl && !playbackError ? (
                <View style={[styles.centerControls, !controlsVisible && styles.hidden]} pointerEvents="box-none">
                  <Pressable
                      onPress={() => void seekBy(-10)}
                      disabled={!hasSeekRange}
                      style={styles.sideControlBtn}
                  >
                    <GlassSurface radius={25} />
                    <Text style={styles.sideControlText}>↶ 10</Text>
                  </Pressable>

                  <Pressable
                      onPress={() => void togglePlayback()}
                      style={styles.playButton}
                  >
                    <GlassSurface radius={36} />
                    <Text style={styles.playButtonText}>
                      {isPlaying ? 'Ⅱ' : '▶'}
                    </Text>
                  </Pressable>

                  <Pressable
                      onPress={() => void seekBy(10)}
                      disabled={!hasSeekRange}
                      style={styles.sideControlBtn}
                  >
                    <GlassSurface radius={25} />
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
                <GlassSurface radius={20} />
                <Text style={styles.timeText}>
                  {formatTime(currentTime)} / {formatTime(duration)}
                </Text>
              </View>


              {/* 右下角：视频规格信息 + 功能胶囊 + 全屏按钮 */}
              <View style={styles.rightBottomControls} pointerEvents="box-none">

                {/* 视频信息占位 */}
                <Text style={styles.videoInfoText}>H264  1080P  502Kbps</Text>

                <View style={styles.actionRow} pointerEvents="box-none">
                  {/* 功能胶囊 */}
                  <View style={styles.actionCapsule} pointerEvents="box-none">
                    <GlassSurface radius={22} />
                    <Pressable style={styles.capsuleBtn}>
                      <Text style={styles.capsuleIcon}>|◀</Text>
                    </Pressable>

                    <Pressable style={styles.capsuleBtn} onPress={() => void changePlaybackRate()}>
                      <Text style={styles.capsuleText}>{playbackRate}x</Text>
                    </Pressable>

                    <Pressable style={styles.capsuleBtn}>
                      <Text style={styles.capsuleIcon}>☰</Text>
                      <Text style={styles.capsuleText}>选集</Text>
                    </Pressable>

                    <Pressable style={styles.capsuleBtn}>
                      <Text style={styles.capsuleIcon}>▶|</Text>
                    </Pressable>
                  </View>

                  {/*/!* 全屏按钮 *!/*/}
                  {/*<Pressable style={styles.circleBtn}>*/}
                  {/*  <GlassSurface radius={22} />*/}
                  {/*  <Text style={styles.fullscreenIcon}>⛶</Text>*/}
                  {/*</Pressable>*/}
                </View>
              </View>
            </View>
            {hasSeekRange && !isLive ? (
                <View style={styles.progressContainer} pointerEvents="none">
                  <View style={styles.progressTrack}>
                    <View
                        style={[
                          styles.progressFill,
                          { width: `${progressPercent}%` },
                        ]}
                    />
                    <View
                        style={[
                          styles.progressThumb,
                          { left: `${progressPercent}%` },
                        ]}
                    />
                  </View>
                </View>
            ) : null}
          </View>
        </SafeAreaView>
      </View>
  );
}

const styles = StyleSheet.create({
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
    flexDirection: 'row',
    alignItems: 'center',
  },
  topBarLeft: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  circleBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    backgroundColor: 'rgba(255,255,255,0.08)',
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 0.8,
    borderColor: 'rgba(255,255,255,0.26)',
    overflow: 'hidden',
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
    backgroundColor: 'rgba(255,255,255,0.08)',
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 0.8,
    borderColor: 'rgba(255,255,255,0.26)',
    overflow: 'hidden',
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
    backgroundColor: 'rgba(255,255,255,0.12)',
    justifyContent: 'center',
    alignItems: 'center',
    borderWidth: 0.8,
    borderColor: 'rgba(255,255,255,0.26)',
    overflow: 'hidden',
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
    backgroundColor: 'rgba(0,0,0,0.24)',
    paddingHorizontal: 16,
    paddingVertical: 8,
    borderRadius: 20,
    borderWidth: 0.8,
    borderColor: 'rgba(255,255,255,0.26)',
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
  videoInfoText: {
    color: '#D0D0D0',
    fontSize: 11,
    marginBottom: 4,
  },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
  },
  actionCapsule: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: 'rgba(0,0,0,0.24)',
    borderRadius: 22,
    paddingHorizontal: 12,
    height: 44,
    gap: 16,
    borderWidth: 0.8,
    borderColor: 'rgba(255,255,255,0.26)',
    overflow: 'hidden',
    position: 'relative',
  },
  capsuleBtn: {
    flexDirection: 'row',
    alignItems: 'center',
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