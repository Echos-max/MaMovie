import React, { useRef, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, Text, TextInput, View } from 'react-native';
import type { PlayerMediaInfo } from 'marco-avplayer';
import { pickSourceFile } from '@/services/subscription-file-picker';
import { decodeUtf8Bytes } from '@/services/subscription-parser';
import { loadTimedText, parseDanmaku, parseSubtitles, searchTimedText, TEXT_BUDGET, type TrackCandidate, type TrackKind } from '@/services/timed-text';
import type { PlayerOptions } from '@/services/player-options';
import { Chip, panel, PlayerPanel } from './panel';
import type { TextLayer } from './timed-overlay';

export function TrackPanel({ kind, title, episode, options, update, media, track, layer, editLayer, close }: {
  kind: TrackKind; title: string; episode: string; options: PlayerOptions;
  update: (patch: Partial<PlayerOptions>) => void; media?: PlayerMediaInfo;
  track: (type: 'audio' | 'subtitle', id: number) => void; layer: TextLayer;
  editLayer: (patch: Partial<TextLayer>) => void; close: () => void;
}) {
  const subtitle = kind === 'subtitle';
  const [secondary, setSecondary] = useState(false);
  const name = subtitle ? (secondary ? layer.secondarySubtitleName : layer.subtitleName) : layer.danmakuName;
  const enabled = subtitle ? (secondary ? layer.secondarySubtitleVisible : layer.subtitleVisible) : options.danmakuEnabled;
  const offset = subtitle ? (secondary ? layer.secondarySubtitleDelay ?? 0 : layer.subtitleDelay) : layer.danmakuDelay;
  const label = subtitle ? (secondary ? '副字幕' : '字幕') : '弹幕';
  const [address, setAddress] = useState('');
  const [server, setServer] = useState(subtitle ? options.subtitleServer : options.danmakuServer);
  const [term, setTerm] = useState(title);
  const [items, setItems] = useState<TrackCandidate[]>([]);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [limit, setLimit] = useState(30);
  const closed = useRef(false);
  function dismiss() { closed.current = true; close(); }
  function enable(value: boolean) {
    if (secondary) {
      editLayer({ secondarySubtitleVisible: value });
    } else if (subtitle) {
      if (value) track('subtitle', -1);
      editLayer({ subtitleVisible: value });
    } else update({ danmakuEnabled: value });
  }
  function attach(text: string, name: string) {
    if (closed.current) return;
    if (secondary) {
      editLayer({ secondarySubtitle: parseSubtitles(text), secondarySubtitleName: name,
        secondarySubtitleDelay: 0, secondarySubtitleVisible: true });
    } else if (subtitle) {
      const cues = parseSubtitles(text);
      editLayer({ subtitle: cues, subtitleName: name, subtitleDelay: 0, subtitleVisible: true });
      track('subtitle', -1);
    } else {
      editLayer({ danmaku: parseDanmaku(text), danmakuName: name, danmakuDelay: 0 });
      update({ danmakuEnabled: true });
    }
    dismiss();
  }
  async function run(block: () => Promise<void>) {
    if (busy) return;
    setBusy(true);
    setError('');
    try { await block(); }
    catch (error) { if (!closed.current) setError(error instanceof Error ? error.message : '载入失败。'); }
    finally { if (!closed.current) setBusy(false); }
  }
  function pick() {
    void run(async () => {
      const file = await pickSourceFile(['*/*'], TEXT_BUDGET);
      if (file) attach(decodeUtf8Bytes(file.bytes), file.name);
    });
  }
  function delay(value: number) {
    const seconds = Math.min(300, Math.max(-300, value));
    editLayer(secondary ? { secondarySubtitleDelay: seconds } :
      subtitle ? { subtitleDelay: seconds } : { danmakuDelay: seconds });
  }
  function remove() {
    editLayer(secondary ? { secondarySubtitle: undefined, secondarySubtitleName: undefined } :
      subtitle ? { subtitle: undefined, subtitleName: undefined } : { danmaku: undefined, danmakuName: undefined });
  }
  function search() {
    void run(async () => {
      setItems([]);
      setLimit(30);
      const candidates = await searchTimedText(server, kind, term, episode);
      if (closed.current) return;
      if (!candidates.length) throw new Error('没有找到匹配的' + label + '。');
      setItems(candidates);
      update(subtitle ? { subtitleServer: server } : { danmakuServer: server });
    });
  }
  return <PlayerPanel title={subtitle ? '音轨与字幕' : '弹幕'} close={dismiss}>
    <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={panel.scroll} keyboardShouldPersistTaps="handled">
        {subtitle && <View style={panel.row}>
          <Chip text="主字幕" active={!secondary} disabled={busy} onPress={() => setSecondary(false)} />
          <Chip text="副字幕" active={secondary} disabled={busy} onPress={() => setSecondary(true)} />
        </View>}
        {subtitle && !secondary && <>
          <Text style={panel.section}>音轨</Text>
          <View style={panel.row}>
            {media?.audio.length ? media.audio.map(entry => <Chip key={entry.id}
              text={entry.name} active={entry.selected} onPress={() => track('audio', entry.id)} />)
              : <Text style={panel.help}>媒体未提供可切换的音轨</Text>}
          </View>
          <Text style={panel.section}>内嵌字幕</Text>
          <View style={panel.row}>
            <Chip text="关闭" active={!media?.subtitles.some(entry => entry.selected) && !(name && enabled)}
              onPress={() => { enable(false); track('subtitle', -1); }} />
            {media?.subtitles.map(entry => <Chip key={entry.id}
              text={entry.name} active={entry.selected} onPress={() => { enable(false); track('subtitle', entry.id); }} />)}
          </View>
        </>}
        <Text style={panel.section}>{subtitle ? (secondary ? '外挂副字幕' : '外挂字幕') : '弹幕文件'}</Text>
        <Text style={panel.help}>{name || (subtitle ? '支持 UTF-8 编码的 SRT、VTT、ASS 或 TTML' : '支持 XML 或 JSON 弹幕')}</Text>
        <View style={panel.row}>
          <Chip text="本地文件" onPress={pick} disabled={busy} />
          {name && <>
            <Chip text={enabled ? '显示中' : '已隐藏'} active={enabled} onPress={() => enable(!enabled)} />
            <Chip text="移除" onPress={remove} />
          </>}
        </View>
        {name && <View style={panel.row}>
          <Chip text="提前 0.5 秒" onPress={() => delay(offset - .5)} />
          <Text style={panel.value}>{offset > 0 ? '+' : ''}{offset.toFixed(1)} 秒</Text>
          <Chip text="延后 0.5 秒" onPress={() => delay(offset + .5)} />
          <Chip text="重置" onPress={() => delay(0)} />
        </View>}
        {subtitle ? <View style={panel.row}>
          <Text style={panel.help}>字号</Text>
          {[16, 20, 24, 28, 32].map(value => <Chip key={value} text={String(value)}
            active={options.subtitleSize === value} onPress={() => update({ subtitleSize: value })} />)}
        </View> : <>
          <View style={panel.row}>
            <Text style={panel.help}>行数</Text>
            {[2, 4, 6, 8].map(value => <Chip key={value} text={String(value)}
              active={options.danmakuRows === value} onPress={() => update({ danmakuRows: value })} />)}
          </View>
          <View style={panel.row}>
            <Text style={panel.help}>不透明度</Text>
            {[.4, .6, .8, 1].map(value => <Chip key={value} text={Math.round(value * 100) + '%'}
              active={options.danmakuOpacity === value} onPress={() => update({ danmakuOpacity: value })} />)}
          </View>
        </>}
        <Text style={panel.section}>从链接载入</Text>
        <TextInput style={panel.input} value={address} onChangeText={setAddress} autoCapitalize="none"
          keyboardType="url" autoCorrect={false} placeholderTextColor="#B4B6BF" placeholder={label + '文件直链'} />
        <View style={panel.row}>
          <Chip text="载入" disabled={!address.trim() || busy}
            onPress={() => void run(async () => attach(await loadTimedText(address.trim(), kind), '在线' + label))} />
        </View>
        <Text style={panel.section}>搜索{label}</Text>
        <Text style={panel.help}>{subtitle ? '兼容接收 q 和 episode 的 JSON 搜索接口，结果需包含字幕文件链接。'
          : '使用你配置的弹弹 play 兼容服务，选择匹配的分集。'} 搜索时会向该服务发送片名。成功后本机会记住服务地址，请勿填入密钥。</Text>
        <TextInput style={panel.input} value={server} onChangeText={setServer} autoCapitalize="none"
          keyboardType="url" autoCorrect={false} placeholderTextColor="#B4B6BF" placeholder={subtitle ? '字幕搜索接口' : '弹幕服务根地址'} />
        <TextInput style={panel.input} value={term} onChangeText={setTerm} placeholderTextColor="#B4B6BF" placeholder="片名" />
        <View style={panel.row}>
          <Chip text="搜索" active disabled={busy || !server.trim() || !term.trim()} onPress={search} />
          <Chip text="清除服务" disabled={busy} onPress={() => {
            setServer(''); setItems([]);
            update(subtitle ? { subtitleServer: '' } : { danmakuServer: '' });
          }} />
        </View>
        {items.slice(0, limit).map((item, i) => <Pressable style={{ paddingVertical: 9 }} key={i} disabled={busy}
          onPress={() => void run(async () => attach(await loadTimedText(item.url, kind), item.label))}>
          <Text style={panel.help}>{item.label}</Text>
          <Text numberOfLines={1} style={panel.help}>{new URL(item.url).hostname}</Text>
        </Pressable>)}
        {items.length > limit && <Chip text="更多结果" onPress={() => setLimit(limit + 30)} />}
      </ScrollView>
      {busy && <ActivityIndicator color="#fff" />}
      {!!error && <Text numberOfLines={3} style={panel.error}>{error}</Text>}
    </KeyboardAvoidingView>
  </PlayerPanel>;
}
