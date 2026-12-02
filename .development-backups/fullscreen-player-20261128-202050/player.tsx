
import { useContext, useEffect, useRef, useState } from 'react';
import {
  Button,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
  type HostInstance,
  useWindowDimensions,
} from 'react-native';
import {
  SafeAreaView,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import * as ScreenOrientation from 'expo-screen-orientation';
import { StatusBar } from 'expo-status-bar';

import {
  MarcoAVPlayerView,
  type MarcoAVPlayerRef,
  type MarcoAVPlayerBuffering,
} from 'marco-avplayer';

import { useLocalSearchParams } from 'expo-router';
import { TabBarVisibilityContext } from '@/components/app-tabs';

const SAMPLE_VIDEO =
    'https://commondatastorage.googleapis.com/gtv-videos-bucket/sample/BigBuckBunny.mp4';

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

export default function HomeScreen() {
  const { url: routeUrl, headers: routeHeaders } = useLocalSearchParams<{ url?: string; headers?: string }>();
  const initialRouteUrl = typeof routeUrl === 'string' && routeUrl.trim() ? routeUrl.trim() : SAMPLE_VIDEO;
  const { width: windowWidth, height: windowHeight } = useWindowDimensions();
  const insets = useSafeAreaInsets();

  const [rootSize, setRootSize] = useState({
    width: 0,
    height: 0,
  });
  const { setIsHidden } = useContext(TabBarVisibilityContext);

  const playerRef = useRef<MarcoAVPlayerRef>(null);
  const rootRef = useRef<HostInstance | null>(null);
  const videoPlaceholderRef = useRef<HostInstance | null>(null);

  const [playerFrame, setPlayerFrame] = useState({
    x: 0,
    y: 0,
    width: 0,
    height: 220,
  });  const [videoUrl, setVideoUrl] = useState(initialRouteUrl);
  const [appliedSource, setAppliedSource] = useState<string | null>(
      initialRouteUrl
  );
  const [requestHeaders, setRequestHeaders] = useState<Record<string, string>>(() => parseRouteHeaders(routeHeaders));
  const [playbackStatus, setPlaybackStatus] = useState('等待播放器状态');
  const [playbackError, setPlaybackError] = useState('');
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [seekableStart, setSeekableStart] = useState(0);
  const [seekableEnd, setSeekableEnd] = useState(0);
  const [seekInput, setSeekInput] = useState('60');

  const isSeekReady =
      (Number.isFinite(duration) && duration > 0) ||
      (
          Number.isFinite(seekableStart) &&
          Number.isFinite(seekableEnd) &&
          seekableEnd > seekableStart
      );
  const [playbackRate, setPlaybackRate] = useState(1);

  const [bufferingState, setBufferingState] =
      useState<MarcoAVPlayerBuffering>({
        isBuffering: false,
        isPlaybackLikelyToKeepUp: false,
        isPlaybackBufferEmpty: false,
        isPlaybackBufferFull: false,
      });

  const [isFullscreen, setIsFullscreen] = useState(false);

  function measurePlayerFrame() {
    rootRef.current?.measureInWindow((rootX, rootY) => {
      videoPlaceholderRef.current?.measureInWindow(
          (x, y, width, height) => {
            setPlayerFrame({
              x: x - rootX,
              y: y - rootY,
              width,
              height,
            });
          }
      );
    });
  }


  useEffect(() => {
    return () => {
      setIsHidden(false);
      void ScreenOrientation.unlockAsync().catch(() => undefined);
    };
  }, [setIsHidden]);

  async function toggleFullscreen() {
    try {
      if (isFullscreen) {
        await ScreenOrientation.lockAsync(
            ScreenOrientation.OrientationLock.PORTRAIT_UP
        );
        setIsFullscreen(false);
        setIsHidden(false);
      } else {
        await ScreenOrientation.lockAsync(
            ScreenOrientation.OrientationLock.LANDSCAPE
        );
        setIsFullscreen(true);
        setIsHidden(true);
      }
    } catch (error) {
      setPlaybackError(`切换全屏失败：${String(error)}`);
    }
  }

  function loadVideo() {
    setPlaybackError('');
    setPlaybackStatus('正在加载视频');
    setCurrentTime(0);
    setDuration(0);
    setSeekableStart(0);
    setSeekableEnd(0);

    setBufferingState({
      isBuffering: false,
      isPlaybackLikelyToKeepUp: false,
      isPlaybackBufferEmpty: false,
      isPlaybackBufferFull: false,
    });

    setPlaybackRate(1);
    setRequestHeaders({});
    setAppliedSource(videoUrl.trim() || null);
  }

  async function playVideo() {
    try {
      setPlaybackError('');
      await playerRef.current?.play();
    } catch (error) {
      setPlaybackError(String(error));
    }
  }

  async function pauseVideo() {
    try {
      await playerRef.current?.pause();
    } catch (error) {
      setPlaybackError(String(error));
    }
  }

  async function stopVideo() {
    try {
      await playerRef.current?.stop();
    } catch (error) {
      setPlaybackError(String(error));
    }
  }

  async function seekVideo() {
    const seconds = Number(seekInput);

    if (!Number.isFinite(seconds) || seconds < 0) {
      setPlaybackError('请输入有效的非负秒数');
      return;
    }

    let lowerBound = 0;
    let upperBound = 0;

    if (Number.isFinite(duration) && duration > 0) {
      lowerBound = 0;
      upperBound = duration;
    } else if (
        Number.isFinite(seekableStart) &&
        Number.isFinite(seekableEnd) &&
        seekableEnd > seekableStart
    ) {
      lowerBound = seekableStart;
      upperBound = seekableEnd;
    } else {
      setPlaybackError('视频时间轴尚未准备好，请稍后再试');
      return;
    }

    const target = Math.min(
        Math.max(seconds, lowerBound),
        upperBound
    );

    try {
      setPlaybackError('');
      await playerRef.current?.seekTo(target);
    } catch (error) {
      setPlaybackError(String(error));
    }
  }

  async function changePlaybackRate(rate: number) {
    try {
      setPlaybackError('');
      await playerRef.current?.setPlaybackRate(rate);
      setPlaybackRate(rate);
    } catch (error) {
      setPlaybackError(String(error));
    }
  }

  return (
      <View
          ref={rootRef}
          style={styles.root}
          onLayout={({ nativeEvent }) => {
            const { width, height } = nativeEvent.layout;

            setRootSize((previous) => {
              if (
                  previous.width === width &&
                  previous.height === height
              ) {
                return previous;
              }

              return { width, height };
            });
          }}
      >
        <StatusBar hidden={isFullscreen} />

        <SafeAreaView
            style={styles.safeArea}
            edges={isFullscreen ? [] : ['top', 'right', 'bottom', 'left']}
        >
          <ScrollView
              contentContainerStyle={styles.content}
              keyboardShouldPersistTaps="handled"
              onScroll={measurePlayerFrame}
              scrollEventThrottle={32}
          >
            <Text style={styles.title}>Marco Movie</Text>
            <Text style={styles.subtitle}>
              Expo SDK 58 · React Native · Swift AVPlayer
            </Text>

            <View style={styles.section}>
              <Text style={styles.sectionTitle}>播放器功能验证</Text>

              <Text style={styles.label}>视频地址（HTTP / HTTPS）</Text>

              <TextInput
                  value={videoUrl}
                  onChangeText={setVideoUrl}
                  autoCapitalize="none"
                  autoCorrect={false}
                  keyboardType="url"
                  placeholder="请输入 MP4 或 M3U8 视频地址"
                  placeholderTextColor="#888888"
                  style={styles.input}
              />

              <View style={styles.button}>
                <Button title="加载视频" onPress={loadVideo} />
              </View>

              <View
                  ref={videoPlaceholderRef}
                  style={styles.videoContainer}
                  onLayout={measurePlayerFrame}
              />

              <View style={styles.controls}>
                <View style={styles.controlButton}>
                  <Button title="播放" onPress={playVideo} />
                </View>
                <View style={styles.controlButton}>
                  <Button title="暂停" onPress={pauseVideo} />
                </View>
                <View style={styles.controlButton}>
                  <Button title="停止" onPress={stopVideo} />
                </View>
                <View style={styles.controlButton}>
                  <Button title="全屏" onPress={toggleFullscreen} />
                </View>
              </View>

              <Text style={styles.label}>播放速度：{playbackRate}×</Text>

              <View style={styles.rateRow}>
                {[0.5, 0.75, 1, 1.25, 1.5, 2].map((rate) => (
                    <View key={rate} style={styles.rateButton}>
                      <Button
                          title={`${rate}×`}
                          onPress={() => changePlaybackRate(rate)}
                          disabled={playbackRate === rate}
                      />
                    </View>
                ))}
              </View>

              <Text style={styles.status}>
                缓冲状态：
                {bufferingState.isBuffering
                    ? '正在缓冲'
                    : bufferingState.isPlaybackLikelyToKeepUp
                        ? '缓冲充足'
                        : bufferingState.isPlaybackBufferEmpty
                            ? '缓冲区为空'
                            : '等待播放或状态更新'}
              </Text>

              <Text style={styles.status}>
                播放状态：{playbackStatus}
              </Text>

              <Text style={styles.status}>
                播放进度：
                {currentTime.toFixed(1)}s / {duration > 0 ? `${duration.toFixed(1)}s` : '时长读取中'}
              </Text>

              <Text style={styles.status}>
                可定位范围：
                {isSeekReady
                    ? `${seekableStart.toFixed(1)}s - ${
                        duration > 0
                            ? duration.toFixed(1)
                            : seekableEnd.toFixed(1)
                    }s`
                    : '时间轴准备中'}
              </Text>

              <Text style={styles.label}>跳转到指定秒数</Text>

              <View style={styles.seekRow}>
                <TextInput
                    value={seekInput}
                    onChangeText={setSeekInput}
                    keyboardType="decimal-pad"
                    placeholder="输入秒数"
                    placeholderTextColor="#888888"
                    style={[styles.input, styles.seekInput]}
                />
                <View style={styles.seekButton}>
                  <Button
                      title="跳转"
                      onPress={seekVideo}
                      disabled={!isSeekReady}
                  />
                </View>
              </View>

              {playbackError ? (
                  <Text style={styles.error}>
                    播放错误：{playbackError}
                  </Text>
              ) : null}
            </View>

            

            <Text style={styles.footer}>
              Marco Movie · iOS 原生视频播放内核
            </Text>
          </ScrollView>
        </SafeAreaView>

        <MarcoAVPlayerView
            ref={playerRef}
            source={appliedSource}
            headers={requestHeaders}
            style={[
              styles.playerOverlay,
              {
                left: isFullscreen ? 0 : playerFrame.x,
                top: isFullscreen ? 0 : playerFrame.y,
                width: isFullscreen
                    ? (rootSize.width || windowWidth)
                    : playerFrame.width,
                height: isFullscreen
                    ? (rootSize.height || windowHeight)
                    : playerFrame.height,
                borderRadius: isFullscreen ? 0 : 8,
              },
            ]}
            onStatusChange={(event) => {
              setPlaybackStatus(event.nativeEvent.status);
            }}
            onProgress={(event) => {
              const progress = event.nativeEvent;

              setCurrentTime(progress.currentTime);
              setDuration(progress.duration);
              setSeekableStart(progress.seekableStart);
              setSeekableEnd(progress.seekableEnd);
            }}
            onBufferingChange={(event) => {
              setBufferingState(event.nativeEvent);
            }}
            onPlaybackError={(event) => {
              setPlaybackError(event.nativeEvent.message);
            }}
        />

        {isFullscreen ? (
            <View
                style={[
                  styles.fullscreenExit,
                  {
                    top: Math.max(insets.top, 12) + 8,
                    right: Math.max(insets.right, 12) + 8,
                  },
                ]}
            >
              <Button title="退出全屏" onPress={toggleFullscreen} />
            </View>
        ) : null}
      </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#101114',
  },
  safeArea: {
    flex: 1,
    backgroundColor: '#101114',
  },
  content: {
    padding: 18,
    paddingBottom: 40,
    gap: 16,
  },
  title: {
    color: '#FFFFFF',
    fontSize: 23,
    fontWeight: '700',
  },
  subtitle: {
    color: '#A0A0A0',
    fontSize: 12,
  },
  section: {
    padding: 15,
    borderRadius: 12,
    backgroundColor: '#202126',
    gap: 12,
  },
  sectionTitle: {
    color: '#FFFFFF',
    fontSize: 17,
    fontWeight: '600',
  },
  label: {
    color: '#D0D0D0',
    fontSize: 13,
  },
  input: {
    minHeight: 44,
    paddingHorizontal: 12,
    borderRadius: 8,
    borderWidth: 1,
    borderColor: '#45464D',
    color: '#FFFFFF',
    backgroundColor: '#15161A',
    fontSize: 12,
  },
  button: {
    marginVertical: 2,
  },
  videoContainer: {
    width: '100%',
    height: 220,
    overflow: 'hidden',
    borderRadius: 8,
    backgroundColor: '#000000',
  },
  playerOverlay: {
    position: 'absolute',
    zIndex: 20,
    backgroundColor: '#000000',
    overflow: 'hidden',
  },
  fullscreenExit: {
    position: 'absolute',
    zIndex: 30,
  },
  controls: {
    flexDirection: 'row',
    justifyContent: 'space-around',
    gap: 8,
  },
  controlButton: {
    flex: 1,
  },
  rateRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 6,
  },
  rateButton: {
    minWidth: 82,
  },
  status: {
    color: '#D6D6D6',
    fontSize: 13,
  },
  seekRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  seekInput: {
    flex: 1,
  },
  seekButton: {
    width: 90,
  },
  error: {
    color: '#FF7777',
    fontSize: 13,
  },
  footer: {
    color: '#777777',
    fontSize: 11,
    textAlign: 'center',
  },
});
