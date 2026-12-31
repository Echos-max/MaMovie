import type { PropsWithChildren } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { KeyboardAvoidingView, Modal, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { GlassButton } from './liquid-glass';
import { ui } from '@/constants/interface';

type FormSheetProps = PropsWithChildren<{
  title: string;
  visible?: boolean;
  busy?: boolean;
  onClose: () => void;
}>;

export function FormSheet({ title, visible = true, busy = false, onClose, children }: FormSheetProps) {
  const ios = Platform.OS === 'ios';
  const close = () => { if (!busy) onClose(); };

  return (
    <Modal visible={visible} animationType="slide" transparent={!ios} presentationStyle={ios ? 'pageSheet' : 'overFullScreen'}
      allowSwipeDismissal={ios && !busy} onRequestClose={close}>
      <KeyboardAvoidingView behavior={ios ? 'padding' : undefined} style={[styles.root, !ios && styles.overlay]}>
        {!ios && <Pressable style={StyleSheet.absoluteFill} onPress={close} accessibilityLabel="关闭表单" />}
        <SafeAreaView edges={['top', 'left', 'right', 'bottom']} style={[styles.sheet, !ios && styles.floating]}>
          <View style={styles.header}>
            <Text accessibilityRole="header" style={styles.title}>{title}</Text>
            <GlassButton accessibilityLabel="关闭" disabled={busy} onPress={close}>
              <Ionicons name="close" size={21} color={ui.text} />
            </GlassButton>
          </View>
          {children}
        </SafeAreaView>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  overlay: { justifyContent: 'flex-end', backgroundColor: '#0006' },
  sheet: { flex: 1, backgroundColor: ui.page },
  floating: { flex: 0, height: '88%', borderTopLeftRadius: 28, borderTopRightRadius: 28 },
  header: { minHeight: 60, flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 20, paddingVertical: 8 },
  title: { flex: 1, color: ui.text, fontSize: 20, fontWeight: '700' },
});
