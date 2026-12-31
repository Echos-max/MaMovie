import React, { forwardRef } from 'react';
import type { NativeSyntheticEvent, ViewProps } from 'react-native';
import { requireNativeView, requireOptionalNativeModule } from 'expo';

export type MarcoAVPlayerStatus = {
  status: string;
  currentTime: number;
  duration: number;
};

export type MarcoAVPlayerProgress = {
  currentTime: number;
  duration: number;
  isLive: boolean;
  seekableStart: number;
  seekableEnd: number;
};

export type MarcoAVPlayerBuffering = {
  isBuffering: boolean;
  isPlaybackLikelyToKeepUp: boolean;
  isPlaybackBufferEmpty: boolean;
  isPlaybackBufferFull: boolean;
};

export type MarcoAVPlayerError = {
  message: string;
  retryable?: boolean;
  engineFallback?: boolean;
};

export type PlayerTrack = { id: number; name: string; selected: boolean };
export type PlayerMediaInfo = {
  width?: number;
  height?: number;
  codec?: string;
  dynamicRange?: string;
  bitrate?: number;
  enhancementActive?: boolean;
  enhancementWidth?: number;
  enhancementHeight?: number;
  sourceDolbyVisionProfile?: number;
  dolbyVisionFoldActive?: boolean;
  audio: PlayerTrack[];
  subtitles: PlayerTrack[];
};
export type PlayerPictureState = { available: boolean; active: boolean; message?: string };

export type MarcoAVPlayerRef = {
  play(): Promise<void>;
  pause(): Promise<void>;
  stop(): Promise<void>;
  seekTo(seconds: number): Promise<void>;
  setPlaybackRate(rate: number): Promise<void>;
  selectTrack(type: 'audio' | 'subtitle', id: number): Promise<void>;
  togglePictureInPicture(): Promise<void>;
  previewFrame(seconds: number): Promise<string | null>;
  detectRepeatedAudio(url: string, headers: Record<string, string>): Promise<{ intro: number; outro: number } | null>;
  stagePictureEpisodes(json: string): Promise<void>;
  pictureHandoff(): Promise<{ token: string; position: number; completed: { token: string; duration: number }[] } | null>;
};

export type MarcoAVPlayerProps = ViewProps & {
  source?: string | null;
  headers?: Record<string, string>;
  engine?: 'avplayer' | 'mpv' | 'aether';
  upscale?: boolean;
  fullDolbyVision?: boolean;
  volume?: number;
  resizeMode?: 'fit' | 'fill' | 'stretch';
  onMediaInfo?: (event: NativeSyntheticEvent<PlayerMediaInfo>) => void;
  onPictureState?: (event: NativeSyntheticEvent<PlayerPictureState>) => void;
  onStatusChange?: (
    event: NativeSyntheticEvent<MarcoAVPlayerStatus>
  ) => void;
  onPlaybackError?: (
    event: NativeSyntheticEvent<MarcoAVPlayerError>
  ) => void;
  onProgress?: (
    event: NativeSyntheticEvent<MarcoAVPlayerProgress>
  ) => void;
  onBufferingChange?: (
    event: NativeSyntheticEvent<MarcoAVPlayerBuffering>
  ) => void;
};

const NativeAVPlayer = requireNativeView<MarcoAVPlayerProps>(
  'MarcoAVPlayer'
) as React.ForwardRefExoticComponent<
  MarcoAVPlayerProps & React.RefAttributes<MarcoAVPlayerRef>
>;

export const MarcoAVPlayerView = forwardRef<
  MarcoAVPlayerRef,
  MarcoAVPlayerProps
>((props, ref) => {
  return <NativeAVPlayer {...props} ref={ref} />;
});

MarcoAVPlayerView.displayName = 'MarcoAVPlayerView';

const features = requireOptionalNativeModule<{ mpvSupported?: boolean; aetherSupported?: boolean }>('MarcoAVPlayer');
export const mpvSupported = Boolean(features?.mpvSupported);
export const aetherSupported = Boolean(features?.aetherSupported);
export const MarcoRoutePicker = requireOptionalNativeModule('MarcoRoutePicker')
  ? requireNativeView<ViewProps>('MarcoRoutePicker') : null;
