import React, { forwardRef } from 'react';
import type { NativeSyntheticEvent, ViewProps } from 'react-native';
import { requireNativeViewManager } from 'expo-modules-core';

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
};

export type MarcoAVPlayerRef = {
  play(): Promise<void>;
  pause(): Promise<void>;
  stop(): Promise<void>;
  seekTo(seconds: number): Promise<void>;
  setPlaybackRate(rate: number): Promise<void>;
};

export type MarcoAVPlayerProps = ViewProps & {
  source?: string | null;
  headers?: Record<string, string>;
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

const NativeAVPlayer = requireNativeViewManager<MarcoAVPlayerProps>(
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