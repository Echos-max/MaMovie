import React from 'react';
import { ScrollView, Text, View } from 'react-native';
import type { PlayerMediaInfo } from 'marco-avplayer';
import type { PlaybackVariant } from '@/types/source-adapter';
import { playbackEngineNames, playbackRates, type PlaybackEngine, type PlayerOptions, type SkipTimes } from '@/services/player-options';
import { Chip, panel, PlayerPanel } from './panel';

export type ResizeMode = 'fit' | 'fill' | 'stretch';
export function mediaDescription(media?: PlayerMediaInfo) {
  const codec = media?.codec;
  const target = media?.enhancementWidth && media.enhancementHeight ? ` ${media.enhancementWidth}×${media.enhancementHeight}` : '';
  return [
    media?.width && media?.height ? `${media.width}×${media.height}` : '',
    codec === 'avc1' ? 'H.264' : codec === 'hvc1' || codec === 'hev1' ? 'HEVC' : codec,
    media?.dynamicRange, media?.bitrate && media.bitrate > 0 ? (media.bitrate / 1e6).toFixed(1) + ' Mbps' : '',
    media?.enhancementActive ? '超分运行中' + target : '',
    media?.sourceDolbyVisionProfile ? `片源 Dolby Vision P${media.sourceDolbyVisionProfile}` : '',
    media?.dolbyVisionFoldActive ? 'FEL 曲线处理中' : '',
  ].filter(Boolean).join('  ·  ');
}

export function OptionsPanel({ close, media, options, update, engine, mpv, aether, changeEngine, updateEnhancement, resize, fit, speed,
  variants, videoUrl, selectVariant,
  changeRate, skip, setSkip, current, duration, canSkip, detectAudio, detectingAudio, sleep, setSleep, openTracks }: {
  close: () => void; media?: PlayerMediaInfo; options: PlayerOptions; update: (patch: Partial<PlayerOptions>) => void;
  variants?: PlaybackVariant[]; videoUrl: string; selectVariant: (value: PlaybackVariant) => void;
  engine: PlaybackEngine; mpv: boolean; aether: boolean; changeEngine: (value: PlayerOptions['defaultEngine']) => void;
  updateEnhancement: (key: 'upscale' | 'fullDolbyVision') => void;
  resize: ResizeMode; fit: (value: ResizeMode) => void; speed: number; changeRate: (rate: number) => void;
  skip: SkipTimes; setSkip: (value: SkipTimes) => void; current: number; duration: number; canSkip: boolean;
  detectAudio?: () => void; detectingAudio: boolean;
  sleep: number; setSleep: (minutes: number) => void; openTracks: (kind: 'subtitle' | 'danmaku') => void;
}) {
  return <PlayerPanel title="播放设置" close={close}>
    <ScrollView contentContainerStyle={panel.scroll}>
      <Text style={panel.help}>{playbackEngineNames[engine]}  {mediaDescription(media)}</Text>
      <View style={panel.row}>
        <Chip text="音轨与字幕" onPress={() => openTracks('subtitle')} />
        <Chip text="弹幕" onPress={() => openTracks('danmaku')} />
        <Chip text={options.autoNext ? '自动连播开' : '自动连播关'} active={options.autoNext}
          onPress={() => update({ autoNext: !options.autoNext })} />
        <Chip text="失败自动换源" active={options.autoFallback} onPress={() => update({ autoFallback: !options.autoFallback })} />
      </View>
      {variants && variants.length > 1 && <>
        <Text style={panel.section}>清晰度与备用地址</Text>
        <View style={panel.row}>
          {variants.map((variant, i) => <Chip key={i} text={variant.label} active={variant.url === videoUrl}
            onPress={() => selectVariant(variant)} />)}
        </View>
      </>}
      <Text style={panel.section}>播放内核</Text>
      <View style={panel.row}>
        {(['auto', 'avplayer', 'mpv', ...(aether ? ['aether'] as const : [])] as const).map(value => <Chip key={value}
          disabled={value === 'mpv' && !mpv} active={options.defaultEngine === value}
          text={value === 'auto' ? '自动' : playbackEngineNames[value]}
          onPress={() => changeEngine(value)} />)}
      </View>
      {engine === 'aether' && <View style={panel.row}>
        <Chip text="Anime4K 超分" active={options.upscale} onPress={() => updateEnhancement('upscale')} />
        <Chip text="完整杜比视界 FEL" active={options.fullDolbyVision} onPress={() => updateEnhancement('fullDolbyVision')} />
      </View>}
      <Text style={panel.help}>{!mpv ? '此版本未包含 MPV，请安装新版开发包。'
        : '自动模式会按格式选择内核，打开失败时尝试切换。MPV 软件画面最高约 720p，画中画与视频投屏请使用 AVPlayer。'}</Text>
      <View style={panel.row}>
        {(['fit', 'fill', 'stretch'] as const).map(value => <Chip key={value} active={resize === value}
          text={value === 'fit' ? '适应' : value === 'fill' ? '裁剪填充' : '拉伸'} onPress={() => fit(value)} />)}
      </View>
      <Text style={panel.section}>播放速度</Text>
      <View style={panel.row}>
        {playbackRates.map(value => <Chip key={value} text={value + '×'}
          active={speed === value} onPress={() => changeRate(value)} />)}
      </View>
      {canSkip && <>
        <Text style={panel.section}>跳过片头片尾</Text>
        <Text style={panel.help}>对当前片源的这部作品生效。设置片尾时长后会提前结束本集。片头和片尾合计过长的短视频会忽略跳过设置。</Text>
        {(['intro', 'outro'] as const).map(key => <View key={key} style={panel.row}>
          <Text style={panel.help}>{key === 'intro' ? '片头' : '片尾'}</Text>
          <Chip text="−5" onPress={() => setSkip({ ...skip, [key]: skip[key] - 5 })} />
          <Text style={panel.value}>{skip[key]} 秒</Text>
          <Chip text="+5" onPress={() => setSkip({ ...skip, [key]: skip[key] + 5 })} />
          <Chip text="以此处为准" disabled={duration <= 0 || (key === 'intro' ? current : duration - current) > 1800}
            onPress={() => setSkip({ ...skip, [key]: key === 'intro' ? current : duration - current })} />
        </View>)}
        <Chip text="清除片头片尾" onPress={() => setSkip({ intro: 0, outro: 0 })} />
        {detectAudio && <Chip text={detectingAudio ? '正在比较相邻集音频…' : '从音频识别片头片尾'}
          disabled={detectingAudio} onPress={detectAudio} />}
      </>}
      <Text style={panel.section}>定时暂停{sleep > 0 ? ' · ' + new Date(sleep).toLocaleTimeString() : ''}</Text>
      <View style={panel.row}>
        {[0, 15, 30, 60, 90].map(minutes => <Chip key={minutes} text={minutes ? minutes + ' 分钟' : '关闭'}
          active={!sleep && !minutes} onPress={() => setSleep(minutes)} />)}
      </View>
      <Text style={panel.section}>双击手势</Text>
      <View style={panel.row}>
        <Chip text="左右快退快进" active={options.doubleTap === 'seek'} onPress={() => update({ doubleTap: 'seek' })} />
        <Chip text="播放或暂停" active={options.doubleTap === 'toggle'} onPress={() => update({ doubleTap: 'toggle' })} />
      </View>
      <Text style={panel.help}>左右滑动可定位。左侧上下滑动调整画面亮度，右侧调整播放音量。播放时长按加速，左右滑动调速，上滑锁定。</Text>
    </ScrollView>
  </PlayerPanel>;
}
