import React, { useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { MovieSourceRecord } from '@/types/subscription';
import { enableCspPlugin, inspectCspPlugin, jvmModule, matchingBindings, pluginState, pluginTarget, revokeCspPlugin,
  type Inspection } from '@/services/source-adapters/csp-jvm-plugins';

export function CspPluginEditor({ source, sources, onClose, onChange }: {
  source: MovieSourceRecord; sources: MovieSourceRecord[]; onClose: () => void; onChange: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<Inspection>();
  const [selected, setSelected] = useState('');
  const [error, setError] = useState('');
  const target = pluginTarget(source);
  const state = pluginState(source);
  const supportsInstall = !!jvmModule()?.inspectPlugin;
  const canSelect = source.api_kind === 'java-plugin' && !target?.className;
  const entry = canSelect ? selected : target?.className;
  const bindings = report ? matchingBindings(source, sources, report, entry) : [];
  const hasSaved = state?.origin === 'device' || !!jvmModule()?.trustedPluginEntry?.(source.id);
  const compatible = entry && report?.classes.includes(entry);
  async function run(block: () => Promise<void>) {
    if (busy) return;
    setError('');
    setBusy(true);
    try { await block(); }
    catch (error) { setError(error instanceof Error ? error.message : '插件操作失败。'); }
    finally { setBusy(false); }
  }
  function inspect(local: boolean) {
    void run(async () => {
      setReport(undefined);
      setSelected('');
      let location;
      if (local) {
        const { getDocumentAsync } = await import('expo-document-picker');
        const file = await getDocumentAsync({ type: '*/*', multiple: false, copyToCacheDirectory: true });
        if (file.canceled) return;
        const asset = file.assets[0];
        if (!asset || (asset.size ?? 0) > 16 * 1024 * 1024) throw new Error('请选择不超过 16 MB 的 JAR 或 DEX 文件。');
        location = asset.uri;
      }
      const result = await inspectCspPlugin(source, location);
      setReport(result);
      if (result.classes.length === 1) setSelected(result.classes[0]);
    });
  }
  function enable(all: boolean) {
    if (!report || !bindings.length) return;
    const selected = all ? bindings : bindings.slice(0, 1);
    Alert.alert('信任并启用此插件？',
      `将授权 ${selected.length} 个片源。插件在应用进程中运行，可能读写应用数据和访问网络。类名及校验值匹配无法保证代码安全。请只启用你了解且信任的插件。`,
      [{ text: '取消', style: 'cancel' }, { text: '信任并启用', onPress: () => void run(async () => {
        await enableCspPlugin(report, selected);
        onChange();
      }) }]);
  }
  const header = <View style={styles.content}>
    <Text style={styles.title}>{source.name}</Text>
    <Text selectable style={styles.note}>{target?.className || '检查后选择入口类'}</Text>
    {target?.archiveUrl && <Text style={styles.note}>插件来源　{new URL(target.archiveUrl).hostname}</Text>}
    {target?.md5 && <Text selectable style={styles.note}>订阅 MD5　{target.md5}</Text>}
    {state?.origin === 'device' && <Text selectable style={styles.note}>已信任 SHA-256　{state.fingerprint}</Text>}
    {state?.origin === 'bundle' && <Text style={styles.note}>已包含在当前开发包中。</Text>}
    {hasSaved && <Pressable disabled={busy} style={styles.remove} onPress={() => void run(async () => {
      await revokeCspPlugin(source.id);
      onChange();
    })}><Text style={styles.removeText}>撤销当前片源的信任</Text></Pressable>}
    {supportsInstall && target ? <>
      <Text style={styles.note}>检查只读取归档和入口信息。启用后可在需要时调用兼容的 Java 类。需要 Android 原生库、专用系统服务的插件无法直接运行。适配成功的内置片源和自定义脚本优先。</Text>
      <View style={styles.row}>
        {target.archiveUrl && <Pressable style={styles.action} disabled={busy} onPress={() => inspect(false)}>
          <Text style={styles.buttonText}>检查订阅插件</Text>
        </Pressable>}
        <Pressable style={styles.action} disabled={busy} onPress={() => inspect(true)}>
          <Text style={styles.buttonText}>选择本地 JAR / DEX</Text>
        </Pressable>
      </View>
    </> : <Text style={styles.note}>{!supportsInstall ? '当前安装包缺少新版 JVM 插件管理。请安装 development-jvm 开发包。'
      : '插件声明无效，请检查类名、地址和 MD5。'}</Text>}
    {busy && <ActivityIndicator size="small" />}
    {!!error && <Text selectable style={styles.problem}>{error}</Text>}
    {report && <>
      <Text style={styles.name}>{report.format}　{(report.size / 1048576).toFixed(2)} MB　{report.classes.length} 个候选类</Text>
      <Text selectable style={styles.note}>SHA-256　{report.sha256}</Text>
      {!compatible && <Text style={styles.problem}>{canSelect ? '请从下方选择匹配的入口。' : '此包不包含订阅要求的入口类。'}</Text>}
      {!!bindings.length && <View style={styles.row}>
        <Pressable style={styles.action} disabled={busy} onPress={() => enable(false)}><Text style={styles.buttonText}>启用当前片源</Text></Pressable>
        {bindings.length > 1 && <Pressable style={styles.action} disabled={busy} onPress={() => enable(true)}>
          <Text style={styles.buttonText}>启用同订阅匹配项 ({bindings.length})</Text>
        </Pressable>}
      </View>}
    </>}
  </View>;
  return <Modal visible animationType="slide" presentationStyle="pageSheet" onRequestClose={() => { if (!busy) onClose(); }}>
    <SafeAreaView style={styles.screen} edges={['bottom','left','right']}>
      <View style={styles.nav}>
        <Text style={styles.title}>CSP 插件管理</Text>
        <Pressable onPress={onClose} disabled={busy} hitSlop={12}><Text style={styles.link}>关闭</Text></Pressable>
      </View>
      <FlatList contentContainerStyle={{ paddingBottom: 40 }} ListHeaderComponent={header}
        data={report?.classes ?? []} keyExtractor={value => value}
        renderItem={({item}) => <Pressable disabled={!canSelect || busy} onPress={() => setSelected(item)}
          style={[styles.item, entry === item && styles.current]}>
          <Text style={styles.name}>{entry === item ? '✓  ' : ''}{item.replace(/^com\.github\.catvod\.spider\./,'')}</Text>
        </Pressable>} />
    </SafeAreaView>
  </Modal>;
}

const styles = StyleSheet.create({
  screen: { flex: 1, paddingHorizontal: 20, backgroundColor: '#F4F5F9' },
  nav: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', minHeight: 64 },
  title: { fontSize: 19, fontWeight: '700', color: '#171921' },
  link: { color: '#2363BA', fontSize: 16 },
  content: { backgroundColor: '#fff', padding: 16, borderRadius: 15, gap: 12, marginBottom: 14 },
  name: { color: '#1C232F', fontSize: 15, fontWeight: '600' },
  note: { color: '#556277', fontSize: 13, lineHeight: 20 },
  row: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
  action: { paddingHorizontal: 12, minHeight: 44, justifyContent: 'center', backgroundColor: '#2267BD', borderRadius: 11 },
  buttonText: { color: '#fff', fontSize: 14, fontWeight: '500' },
  problem: { color: '#B42F29', fontSize: 14, lineHeight: 21 },
  remove: { alignSelf: 'flex-start', paddingVertical: 8 },
  removeText: { color: '#B42F29', fontSize: 14, fontWeight: '600' },
  item: { padding: 13, borderRadius: 10, marginBottom: 6, backgroundColor: 'white' },
  current: { backgroundColor: '#CDE6FF' },
});
