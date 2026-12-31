import AVFoundation
import AVKit
import ExpoModulesCore
import UIKit

public class MarcoAVPlayerView: ExpoView, AVPictureInPictureControllerDelegate {
  public let onStatusChange = EventDispatcher()
  public let onPlaybackError = EventDispatcher()
  public let onProgress = EventDispatcher()
  public let onBufferingChange = EventDispatcher()
  public let onMediaInfo = EventDispatcher()
  public let onPictureState = EventDispatcher()

  var requestedSource: String?
  var preferredEngine = "avplayer"
  var requestedHeaders: [String: String] = [:]
  var resizeMode = "fit"
  var upscale = false
  var fullDolbyVision = false
  var volume: Double = 1
  private var mpv: MarcoMPVPlayback?
  private var aether: MarcoAetherDriving?
  private var activeEnhancement = ""
  private var appliedEngine = ""
  private var appliedVolume: Double = -1
  private var picture: AVPictureInPictureController?
  private var pictureObservation: NSKeyValueObservation?
  private var sizeObservation: NSKeyValueObservation?
  private var audioGroup: AVMediaSelectionGroup?
  private var subtitleGroup: AVMediaSelectionGroup?
  private var formatInfo: [String: Any] = [:]
  private var infoTask: Task<Void, Never>?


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
  private var failureObserver: NSObjectProtocol?
  private var endObserver: NSObjectProtocol?
  private var timeObserverToken: Any?
  private var pictureBoundary: Any?
  private var frameGenerator: AVAssetImageGenerator?
  private var frameCache: [Int: String] = [:]
  private var audioScan: Task<[String: Int]?, Error>?
  private struct Continuation {
    let token: String
    let address: String
    let headers: [String: String]
    let start: Double
  }
  private var backgroundQueue: [Continuation] = []
  private var backgroundToken: String?
  private var backgroundCompleted: [[String: Any]] = []
  private var backgroundStart: Double?
  private var backgroundOutro: Double = 0

  override public class var layerClass: AnyClass {
    AVPlayerLayer.self
  }

  private var playerLayer: AVPlayerLayer {
    return layer as! AVPlayerLayer
  }

  public override func layoutSubviews() {
    super.layoutSubviews()
    configureLayers()
  }

  deinit {
    mpv?.invalidate()
    if let aether { Task { @MainActor in aether.stop() } }
    removeCurrentItemObservers()

    if let token = timeObserverToken {
      player.removeTimeObserver(token)
    }

    player.pause()
    player.replaceCurrentItem(with: nil)
  }

  private func removeCurrentItemObservers(keepPicture: Bool = false) {
    if let pictureBoundary { player.removeTimeObserver(pictureBoundary); self.pictureBoundary = nil }
    audioScan?.cancel()
    audioScan = nil
    frameGenerator?.cancelAllCGImageGeneration()
    frameGenerator = nil
    frameCache.removeAll()
    if !keepPicture {
      pictureObservation?.invalidate()
      pictureObservation = nil
      picture?.delegate = nil
      picture?.stopPictureInPicture()
      picture = nil
    }
    sizeObservation?.invalidate()
    sizeObservation = nil
    infoTask?.cancel()
    infoTask = nil
    audioGroup = nil
    subtitleGroup = nil
    formatInfo.removeAll()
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

    if let observer = failureObserver {
      NotificationCenter.default.removeObserver(observer)
      failureObserver = nil
    }

    if let observer = endObserver {
      NotificationCenter.default.removeObserver(observer)
      endObserver = nil
    }
  }

  @MainActor
  func detectRepeatedAudio(_ nextAddress: String, headers: [String: String]) async throws -> [String: Int]? {
    guard let currentSource, let current = URL(string: currentSource),
          let next = URL(string: nextAddress), next != current else { return nil }
    for url in [current, next] {
      let scheme = url.scheme?.lowercased()
      guard scheme == "https" || scheme == "http" else { return nil }
      guard url.host != nil, url.user == nil, url.password == nil else { return nil }
    }
    let previousHeaders = currentRequestHeaders
    let reader = MarcoAetherLoader.audioReader()
    audioScan?.cancel()
    let task = Task.detached(priority: .utility) {
      try await MarcoRepeatedAudio.detect(first: current, firstHeaders: previousHeaders, second: next,
                                          secondHeaders: headers, readStream: { reader?.edges($0, headers: $1) })
    }
    audioScan = task
    return try await task.value
  }

