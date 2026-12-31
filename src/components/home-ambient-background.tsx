import { useEffect, useState } from 'react';
import { Platform, StyleSheet, View } from 'react-native';
import { Image } from 'expo-image';
import { LinearGradient } from 'expo-linear-gradient';
import Animated, { ReduceMotion, useAnimatedStyle, withTiming } from 'react-native-reanimated';
import { artworkBackgroundColor } from '@/services/artwork-color';

const neutral = '#141820';
const supportsArtColor = Platform.OS === 'ios' || Platform.OS === 'android';
const colors = new Map<string, Promise<string | null>>();

function colorForArtwork(uri: string) {
  const cached = colors.get(uri);
  if (cached) return cached;

  const sample = async () => {
    const path = await Image.getCachePathAsync(uri);
    const source = path ? (path.startsWith('file:') ? path : `file://${path}`) : uri;
    const image = await Image.loadAsync(source, { maxWidth: 64, maxHeight: 64 });
    return artworkBackgroundColor(await Image.generateBlurhashAsync(image, [1, 1]));
  };

  if (colors.size >= 32) {
    const oldest = colors.keys().next().value;
    if (oldest) colors.delete(oldest);
  }
  const request = sample().catch(() => null);
  colors.set(uri, request);
  return request;
}

export function HomeAmbientBackground({ uri }: { uri?: string }) {
  const [sample, setSample] = useState<{ uri: string; color: string | null }>();
  useEffect(() => {
    if (!uri || !supportsArtColor) return;
    let current = true;
    void colorForArtwork(uri).then(color => {
      if (current) setSample({ uri, color });
    });
    return () => { current = false; };
  }, [uri]);

  const color = uri ? sample?.color : null;
  const tint = useAnimatedStyle(() => ({
    backgroundColor: withTiming(color ?? neutral, { duration: 380, reduceMotion: ReduceMotion.System }),
  }));
  const showBlurredArtwork = uri && (!supportsArtColor || (sample?.uri === uri && !sample.color));

  return (
    <View style={StyleSheet.absoluteFill} pointerEvents="none">
      <Animated.View style={[StyleSheet.absoluteFill, tint]} />
      {showBlurredArtwork ? (
        <Image source={{ uri }} style={StyleSheet.absoluteFill} contentFit="cover" blurRadius={60}
          cachePolicy="memory-disk" recyclingKey={uri} />
      ) : null}
      <LinearGradient style={StyleSheet.absoluteFill} colors={showBlurredArtwork ? ['#000A', '#000D'] : ['#0000', '#0005']} />
    </View>
  );
}
