import { GlassView, isGlassEffectAPIAvailable, isLiquidGlassAvailable } from 'expo-glass-effect';
import type { ReactNode } from 'react';
import { StyleSheet, View, Platform, Pressable, type PressableProps, type StyleProp, type ViewStyle } from 'react-native';
import { ui } from '@/constants/interface';

const nativeGlass = Platform.OS === 'ios' && isGlassEffectAPIAvailable() && isLiquidGlassAvailable();

type SurfaceProps = { radius?: number; overMedia?: boolean };

export function GlassSurface({ radius = 22, overMedia = false }: SurfaceProps) {
  const style = [StyleSheet.absoluteFill, { borderRadius: radius }];
  return nativeGlass ? <GlassView style={style} glassEffectStyle="regular"
    colorScheme={overMedia ? 'dark' : 'auto'} pointerEvents="none" /> :
    <View pointerEvents="none" style={[style, { backgroundColor: overMedia ? '#25262B' : ui.surface }]} />;
}

export function GlassButton({ children, style, radius = 22, overMedia = false, ...props }:
  Omit<PressableProps, 'children' | 'style'> & SurfaceProps & {
    children: ReactNode;
    style?: StyleProp<ViewStyle>;
  }) {
  return (
    <Pressable {...props} accessibilityRole="button" style={({ pressed }) => [
      { borderRadius: radius }, props.disabled && styles.disabled, pressed && !nativeGlass && styles.pressed, style,
    ]}>
      {nativeGlass
        ? <GlassView glassEffectStyle="regular" isInteractive={!props.disabled} colorScheme={overMedia ? 'dark' : 'auto'}
            style={[styles.button, { borderRadius: radius }]}>{children}</GlassView>
        : <View style={[styles.button, { borderRadius: radius, backgroundColor: overMedia ? '#25262B' : ui.surface }]}>{children}</View>}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: { minHeight: 44, minWidth: 44, flexDirection: 'row', alignItems: 'center', justifyContent: 'center' },
  disabled: { opacity: 0.5 },
  pressed: { opacity: 0.75 },
});