  @MainActor
  func previewFrame(_ seconds: Double) async -> String? {
    guard seconds.isFinite, seconds >= 0 else { return nil }
    if let aether { return await aether.previewFrame(seconds) }
    guard appliedEngine == "avplayer", let item = player.currentItem,
          item.duration.seconds.isFinite, item.duration.seconds > 0 else { return nil }
    let target = min(seconds, max(0, item.duration.seconds - 0.25))
    let key = Int(target / 2)
    if let hit = frameCache[key] { return hit }
    let generator = AVAssetImageGenerator(asset: item.asset)
    generator.appliesPreferredTrackTransform = true
    generator.maximumSize = CGSize(width: 288, height: 162)
    generator.requestedTimeToleranceBefore = CMTime(seconds: 0.8, preferredTimescale: 600)
    generator.requestedTimeToleranceAfter = generator.requestedTimeToleranceBefore
    frameGenerator?.cancelAllCGImageGeneration()
    frameGenerator = generator
    defer { if frameGenerator === generator { frameGenerator = nil } }
    do {
      let frame = try await generator.image(at: CMTime(seconds: target, preferredTimescale: 600))
      guard player.currentItem === item, frameGenerator === generator,
            let bytes = UIImage(cgImage: frame.image).jpegData(compressionQuality: 0.63) else { return nil }
      let data = "data:image/jpeg;base64," + bytes.base64EncodedString()
      if frameCache.count >= 14 { frameCache.removeAll(keepingCapacity: true) }
      frameCache[key] = data
      return data
    } catch { return nil }
  }

  private func reportFailure(_ error: NSError?) {
    if backgroundToken != nil {
      backgroundQueue.removeAll()
      return
    }
    let cause = (error?.userInfo[NSUnderlyingErrorKey] as? NSError) ?? error
    let transient = cause?.domain == NSURLErrorDomain && [
      NSURLErrorTimedOut, NSURLErrorNetworkConnectionLost, NSURLErrorNotConnectedToInternet,
      NSURLErrorCannotConnectToHost, NSURLErrorCannotFindHost
    ].contains(cause?.code ?? 0)
    onPlaybackError([
      "message": error?.localizedDescription ?? "播放中断，请重试。",
      "retryable": transient,
      "engineFallback": true
    ])
  }

  private func configureLayers() {
    playerLayer.player = mpv == nil && aether == nil ? player : nil
    playerLayer.videoGravity = resizeMode == "fill" ? .resizeAspectFill : resizeMode == "stretch" ? .resize : .resizeAspect
    if let layer = mpv?.videoLayer {
      CATransaction.begin()
      CATransaction.setDisableActions(true)
      layer.frame = bounds
      layer.contentsGravity = resizeMode == "fill" ? .resizeAspectFill : resizeMode == "stretch" ? .resize : .resizeAspect
      CATransaction.commit()
    }
    aether?.surface.frame = bounds
    aether?.setLayout(resizeMode)
  }

  func applyProps() {
    // The original React view stays mounted while the system PiP window plays
    // the next item on its existing AVPlayer. Old props must not reload it.
    if backgroundToken != nil { configureLayers(); return }
    let nextEngine = preferredEngine == "aether" && MarcoAetherLoader.framework != nil ? "aether" :
      preferredEngine == "mpv" && MarcoMPVPlayback.isSupported() ? "mpv" : "avplayer"
    let enhancement = nextEngine == "aether" ? "\(upscale)/\(fullDolbyVision)" : ""
    requestHeaders = requestedHeaders.filter { key, value in
      !key.isEmpty && key.count <= 128 && value.count <= 8192 &&
        key.rangeOfCharacter(from: .newlines) == nil && value.rangeOfCharacter(from: .newlines) == nil
    }
    if currentSource != requestedSource || currentRequestHeaders != requestHeaders ||
       appliedEngine != nextEngine || activeEnhancement != enhancement {
      mpv?.invalidate()
      mpv = nil
      aether?.event = nil
      aether?.stop()
      aether?.surface.removeFromSuperview()
      aether = nil
      player.pause()
      removeCurrentItemObservers()
      player.replaceCurrentItem(with: nil)
      currentSource = nil
      appliedVolume = -1
      appliedEngine = nextEngine
      activeEnhancement = enhancement
      backgroundQueue.removeAll()
      backgroundCompleted.removeAll()
      backgroundOutro = 0
      setSource(requestedSource)
    }
    configureLayers()
    if appliedVolume != volume {
      appliedVolume = volume
      player.volume = Float(volume)
      mpv?.volume(volume)
      aether?.setVolume(Float(volume))
    }
  }

