import Foundation

final class MarcoAudioHTTP {
    struct Response {
        let data: Data
        let size: Int64?
    }

    let deadline: TimeInterval
    private let headers: [String: String]
    private var remaining = 96 * 1024 * 1024

    init(headers: [String: String], deadline: TimeInterval) {
        self.headers = headers.filter { $0.value.utf8.count <= 8192 && $0.value.rangeOfCharacter(from: .newlines) == nil }
        self.deadline = deadline
    }

    func fetch(_ url: URL, range: ClosedRange<Int64>? = nil, limit: Int) -> Response? {
        let time = min(5, deadline - ProcessInfo.processInfo.systemUptime)
        let allowance = min(limit, remaining)
        guard time > 0, allowance > 0, !Task.isCancelled else { return nil }
        let delegate = Transfer(range: range, limit: allowance)
        let configuration = URLSessionConfiguration.ephemeral
        configuration.timeoutIntervalForRequest = time
        configuration.timeoutIntervalForResource = time
        let session = URLSession(configuration: configuration, delegate: delegate, delegateQueue: nil)
        defer { session.invalidateAndCancel() }
        var request = URLRequest(url: url)
        for (name, value) in headers { request.setValue(value, forHTTPHeaderField: name) }
        if let range {
            request.setValue("bytes=\(range.lowerBound)-\(range.upperBound)", forHTTPHeaderField: "Range")
            request.setValue("identity", forHTTPHeaderField: "Accept-Encoding")
        }
        session.dataTask(with: request).resume()
        guard delegate.completed.wait(timeout: .now() + time) == .success else { return nil }
        remaining -= delegate.data.count
        guard delegate.succeeded, !delegate.data.isEmpty else { return nil }
        return Response(data: delegate.data, size: delegate.size)
    }

    private final class Transfer: NSObject, URLSessionDataDelegate, @unchecked Sendable {
        let completed = DispatchSemaphore(value: 0)
        let range: ClosedRange<Int64>?
        let limit: Int
        var data = Data()
        var size: Int64?
        var succeeded = false
        private var expectedRangeLength: Int64?

        init(range: ClosedRange<Int64>?, limit: Int) { self.range = range; self.limit = limit }

        func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive response: URLResponse,
                        completionHandler: @escaping @Sendable (URLSession.ResponseDisposition) -> Void) {
            guard let http = response as? HTTPURLResponse, response.expectedContentLength <= Int64(limit) else {
                completionHandler(.cancel); return
            }
            if let range {
                let fields = (http.value(forHTTPHeaderField: "Content-Range") ?? "").split { " -/".contains($0) }
                guard http.statusCode == 206, fields.count == 4, fields[0].lowercased() == "bytes",
                      let start = Int64(fields[1]), let end = Int64(fields[2]), let total = Int64(fields[3]),
                      start == range.lowerBound, end >= start, end <= range.upperBound, end < total else {
                    completionHandler(.cancel); return
                }
                size = total
                expectedRangeLength = end - start + 1
            } else if http.statusCode != 200 {
                completionHandler(.cancel); return
            }
            completionHandler(.allow)
        }

        func urlSession(_ session: URLSession, dataTask: URLSessionDataTask, didReceive bytes: Data) {
            if bytes.count > limit - data.count { dataTask.cancel() }
            else { data.append(bytes) }
        }

        func urlSession(_ session: URLSession, task: URLSessionTask, didCompleteWithError error: Error?) {
            succeeded = error == nil && expectedRangeLength.map { $0 == data.count } != false
            completed.signal()
        }

        func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                        newRequest request: URLRequest, completionHandler: @escaping @Sendable (URLRequest?) -> Void) {
            guard let origin = task.originalRequest?.url, let target = request.url,
                  MarcoAudioPlaylist.sameOrigin(origin, target) else { completionHandler(nil); return }
            completionHandler(request)
        }
    }
}

final class MarcoAudioInput {
    private static let chunk = Int64(512 * 1024)
    private let fetchRange: ((ClosedRange<Int64>) -> Data?)?
    private let size: Int64
    private var position: Int64 = 0
    private var offset: Int64 = 0
    private var buffered: Data

    init(data: Data) {
        fetchRange = nil
        size = Int64(data.count)
        buffered = data
    }

    init?(url: URL, http: MarcoAudioHTTP) {
        let chunk = Self.chunk
        guard let first = http.fetch(url, range: 0...(chunk - 1), limit: Int(chunk)), let total = first.size else { return nil }
        buffered = first.data
        size = total
        fetchRange = { positions in
            guard let reply = http.fetch(url, range: positions, limit: Int(chunk)), reply.size == total else { return nil }
            return reply.data
        }
    }

