import CryptoKit
import Foundation

/// Trust is tied to a specific subscription, source, entry class, archive,
/// integrity declaration and extension. No remote JAR is run on import.
final class MarcoPluginStore {
    struct Failure: LocalizedError {
        let message: String
        init(_ message: String) { self.message = message }
        var errorDescription: String? { message }
    }

    struct Binding: Codable {
        let subscriptionId: Int
        let sourceId: Int
        let siteKey: String
        let className: String
        let archiveUrl: String
        let md5: String
        let config: String
        let extFiles: [String: Int]?
        let subscriptionOrigin: String?
    }

    struct Record: Codable {
        let source: Int
        let subscription: Int
        let sha256: String
        let entry: String
        let subscriptionOrigin: String?
    }

    private struct Inspection {
        let fingerprint: String
        let md5: String
        let classes: Set<String>
    }

    static let shared = MarcoPluginStore()
    private static let maxBytes = 16 * 1024 * 1024
    private let lock = NSLock()
    private let directory = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
        .appendingPathComponent("MarcoTrustedSpiders", isDirectory: true)
    private let staging = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
        .appendingPathComponent("MarcoPluginPreview", isDirectory: true)
    private var records: [String: Record] = [:]
    private var staged: Inspection?

    private init() {
        let index = directory.appendingPathComponent("bindings.json")
        if let data = try? Data(contentsOf: index),
           let saved = try? JSONDecoder().decode([String: Record].self, from: data) {
            records = saved.filter { Self.validDigest($0.value.sha256) &&
                FileManager.default.fileExists(atPath: directory.appendingPathComponent($0.value.sha256 + ".jar").path) }
        }
    }

    private static func hash(_ data: Data) -> String {
        SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
    }

    private static func validDigest(_ value: String) -> Bool {
        value.utf8.count == 64 && value.allSatisfy { $0.isHexDigit }
    }

    static func scope(_ input: String) -> String { hash(Data(input.utf8)) }

    static func decode(_ input: String) throws -> Binding {
        let value = try JSONDecoder().decode(Binding.self, from: Data(input.utf8))
        guard value.sourceId > 0, value.subscriptionId > 0,
              value.className.range(of: #"^com\.github\.catvod\.spider\.[A-Za-z_$][A-Za-z0-9_$]*$"#,
                                    options: .regularExpression) != nil else { throw Failure("无效的片源绑定。") }
        return value
    }

    func fingerprint(_ binding: String) -> String {
        let key = Self.scope(binding)
        lock.lock()
        defer { lock.unlock() }
        return records[key]?.sha256 ?? ""
    }

    func entry(_ source: Int) -> String {
        lock.lock()
        defer { lock.unlock() }
        return records.values.first { $0.source == source }?.entry ?? ""
    }

    func subscriptionOrigin(_ scope: String) -> String {
        lock.lock()
        defer { lock.unlock() }
        return records[scope]?.subscriptionOrigin ?? ""
    }

    func trustedFile(_ binding: String) throws -> URL {
        let sha = fingerprint(binding)
        guard Self.validDigest(sha) else { throw Failure("未授权该片源或订阅配置已变动，请重新检查插件。") }
        let path = directory.appendingPathComponent(sha + ".jar")
        let content = try Data(contentsOf: path, options: .mappedIfSafe)
        guard content.count <= Self.maxBytes, Self.hash(content) == sha else {
            throw Failure("本机插件内容已变更，请重新检查。")
        }
        return path
    }

