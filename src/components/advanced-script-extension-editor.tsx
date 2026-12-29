import { useRef, useState } from 'react';
import { Alert, Modal, Platform, KeyboardAvoidingView, ScrollView, StyleSheet, Switch, Text, TextInput, TouchableOpacity, View } from 'react-native';
import type { MovieSourceRecord } from '../types/subscription';
import { getSourceCatalog, getSourceCategories } from '../services/source-adapter-runtime';
import { decodeUtf8Bytes } from '../services/subscription-parser';
import { isEndpoint, isFormat, isRouteMode, parseDataRule } from '../services/data-extension';
import { pickScriptFile, pickSourceFile } from '../services/subscription-file-picker';
import { isScript, MAX_LOCAL_SCRIPT_SIZE, readScriptOverride, validateScriptExtension, type ScriptOverride, type ScriptRuntime } from '../services/script-extension-config';
import { setMovieSourceScriptOverride } from '../services/subscriptions';

let previewRevision = 0;

const modes: { id:string; name:string; options:{ id: ScriptRuntime; name: string }[] }[] = [
  { id:'script', name:'脚本', options:[
    { id:'javascript',name:'JavaScript' }, { id:'python',name:'Python' }, { id:'drpy',name:'Drpy' },
  ]},
  { id:'http', name:'接口', options:[
    { id:'json',name:'JSON' }, { id:'xml',name:'XML' }, { id:'t4',name:'T4' }, { id:'maccms-html',name:'MacCMS 网页' },
  ]},
  { id:'rules', name:'规则', options:[
    { id:'xyq',name:'XYQ' }, { id:'xpath',name:'XPath' }, { id:'xbpq',name:'XBPQ' },
    { id:'xbiubiu',name:'XBiubiu' }, { id:'hiker',name:'Hiker' },
  ]},
  { id:'csp', name:'CSP', options:[
    { id:'builtin',name:'内置适配' }, { id:'jvm',name:'本机 JVM' }, { id:'gateway',name:'Spider 网关' },
  ]},
];

