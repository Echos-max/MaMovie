import AVFoundation
import ExpoModulesCore
import UIKit

public class MarcoAVPlayerView: ExpoView {
  public let onStatusChange = EventDispatcher()
  public let onPlaybackError = EventDispatcher()
  public let onProgress = EventDispatcher()
  public let onBufferingChange = EventDispatcher()

  private let player: AVPlayer = {
    let player = AVPlayer()
    player.automaticallyWaitsToMinimizeStalling = true
    return player
  }()
  private var currentSource: String?
  private var requestHeaders: [String: String] = [:]
  private var currentRequestHeaders: [String: String] = [:]

  private var itemStatusObservation: NSKeyValueObservation?
  private var timeControlObservation: NSKeyValueObservation?
  private var bufferEmptyObservation: NSKeyValueObservation?
  private var likelyToKeepUpObservation: NSKeyValueObservation?
  private var bufferFullObservation: NSKeyValueObservation?
  private var preferredPlaybackRate: Float = 1.0
  private var endObserver: NSObjectProtocol?
  private var timeObserverToken: Any?

  override public class var layerClass: AnyClass {
    AVPlayerLayer.self
  }

  private var playerLayer: AVPlayerLayer {
    return layer as! AVPlayerLayer
  }

  public override func layoutSubviews() {
    super.layoutSubviews()
    playerLayer.player = player
    playerLayer.videoGravity = .resizeAspect
  }

  deinit {
    removeCurrentItemObservers()

    if let token = timeObserverToken {
      player.removeTimeObserver(token)
    }

    player.pause()
    player.replaceCurrentItem(with: nil)
  }

  private func removeCurrentItemObservers() {
    itemStatusObservation?.invalidate()
    itemStatusObservation = nil

    timeControlObservation?.invalidate()
    timeControlObservation = nil

    bufferEmptyObservation?.invalidate()
    bufferEmptyObservation = nil

    likelyToKeepUpObservation?.invalidate()
    likelyToKeepUpObservation = nil

    bufferFullObservation?.invalidate()
    bufferFullObservation = nil

    if let observer = endObserver {
      NotificationCenter.default.removeObserver(observer)
      endObserver = nil
    }
  }

  func setHeaders(_ headers: [String: String]?) {
    requestHeaders = headers ?? [:]

    if let source = currentSource {
      setSource(source)
    }
  }

