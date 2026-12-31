import AVFoundation

enum MarcoRepeatedAudio {
  private struct Feature {
    let level: Double
    let brightness: Double
  }

  private static let window = 0.5
  private static let samplesPerWindow = 4_000

  static func detect(
    first: URL, firstHeaders: [String: String], second: URL, secondHeaders: [String: String],
    readStream: (@Sendable (URL, [String: String]) -> [String: Data]?)? = nil
  ) async throws -> [String: Int]? {
    if let readStream, let a = readStream(first, firstHeaders) {
      try Task.checkCancellation()
      if let b = readStream(second, secondHeaders) {
        try Task.checkCancellation()
        return compare(introA: features(a["intro"]), introB: features(b["intro"]),
                       endingA: features(a["outro"]), endingB: features(b["outro"]))
      }
    }
    try Task.checkCancellation()
    if first.pathExtension.lowercased() == "m3u8" || second.pathExtension.lowercased() == "m3u8" {
      throw NSError(domain: "MarcoRepeatedAudio", code: 1,
                    userInfo: [NSLocalizedDescriptionKey: "这条 HLS 点播暂时无法读取音轨。"])
    }
    let folder = FileManager.default.temporaryDirectory.appendingPathComponent("audio-" + UUID().uuidString)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: false)
    defer { try? FileManager.default.removeItem(at: folder) }
    let localFirst = try await MarcoAudioDownload.localCopy(first, headers: firstHeaders, folder: folder)
    let localSecond = try await MarcoAudioDownload.localCopy(second, headers: secondHeaders, folder: folder)
    let a = AVURLAsset(url: localFirst)
    let b = AVURLAsset(url: localSecond)
    let aDuration = try await a.load(.duration).seconds
    let bDuration = try await b.load(.duration).seconds
    let commonDuration = min(aDuration, bDuration)
    guard commonDuration.isFinite, commonDuration >= 48 else { return nil }
    let edge = min(95, floor(commonDuration / 3))
    let aTrack = try await a.loadTracks(withMediaType: .audio).first
    let bTrack = try await b.loadTracks(withMediaType: .audio).first
    guard let aTrack, let bTrack else { return nil }
    let introA = try features(a, aTrack, start: 0, length: edge)
    let introB = try features(b, bTrack, start: 0, length: edge)
    let endingA = try features(a, aTrack, start: aDuration - edge, length: edge)
    let endingB = try features(b, bTrack, start: bDuration - edge, length: edge)
    return compare(introA: introA, introB: introB, endingA: endingA, endingB: endingB)
  }

  private static func compare(introA: [Feature], introB: [Feature], endingA: [Feature], endingB: [Feature]) -> [String: Int]? {
    let intro = match(introA, introB).map { Int(ceil(Double($0.upperBound) * window)) }
    let outro = match(Array(endingA.reversed()), Array(endingB.reversed())).map { Int(ceil(Double($0.upperBound) * window)) }
    guard intro != nil || outro != nil else { return nil }
    return ["intro": intro ?? 0, "outro": outro ?? 0]
  }

  private static func features(_ pcm: Data?) -> [Feature] {
    guard let pcm, pcm.count % 2 == 0 else { return [] }
    return pcm.withUnsafeBytes { storage in
      let samples = storage.bindMemory(to: Int16.self)
      var previous = 0.0
      return stride(from: 0, to: samples.count / samplesPerWindow * samplesPerWindow,
                    by: samplesPerWindow).map { start in
        var energy = 0.0
        var edges = 0.0
        for sample in samples[start..<(start + samplesPerWindow)] {
          let value = Double(Int16(littleEndian: sample)) / 32768
          energy += value * value
          let delta = value - previous
          edges += delta * delta
          previous = value
        }
        return Feature(level: log10(max(1e-7, energy / Double(samplesPerWindow))),
                       brightness: log10(max(1e-7, edges) / max(1e-7, energy)))
      }
    }
  }

  private static func features(_ asset: AVAsset, _ track: AVAssetTrack, start: Double, length: Double) throws -> [Feature] {
    try Task.checkCancellation()
    let reader = try AVAssetReader(asset: asset)
    let output = AVAssetReaderTrackOutput(track: track, outputSettings: [
      AVFormatIDKey: kAudioFormatLinearPCM, AVSampleRateKey: 8_000,
      AVNumberOfChannelsKey: 1, AVLinearPCMBitDepthKey: 16,
      AVLinearPCMIsFloatKey: false, AVLinearPCMIsBigEndianKey: false,
      AVLinearPCMIsNonInterleaved: false,
    ])
    guard reader.canAdd(output) else { return [] }
    reader.timeRange = CMTimeRange(start: CMTime(seconds: start, preferredTimescale: 600),
                                   duration: CMTime(seconds: length, preferredTimescale: 600))
    reader.add(output)
    guard reader.startReading() else { return [] }
    defer { reader.cancelReading() }
    let maximum = Int(length / window)
    var result: [Feature] = []
    var count = 0
    var energy = 0.0
    var edges = 0.0
    var previous = 0.0
    while result.count < maximum, let buffer = output.copyNextSampleBuffer() {
      try Task.checkCancellation()
      guard let block = CMSampleBufferGetDataBuffer(buffer) else { continue }
      let byteCount = CMBlockBufferGetDataLength(block)
      guard byteCount > 0, byteCount <= 1_048_576 else { continue }
      var samples = [Int16](repeating: 0, count: byteCount / 2)
      guard byteCount % 2 == 0, samples.withUnsafeMutableBytes({
        CMBlockBufferCopyDataBytes(block, atOffset: 0, dataLength: byteCount, destination: $0.baseAddress!)
      }) == kCMBlockBufferNoErr else { continue }
      for sample in samples {
        let value = Double(sample) / 32768
        energy += value * value
        let delta = value - previous
        edges += delta * delta
        previous = value
        count += 1
        if count == samplesPerWindow {
          let level = log10(max(1e-7, energy / Double(count)))
          result.append(Feature(level: level, brightness: log10(max(1e-7, edges) / max(1e-7, energy))))
          count = 0
          energy = 0
          edges = 0
          if result.count >= maximum { break }
        }
      }
    }
    return result
  }

  private static func match(_ a: [Feature], _ b: [Feature]) -> Range<Int>? {
    let minimum = 20
    guard min(a.count, b.count) >= minimum else { return nil }
    var best: Range<Int>?
    for offset in -50...50 {
      let start = max(0, -offset)
      let end = min(a.count, b.count - offset)
      guard end - start >= minimum else { continue }
      var run = start
      for index in start..<end {
        let left = a[index], right = b[index + offset]
        if left.level < -5 || right.level < -5 ||
           abs(left.level - right.level) > 0.23 || abs(left.brightness - right.brightness) > 0.17 {
          run = index + 1
          continue
        }
        let length = index - run + 1
        if run <= 4, run + offset <= 4, length >= minimum, length > (best?.count ?? 0) {
          let levels = a[run...index].map(\.level)
          let spectra = a[run...index].map(\.brightness)
          // Constant tones or ambience alone cannot establish a repeated segment.
          if (levels.max()! - levels.min()!) > 0.8, (spectra.max()! - spectra.min()!) > 0.35 {
            best = run..<(index + 1)
          }
        }
      }
    }
    return best
  }
}