  private func setupAether(_ url: URL) {
    guard let runtime = MarcoAetherLoader.make() else {
      currentSource = requestedSource
      onPlaybackError(["message": "AetherEngine 加载失败。", "engineFallback": true])
      return
    }
    currentSource = requestedSource
    currentRequestHeaders = requestHeaders
    aether = runtime
    runtime.event = { [weak self, weak runtime] name, payload in
      guard let self, let runtime, self.aether === runtime else { return }
      switch name {
      case "status": self.onStatusChange(payload)
      case "progress": self.onProgress(payload)
      case "media": self.onMediaInfo(payload)
      case "error": self.onPlaybackError(payload)
      default: break
      }
    }
    runtime.surface.isUserInteractionEnabled = false
    addSubview(runtime.surface)
    configureLayers()
    onPictureState(["active": false, "available": false])
    runtime.load(url, headers: requestHeaders, upscale: upscale, fullDolbyVision: fullDolbyVision)
    runtime.setVolume(Float(volume))
  }

  private func setupMPV(_ source: String) {
    let playback = MarcoMPVPlayback(handler: { [weak self] name, payload in
      guard let self, self.mpv != nil else { return }
      switch name {
      case "media": self.onMediaInfo(payload)
      case "progress": self.onProgress(payload)
      case "buffer": self.onBufferingChange(payload)
      case "error": self.onPlaybackError(payload)
      case "status": self.onStatusChange(payload)
      default: break
      }
    })
    mpv = playback
    currentSource = source
    currentRequestHeaders = requestHeaders
    layer.addSublayer(playback.videoLayer)
    onPictureState(["active": false, "available": false])
    emitStatus("loading")
    playback.load(url: source, headers: requestHeaders)
  }

  private func setSource(_ source: String?, inPictureContinuity: Bool = false) {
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

    if appliedEngine == "mpv" {
      setupMPV(source)
      return
    }
    if appliedEngine == "aether" {
      setupAether(url)
      return
    }

    player.pause()
    removeCurrentItemObservers(keepPicture: inPictureContinuity)

    let assetOptions: [String: Any] = [
      "AVURLAssetHTTPHeaderFieldsKey": requestHeaders
    ]
    let asset = AVURLAsset(url: url, options: assetOptions)
    let item = AVPlayerItem(asset: asset)

    currentSource = source
    currentRequestHeaders = requestHeaders
    player.replaceCurrentItem(with: item)
    sizeObservation = item.observe(\.presentationSize, options: [.new]) { [weak self] observed, _ in
      DispatchQueue.main.async { self?.emitMediaInfo(observed) }
    }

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
          self.configurePicture()
          self.schedulePictureBoundary(for: observedItem)
          self.loadMediaInfo(observedItem)
          if let start = self.backgroundStart {
            self.backgroundStart = nil
            if start <= 0 {
              self.player.playImmediately(atRate: self.preferredPlaybackRate)
            } else {
              let time = CMTime(seconds: start, preferredTimescale: 600)
              self.player.seek(to: time, toleranceBefore: .zero, toleranceAfter: .zero) { [weak self] _ in
                DispatchQueue.main.async {
                  if let self, self.player.currentItem === observedItem, self.backgroundToken != nil {
                    self.player.playImmediately(atRate: self.preferredPlaybackRate)
                  }
                }
              }
            }
            return
          }
          self.emitStatus("ready")
          self.emitProgress()

        case .failed:
          self.reportFailure(observedItem.error as NSError?)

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

    failureObserver = NotificationCenter.default.addObserver(
      forName: .AVPlayerItemFailedToPlayToEndTime,
      object: item,
      queue: .main
    ) { [weak self] notification in
      guard let self, let failed = notification.object as? AVPlayerItem,
            self.player.currentItem === failed else { return }
      let error = notification.userInfo?[AVPlayerItemFailedToPlayToEndTimeErrorKey] as? NSError
      self.emitProgress()
      self.reportFailure(error ?? (failed.error as NSError?))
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

      if self.advancePicture(from: endedItem) { return }
      if self.backgroundToken != nil { self.recordBackgroundCompletion(endedItem) }
      self.emitStatus("ended")
      self.emitProgress()
    }

    installPeriodicTimeObserver()
    emitStatus("loading")
  }

