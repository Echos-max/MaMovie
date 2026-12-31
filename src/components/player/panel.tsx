import React from 'react';
import { Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { GlassButton } from '@/components/liquid-glass';

export function PlayerPanel({ title, close, children }: React.PropsWithChildren<{ title: string; close: () => void }>) {
  return <Modal visible transparent animationType="fade" supportedOrientations={['landscape']} onRequestClose={close}>
    <View style={styles.backdrop}>
      <Pressable style={styles.dismiss} accessibilityLabel="收起面板" onPress={close} />
      <SafeAreaView edges={['top', 'right', 'bottom']} style={styles.sheet}>
        <View style={styles.body}>
          <View style={styles.heading}>
            <Text style={styles.title} numberOfLines={1}>{title}</Text>
            <GlassButton overMedia onPress={close} accessibilityLabel="关闭面板">
              <Text style={styles.closeText}>完成</Text>
            </GlassButton>
          </View>
          {children}
        </View>
      </SafeAreaView>
    </View>
  </Modal>;
}

export function Chip({ text, onPress, active = false, disabled = false }: {
  text: string; onPress: () => void; active?: boolean; disabled?: boolean;
}) {
  return <Pressable onPress={onPress} disabled={disabled} accessibilityRole="button" accessibilityState={{ selected: active, disabled }}
    style={[styles.chip, active && styles.highlight, disabled && styles.disabled]}>
    <Text numberOfLines={2} style={[styles.chipText, active && styles.highlightText]}>{text}</Text>
  </Pressable>;
}

export const panel = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  section: { fontSize: 15, color: '#FAFBFF', fontWeight: '600', marginTop: 8 },
  help: { color: '#BDC1CC', fontSize: 13, lineHeight: 19 },
  error: { color: '#FFAAA3', fontSize: 13, lineHeight: 19 },
  scroll: { paddingBottom: 28, gap: 10 },
  input: { backgroundColor: '#353942', color: '#fff', borderRadius: 10, minHeight: 42, paddingHorizontal: 12, fontSize: 14 },
  value: { minWidth: 64, textAlign: 'center', color: '#fff', fontSize: 15, fontVariant: ['tabular-nums'] },
});

const styles = StyleSheet.create({
  backdrop: { flex: 1, flexDirection: 'row', backgroundColor: '#0007', padding: 8 },
  dismiss: { flex: 1 },
  sheet: { backgroundColor: '#1B1B20', borderRadius: 28, width: '65%', maxWidth: 530, minWidth: 280, overflow: 'hidden' },
  body: { flex: 1, paddingHorizontal: 16 },
  heading: { flexDirection: 'row', alignItems: 'center', gap: 16, minHeight: 52 },
  title: { color: '#fff', fontSize: 18, fontWeight: '700', flex: 1 },
  closeText: { color: '#FFF', fontSize: 16, fontWeight: '600', paddingHorizontal: 13 },
  chip: { paddingHorizontal: 12, paddingVertical: 6, minHeight: 38, maxWidth: '100%', alignItems: 'center', justifyContent: 'center', borderRadius: 12, backgroundColor: '#30333A' },
  highlight: { backgroundColor: '#EAF2FF' },
  disabled: { opacity: .4 },
  chipText: { color: '#F5F7FA', fontSize: 14, fontWeight: '500', textAlign: 'center' },
  highlightText: { color: '#152338', fontWeight: '700' },
});
