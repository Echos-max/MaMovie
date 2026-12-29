import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View, type GestureResponderEvent } from 'react-native';
import { bounded, dragRate } from '@/services/player-options';

type Touch = {
  x: number; y: number; left: boolean; width: number; height: number;
  mode: 'tap' | 'volume' | 'light' | 'seek' | 'rate'; origin: number;
  position: number; value: number; speedLocked: boolean; restoreRate: number;
};

export function PlayerGestures({ locked, tap, toggle, seek, rate, setRate, time, duration, volume, setVolume,
  light, setLight, doubleTap, playing }: {
  locked: boolean; tap: () => void; toggle: () => void; seek: (seconds: number) => void;
  rate: number; setRate: (value: number, remember: boolean) => void; time: number; duration: number;
  volume: number; setVolume: (value: number) => void; light: number; setLight: (value: number) => void;
  doubleTap: 'seek' | 'toggle'; playing: boolean;
}) {
  const gesture = useRef<Touch | null>(null);
  const size = useRef({ width: 1, height: 1 });
  const last = useRef<{ stamp: number; x: number } | null>(null);
  const hold = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const click = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const hide = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const [hud, setHud] = useState('');
  useEffect(() => () => {
    clearTimeout(hold.current);
    clearTimeout(click.current);
    clearTimeout(hide.current);
  }, []);

  function readout(message: string) {
    clearTimeout(hide.current);
    setHud(message);
    hide.current = setTimeout(() => setHud(''), 950);
  }
  function start(event: GestureResponderEvent) {
    const { locationX: x, locationY: y } = event.nativeEvent;
    const { width, height } = size.current;
    const touch: Touch = { x, y, left: x < width / 2, width, height, mode: 'tap', origin: x < width / 2 ? light : volume,
      position: time, value: time, speedLocked: false, restoreRate: rate };
    gesture.current = touch;
    clearTimeout(hold.current);
    if (!locked && playing) hold.current = setTimeout(() => {
      if (gesture.current !== touch || touch.mode !== 'tap') return;
      touch.mode = 'rate';
      touch.value = 2;
      setRate(2, false);
      readout('2× 快进   左右调速 · 上滑锁定');
    }, 400);
  }
  function move(event: GestureResponderEvent) {
    const touch = gesture.current;
    if (!touch || locked) return;
    const dx = event.nativeEvent.locationX - touch.x;
    const dy = event.nativeEvent.locationY - touch.y;
    if (touch.mode === 'tap' && Math.max(Math.abs(dx), Math.abs(dy)) > 10) {
      clearTimeout(hold.current);
      touch.mode = Math.abs(dx) > Math.abs(dy) ? 'seek' : touch.left ? 'light' : 'volume';
    }
    if (touch.mode === 'rate') {
      const speed = dragRate(2, dx);
      touch.speedLocked = dy <= -55;
      if (speed !== touch.value) setRate(speed, false);
      touch.value = speed;
      readout(`${speed}× ${touch.speedLocked ? '已锁定' : '松手恢复'}`);
    } else if (touch.mode === 'seek' && duration > 0) {
      touch.value = bounded(touch.position + dx / touch.width * Math.min(240, duration), 0, duration, 0);
      const change = Math.round(touch.value - touch.position);
      readout(`${change >= 0 ? '+' : ''}${change} 秒 · ${Math.floor(touch.value / 60)}:${String(Math.floor(touch.value % 60)).padStart(2,'0')}`);
    } else if (touch.mode === 'light' || touch.mode === 'volume') {
      const dim = touch.mode === 'light';
      touch.value = bounded(touch.origin - dy / (touch.height * .8), dim ? .12 : 0, 1, 1);
      if (dim) setLight(touch.value);
      else setVolume(touch.value);
      readout(`${dim ? '画面亮度' : '播放音量'} ${Math.round(touch.value * 100)}%`);
    }
  }
  function finish(cancelled: boolean) {
    clearTimeout(hold.current);
    const touch = gesture.current;
    gesture.current = null;
    if (!touch) return;
    if (touch.mode === 'rate') {
      const keep = touch.speedLocked && !cancelled;
      setRate(keep ? touch.value : touch.restoreRate, keep);
      setHud('');
    } else if (!cancelled && touch.mode === 'seek' && duration > 0) {
      seek(touch.value);
    } else if (!cancelled && touch.mode === 'tap') {
      if (locked) { tap(); return; }
      const stamp = Date.now();
      if (last.current && stamp - last.current.stamp < 280 && Math.abs(last.current.x - touch.x) < 75) {
        clearTimeout(click.current);
        last.current = null;
        if (doubleTap === 'toggle' || (touch.x > touch.width / 3 && touch.x < touch.width * 2 / 3)) toggle();
        else if (duration > 0) {
          seek(Math.max(0, Math.min(duration, time + (touch.left ? -10 : 10))));
          readout(touch.left ? '后退 10 秒' : '快进 10 秒');
        }
      } else {
        last.current = { stamp, x: touch.x };
        clearTimeout(click.current);
        click.current = setTimeout(tap, 280);
      }
    }
  }
  return <View style={[StyleSheet.absoluteFill, styles.center]} onLayout={e => { size.current = e.nativeEvent.layout; }}
    onStartShouldSetResponder={() => true} onResponderGrant={start} onResponderMove={move}
    onResponderRelease={() => finish(false)} onResponderTerminate={() => finish(true)}>
    {!!hud && <Text style={styles.toast} pointerEvents="none">{hud}</Text>}
  </View>;
}
const styles = StyleSheet.create({
  center: { justifyContent: 'center', alignItems: 'center' },
  toast: { color: '#fff', backgroundColor: '#101218D9', paddingHorizontal: 18, paddingVertical: 10, borderRadius: 15,
    fontSize: 15, fontWeight: '600', overflow: 'hidden', marginBottom: 95 },
});