    static func read(_ location: String, expected: String) async throws -> Data {
        guard let url = URL(string: location) else { throw Failure("无效的插件位置。") }
        if url.isFileURL {
            let local = url.standardizedFileURL.resolvingSymlinksInPath()
            let cache = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
                .standardizedFileURL.resolvingSymlinksInPath()
            let values = try local.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey])
            guard local.path.hasPrefix(cache.path + "/"), values.isRegularFile == true,
                  let size = values.fileSize, size > 0, size <= maxBytes else {
                throw Failure("请选择有效的本地 JAR 或 DEX 文件，大小不超过 16 MB。")
            }
            return try Data(contentsOf: local)
        }
        guard url.user == nil, url.password == nil, url.host != nil,
              var components = URLComponents(url: url, resolvingAgainstBaseURL: false),
              components.scheme == "https" || (components.scheme == "http" && !expected.isEmpty) else {
            throw Failure("远程插件需使用 HTTPS 地址。也可手动选择可信的本地文件。")
        }
        components.scheme = "https"
        guard let secured = components.url else { throw Failure("无法解析插件地址。") }
        var request = URLRequest(url: secured, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 25)
        request.httpShouldHandleCookies = false
        let config = URLSessionConfiguration.ephemeral
        config.timeoutIntervalForResource = 45
        config.httpCookieStorage = nil
        let session = URLSession(configuration: config)
        defer { session.invalidateAndCancel() }
        let (stream, response) = try await session.bytes(for: request)
        guard let http = response as? HTTPURLResponse, (200..<300).contains(http.statusCode),
              http.url?.scheme == "https", http.expectedContentLength <= maxBytes else {
            throw Failure("下载插件失败或文件超过 16 MB。可手动选择本地文件。")
        }
        var data = Data()
        for try await byte in stream {
            if data.count >= maxBytes { throw Failure("插件超过 16 MB。") }
            data.append(byte)
        }
        return data
    }

    func inspect(_ bytes: Data, expected: String, analyze: (URL) throws -> String) throws -> String {
        guard !bytes.isEmpty, bytes.count <= Self.maxBytes else { throw Failure("插件大小无效。") }
        let sha = Self.hash(bytes)
        let md5 = Insecure.MD5.hash(data: bytes).map { String(format: "%02x", $0) }.joined()
        guard expected.isEmpty || expected.lowercased() == md5 else {
            throw Failure("文件与订阅声明的 MD5 不一致，未启用。请先刷新订阅。")
        }
        try FileManager.default.createDirectory(at: staging, withIntermediateDirectories: true)
        let candidate = staging.appendingPathComponent(sha + ".jar")
        try bytes.write(to: candidate, options: .atomic)
        let result: String
        do { result = try analyze(candidate) }
        catch { try? FileManager.default.removeItem(at: candidate); throw error }
        guard var info = try JSONSerialization.jsonObject(with: Data(result.utf8)) as? [String: Any],
              let classes = info["classes"] as? [String], !classes.isEmpty else {
            throw Failure("未找到 CatVod 入口。")
        }
        info["sha256"] = sha
        info["size"] = bytes.count
        let encoded = try JSONSerialization.data(withJSONObject: info)
        lock.lock()
        defer { lock.unlock() }
        if let old = staged, old.fingerprint != sha {
            try? FileManager.default.removeItem(at: staging.appendingPathComponent(old.fingerprint + ".jar"))
        }
        staged = Inspection(fingerprint: sha, md5: md5, classes: Set(classes))
        return String(decoding: encoded, as: UTF8.self)
    }

    private func persist(_ updated: [String: Record]) throws {
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        try JSONEncoder().encode(updated).write(to: directory.appendingPathComponent("bindings.json"), options: .atomic)
        records = updated
        let hashes = Set(updated.values.map { $0.sha256 })
        let files = try? FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: nil)
        for file in files ?? [] where file.pathExtension == "jar" && !hashes.contains(file.deletingPathExtension().lastPathComponent) {
            try? FileManager.default.removeItem(at: file)
        }
    }

    func enable(_ sha: String, bindings: [String]) throws -> [String] {
        lock.lock()
        defer { lock.unlock() }
        guard let checked = staged, checked.fingerprint == sha, !bindings.isEmpty, bindings.count <= 512 else {
            throw Failure("检查记录已失效，请重新选择文件。")
        }
        let file = staging.appendingPathComponent(sha + ".jar")
        let data = try Data(contentsOf: file)
        guard Self.hash(data) == sha else { throw Failure("文件在检查后发生变化。") }
        var next = records
        var removed = [String]()
        for input in bindings {
            let site = try Self.decode(input)
            guard checked.classes.contains(site.className), site.md5.isEmpty || site.md5.lowercased() == checked.md5 else {
                throw Failure("插件类名或文件校验值与片源不符。")
            }
            for (key, record) in records where record.source == site.sourceId {
                removed.append(key)
                next.removeValue(forKey: key)
            }
            next[Self.scope(input)] = Record(source: site.sourceId, subscription: site.subscriptionId, sha256: sha,
                                             entry: site.className, subscriptionOrigin: site.subscriptionOrigin)
        }
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
        try data.write(to: directory.appendingPathComponent(sha + ".jar"), options: .atomic)
        try persist(next)
        staged = nil
        try? FileManager.default.removeItem(at: file)
        return removed
    }

    func revoke(source: Int, subscription: Int) throws -> [String] {
        lock.lock()
        defer { lock.unlock() }
        let removed = records.filter { _, record in
            (source > 0 && record.source == source) || (subscription > 0 && record.subscription == subscription)
                || (source == 0 && subscription == 0)
        }
        if !removed.isEmpty { try persist(records.filter { removed[$0.key] == nil }) }
        return Array(removed.keys)
    }
}
