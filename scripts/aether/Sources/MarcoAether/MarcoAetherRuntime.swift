import AetherEngine
import AVFoundation
import UIKit

@MainActor
@objc(MarcoAetherRuntime)
public final class MarcoAetherRuntime: NSObject, MarcoAetherDriving {
    public let surface: UIView
    public var event: ((String, [String: Any]) -> Void)?
    public var usable: Bool { engine != nil }
    private let engine: AetherEngine?
    private var timer: Timer?
    private var task: Task<Void, Never>?
    private var lastState = ""
    private var lastMedia: String?
    private var ready = false

    public override init() {
        engine = try? AetherEngine()
        let view = AetherPlayerView(frame: .zero)
        surface = view
        super.init()
        engine?.bind(view: view)
    }

    public func load(_ url: URL, headers: [String: String], upscale: Bool, fullDolbyVision: Bool) {
        guard let engine else { return }
        stop()
        var options = LoadOptions(httpHeaders: headers, autoplay: false)
        options.upscalesLowResolutionVideo = upscale
        options.upscalesFullHDVideo = upscale
        if upscale { options.upscaleScaler = .lineArt }
        options.preferDualLayerDolbyVision = fullDolbyVision
        options.nativeRemoteHLS = url.pathExtension.lowercased() == "m3u8" && !upscale && !fullDolbyVision
        event?("status", ["status": "loading", "currentTime": 0, "duration": 0])
        task = Task { [weak self] in
            do {
                try await engine.load(url: url, options: options)
                guard let self, !Task.isCancelled else { return }
                ready = true
                lastState = "paused"
                emit("status", ["status": "ready"])
                tick()
                timer = Timer.scheduledTimer(withTimeInterval: 0.25, repeats: true) { [weak self] _ in
                    Task { @MainActor in self?.tick() }
                }
            } catch {
                guard !Task.isCancelled else { return }
                self?.fail()
            }
        }
    }

    private func emit(_ name: String, _ extra: [String: Any]) {
        guard let engine else { return }
        let time = engine.currentTime.isFinite ? engine.currentTime : 0
        let duration = engine.duration.isFinite ? engine.duration : 0
        event?(name, extra.merging(["currentTime": time, "duration": duration]) { value, _ in value })
    }

    private func fail() {
        timer?.invalidate()
        timer = nil
        ready = false
        event?("error", ["message": "AetherEngine 无法播放这条线路。", "engineFallback": true])
    }

    private func tick() {
        guard let engine, ready else { return }
        let state: String
        switch engine.state {
        case .idle: state = "stopped"
        case .loading, .seeking: state = "buffering"
        case .playing: state = engine.isBuffering ? "buffering" : "playing"
        case .paused: state = "paused"
        case .ended: state = "ended"
        case .error: fail(); return
        }
        if state != lastState {
            lastState = state
            emit("status", ["status": state])
        }
        emit("progress", ["isLive": engine.isLive, "seekableStart": engine.seekableLiveRange?.lowerBound ?? 0,
                          "seekableEnd": engine.seekableLiveRange?.upperBound ?? max(0, engine.duration)])
        let selected = [engine.activeAudioTrackIndex, engine.activeSubtitleTrackIndex]
        let mediaKey = "\(engine.sourceVideoWidth)/\(engine.sourceVideoHeight)/\(engine.videoFormat)/\(engine.activeUpscale as Any)/\(engine.sourceDVProfile as Any)/\(engine.dolbyVisionFoldState as Any)/\(engine.audioTracks)/\(engine.subtitleTracks)/\(selected)"
        if mediaKey != lastMedia {
            lastMedia = mediaKey
            let tracks = { (tracks: [TrackInfo], selected: Int?) in
                tracks.map { ["id": $0.id, "name": $0.name, "selected": $0.id == selected] as [String: Any] }
            }
            var info: [String: Any] = [
                "width": Int(engine.sourceVideoWidth), "height": Int(engine.sourceVideoHeight),
                "codec": engine.sourceVideoCodecName ?? "", "bitrate": Int(engine.sourceVideoBitrate),
                "dynamicRange": String(describing: engine.videoFormat),
                "enhancementActive": engine.activeUpscale.map { $0.disabledReason == nil } ?? false,
                "audio": tracks(engine.audioTracks, engine.activeAudioTrackIndex),
                "subtitles": tracks(engine.subtitleTracks, engine.activeSubtitleTrackIndex),
            ]
            if let profile = engine.sourceDVProfile { info["sourceDolbyVisionProfile"] = profile }
            if engine.dolbyVisionFoldState == .active { info["dolbyVisionFoldActive"] = true }
            if let scale = engine.activeUpscale, scale.disabledReason == nil {
                info["enhancementWidth"] = Int(scale.targetSize.width)
                info["enhancementHeight"] = Int(scale.targetSize.height)
            }
            event?("media", info)
        }
    }

    public func setLayout(_ layout: String) {
        engine?.videoGravity = layout == "fill" ? .resizeAspectFill : layout == "stretch" ? .resize : .resizeAspect
    }
    public func setRate(_ rate: Float) { engine?.setRate(rate) }
    public func setVolume(_ volume: Float) { engine?.volume = volume }
    public func play() { engine?.play() }
    public func pause() { engine?.pause() }
    public func seek(_ seconds: Double) { Task { await engine?.seek(to: seconds) } }
    public func previewFrame(_ seconds: Double) async -> String? {
        guard let engine, ready, !engine.isLive, engine.duration.isFinite, engine.duration > 0 else { return nil }
        let target = min(seconds, max(0, engine.duration - 0.25))
        guard let frame = await engine.scrubThumbnail(atSeconds: target, maxWidth: 288),
              let data = UIImage(cgImage: frame).jpegData(compressionQuality: 0.63) else { return nil }
        return "data:image/jpeg;base64," + data.base64EncodedString()
    }
    public func select(_ kind: String, id: Int) {
        if kind == "audio" { engine?.selectAudioTrack(index: id) }
        else if id < 0 { engine?.clearSubtitle() }
        else { engine?.selectSubtitleTrack(index: id) }
    }
    public func stop() {
        timer?.invalidate()
        timer = nil
        task?.cancel()
        task = nil
        engine?.stop()
        ready = false
        lastState = ""
        lastMedia = nil
    }
}