private final class MarcoAudioDownload: NSObject, URLSessionDownloadDelegate, @unchecked Sendable {
  private static let maximumBytes: Int64 = 128 * 1024 * 1024
  private let continuation: AsyncThrowingStream<URL, Error>.Continuation
  private let destination: URL

  private init(destination: URL, continuation: AsyncThrowingStream<URL, Error>.Continuation) {
    self.destination = destination
    self.continuation = continuation
  }

  static func localCopy(_ url: URL, headers: [String: String], folder: URL) async throws -> URL {
    if url.isFileURL { return url }
    let (results, continuation) = AsyncThrowingStream<URL, Error>.makeStream()
    let ext = url.pathExtension.lowercased()
    let suffix = ext.range(of: "^[a-z0-9]{1,8}$", options: .regularExpression) != nil ? ext : "mp4"
    let delegate = MarcoAudioDownload(destination: folder.appendingPathComponent(UUID().uuidString + "." + suffix),
                                      continuation: continuation)
    let config = URLSessionConfiguration.ephemeral
    config.timeoutIntervalForRequest = 15
    config.timeoutIntervalForResource = 45
    let session = URLSession(configuration: config, delegate: delegate, delegateQueue: nil)
    defer { session.invalidateAndCancel() }
    var request = URLRequest(url: url)
    for (key, value) in headers where key.range(of: "^[A-Za-z0-9_-]{1,128}$", options: .regularExpression) != nil &&
      value.utf8.count <= 8192 && value.rangeOfCharacter(from: .newlines) == nil {
      request.setValue(value, forHTTPHeaderField: key)
    }
    request.setValue(nil, forHTTPHeaderField: "Range")
    let download = session.downloadTask(with: request)
    continuation.onTermination = { _ in download.cancel() }
    download.resume()
    for try await file in results { return file }
    throw CancellationError()
  }

  func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didWriteData bytesWritten: Int64,
                  totalBytesWritten: Int64, totalBytesExpectedToWrite: Int64) {
    if max(totalBytesWritten, totalBytesExpectedToWrite) > Self.maximumBytes {
      continuation.finish(throwing: failure("单集超过 128 MB，无法用当前方式分析音频。"))
      downloadTask.cancel()
    }
  }

  func urlSession(_ session: URLSession, downloadTask: URLSessionDownloadTask, didFinishDownloadingTo location: URL) {
    guard let response = downloadTask.response as? HTTPURLResponse, response.statusCode == 200,
          let count = try? location.resourceValues(forKeys: [.fileSizeKey]).fileSize,
          count > 0, Int64(count) <= Self.maximumBytes else {
      continuation.finish(throwing: failure("片源未返回可分析的完整视频文件。"))
      return
    }
    do {
      try FileManager.default.moveItem(at: location, to: destination)
      continuation.yield(destination)
      continuation.finish()
    } catch { continuation.finish(throwing: error) }
  }

  func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
    if let error { continuation.finish(throwing: error) }
  }

  func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                  newRequest request: URLRequest, completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
    guard let url = request.url, ["http", "https"].contains(url.scheme?.lowercased() ?? ""),
          url.user == nil, url.password == nil else { completionHandler(nil); return }
    if url.scheme == response.url?.scheme, url.host == response.url?.host, url.port == response.url?.port {
      completionHandler(request)
    } else {
      completionHandler(URLRequest(url: url))
    }
  }

  private func failure(_ message: String) -> NSError {
    NSError(domain: "MarcoAudioDownload", code: 1, userInfo: [NSLocalizedDescriptionKey: message])
  }
}