export default function ScriptExtensionEditor({ source, onClose, onSaved }: {
  source: MovieSourceRecord;
  onClose: () => void;
  onSaved: (source: MovieSourceRecord) => void;
}) {
  const [initial] = useState(() => readScriptOverride(source));
  const originalT4 = source.api_kind === 'http-api' && source.site_type === 4;
  const [defaultT4] = useState<ScriptOverride | undefined>(() => {
    if (!originalT4) return;
    try {
      const raw = JSON.parse(source.raw_json || '{}');
      return { runtime: 't4', url: source.api, enabled: true,
        t4Mode: raw.t4Mode === 'legacy' ? 'legacy' : 'standard',
        ext: source.ext_json ? JSON.parse(source.ext_json) : raw.ext };
    } catch { return undefined; }
  });
  const defaults = initial ?? defaultT4;
  const [legacyT4, setLegacyT4] = useState(defaults?.t4Mode === 'legacy');
  const [runtime, setRuntime] = useState<ScriptRuntime>(defaults?.runtime ??
    (source.api_kind === 'python' || source.api_kind === 'drpy' ? source.api_kind : 'javascript'));
  const [url, setUrl] = useState(() => defaults?.url.startsWith('https://local-spider.invalid/') ? '' : defaults?.url ?? '');
  const [rule, setRule] = useState(initial?.rule ?? '');
  const [extension, setExtension] = useState(() => defaults?.ext !== undefined ? JSON.stringify(defaults.ext, null, 2) : '');
  const [localFile, setLocalFile] = useState(initial?.localFile);
  const [enabled, setEnabled] = useState(initial?.enabled ?? true);
  const groups = modes.filter(group => group.id === 'script' || (source.api !== 'local-script' &&
    (group.id !== 'csp' || ['csp-plugin','java-plugin'].includes(source.api_kind))));
  const currentGroup = groups.find(group => group.options.some(item => item.id === runtime)) || modes[0];
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState('');
  const running = useRef(false);

  function selectRuntime(next: ScriptRuntime) {
    if (runtime === next) return;
    setRuntime(next);
    const saved = initial?.runtime === next ? initial : next === 't4' ? defaultT4 : undefined;
    setLegacyT4(saved?.t4Mode === 'legacy');
    setLocalFile(saved?.localFile);
    setRule(saved?.rule ?? '');
    setExtension(saved?.ext !== undefined ? JSON.stringify(saved.ext,null,2) : '');
    setUrl(saved?.url.startsWith('https://local-spider.invalid/') ? '' : saved?.url || '');
    setResult('');
  }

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
    if (runtime === 'maccms-html') ext = {playback:'direct'};
    else if (isFormat(runtime)) ext = extension.trim() ? parseDataRule(extension) : undefined;
    else if (runtime === 't4' && /^https?:\/\/\S+$/i.test(extension.trim())) ext = extension.trim();
    else if (extension.trim() && runtime !== 'drpy') {
      try {
        ext = JSON.parse(extension);
      } catch {
        throw new Error('初始化参数请输入合法 JSON。文本值需要加双引号。');
      }
    }
    return {
      ...validateScriptExtension({
        runtime, url, rule: localFile ? undefined : rule, ext, localFile, t4Mode: legacyT4 ? 'legacy' : 'standard',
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
            <Text style={styles.title}>配置片源适配方式</Text>
            <TouchableOpacity onPress={onClose} disabled={busy}><Text style={styles.action}>关闭</Text></TouchableOpacity>
          </View>
          <ScrollView keyboardShouldPersistTaps="handled">
            <Text style={styles.caption}>{source.name}</Text>
            <View style={styles.toolbar}>
              {groups.map(group => {
                const active = currentGroup.id === group.id;
                return <TouchableOpacity key={group.id} accessibilityRole="button" accessibilityState={{selected:active}}
                  disabled={busy} style={[styles.group,active && styles.activeGroup]}
                  onPress={() => { if (!active) selectRuntime(group.options[0].id); }}>
                  <Text style={active ? styles.action : styles.dim}>{group.name}</Text>
                </TouchableOpacity>;
              })}
            </View>
            <View style={styles.toolbar}>
              {currentGroup.options.map(option => (
                <TouchableOpacity key={option.id} accessibilityRole="button" accessibilityState={{selected:runtime === option.id}}
                  style={[styles.button, runtime === option.id && styles.selected]}
                  disabled={busy} onPress={() => selectRuntime(option.id)}>
                  <Text style={styles.action}>{option.name}</Text>
                </TouchableOpacity>
              ))}
            </View>

            {isRouteMode(runtime) ? (
              <Text style={styles.caption}>{runtime === 'gateway'
                ? '只使用已连接的网关。测试和播放时会将当前片源的配置及请求交给网关处理。'
                : runtime === 'jvm'
                  ? '只使用本机 JVM。请先在此片源的 JAR / DEX 插件管理中选择并信任对应插件。'
                  : '仅使用应用内置接口和声明式规则，不调用外部脚本、网关或 JVM。'}</Text>
            ) : (
              <>
                {isScript(runtime) && <View style={styles.toolbar}>
                  <TouchableOpacity style={styles.button} disabled={busy} onPress={() => void run(async () => {
                    const file = await pickScriptFile();
                    if (file) {
                      const next = /\.py$/i.test(file.name) ? 'python' : runtime === 'drpy' ? 'drpy' : 'javascript';
                      if (runtime !== next) selectRuntime(next);
                      setLocalFile(file);
                    }
                  })}>
                    <Text style={styles.action}>{localFile?.name ?? (runtime === 'drpy' ? '选择本地 Drpy 规则' : '选择本地脚本')}</Text>
                  </TouchableOpacity>
                  {localFile ? (
                    <TouchableOpacity style={styles.button} disabled={busy} onPress={() => setLocalFile(undefined)}>
                      <Text style={styles.action}>清除文件</Text>
                    </TouchableOpacity>
                  ) : null}
                </View>}

                <Text style={styles.label}>{localFile ? '模块基准地址（可选）' : runtime === 'drpy' ? 'Drpy 引擎地址'
                  : isFormat(runtime) ? (extension.trim() ? '规则基准地址（可选）' : '规则 JSON 地址')
                  : isEndpoint(runtime) ? runtime === 'maccms-html' ? '网站首页地址' : '接口地址' : '远程脚本地址'}</Text>
                <TextInput style={styles.input} value={url} onChangeText={setUrl} editable={!busy}
                  placeholder={isFormat(runtime) ? 'https://example.com/rule.json' : isEndpoint(runtime)
                    ? 'https://example.com/' : 'https://example.com/spider.js'}
                  placeholderTextColor="#aaa" autoCapitalize="none" autoCorrect={false} keyboardType="url" />
                {runtime === 'drpy' && localFile ? (
                  <Text style={styles.caption}>使用内置规则解析器，不需要另填引擎或规则地址。</Text>
                ) : runtime === 'drpy' ? (
                  <>
                    <Text style={styles.label}>Drpy 规则地址</Text>
                    <TextInput style={styles.input} value={rule} onChangeText={setRule} editable={!busy}
                      placeholder="https://example.com/rule.js" placeholderTextColor="#aaa" autoCapitalize="none" autoCorrect={false} keyboardType="url" />
                  </>
                ) : isFormat(runtime) ? (
                  <>
                    <View style={styles.row}>
                      <Text style={styles.label}>或粘贴规则 JSON</Text>
                      <TouchableOpacity style={styles.button} disabled={busy} onPress={() => void run(async () => {
                        const file = await pickSourceFile(['application/json','text/plain'],MAX_LOCAL_SCRIPT_SIZE);
                        if (file) setExtension(JSON.stringify(parseDataRule(decodeUtf8Bytes(file.bytes)),null,2));
                      })}><Text style={styles.action}>选择文件</Text></TouchableOpacity>
                    </View>
                    <TextInput style={[styles.input,styles.multiline]} value={extension} onChangeText={setExtension}
                      placeholder="填写规则后，上方地址只用于解析相对路径" placeholderTextColor="#aaa"
                      multiline autoCapitalize="none" autoCorrect={false} editable={!busy} />
                  </>
                ) : runtime === 'maccms-html' ? (
                  <Text style={styles.caption}>仅提取可在应用内播放的媒体地址。</Text>
                ) : runtime !== 'json' && runtime !== 'xml' ? (
                  <>
                    {runtime === 't4' && <>
                      <View style={styles.row}>
                        <Text style={styles.label}>旧版 T4 协议</Text>
                        <Switch accessibilityLabel="旧版 T4 协议" value={legacyT4} onValueChange={setLegacyT4} disabled={busy} />
                      </View>
                      <Text style={styles.caption}>{legacyT4
                        ? '把站点参数编码到 ext，直接播放媒体网址。'
                        : '使用标准 extend 参数，选集后由站点返回播放地址。远程配置的内容会发送到上方接口。'}</Text>
                    </>}
                    <Text style={styles.label}>{runtime === 't4' ? '站点参数或配置网址（可选）' : '初始化参数（JSON，可选）'}</Text>
                    <TextInput style={[styles.input, styles.multiline]} value={extension} onChangeText={setExtension} editable={!busy}
                      placeholder='{"site":"https://example.com"}' placeholderTextColor="#aaa" multiline autoCapitalize="none" autoCorrect={false} />
                  </>
                ) : null}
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
  group: { flex: 1, alignItems: 'center', paddingVertical: 10, borderBottomWidth: 2, borderBottomColor: '#2a303b' },
  activeGroup: { borderBottomColor: '#80b3ff' },
  dim: { color: '#a8b1c3' },
  selected: { backgroundColor: '#335d95' },
  action: { color: '#fff' },
  input: { color: '#fff', backgroundColor: '#292e3b', borderRadius: 8, padding: 10, minHeight: 44 },
  multiline: { minHeight: 72, textAlignVertical: 'top' },
});