  private func loadMediaInfo(_ item: AVPlayerItem) {
    infoTask?.cancel()
    infoTask = Task { @MainActor [weak self, weak item] in
      guard let item else { return }
      let audio = try? await item.asset.loadMediaSelectionGroup(for: .audible)
      let subtitles = try? await item.asset.loadMediaSelectionGroup(for: .legible)
      guard !Task.isCancelled, let self, self.player.currentItem === item else { return }
      self.audioGroup = audio
      self.subtitleGroup = subtitles
      self.emitMediaInfo(item)
      let tracks = try? await item.asset.loadTracks(withMediaType: .video)
      guard let track = tracks?.first, let formats = try? await track.load(.formatDescriptions),
            let description = formats.first, !Task.isCancelled, self.player.currentItem === item else { return }
      let fourcc = CMFormatDescriptionGetMediaSubType(description)
      let bytes = [24, 16, 8, 0].map { UInt8(truncatingIfNeeded: fourcc >> $0) }
      let codec = String(bytes: bytes, encoding: .ascii)?.trimmingCharacters(in: .whitespaces) ?? ""
      let transfer = CMFormatDescriptionGetExtension(description,
        extensionKey: kCMFormatDescriptionExtension_TransferFunction) as? String ?? ""
      self.formatInfo["codec"] = codec
      if codec == "dvh1" || codec == "dvhe" {
        self.formatInfo["dynamicRange"] = "Dolby Vision"
      } else if transfer.contains("2084") {
        self.formatInfo["dynamicRange"] = "PQ"
      } else if transfer.contains("HLG") {
        self.formatInfo["dynamicRange"] = "HLG"
      }
      self.emitMediaInfo(item)
    }
  }

  private func emitMediaInfo(_ item: AVPlayerItem) {
    guard item === player.currentItem else { return }
    let selection = item.currentMediaSelection
    func entries(_ group: AVMediaSelectionGroup?) -> [[String: Any]] {
      guard let group else { return [] }
      let current = selection.selectedMediaOption(in: group)
      return group.options.enumerated().map { index, option in
        ["id": index, "name": option.displayName, "selected": option == current]
      }
    }
    var values = formatInfo
    let size = item.presentationSize
    if size.width.isFinite && size.height.isFinite && size.width > 0 && size.height > 0 {
      values["width"] = Int(size.width)
      values["height"] = Int(size.height)
    }
    if let rate = item.accessLog()?.events.last?.indicatedBitrate, rate.isFinite && rate > 0 {
      values["bitrate"] = rate
    }
    values["audio"] = entries(audioGroup)
    values["subtitles"] = entries(subtitleGroup)
    onMediaInfo(values)
  }

  func selectTrack(_ type: String, _ id: Int) {
    if let mpv { mpv.select(type: type, id: id); return }
    if let aether { aether.select(type, id: id); return }
    guard let item = player.currentItem else { return }
    let subtitle = type == "subtitle"
    guard let group = subtitle ? subtitleGroup : audioGroup else { return }
    if id == -1 && subtitle && group.allowsEmptySelection {
      item.select(nil, in: group)
    } else if group.options.indices.contains(id) {
      item.select(group.options[id], in: group)
    }
    emitMediaInfo(item)
  }

  private func configurePicture() {
    guard picture == nil, AVPictureInPictureController.isPictureInPictureSupported() else { return }
    playerLayer.player = player
    picture = AVPictureInPictureController(playerLayer: playerLayer)
    picture?.delegate = self
    pictureObservation = picture?.observe(\.isPictureInPicturePossible, options: [.initial, .new]) { [weak self] _, _ in
      DispatchQueue.main.async { self?.emitPictureState() }
    }
  }

  func stagePictureEpisodes(_ json: String) {
    guard appliedEngine == "avplayer", backgroundToken == nil, json.utf8.count <= 40_000,
          let data = json.data(using: .utf8),
          let raw = try? JSONSerialization.jsonObject(with: data) else { return }
    let envelope = raw as? [String: Any]
    guard let entries = envelope?["episodes"] as? [[String: Any]] ?? raw as? [[String: Any]] else { return }
    let outro = envelope?["outro"] as? Double ?? 0
    backgroundOutro = outro.isFinite ? min(1_800, max(0, outro)) : 0
    backgroundQueue = entries.prefix(2).compactMap { entry in
      guard let token = entry["token"] as? String, !token.isEmpty, token.count <= 32,
            let address = entry["url"] as? String, let url = URL(string: address),
            ["https", "http"].contains(url.scheme?.lowercased() ?? ""), url.host != nil,
            url.user == nil, url.password == nil else { return nil }
      let headers = (entry["headers"] as? [String: String] ?? [:]).filter { key, value in
        key.range(of: "^[A-Za-z0-9_-]{1,128}$", options: .regularExpression) != nil &&
          value.utf8.count <= 8192 && value.rangeOfCharacter(from: .newlines) == nil
      }
      let start = entry["start"] as? Double ?? 0
      return Continuation(token: token, address: address, headers: headers, start: start.isFinite ? max(0, start) : 0)
    }
    if let item = player.currentItem { schedulePictureBoundary(for: item) }
  }

