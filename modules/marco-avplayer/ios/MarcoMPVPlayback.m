#import "MarcoMPVPlayback.h"
#import <CoreGraphics/CoreGraphics.h>
#import <math.h>
#import <stdlib.h>

#if __has_include("vendor/mpv/include/client.h")
#include "vendor/mpv/include/client.h"
#include "vendor/mpv/include/render.h"

// The mpv core and software renderer must never wait for one another from
// their callbacks. Dispatch sources coalesce notifications even during seeks.
static void signalQueue(void *opaque) {
  dispatch_source_merge_data((__bridge dispatch_source_t)opaque, 1);
}

static void releasePixels(void *info, const void *data, size_t size) {
  free((void *)data);
}

@interface MarcoMPVPlayback ()
@property (atomic) BOOL closed;
@property (atomic) BOOL framePending;
@property (atomic) int outputWidth;
@property (atomic) int outputHeight;
@end

@implementation MarcoMPVPlayback {
  dispatch_queue_t _commands;
  dispatch_queue_t _frames;
  dispatch_source_t _events;
  dispatch_source_t _redraw;
  dispatch_source_t _ticker;
  mpv_handle *_core;
  mpv_render_context *_renderer;
  MarcoMPVEventHandler _handler;
  BOOL _loaded;
  BOOL _buffering;
  BOOL _paused;
}

+ (BOOL)isSupported { return (mpv_client_api_version() >> 16) == 2; }

- (instancetype)initWithHandler:(MarcoMPVEventHandler)handler {
  if ((self = [super init])) {
    _handler = [handler copy];
    _commands = dispatch_queue_create("com.marco.mpv.commands", DISPATCH_QUEUE_SERIAL);
    _frames = dispatch_queue_create("com.marco.mpv.frames", DISPATCH_QUEUE_SERIAL);
    _outputWidth = 960;
    _outputHeight = 540;
    _paused = YES;
    _videoLayer = [CALayer layer];
    _videoLayer.contentsGravity = kCAGravityResizeAspect;
    _videoLayer.opaque = YES;
    _videoLayer.masksToBounds = YES;
  }
  return self;
}

- (void)emit:(NSString *)name value:(NSDictionary *)payload {
  dispatch_async(dispatch_get_main_queue(), ^{
    if (!self.closed) self->_handler(name, payload);
  });
}

- (void)fail:(NSString *)message {
  [self emit:@"error" value:@{@"message":message, @"retryable":@NO, @"engineFallback":@YES}];
}

- (void)renderFrame {
  if (self.closed || !_renderer) return;
  const uint64_t flags = mpv_render_context_update(_renderer);
  if (!(flags & MPV_RENDER_UPDATE_FRAME)) return;
  int size[2] = { self.outputWidth, self.outputHeight };
  size_t stride = (size[0] * 4 + 63) & ~(size_t)63;
  size_t bytes = stride * size[1];
  void *pixels = NULL;
  if (self.framePending || posix_memalign(&pixels, 64, bytes) != 0) {
    int skip = 1;
    mpv_render_param skipParams[] = { { MPV_RENDER_PARAM_SKIP_RENDERING, &skip }, {0} };
    mpv_render_context_render(_renderer, skipParams);
    return;
  }
  mpv_render_param params[] = {
    { MPV_RENDER_PARAM_SW_SIZE, size },
    { MPV_RENDER_PARAM_SW_FORMAT, (void *)"bgr0" },
    { MPV_RENDER_PARAM_SW_STRIDE, &stride },
    { MPV_RENDER_PARAM_SW_POINTER, pixels },
    {0}
  };
  if (mpv_render_context_render(_renderer, params) < 0) {
    free(pixels);
    return;
  }
  CGDataProviderRef provider = CGDataProviderCreateWithData(NULL, pixels, bytes, releasePixels);
  if (!provider) { free(pixels); return; }
  CGColorSpaceRef colors = CGColorSpaceCreateDeviceRGB();
  CGImageRef image = CGImageCreate(size[0], size[1], 8, 32, stride, colors,
    kCGBitmapByteOrder32Little | kCGImageAlphaNoneSkipFirst, provider, NULL, false, kCGRenderingIntentDefault);
  CGColorSpaceRelease(colors);
  CGDataProviderRelease(provider);
  if (!image) return;
  self.framePending = YES;
  dispatch_async(dispatch_get_main_queue(), ^{
    if (!self.closed) {
      [CATransaction begin];
      [CATransaction setDisableActions:YES];
      self.videoLayer.contents = (__bridge id)image;
      [CATransaction commit];
    }
    CGImageRelease(image);
    self.framePending = NO;
  });
}