  func setSource(_ source: String?) {
    guard let source = source, !source.isEmpty else {
      player.pause()
      removeCurrentItemObservers()
      player.replaceCurrentItem(with: nil)
      currentSource = nil
      currentRequestHeaders = [:]

      emitStatus("stopped")
      emitProgress()
      return
    }

    guard
      let url = URL(string: source),
      let scheme = url.scheme?.lowercased(),
      scheme == "https" || scheme == "http"
    else {
      onPlaybackError([
        "message": "Invalid video URL. Only HTTP and HTTPS are supported."
      ])
      return
    }

    if currentSource == source && currentRequestHeaders == requestHeaders && player.currentItem != nil {
      return
    }

    player.pause()
    removeCurrentItemObservers()

    let assetOptions: [String: Any] = [
      "AVURLAssetHTTPHeaderFieldsKey": requestHeaders
    ]
    let asset = AVURLAsset(url: url, options: assetOptions)
    let item = AVPlayerItem(asset: asset)

    currentSource = source
    currentRequestHeaders = requestHeaders
    player.replaceCurrentItem(with: item)

    itemStatusObservation = item.observe(
      \.status,
      options: [.initial, .new]
    ) { [weak self] observedItem, _ in
      DispatchQueue.main.async {
        guard
          let self = self,
          self.player.currentItem === observedItem
        else {
          return
        }

        switch observedItem.status {
        case .readyToPlay:
          self.emitStatus("ready")
          self.emitProgress()

        case .failed:
          self.onPlaybackError([
            "message": observedItem.error?.localizedDescription
              ?? "Unknown playback error"
          ])

        case .unknown:
          self.emitStatus("loading")

        @unknown default:
          self.emitStatus("unknown")
        }
      }
    }

    bufferEmptyObservation = item.observe(
      \.isPlaybackBufferEmpty,
      options: [.initial, .new]
    ) { [weak self] observedItem, _ in
      DispatchQueue.main.async {
        guard
          let self = self,
          self.player.currentItem === observedItem
        else {
          return
        }
        self.emitBufferingState(for: observedItem)
      }
    }

    likelyToKeepUpObservation = item.observe(
      \.isPlaybackLikelyToKeepUp,
      options: [.initial, .new]
    ) { [weak self] observedItem, _ in
      DispatchQueue.main.async {
        guard
          let self = self,
          self.player.currentItem === observedItem
        else {
          return
        }
        self.emitBufferingState(for: observedItem)
      }
    }

    bufferFullObservation = item.observe(
      \.isPlaybackBufferFull,
      options: [.initial, .new]
    ) { [weak self] observedItem, _ in
      DispatchQueue.main.async {
        guard
          let self = self,
          self.player.currentItem === observedItem
        else {
          return
        }
        self.emitBufferingState(for: observedItem)
      }
    }

    timeControlObservation = player.observe(
      \.timeControlStatus,
      options: [.initial, .new]
    ) { [weak self] observedPlayer, _ in
      DispatchQueue.main.async {
        guard
          let self = self,
          observedPlayer.currentItem != nil
        else {
          return
        }

        switch observedPlayer.timeControlStatus {
        case .playing:
          self.emitStatus("playing")

        case .paused:
          self.emitStatus("paused")

        case .waitingToPlayAtSpecifiedRate:
          self.emitStatus("buffering")

        @unknown default:
          self.emitStatus("unknown")
        }

        if let currentItem = observedPlayer.currentItem {
          self.emitBufferingState(for: currentItem)
        }
      }
    }

    endObserver = NotificationCenter.default.addObserver(
      forName: .AVPlayerItemDidPlayToEndTime,
      object: item,
      queue: .main
    ) { [weak self] notification in
      guard
        let self = self,
        let endedItem = notification.object as? AVPlayerItem,
        self.player.currentItem === endedItem
      else {
        return
      }

      self.emitStatus("ended")
      self.emitProgress()
    }

    installPeriodicTimeObserver()
    emitStatus("loading")
  }

  private func installPeriodicTimeObserver() {
    guard timeObserverToken == nil else {
      return
    }

    let interval = CMTime(
      seconds: 0.5,
      preferredTimescale: 600
    )

    timeObserverToken = player.addPeriodicTimeObserver(
      forInterval: interval,
      queue: .main
    ) { [weak self] _ in
      self?.emitProgress()
    }
  }

  private func seekableBounds() -> (start: Double, end: Double)? {
    guard
      let item = player.currentItem,
      let value = item.seekableTimeRanges.last
    else {
      return nil
    }

    let range = value.timeRangeValue
    let start = range.start.seconds
    let end = CMTimeRangeGetEnd(range).seconds

    guard
      start.isFinite,
      end.isFinite,
      end >= start
    else {
      return nil
    }

    return (start, end)
  }

  private func emitBufferingState(for item: AVPlayerItem) {
    onBufferingChange([
      "isBuffering": player.timeControlStatus == .waitingToPlayAtSpecifiedRate,
      "isPlaybackLikelyToKeepUp": item.isPlaybackLikelyToKeepUp,
      "isPlaybackBufferEmpty": item.isPlaybackBufferEmpty,
      "isPlaybackBufferFull": item.isPlaybackBufferFull
    ])
  }

  func setPlaybackRate(_ rate: Double) {
    guard rate.isFinite, rate >= 0.5, rate <= 2.0 else {
      onPlaybackError([
        "message": "Playback rate must be between 0.5x and 2.0x."
      ])
      return
    }

    preferredPlaybackRate = Float(rate)
    player.defaultRate = preferredPlaybackRate

    if player.timeControlStatus != .paused {
      player.rate = preferredPlaybackRate
    }
  }

  private func activateAudioSession() -> Bool {
    let audioSession = AVAudioSession.sharedInstance()

    do {
      try audioSession.setCategory(
        .playback,
        mode: .moviePlayback,
        options: []
      )
      try audioSession.setActive(true)

      player.isMuted = false
      player.volume = 1.0

      return true
    } catch {
      onPlaybackError([
        "message": "Unable to activate audio playback: \(error.localizedDescription)"
      ])
      return false
    }
  }