  private func schedulePictureBoundary(for item: AVPlayerItem) {
    if let pictureBoundary { player.removeTimeObserver(pictureBoundary); self.pictureBoundary = nil }
    let duration = item.duration.seconds
    guard !backgroundQueue.isEmpty, duration.isFinite, duration >= 3 else { return }
    // Hand the layer its next episode while PiP is still active. AVKit can close the
    // window at natural end before the item-end callback is delivered.
    let skip = duration > backgroundOutro + 10 ? max(0.35, backgroundOutro) : 0.35
    let boundary = CMTime(seconds: duration - skip, preferredTimescale: 600)
    pictureBoundary = player.addBoundaryTimeObserver(forTimes: [NSValue(time: boundary)], queue: .main) { [weak self, weak item] in
      if let item { _ = self?.advancePicture(from: item) }
    }
  }

  private func advancePicture(from item: AVPlayerItem) -> Bool {
    guard player.currentItem === item, UIApplication.shared.applicationState != .active,
          picture?.isPictureInPictureActive == true, !backgroundQueue.isEmpty else { return false }
    recordBackgroundCompletion(item)
    let next = backgroundQueue.removeFirst()
    backgroundToken = next.token
    backgroundStart = next.start
    requestHeaders = next.headers
    setSource(next.address, inPictureContinuity: true)
    return true
  }

  private func recordBackgroundCompletion(_ item: AVPlayerItem) {
    let duration = item.duration.seconds
    let token = backgroundToken ?? "initial"
    guard duration.isFinite, duration > 0, !backgroundCompleted.contains(where: { $0["token"] as? String == token }) else { return }
    backgroundCompleted.append(["token": token, "duration": duration])
  }

  func pictureHandoff() -> [String: Any]? {
    guard let token = backgroundToken, picture?.isPictureInPictureActive != true else { return nil }
    let seconds = player.currentTime().seconds
    return ["token": token, "position": seconds.isFinite ? seconds : 0, "completed": backgroundCompleted]
  }

  private func emitPictureState(_ message: String = "") {
    onPictureState(["available": picture?.isPictureInPicturePossible ?? false,
                    "active": picture?.isPictureInPictureActive ?? false, "message": message])
  }

  func togglePictureInPicture() {
    guard let picture else { emitPictureState("此设备不支持画中画。"); return }
    if picture.isPictureInPictureActive {
      picture.stopPictureInPicture()
    } else if picture.isPictureInPicturePossible {
      picture.startPictureInPicture()
    } else {
      emitPictureState("当前媒体暂时无法使用画中画。")
    }
  }

  public func pictureInPictureControllerDidStartPictureInPicture(_ controller: AVPictureInPictureController) {
    emitPictureState()
  }

  public func pictureInPictureControllerDidStopPictureInPicture(_ controller: AVPictureInPictureController) {
    emitPictureState()
  }

  public func pictureInPictureController(_ controller: AVPictureInPictureController,
    failedToStartPictureInPictureWithError error: Error) {
    emitPictureState(error.localizedDescription)
  }

  public func pictureInPictureController(_ controller: AVPictureInPictureController,
    restoreUserInterfaceForPictureInPictureStopWithCompletionHandler completionHandler: @escaping (Bool) -> Void) {
    completionHandler(window != nil)
  }