- (double)number:(const char *)key {
  double value = 0;
  return mpv_get_property(_core, key, MPV_FORMAT_DOUBLE, &value) >= 0 && isfinite(value) ? value : 0;
}

- (NSString *)string:(NSString *)key {
  char *raw = mpv_get_property_string(_core, key.UTF8String);
  if (!raw) return @"";
  NSString *value = [NSString stringWithUTF8String:raw] ?: @"";
  mpv_free(raw);
  return value;
}

- (void)mediaInfo {
  int w = (int)[self number:"dwidth"];
  int h = (int)[self number:"dheight"];
  if (w > 0 && h > 0 && w <= 32768 && h <= 32768) {
    // Keep the software fallback within a mobile frame budget. Source
    // dimensions reported to the UI remain the actual input dimensions.
    double scale = fmin(1, fmin(1280.0 / MAX(w, h), 720.0 / MIN(w, h)));
    self.outputWidth = MAX(2, ((int)(w * scale)) & ~1);
    self.outputHeight = MAX(2, ((int)(h * scale)) & ~1);
  }
  int count = (int)[self number:"track-list/count"];
  NSMutableArray *audio = [NSMutableArray array];
  NSMutableArray *subtitles = [NSMutableArray array];
  for (int i = 0; i < MIN(128, count); i++) {
    NSString *base = [NSString stringWithFormat:@"track-list/%d/", i];
    NSString *type = [self string:[base stringByAppendingString:@"type"]];
    BOOL sound = [type isEqualToString:@"audio"];
    if (!sound && ![type isEqualToString:@"sub"]) continue;
    NSString *title = [self string:[base stringByAppendingString:@"title"]];
    NSString *language = [self string:[base stringByAppendingString:@"lang"]];
    NSString *codec = [self string:[base stringByAppendingString:@"codec"]];
    NSInteger identifier = [self string:[base stringByAppendingString:@"id"]].integerValue;
    BOOL selected = [[self string:[base stringByAppendingString:@"selected"]] isEqualToString:@"yes"];
    NSString *name = title.length ? title : (language.length ? language : codec);
    if (!name.length) name = [NSString stringWithFormat:@"%@ %ld", sound ? @"音轨" : @"字幕", (long)identifier];
    [(sound ? audio : subtitles) addObject:@{@"id":@(identifier), @"name":name, @"selected":@(selected)}];
  }
  NSString *gamma = [self string:@"video-params/gamma"];
  NSString *range = [gamma isEqualToString:@"pq"] ? @"PQ" : [gamma isEqualToString:@"hlg"] ? @"HLG" : @"";
  [self emit:@"media" value:@{
    @"width":@(w), @"height":@(h), @"codec":[self string:@"video-format"],
    @"dynamicRange":range, @"bitrate":@([self number:"video-bitrate"]),
    @"audio":audio, @"subtitles":subtitles
  }];
}

- (void)progress {
  if (!_core || !_loaded || self.closed) return;
  double duration = [self number:"duration"];
  [self emit:@"progress" value:@{
    @"currentTime":@(MAX(0, [self number:"time-pos"])), @"duration":@(duration),
    @"isLive":@(duration <= 0 && [self number:"seekable"] == 0),
    @"seekableStart":@0, @"seekableEnd":@(MAX(0, duration))
  }];
}

- (void)status:(NSString *)name {
  [self emit:@"status" value:@{@"status":name, @"currentTime":@([self number:"time-pos"]), @"duration":@([self number:"duration"])}];
}

- (void)updateState:(BOOL)force {
  BOOL buffering = [[self string:@"paused-for-cache"] isEqualToString:@"yes"];
  BOOL paused = [[self string:@"pause"] isEqualToString:@"yes"];
  if (!force && _paused == paused && _buffering == buffering) return;
  _paused = paused;
  _buffering = buffering;
  [self emit:@"buffer" value:@{ @"isBuffering":@(buffering), @"isPlaybackLikelyToKeepUp":@(!buffering),
    @"isPlaybackBufferEmpty":@(buffering), @"isPlaybackBufferFull":@NO }];
  [self status:buffering ? @"buffering" : paused ? @"paused" : @"playing"];
}

