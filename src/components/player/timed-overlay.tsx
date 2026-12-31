import React, { useEffect, useMemo, useRef } from 'react';
import { Animated, Easing, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { activeCues, index, type Comment, type Cue, type TimedIndex } from '@/services/timed-text';
import type { PlayerOptions } from '@/services/player-options';

export type TextLayer = {
  subtitle?: TimedIndex<Cue>;
  danmaku?: TimedIndex<Comment>;
  subtitleName?: string;
  secondarySubtitle?: TimedIndex<Cue>;
  secondarySubtitleName?: string;
  secondarySubtitleDelay?: number;
  secondarySubtitleVisible?: boolean;
  danmakuName?: string;
  subtitleDelay: number;
  danmakuDelay: number;
  subtitleVisible: boolean;
};

type Positioned = Comment & { row: number; width: number; key: number };

function distribute(track: TimedIndex<Comment>, rows: number, width: number) {
  const ends = new Array(rows).fill(0);
  const placed: Positioned[] = [];
  // All scrolling comments move at the same speed. A lane reopens only
  // after the previous comment's trailing edge has cleared the right edge.
  const velocity = Math.max(45, width / 6);
  track.entries.forEach((item, key) => {
    const row = item.mode === 'bottom' ? ends.findLastIndex(time => time <= item.start)
      : ends.findIndex(time => time <= item.start);
    if (row < 0) return;
    const length = Math.min(width * .86, [...item.text].length * 19 + 22);
    const moving = item.mode === 'scroll';
    const end = moving ? item.start + (width + length) / velocity : item.end;
    const reserved = moving ? item.start + (length + 22) / velocity : end;
    placed.push({ ...item, row, key, end, width: length });
    ends[row] = reserved;
  });
  return index(placed);
}

function Bullet({ item, time, width, speed }: { item: Positioned; time: number; width: number; speed: number }) {
  const [x] = React.useState(() => new Animated.Value(width));
  const last = useRef(0);
  const running = useRef<Animated.CompositeAnimation | undefined>(undefined);
  const state = useRef('');
  useEffect(() => {
    if (item.mode !== 'scroll') return;
    const signature = [speed, width, item.start, item.end].join('/');
    const jumped = time < last.current || Math.abs(last.current - time) > Math.max(1, speed * 0.9);
    last.current = time;
    if (!jumped && state.current === signature) return;
    state.current = signature;
    running.current?.stop();
    const remaining = Math.max(0, item.end - time);
    x.setValue(-item.width + (width + item.width) * remaining / (item.end - item.start));
    if (speed <= 0) return;
    running.current = Animated.timing(x, {
      toValue: -item.width, duration: 1000 * remaining / speed, easing: Easing.linear, useNativeDriver: true,
    });
    running.current.start();
  }, [time, width, item, speed, x]);
  useEffect(() => () => { running.current?.stop(); state.current = ''; }, []);
  return (
    <Animated.Text numberOfLines={1} allowFontScaling={false} style={[styles.comment, {
      top: 8 + item.row * 24, color: item.color, width: item.width,
      transform: [{ translateX: item.mode === 'scroll' ? x : (width - item.width) / 2 }],
    }]}>{item.text}</Animated.Text>
  );
}

export function TimedOverlay({ layer, current, speed, options, controlsVisible }: {
  layer: TextLayer;
  current: number;
  speed: number;
  options: PlayerOptions;
  controlsVisible: boolean;
}) {
  const { width, height } = useWindowDimensions();
  const rows = Math.min(options.danmakuRows, Math.max(1, Math.floor(height * .55 / 24)));
  const bullets = useMemo(() => layer.danmaku ? distribute(layer.danmaku, rows, width) : undefined,
    [layer.danmaku, rows, width]);
  const time = current - layer.danmakuDelay;
  const lines = layer.subtitleVisible ? activeCues(layer.subtitle, current - layer.subtitleDelay) : [];
  const secondaryLines = layer.secondarySubtitleVisible
    ? activeCues(layer.secondarySubtitle, current - (layer.secondarySubtitleDelay ?? 0)) : [];
  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      {options.danmakuEnabled && bullets && <View style={[StyleSheet.absoluteFill, { opacity: options.danmakuOpacity }]}>
        {activeCues(bullets, time, rows * 8).map(item =>
          <Bullet key={item.key} item={item} time={time} width={width} speed={speed} />)}
      </View>}
      {!!lines.length && <View style={[styles.caption, { bottom: controlsVisible ? Math.min(height * 0.32, 116) : 22 }]}>
        <Text style={[styles.subtitle, { fontSize: options.subtitleSize }]} numberOfLines={5} allowFontScaling={false}>
          {lines.map(line => line.text).join('\n')}
        </Text>
      </View>}
      {!!secondaryLines.length && <View style={[styles.caption, { top: controlsVisible ? Math.min(height * 0.22, 76) : 20 }]}>
        <Text style={[styles.subtitle, { fontSize: Math.max(14, options.subtitleSize - 2) }]} numberOfLines={4}
          allowFontScaling={false}>{secondaryLines.map(line => line.text).join('\n')}</Text>
      </View>}
    </View>
  );
}

const styles = StyleSheet.create({
  comment: { position: 'absolute', left: 0, textAlign: 'center', fontWeight: '600', fontSize: 17, lineHeight: 22,
    textShadowRadius: 3, textShadowColor: '#000', textShadowOffset: { width: 1, height: 1 } },
  caption: { position: 'absolute', left: '6%', right: '6%', alignItems: 'center' },
  subtitle: { color: 'white', backgroundColor: '#0007', borderRadius: 5, paddingHorizontal: 8, paddingVertical: 2,
    fontWeight: '600', textShadowRadius: 3, textShadowColor: '#000', textShadowOffset: { width: 1, height: 1 }, textAlign: 'center' },
});