  func play() {
    guard player.currentItem != nil else {
      onPlaybackError([
        "message": "No video source has been loaded."
      ])
      return
    }

    guard activateAudioSession() else {
      return
    }

    player.defaultRate = preferredPlaybackRate
    player.play()
  }

  func pause() {
    player.pause()
  }

  func stop() {
    player.pause()

    guard let item = player.currentItem else {
      emitStatus("stopped")
      emitProgress()
      return
    }

    let target: Double

    if item.duration.isIndefinite {
      target = seekableBounds()?.start ?? player.currentTime().seconds
    } else {
      target = 0
    }

    guard target.isFinite else {
      emitStatus("stopped")
      emitProgress()
      return
    }

    player.seek(
      to: CMTime(seconds: target, preferredTimescale: 600),
      toleranceBefore: .zero,
      toleranceAfter: .zero
    ) { [weak self] _ in
      DispatchQueue.main.async {
        self?.emitStatus("stopped")
        self?.emitProgress()
      }
    }
  }

  func seekTo(_ seconds: Double) {
    guard seconds.isFinite, seconds >= 0 else {
      onPlaybackError([
        "message": "Invalid seek position."
      ])
      return
    }

    guard let item = player.currentItem else {
      onPlaybackError([
        "message": "No video source has been loaded."
      ])
      return
    }

    let target: Double

    if item.duration.seconds.isFinite && item.duration.seconds > 0 {
      target = min(seconds, item.duration.seconds)
    } else if let bounds = seekableBounds() {
      target = min(max(seconds, bounds.start), bounds.end)
    } else {
      onPlaybackError([
        "message": "The media timeline is not ready for seeking."
      ])
      return
    }

    let time = CMTime(
      seconds: target,
      preferredTimescale: 600
    )

    player.seek(
      to: time,
      toleranceBefore: .zero,
      toleranceAfter: .zero
    ) { [weak self] _ in
      DispatchQueue.main.async {
        self?.emitProgress()
      }
    }
  }

  private func emitStatus(_ status: String) {
    let currentTime = player.currentTime().seconds
    let duration = player.currentItem?.duration.seconds ?? 0

    onStatusChange([
      "status": status,
      "currentTime": currentTime.isFinite ? currentTime : 0,
      "duration": duration.isFinite ? duration : 0
    ])
  }

  private func emitProgress() {
    let item = player.currentItem
    let currentTime = player.currentTime().seconds
    let duration = item?.duration.seconds ?? 0
    let bounds = seekableBounds()

    onProgress([
      "currentTime": currentTime.isFinite ? currentTime : 0,
      "duration": duration.isFinite ? duration : 0,
      "isLive": item?.duration.isIndefinite ?? false,
      "seekableStart": bounds?.start ?? 0,
      "seekableEnd": bounds?.end ?? 0
    ])
  }
}

public class MarcoAVPlayerModule: Module {
  public func definition() -> ModuleDefinition {
    Name("MarcoAVPlayer")

    View(MarcoAVPlayerView.self) {
      Events("onStatusChange", "onPlaybackError", "onProgress", "onBufferingChange")

      Prop("source") { (view: MarcoAVPlayerView, source: String?) in
        view.setSource(source)
      }

      Prop("headers") { (view: MarcoAVPlayerView, headers: [String: String]?) in
        view.setHeaders(headers)
      }

      AsyncFunction("play") { (view: MarcoAVPlayerView) in
        view.play()
      }

      AsyncFunction("setPlaybackRate") { (view: MarcoAVPlayerView, rate: Double) in
        view.setPlaybackRate(rate)
      }

      AsyncFunction("pause") { (view: MarcoAVPlayerView) in
        view.pause()
      }

      AsyncFunction("stop") { (view: MarcoAVPlayerView) in
        view.stop()
      }

      AsyncFunction("seekTo") { (view: MarcoAVPlayerView, seconds: Double) in
        view.seekTo(seconds)
      }
    }
  }
}