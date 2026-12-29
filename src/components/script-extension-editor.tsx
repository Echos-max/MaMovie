import { useRef, useState } from 'react';
import { Alert, Modal, Platform, KeyboardAvoidingView, ScrollView, StyleSheet, Switch, Text, TextInput, TouchableOpacity, View } from 'react-native';
import type { MovieSourceRecord } from '../types/subscription';
import { getSourceCatalog, getSourceCategories } from '../services/source-adapter-runtime';
import { pickScriptFile } from '../services/subscription-file-picker';
import { readScriptOverride, validateScriptExtension, type ScriptOverride, type ScriptRuntime } from '../services/script-extension-config';
import { setMovieSourceScriptOverride } from '../services/subscriptions';

let previewRevision = 0;

const runtimes: { id: ScriptRuntime; name: string }[] = [
  { id: 'javascript', name: 'JavaScript' },
  { id: 'python', name: 'Python' },
  { id: 'drpy', name: 'Drpy' },
];

export default function ScriptExtensionEditor({ source, onClose, onSaved }: {
  source: MovieSourceRecord;
  onClose: () => void;
  onSaved: (source: MovieSourceRecord) => void;
}) {
  const [initial] = useState(() => readScriptOverride(source));
  const [runtime, setRuntime] = useState<ScriptRuntime>(initial?.runtime ?? (source.api_kind === 'python' ? 'python' : 'javascript'));
  const [url, setUrl] = useState(() => initial?.url.startsWith('https://local-spider.invalid/') ? '' : initial?.url ?? '');
  const [rule, setRule] = useState(initial?.rule ?? '');
  const [extension, setExtension] = useState(() => initial?.ext !== undefined ? JSON.stringify(initial.ext, null, 2) : '');
  const [localFile, setLocalFile] = useState(initial?.localFile);
  const [enabled, setEnabled] = useState(initial?.enabled ?? true);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState('');
  const running = useRef(false);

  async function run(task: () => Promise<void>) {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    setResult('');
    try {
      await task();
    } catch (error) {
      setResult(error instanceof Error ? error.message : '操作失败。');
    } finally {
      running.current = false;
      setBusy(false);
    }
  }

  function draft(): ScriptOverride {
    let ext: unknown;
    if (extension.trim() && runtime !== 'drpy') {
      try {
        ext = JSON.parse(extension);
      } catch {
        throw new Error('初始化参数请输入合法 JSON。文本值需要加双引号。');
      }
    }
    return {
      ...validateScriptExtension({
        runtime, url, rule, ext, localFile: runtime === 'drpy' ? undefined : localFile,
      }, source.subscription_config_origin_url),
      enabled,
    };
  }

  async function save(value: ScriptOverride | null) {
    await setMovieSourceScriptOverride(source.id, value);
    onSaved({ ...source, script_override_json: value ? JSON.stringify(value) : null,
      script_override_revision: (source.script_override_revision ?? 0) + 1 });
  }

  function confirmRemove() {
    Alert.alert('移除自定义扩展', source.api === 'local-script' ? '移除后需重新选择脚本才能使用该片源。' : '移除后使用订阅提供的片源配置。', [
      { text: '取消', style: 'cancel' },
      { text: '移除', style: 'destructive', onPress: () => void run(() => save(null)) },
    ]);
  }

  return (
    <Modal visible transparent animationType="fade" onRequestClose={() => { if (!running.current) onClose(); }}>
      <KeyboardAvoidingView style={styles.backdrop} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <View style={styles.panel}>
          <View style={styles.row}>
            <Text style={styles.title}>管理脚本扩展</Text>
            <TouchableOpacity onPress={onClose} disabled={busy}><Text style={styles.action}>关闭</Text></TouchableOpacity>
          </View>
          <ScrollView keyboardShouldPersistTaps="handled">
            <Text style={styles.caption}>{source.name}</Text>
            <View style={styles.toolbar}>
              {runtimes.map(option => (
                <TouchableOpacity key={option.id} style={[styles.button, runtime === option.id && styles.selected]}
                  disabled={busy} onPress={() => {
                    if (option.id !== runtime) {
                      setRuntime(option.id);
                      setLocalFile(undefined);
                      setResult('');
                    }
                  }}>
                  <Text style={styles.action}>{option.name}</Text>
                </TouchableOpacity>
              ))}
            </View>

            {runtime !== 'drpy' ? (
              <View style={styles.toolbar}>
                <TouchableOpacity style={styles.button} disabled={busy} onPress={() => void run(async () => {
                  const file = await pickScriptFile();
                  if (file) {
                    setLocalFile(file);
                    setRuntime(/\.py$/i.test(file.name) ? 'python' : 'javascript');
                  }
                })}>
                  <Text style={styles.action}>{localFile?.name ?? '选择本地脚本'}</Text>
                </TouchableOpacity>
                {localFile ? (
                  <TouchableOpacity style={styles.button} disabled={busy} onPress={() => setLocalFile(undefined)}>
                    <Text style={styles.action}>清除文件</Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            ) : null}

            <Text style={styles.label}>{runtime === 'drpy' ? 'Drpy 引擎地址' : localFile ? '模块基准地址（可选）' : '远程脚本地址'}</Text>
            <TextInput style={styles.input} value={url} onChangeText={setUrl} editable={!busy}
              placeholder="https://example.com/spider.js" placeholderTextColor="#aaa"
              autoCapitalize="none" autoCorrect={false} keyboardType="url" />
            {runtime === 'drpy' ? (
              <>
                <Text style={styles.label}>Drpy 规则地址</Text>
                <TextInput style={styles.input} value={rule} onChangeText={setRule} editable={!busy}
                  placeholder="https://example.com/rule.js" placeholderTextColor="#aaa" autoCapitalize="none" autoCorrect={false} keyboardType="url" />
              </>
            ) : (
              <>
                <Text style={styles.label}>初始化参数（JSON，可选）</Text>
                <TextInput style={[styles.input, styles.multiline]} value={extension} onChangeText={setExtension} editable={!busy}
                  placeholder='{"site":"https://example.com"}' placeholderTextColor="#aaa" multiline autoCapitalize="none" autoCorrect={false} />
              </>
            )}

            <View style={styles.row}>
              <Text style={styles.label}>使用自定义扩展</Text>
              <Switch accessibilityLabel="使用自定义扩展" value={enabled} onValueChange={setEnabled} disabled={busy} />
            </View>
            <View style={styles.toolbar}>
              <TouchableOpacity style={styles.button} disabled={busy} onPress={() => void run(async () => {
                const value = { ...draft(), enabled: true };
                const preview = { ...source, script_override_json: JSON.stringify(value),
                  script_override_revision: --previewRevision };
                const categories = await getSourceCategories(preview);
                const resultPage = await getSourceCatalog(preview, { categoryId: categories[0]?.id, page: 1, pageSize: 10 });
                setResult('读到 ' + categories.length + ' 个分类，首屏 ' + resultPage.items.length + ' 部影片。');
              })}><Text style={styles.action}>运行目录测试</Text></TouchableOpacity>
              <TouchableOpacity style={[styles.button, styles.selected]} disabled={busy} onPress={() => void run(() => save(draft()))}>
                <Text style={styles.action}>保存扩展</Text>
              </TouchableOpacity>
              {initial ? (
                <TouchableOpacity style={styles.button} disabled={busy} onPress={confirmRemove}><Text style={styles.action}>移除扩展</Text></TouchableOpacity>
              ) : null}
            </View>
            {busy ? <Text style={styles.caption}>正在处理…</Text> : null}
            {result ? <Text style={styles.caption} accessibilityLiveRegion="polite">{result}</Text> : null}
          </ScrollView>
        </View>
      </KeyboardAvoidingView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: '#0009', justifyContent: 'flex-end' },
  panel: { maxHeight: '85%', backgroundColor: '#1b1d24', borderTopLeftRadius: 18, borderTopRightRadius: 18, padding: 20, paddingBottom: 30 },
  row: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  title: { color: '#fff', fontSize: 19, fontWeight: '600' },
  caption: { color: '#ddd', marginVertical: 8 },
  label: { color: '#eee', marginTop: 8, marginBottom: 5 },
  toolbar: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginVertical: 8 },
  button: { backgroundColor: '#292e3b', borderRadius: 8, paddingVertical: 10, paddingHorizontal: 12 },
  selected: { backgroundColor: '#335d95' },
  action: { color: '#fff' },
  input: { color: '#fff', backgroundColor: '#292e3b', borderRadius: 8, padding: 10, minHeight: 44 },
  multiline: { minHeight: 72, textAlignVertical: 'top' },
});