    func read(_ output: UnsafeMutablePointer<UInt8>, count: Int32) -> Int32 {
        if position >= size { return -541_478_725 } // AVERROR_EOF
        if position < offset || position >= offset + Int64(buffered.count) {
            let start = position / Self.chunk * Self.chunk
            guard let next = fetchRange?(start...min(size - 1, start + Self.chunk - 1)) else { return -5 }
            buffered = next
            offset = start
        }
        let start = Int(position - offset)
        guard start < buffered.count else { return -5 }
        let length = min(Int(count), buffered.count - start)
        buffered.copyBytes(to: output, from: start..<(start + length))
        position += Int64(length)
        return Int32(length)
    }

    func seek(_ offset: Int64, flag: Int32) -> Int64 {
        if flag & 0x10000 != 0 { return size } // AVSEEK_SIZE
        let base: Int64
        switch flag & ~0x20000 { // AVSEEK_FORCE
        case 0: base = 0
        case 1: base = position
        case 2: base = size
        default: return -1
        }
        let (next, overflow) = base.addingReportingOverflow(offset)
        guard !overflow, next >= 0, next <= size else { return -1 }
        position = next
        return next
    }
}

struct MarcoAudioPlaylist {
    struct Segment { let url: URL; let start: Double; let end: Double }
    let segments: [Segment]
    let duration: Double
    let initialization: URL?

    static func sameOrigin(_ first: URL, _ second: URL) -> Bool {
        first.scheme?.lowercased() == second.scheme?.lowercased() && first.host?.lowercased() == second.host?.lowercased() &&
            first.port == second.port && second.user == nil && second.password == nil
    }

    static func load(_ url: URL, http: MarcoAudioHTTP, depth: Int = 0) -> Self? {
        guard depth < 3, let reply = http.fetch(url, limit: 512 * 1024),
              let body = String(data: reply.data, encoding: .utf8) else { return nil }
        let lines = body.split(whereSeparator: \.isNewline).map { $0.trimmingCharacters(in: .whitespaces) }
        guard lines.first == "#EXTM3U" else { return nil }
        func resolve(_ path: String) -> URL? {
            guard let candidate = URL(string: path, relativeTo: url)?.absoluteURL, sameOrigin(url, candidate) else { return nil }
            return candidate
        }
        func uri(_ line: String) -> URL? {
            guard let value = line.range(of: "URI=\"") else { return nil }
            return line[value.upperBound...].split(separator: "\"", maxSplits: 1).first.flatMap { resolve(String($0)) }
        }
        if let audio = lines.first(where: { $0.hasPrefix("#EXT-X-MEDIA:") && $0.contains("TYPE=AUDIO") && uri($0) != nil }),
           let target = uri(audio) { return load(target, http: http, depth: depth + 1) }
        if let variant = lines.firstIndex(where: { $0.hasPrefix("#EXT-X-STREAM-INF:") }),
           let next = lines.dropFirst(variant + 1).first(where: { !$0.isEmpty && !$0.hasPrefix("#") }),
           let target = resolve(next) { return load(target, http: http, depth: depth + 1) }
        guard lines.contains("#EXT-X-ENDLIST") else { return nil }
        var segments: [Segment] = []
        var duration = 0.0
        var length: Double?
        var initialization: URL?
        for line in lines.dropFirst() {
            if line.hasPrefix("#EXT-X-BYTERANGE") || line.hasPrefix("#EXT-X-DISCONTINUITY") { return nil }
            if line.hasPrefix("#EXT-X-KEY:"), line != "#EXT-X-KEY:METHOD=NONE" { return nil }
            if line.hasPrefix("#EXT-X-MAP:") {
                guard !line.contains("BYTERANGE"), let map = uri(line), initialization == nil || initialization == map else { return nil }
                initialization = map
            }
            if line.hasPrefix("#EXTINF:") { length = Double(line.dropFirst(8).prefix { $0 != "," }) }
            else if !line.isEmpty, !line.hasPrefix("#") {
                guard let segment = resolve(line), let seconds = length, seconds.isFinite, seconds > 0, seconds <= 120 else { return nil }
                segments.append(Segment(url: segment, start: duration, end: duration + seconds))
                duration += seconds
                length = nil
            }
        }
        return segments.isEmpty ? nil : Self(segments: segments, duration: duration, initialization: initialization)
    }
}
