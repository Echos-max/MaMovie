import AetherLibavcodec
import AetherLibavformat
import AetherLibavutil
import AetherLibswresample
import Foundation

@objc(MarcoStreamAudio)
public final class MarcoStreamAudio: NSObject, MarcoStreamAudioReading, @unchecked Sendable {
    private static let sampleRate = 8_000
    private static let maxPacketBytes = 96 * 1024 * 1024

    public func edges(_ url: URL, headers: [String: String]) -> [String: Data]? {
        guard ["http", "https"].contains(url.scheme?.lowercased() ?? ""), url.host != nil,
              url.user == nil, url.password == nil else { return nil }
        // Credentials and site-specific headers stay with the caller's original HTTP stack.
        let simpleHeaders = ["user-agent", "referer", "accept"]
        guard headers.keys.allSatisfy({ simpleHeaders.contains($0.lowercased()) }) else { return nil }
        let until = ProcessInfo.processInfo.systemUptime + 22
        let http = MarcoAudioHTTP(headers: headers, deadline: until)
        if url.pathExtension.lowercased() == "m3u8" {
            return hlsEdges(url, http: http, deadline: until)
        }
        guard let input = MarcoAudioInput(url: url, http: http) else { return nil }
        return withDecoder(input, fileName: url.lastPathComponent, deadline: until) { format, stream, index, audio, duration, origin in
            guard duration.isFinite, duration >= 48 else { return nil }
            let length = min(95, floor(duration / 3))
            var budget = Self.maxPacketBytes
            let head = read(format, stream: stream, index: index, decoder: audio, origin: origin,
                            start: 0, length: length, budget: &budget, deadline: until)
            let tail = read(format, stream: stream, index: index, decoder: audio, origin: origin,
                            start: duration - length, length: length, budget: &budget, deadline: until)
            return head.isEmpty && tail.isEmpty ? nil : ["intro": head, "outro": tail]
        }
    }

    private func withDecoder<T>(_ input: MarcoAudioInput, fileName: String, deadline until: TimeInterval,
                                body: (UnsafeMutablePointer<AVFormatContext>, UnsafeMutablePointer<AVStream>, Int32,
                                       UnsafeMutablePointer<AVCodecContext>, Double, Double) -> T?) -> T? {
        let deadline = UnsafeMutablePointer<TimeInterval>.allocate(capacity: 1)
        deadline.initialize(to: until)
        defer { deadline.deinitialize(count: 1); deadline.deallocate() }

        guard let buffer = av_malloc(64 * 1024) else { return nil }
        let address = Unmanaged.passUnretained(input).toOpaque()
        var io = avio_alloc_context(buffer.assumingMemoryBound(to: UInt8.self), 64 * 1024, 0, address, { address, target, count in
            guard let address, let target, count > 0 else { return -5 }
            return autoreleasepool { Unmanaged<MarcoAudioInput>.fromOpaque(address).takeUnretainedValue().read(target, count: count) }
        }, nil, { address, offset, flag in
            guard let address else { return -1 }
            return Unmanaged<MarcoAudioInput>.fromOpaque(address).takeUnretainedValue().seek(offset, flag: flag)
        })
        guard let ioContext = io else { av_free(buffer); return nil }
        defer { av_free(ioContext.pointee.buffer); avio_context_free(&io); withExtendedLifetime(input) {} }

        var context = avformat_alloc_context()
        guard let unopened = context else { return nil }
        defer { avformat_close_input(&context) }
        unopened.pointee.pb = ioContext
        unopened.pointee.flags |= AVFMT_FLAG_CUSTOM_IO
        unopened.pointee.interrupt_callback = AVIOInterruptCB(callback: { arg in
            guard let arg else { return 1 }
            let end = arg.assumingMemoryBound(to: TimeInterval.self).pointee
            return Task.isCancelled || ProcessInfo.processInfo.systemUptime >= end ? 1 : 0
        }, opaque: UnsafeMutableRawPointer(deadline))
        var options: OpaquePointer?
        defer { av_dict_free(&options) }
        av_dict_set(&options, "protocol_whitelist", "", 0)
        av_dict_set(&options, "format_whitelist", "mov,matroska,webm,mpegts,aac,mp3,ogg,flac,wav", 0)
        av_dict_set(&options, "probesize", "1048576", 0)
        av_dict_set(&options, "analyzeduration", "3000000", 0)
        guard avformat_open_input(&context, fileName, nil, &options) >= 0, let format = context,
              avformat_find_stream_info(format, nil) >= 0 else { return nil }
        let duration = Double(format.pointee.duration) / 1_000_000
        var codec: UnsafePointer<AVCodec>?
        let index = av_find_best_stream(format, AVMEDIA_TYPE_AUDIO, -1, -1, &codec, 0)
        guard index >= 0, let codec, let stream = format.pointee.streams[Int(index)] else { return nil }
        var decoder = avcodec_alloc_context3(codec)
        guard let audio = decoder else { return nil }
        defer { avcodec_free_context(&decoder) }
        guard avcodec_parameters_to_context(audio, stream.pointee.codecpar) >= 0, avcodec_open2(audio, codec, nil) >= 0 else { return nil }
        let origin = format.pointee.start_time == Int64.min ? 0 : Double(format.pointee.start_time) / 1_000_000
        return body(format, stream, index, audio, duration, origin)
    }