- (void)processEvents {
  if (!_core || self.closed) return;
  BOOL updateTracks = NO;
  while (!self.closed) {
    mpv_event *event = mpv_wait_event(_core, 0);
    if (!event || event->event_id == MPV_EVENT_NONE) break;
    switch (event->event_id) {
      case MPV_EVENT_FILE_LOADED:
        _loaded = YES;
        [self progress];
        [self status:@"ready"];
        updateTracks = YES;
        break;
      case MPV_EVENT_VIDEO_RECONFIG:
      case MPV_EVENT_AUDIO_RECONFIG:
        updateTracks = YES;
        break;
      case MPV_EVENT_PROPERTY_CHANGE:
        if (event->reply_userdata == 1) updateTracks = YES;
        else if (_loaded) [self updateState:NO];
        break;
      case MPV_EVENT_PLAYBACK_RESTART:
        if (_loaded) { [self updateState:YES]; [self progress]; }
        break;
      case MPV_EVENT_END_FILE: {
        mpv_event_end_file *end = event->data;
        if (end && end->reason == MPV_END_FILE_REASON_ERROR) {
          _loaded = NO;
          [self fail:[NSString stringWithFormat:@"MPV 播放失败 (%s)", mpv_error_string(end->error)]];
        } else if (end && end->reason == MPV_END_FILE_REASON_EOF && _loaded) {
          [self progress];
          _loaded = NO;
          [self status:@"ended"];
        }
        break;
      }
      default: break;
    }
  }
  if (_loaded && updateTracks) [self mediaInfo];
}

- (void)loadURL:(NSString *)url headers:(NSDictionary<NSString *,NSString *> *)headers {
  dispatch_async(_commands, ^{
    if (self.closed || self->_core) return;
    mpv_handle *mpv = self->_core = mpv_create();
    if (!mpv) { [self fail:@"无法创建 MPV 播放器。"]; return; }
    mpv_set_option_string(mpv, "config", "no");
    mpv_set_option_string(mpv, "load-scripts", "no");
    mpv_set_option_string(mpv, "ytdl", "no");
    mpv_set_option_string(mpv, "terminal", "no");
    mpv_set_option_string(mpv, "vo", "libmpv");
    mpv_set_option_string(mpv, "ao", "audiounit");
    mpv_set_option_string(mpv, "hwdec", "videotoolbox-copy");
    mpv_set_option_string(mpv, "pause", "yes");
    mpv_set_option_string(mpv, "idle", "yes");
    mpv_set_option_string(mpv, "sub-auto", "no");
    mpv_set_option_string(mpv, "audio-file-auto", "no");
    mpv_set_option_string(mpv, "osd-level", "0");
    mpv_set_option_string(mpv, "network-timeout", "18");
    mpv_set_option_string(mpv, "demuxer-max-bytes", "24MiB");
    mpv_set_option_string(mpv, "demuxer-max-back-bytes", "6MiB");
    mpv_set_option_string(mpv, "load-unsafe-playlists", "no");
    NSString *ca = [NSBundle.mainBundle pathForResource:@"marco-media-ca" ofType:@"crt"];
    if (!ca || mpv_set_option_string(mpv, "tls-ca-file", ca.UTF8String) < 0 ||
        mpv_set_option_string(mpv, "tls-verify", "yes") < 0) {
      [self fail:@"无法载入 MPV 的 HTTPS 证书配置。"]; return;
    }
    NSMutableArray<NSString *> *fields = [NSMutableArray array];
    NSCharacterSet *invalidName = [[NSCharacterSet characterSetWithCharactersInString:
      @"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_"] invertedSet];
    for (NSString *key in headers) {
      NSString *value = headers[key];
      if (!key.length || key.length > 128 || value.length > 8192 ||
          [key rangeOfCharacterFromSet:invalidName].location != NSNotFound ||
          [value rangeOfCharacterFromSet:NSCharacterSet.newlineCharacterSet].location != NSNotFound) continue;
      if ([key.lowercaseString isEqualToString:@"user-agent"]) {
        mpv_set_option_string(mpv, "user-agent", value.UTF8String);
      } else {
        [fields addObject:[NSString stringWithFormat:@"%@: %@", key, value]];
      }
    }
    if (fields.count > 0) {
      mpv_node *values = calloc(fields.count, sizeof(mpv_node));
      if (!values) { [self fail:@"内存不足。"]; return; }
      for (NSUInteger i = 0; i < fields.count; i++) {
        values[i].format = MPV_FORMAT_STRING;
        values[i].u.string = (char *)fields[i].UTF8String;
      }
      mpv_node_list list = { .num = (int)fields.count, .values = values };
      mpv_node container = { .format = MPV_FORMAT_NODE_ARRAY, .u.list = &list };
      mpv_set_option(mpv, "http-header-fields", MPV_FORMAT_NODE, &container);
      free(values);
    }
    if (mpv_initialize(mpv) < 0) { [self fail:@"MPV 初始化失败。"]; return; }
    mpv_render_param options[] = {
      {MPV_RENDER_PARAM_API_TYPE, (void *)MPV_RENDER_API_TYPE_SW}, {0}
    };
    if (mpv_render_context_create(&self->_renderer, mpv, options) < 0) {
      [self fail:@"无法创建 MPV 视频输出。"]; return;
    }
    __weak MarcoMPVPlayback *weak = self;
    self->_redraw = dispatch_source_create(DISPATCH_SOURCE_TYPE_DATA_ADD, 0, 0, self->_frames);
    dispatch_source_set_event_handler(self->_redraw, ^{ [weak renderFrame]; });
    dispatch_resume(self->_redraw);
    mpv_render_context_set_update_callback(self->_renderer, signalQueue, (__bridge void *)self->_redraw);
    self->_events = dispatch_source_create(DISPATCH_SOURCE_TYPE_DATA_ADD, 0, 0, self->_commands);
    dispatch_source_set_event_handler(self->_events, ^{ [weak processEvents]; });
    dispatch_resume(self->_events);
    mpv_set_wakeup_callback(mpv, signalQueue, (__bridge void *)self->_events);
    mpv_observe_property(mpv, 1, "track-list", MPV_FORMAT_NONE);
    mpv_observe_property(mpv, 2, "pause", MPV_FORMAT_NONE);
    mpv_observe_property(mpv, 3, "paused-for-cache", MPV_FORMAT_NONE);
    self->_ticker = dispatch_source_create(DISPATCH_SOURCE_TYPE_TIMER, 0, 0, self->_commands);
    dispatch_source_set_timer(self->_ticker, DISPATCH_TIME_NOW, NSEC_PER_SEC / 4, NSEC_PER_SEC / 50);
    dispatch_source_set_event_handler(self->_ticker, ^{ [weak progress]; });
    dispatch_resume(self->_ticker);
    const char *args[] = {"loadfile", url.UTF8String, "replace", NULL};
    if (mpv_command(mpv, args) < 0) [self fail:@"MPV 无法打开媒体。"];
  });
}