  private func installPeriodicTimeObserver() {
    guard timeObserverToken == nil else {
      return
    }

    let interval = CMTime(
      seconds: 0.25,
      preferredTimescale: 600
    )

    timeObserverToken = player.addPeriodicTimeObserver(
      forInterval: interval,
      queue: .main
    ) { [weak self] _ in
      if self?.mpv == nil && self?.aether == nil { self?.emitProgress() }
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
    guard rate.isFinite, rate >= 0.5, rate <= 4.0 else {
      onPlaybackError([
        "message": "Playback rate must be between 0.5x and 4.0x."
      ])
      return
    }

    preferredPlaybackRate = Float(rate)
    if let mpv { mpv.rate(rate); return }
    if let aether { aether.setRate(Float(rate)); return }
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
      player.volume = Float(volume)

      return true
    } catch {
      onPlaybackError([
        "message": "Unable to activate audio playback: \(error.localizedDescription)"
      ])
      return false
    }
  }

  func play() {
    if let aether {
      if activateAudioSession() { aether.play() }
      return
    }
    if let mpv {
      if activateAudioSession() { mpv.pause(false) }
      return
    }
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
    if let aether { aether.pause(); return }
    if let mpv { mpv.pause(true); return }
    player.pause()
  }

  func stop() {
    if let aether { aether.pause(); aether.seek(0); return }
    if let mpv { mpv.pause(true); mpv.seek(0); return }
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

    if let mpv { mpv.seek(seconds); return }
    if let aether { aether.seek(seconds); return }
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
    if backgroundToken != nil { return }
    let currentTime = player.currentTime().seconds
    let duration = player.currentItem?.duration.seconds ?? 0

    onStatusChange([
      "status": status,
      "currentTime": currentTime.isFinite ? currentTime : 0,
      "duration": duration.isFinite ? duration : 0
    ])
  }

  private func emitProgress() {
    if backgroundToken != nil { return }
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
    Constant("mpvSupported") { MarcoMPVPlayback.isSupported() }
    Constant("aetherSupported") { MarcoAetherLoader.framework != nil }

    View(MarcoAVPlayerView.self) {
      Events("onStatusChange", "onPlaybackError", "onProgress", "onBufferingChange", "onMediaInfo", "onPictureState")

      Prop("source") { (view: MarcoAVPlayerView, source: String?) in
        view.requestedSource = source
      }

      Prop("headers") { (view: MarcoAVPlayerView, headers: [String: String]?) in
        view.requestedHeaders = headers ?? [:]
      }

      Prop("engine") { (view: MarcoAVPlayerView, engine: String?) in
        view.preferredEngine = engine ?? "avplayer"
      }
      Prop("upscale") { (view: MarcoAVPlayerView, enabled: Bool?) in
        view.upscale = enabled ?? false
      }
      Prop("fullDolbyVision") { (view: MarcoAVPlayerView, enabled: Bool?) in
        view.fullDolbyVision = enabled ?? false
      }

      Prop("resizeMode") { (view: MarcoAVPlayerView, mode: String?) in
        view.resizeMode = mode ?? "fit"
      }

      Prop("volume") { (view: MarcoAVPlayerView, volume: Double?) in
        view.volume = max(0, min(1, volume ?? 1))
      }

      OnViewDidUpdateProps { (view: MarcoAVPlayerView) in view.applyProps() }

      AsyncFunction("selectTrack") { (view: MarcoAVPlayerView, type: String, id: Int) in
        view.selectTrack(type, id)
      }

      AsyncFunction("togglePictureInPicture") { (view: MarcoAVPlayerView) in
        view.togglePictureInPicture()
      }

      AsyncFunction("previewFrame") { (view: MarcoAVPlayerView, seconds: Double) in
        await view.previewFrame(seconds)
      }

      AsyncFunction("detectRepeatedAudio") { (view: MarcoAVPlayerView, url: String, headers: [String: String]) in
        try await view.detectRepeatedAudio(url, headers: headers)
      }

      AsyncFunction("stagePictureEpisodes") { (view: MarcoAVPlayerView, json: String) in
        view.stagePictureEpisodes(json)
      }

      AsyncFunction("pictureHandoff") { (view: MarcoAVPlayerView) in
        view.pictureHandoff()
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

public class MarcoRoutePickerView: ExpoView {
  private let picker = AVRoutePickerView(frame: .zero)

  public required init(appContext: AppContext? = nil) {
    super.init(appContext: appContext)
    picker.tintColor = .white
    picker.activeTintColor = .systemBlue
    picker.prioritizesVideoDevices = true
    addSubview(picker)
  }

  public override func layoutSubviews() {
    super.layoutSubviews()
    picker.frame = bounds
  }
}

public class MarcoRoutePickerModule: Module {
  public func definition() -> ModuleDefinition {
    Name("MarcoRoutePicker")
    View(MarcoRoutePickerView.self) {}
  }
}