    private func read(_ format: UnsafeMutablePointer<AVFormatContext>, stream: UnsafeMutablePointer<AVStream>,
                      index: Int32, decoder: UnsafeMutablePointer<AVCodecContext>, origin: Double,
                      start: Double, length: Double, budget: inout Int, deadline: TimeInterval, seek: Bool = true) -> Data {
        let requested = start + origin
        if seek, start > 0, av_seek_frame(format, -1, Int64(requested * 1_000_000), AVSEEK_FLAG_BACKWARD) < 0 { return Data() }
        avcodec_flush_buffers(decoder)
        var packet = av_packet_alloc()
        var frame = av_frame_alloc()
        var resampler: OpaquePointer?
        defer { av_packet_free(&packet); av_frame_free(&frame); swr_free(&resampler) }
        guard let packet, let frame else { return Data() }
        let units = av_q2d(stream.pointee.time_base)
        guard units.isFinite, units > 0 else { return Data() }
        let maximum = Int(length) * Self.sampleRate
        var output = [Int16](repeating: 0, count: maximum)
        var wrote = 0
        var cursor = 0
        var rate: Int32 = 0
        var formatCode: Int32 = -1
        var layout = AVChannelLayout()
        defer { av_channel_layout_uninit(&layout) }

        while cursor < maximum, budget > 0, !Task.isCancelled, ProcessInfo.processInfo.systemUptime < deadline,
              av_read_frame(format, packet) >= 0 {
            budget -= max(0, Int(packet.pointee.size))
            let sent = packet.pointee.stream_index == index && avcodec_send_packet(decoder, packet) >= 0
            av_packet_unref(packet)
            guard sent else { continue }
            while cursor < maximum, avcodec_receive_frame(decoder, frame) >= 0 {
                let pcm = frame.pointee
                guard pcm.sample_rate > 0, pcm.nb_samples > 0, pcm.ch_layout.nb_channels > 0,
                      pcm.extended_data != nil else { continue }
                if rate != pcm.sample_rate || formatCode != pcm.format || av_channel_layout_compare(&layout, &frame.pointee.ch_layout) != 0 {
                    swr_free(&resampler)
                    av_channel_layout_uninit(&layout)
                    var mono = AVChannelLayout()
                    av_channel_layout_default(&mono, 1)
                    defer { av_channel_layout_uninit(&mono) }
                    guard av_channel_layout_copy(&layout, &frame.pointee.ch_layout) >= 0,
                          swr_alloc_set_opts2(&resampler, &mono, AV_SAMPLE_FMT_S16, Int32(Self.sampleRate),
                                             &layout, AVSampleFormat(rawValue: pcm.format), pcm.sample_rate, 0, nil) >= 0,
                          let resampler, swr_init(resampler) >= 0 else { return Data() }
                    rate = pcm.sample_rate
                    formatCode = pcm.format
                }
                let capacity = swr_get_out_samples(resampler, pcm.nb_samples)
                guard capacity > 0, capacity <= 48_000 else { continue }
                var samples = [Int16](repeating: 0, count: Int(capacity))
                let converted = samples.withUnsafeMutableBytes { storage in
                    var dest = storage.bindMemory(to: UInt8.self).baseAddress
                    let input = UnsafePointer<UnsafePointer<UInt8>?>(OpaquePointer(pcm.extended_data))
                    return swr_convert(resampler, &dest, capacity, input, pcm.nb_samples)
                }
                guard converted > 0 else { continue }
                let stamp = pcm.best_effort_timestamp
                let time = (Double(stamp) * units - requested) * Double(Self.sampleRate)
                let calculated = stamp == Int64.min || !time.isFinite || abs(time) > 7_000_000 ? cursor : Int(time.rounded())
                let destination = abs(calculated - cursor) < 400 ? cursor : calculated
                let left = max(0, destination)
                let right = min(maximum, destination + Int(converted))
                if right > left {
                    output.replaceSubrange(left..<right, with: samples[(left - destination)..<(right - destination)])
                    wrote += right - left
                }
                cursor = max(cursor, destination + Int(converted))
            }
        }
        // Keep the timestamps at each edge aligned. Do not infer a boundary from a truncated download.
        guard wrote >= maximum - Self.sampleRate * 2 else { return Data() }
        return output.withUnsafeBytes { Data($0) }
    }

    private func hlsEdges(_ url: URL, http: MarcoAudioHTTP, deadline: TimeInterval) -> [String: Data]? {
        guard let playlist = MarcoAudioPlaylist.load(url, http: http), playlist.duration >= 48 else { return nil }
        let length = min(95, floor(playlist.duration / 3))
        func edge(_ start: Double) -> Data {
            let segments = playlist.segments.filter { $0.end > start && $0.start < start + length }
            guard let first = segments.first else { return Data() }
            var data = Data()
            if let map = playlist.initialization {
                guard let initial = http.fetch(map, limit: 2 * 1024 * 1024)?.data else { return Data() }
                data.append(initial)
            }
            for segment in segments {
                let limit = min(12 * 1024 * 1024, 48 * 1024 * 1024 - data.count)
                guard limit > 0, let bytes = http.fetch(segment.url, limit: limit)?.data else { return Data() }
                data.append(bytes)
            }
            let name = playlist.initialization == nil ? "edge.ts" : "edge.mp4"
            return withDecoder(MarcoAudioInput(data: data), fileName: name, deadline: deadline) { format, stream, index, decoder, _, origin in
                var budget = Self.maxPacketBytes
                return read(format, stream: stream, index: index, decoder: decoder, origin: origin,
                            start: start - first.start, length: length, budget: &budget, deadline: deadline, seek: false)
            } ?? Data()
        }
        let head = edge(0)
        let tail = edge(playlist.duration - length)
        return head.isEmpty && tail.isEmpty ? nil : ["intro": head, "outro": tail]
    }
}