- (void)setPaused:(BOOL)paused {
  dispatch_async(_commands, ^{
    if (!self.closed && self->_core) mpv_set_property_string(self->_core, "pause", paused ? "yes" : "no");
  });
}

- (void)seekSeconds:(double)time {
  dispatch_async(_commands, ^{
    if (self.closed || !self->_core || !isfinite(time)) return;
    if (!self->_loaded) return;
    const char *args[] = {"seek", [@(MAX(0, time)) stringValue].UTF8String, "absolute+exact", NULL};
    mpv_command(self->_core, args);
  });
}

- (void)changeRate:(double)rate {
  dispatch_async(_commands, ^{
    double speed = fmin(4, fmax(.5, rate));
    if (!self.closed && self->_core) mpv_set_property(self->_core, "speed", MPV_FORMAT_DOUBLE, &speed);
  });
}

- (void)changeVolume:(double)volume {
  dispatch_async(_commands, ^{
    double level = fmin(100, fmax(0, volume * 100));
    if (!self.closed && self->_core) mpv_set_property(self->_core, "volume", MPV_FORMAT_DOUBLE, &level);
  });
}

- (void)selectType:(NSString *)type track:(NSInteger)identifier {
  dispatch_async(_commands, ^{
    if (self.closed || !self->_core) return;
    const char *key = [type isEqualToString:@"subtitle"] ? "sid" : "aid";
    mpv_set_property_string(self->_core, key, identifier < 0 ? "no" : @(identifier).stringValue.UTF8String);
    [self mediaInfo];
  });
}

- (void)invalidate {
  if (self.closed) return;
  self.closed = YES;
  [self.videoLayer removeFromSuperlayer];
  self.videoLayer.contents = nil;
  dispatch_async(_commands, ^{
    if (self->_ticker) dispatch_source_cancel(self->_ticker);
    if (self->_events) {
      mpv_set_wakeup_callback(self->_core, NULL, NULL);
      dispatch_source_cancel(self->_events);
    }
    dispatch_sync(self->_frames, ^{
      if (self->_renderer) {
        mpv_render_context_set_update_callback(self->_renderer, NULL, NULL);
        if (self->_redraw) dispatch_source_cancel(self->_redraw);
        mpv_render_context_free(self->_renderer);
        self->_renderer = NULL;
      }
    });
    if (self->_core) {
      mpv_terminate_destroy(self->_core);
      self->_core = NULL;
    }
  });
}
@end

#else
// Local projects without the optional media bundle still build AVPlayer.
@implementation MarcoMPVPlayback
+ (BOOL)isSupported { return NO; }
- (instancetype)initWithHandler:(MarcoMPVEventHandler)handler { return [super init]; }
- (void)loadURL:(NSString *)url headers:(NSDictionary<NSString *,NSString *> *)headers {}
- (void)setPaused:(BOOL)paused {}
- (void)seekSeconds:(double)time {}
- (void)changeRate:(double)rate {}
- (void)changeVolume:(double)volume {}
- (void)selectType:(NSString *)type track:(NSInteger)identifier {}
- (void)invalidate {}
@end
#endif
