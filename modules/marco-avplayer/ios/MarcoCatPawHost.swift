import CryptoKit
import Darwin
import Foundation

actor MarcoCatPawHost {
  static let shared = MarcoCatPawHost()
  private static var library: URL? {
    Bundle.main.privateFrameworksURL?.appendingPathComponent("NodeMobile.framework/NodeMobile")
  }
  static var available: Bool { library.map { FileManager.default.fileExists(atPath: $0.path) } ?? false }

  private struct Control: Codable { let port: Int; let wake: String? }
  private struct Connection { let port: Int; let token: String; let control: URL }
  private var connection: Task<Connection, Error>?
  private var reconnection: Task<Void, Error>?
  private var cachedBundles: [String: URL] = [:]
  private var verifiedRevisions: Set<String> = []
  private var downloads: [String: Task<URL, Error>] = [:]

  private let root = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
    .appendingPathComponent("MarcoCatPaw", isDirectory: true)
  private let session: URLSession = {
    let config = URLSessionConfiguration.ephemeral
    config.httpShouldSetCookies = false
    config.timeoutIntervalForRequest = 18
    config.timeoutIntervalForResource = 30
    return URLSession(configuration: config, delegate: MarcoCatPawRedirectPolicy(), delegateQueue: nil)
  }()

  func invoke(address: String, scope: String, input: String) async throws -> String {
    guard Self.available else { throw Self.failure("当前安装包没有 CatPawOpen Node 运行时。") }
    guard input.utf8.count <= 128 * 1024,
          var requestBody = try JSONSerialization.jsonObject(with: Data(input.utf8)) as? [String: Any],
          let address = MarcoWebMediaProbe.publicAddress(URL(string: address)) else {
      throw Self.failure("CatPawOpen 请求参数无效。")
    }
    let discovering = requestBody["operation"] as? String == "config"
    let revision = requestBody.removeValue(forKey: "revision") as? String
    let key = address.absoluteString + "\n" + scope
    let bundle = try await prepare(address: address, key: key, revision: revision, refresh: discovering)
    requestBody["bundle"] = bundle.path
    let runtime = try await start()
    var request = URLRequest(url: URL(string: "http://127.0.0.1:\(runtime.port)/invoke")!)
    request.httpMethod = "POST"
    request.setValue("Bearer " + runtime.token, forHTTPHeaderField: "Authorization")
    request.setValue("application/json", forHTTPHeaderField: "Content-Type")
    request.httpBody = try JSONSerialization.data(withJSONObject: requestBody)
    request.timeoutInterval = 29
    let (data, response) = try await requestSource(request, runtime: runtime)
    let http = response as? HTTPURLResponse
    if let header = http?.value(forHTTPHeaderField: "X-Marco-Upstream-Status"),
       let upstreamStatus = Int(header), (400...599).contains(upstreamStatus) {
      throw Self.failure("CatPawOpen ???????HTTP \(upstreamStatus)??")
    }
    guard http?.statusCode == 200, data.count <= 8 * 1024 * 1024,
          let result = String(data: data, encoding: .utf8) else {
      throw Self.failure("CatPawOpen 源没有返回有效的点播数据。")
    }
    if discovering {
      guard var payload = try JSONSerialization.jsonObject(with: data) as? [String: Any],
            let video = payload["video"] as? [String: Any], let sites = video["sites"] as? [Any], !sites.isEmpty else {
        throw Self.failure("CatPawOpen 未返回点播配置。")
      }
      cachedBundles[key] = bundle
      payload["marcoBundleRevision"] = bundle.deletingPathExtension().lastPathComponent
      return String(decoding: try JSONSerialization.data(withJSONObject: payload), as: UTF8.self)
    }
    if revision == nil { cachedBundles[key] = bundle }
    return result
  }

  private func requestSource(_ request: URLRequest, runtime: Connection) async throws -> (Data, URLResponse) {
    do { return try await session.data(for: request) }
    catch let error as URLError where error.code == .cannotConnectToHost || error.code == .networkConnectionLost {
      if let reconnection { try await reconnection.value }
      else {
        let task = Task { try await Self.reopen(runtime) }
        reconnection = task
        defer { reconnection = nil }
        try await task.value
      }
      return try await session.data(for: request)
    }
  }

  private static func reopen(_ runtime: Connection) async throws {
    let nonce = UUID().uuidString
    let wake = runtime.control.appendingPathExtension("wake")
    try Data(nonce.utf8).write(to: wake)
    let deadline = ContinuousClock.now + .seconds(4)
    while ContinuousClock.now < deadline {
      if let data = try? Data(contentsOf: runtime.control), let settings = try? JSONDecoder().decode(Control.self, from: data),
         settings.port == runtime.port, settings.wake == nonce { return }
      try await Task.sleep(nanoseconds: 80_000_000)
    }
    throw failure("CatPawOpen 从后台恢复连接超时。")
  }

  private var bundleDirectory: URL { root.appendingPathComponent("bundles", isDirectory: true) }

  private func prepare(address: URL, key: String, revision: String?, refresh: Bool) async throws -> URL {
    if let revision {
      guard revision.range(of: "^[a-f0-9]{64}$", options: .regularExpression) != nil else {
        throw Self.failure("CatPawOpen 版本标识无效。")
      }
      let file = bundleDirectory.appendingPathComponent(revision + ".cjs")
      if FileManager.default.fileExists(atPath: file.path) {
        let validation = key + "\n" + revision
        if verifiedRevisions.contains(validation) { return file }
        let data = try Data(contentsOf: file, options: .mappedIfSafe)
        let configURL = Self.configFile(for: file)
        let config = FileManager.default.fileExists(atPath: configURL.path)
          ? try Data(contentsOf: configURL, options: .mappedIfSafe) : nil
        guard data.count <= 16 * 1024 * 1024, (config?.count ?? 0) <= 1024 * 1024,
              Self.revision(data, config: config, scope: key) == revision else {
          throw Self.failure("CatPawOpen 缓存与订阅版本不一致，请刷新订阅。")
        }
        if verifiedRevisions.count >= 128 { verifiedRevisions.removeAll(keepingCapacity: true) }
        verifiedRevisions.insert(validation)
        return file
      }
    } else if !refresh, let cached = cachedBundles[key], FileManager.default.fileExists(atPath: cached.path) {
      return cached
    }

    let work: Task<URL, Error>
    if let pending = downloads[key] { work = pending }
    else {
      work = Task { [self] in
        defer { downloads[key] = nil }
        return try await download(address: address, scope: key)
      }
      downloads[key] = work
    }
    let file = try await work.value
    if let revision, file.deletingPathExtension().lastPathComponent != revision {
      throw Self.failure("片源脚本已有更新，请刷新订阅后重新打开。")
    }
    return file
  }

  private func download(address: URL, scope: String) async throws -> URL {
    var script = address
    var checksum: String?
    if address.path.lowercased().hasSuffix(".js.md5") {
      let data = try await download(address, limit: 128)
      checksum = String(data: data, encoding: .utf8)?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
      guard checksum?.range(of: "^[0-9a-f]{32}$", options: .regularExpression) != nil,
            var components = URLComponents(url: address, resolvingAgainstBaseURL: false) else {
        throw Self.failure("CatPawOpen 校验文件格式无效。")
      }
      components.percentEncodedPath.removeLast(4)
      guard let url = components.url else { throw Self.failure("CatPawOpen 脚本地址无效。") }
      script = url
    }
    let data = try await download(script, limit: 16 * 1024 * 1024)
    if let checksum, Self.hex(Insecure.MD5.hash(data: data)) != checksum {
      throw Self.failure("CatPawOpen 脚本与公布的校验值不一致。")
    }
    guard let text = String(data: data, encoding: .utf8), text.contains("catServerFactory") else {
      throw Self.failure("此地址未返回 CatPawOpen 脚本。")
    }
    let directory = bundleDirectory
    try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: true)
    let config = try await downloadCompanion(for: script)
    let file = directory.appendingPathComponent(Self.revision(data, config: config, scope: scope) + ".cjs")
    if let config, !FileManager.default.fileExists(atPath: file.path) {
      try config.write(to: Self.configFile(for: file), options: .atomic)
    }
    if !FileManager.default.fileExists(atPath: file.path) { try data.write(to: file, options: .atomic) }
    return file
  }

  private func downloadCompanion(for script: URL) async throws -> Data? {
    guard var components = URLComponents(url: script, resolvingAgainstBaseURL: false),
          components.percentEncodedPath.lowercased().hasSuffix(".js") else { return nil }
    components.percentEncodedPath.removeLast(3)
    components.percentEncodedPath += ".config.js"
    guard let url = components.url else { return nil }
    return try await downloadFile(url, limit: 1024 * 1024, optional: true)
  }

  private static func configFile(for script: URL) -> URL {
    script.deletingPathExtension().appendingPathExtension("config.cjs")
  }

  private func download(_ url: URL, limit: Int) async throws -> Data {
    guard let data = try await downloadFile(url, limit: limit, optional: false) else {
      throw Self.failure("CatPawOpen ??????")
    }
    return data
  }

  private func downloadFile(_ url: URL, limit: Int, optional: Bool) async throws -> Data? {
    let (temporary, response) = try await session.download(from: url)
    defer { try? FileManager.default.removeItem(at: temporary) }
    let status = (response as? HTTPURLResponse)?.statusCode
    if optional, status == 404 || status == 410 || status == 204 { return nil }
    let size = try temporary.resourceValues(forKeys: [.fileSizeKey]).fileSize ?? 0
    guard status == 200, size > 0, size <= limit else {
      throw Self.failure("CatPawOpen 文件下载失败或超过大小限制。")
    }
    return try Data(contentsOf: temporary, options: .mappedIfSafe)
  }

  private func start() async throws -> Connection {
    if let connection { return try await connection.value }
    let task = Task { try await Self.launch(root: root) }
    connection = task
    return try await task.value
  }

  private static func launch(root: URL) async throws -> Connection {
    typealias NodeStart = @convention(c) (Int32, UnsafeMutablePointer<UnsafeMutablePointer<CChar>?>?) -> Int32
    let resources = Bundle(for: MarcoCatPawRedirectPolicy.self)
    let host = resources.url(forResource: "MarcoCatPawHost", withExtension: "bundle").flatMap(Bundle.init(url:))
      ?? Bundle.main.url(forResource: "MarcoCatPawHost", withExtension: "bundle").flatMap(Bundle.init(url:))
    guard let entry = host?.url(forResource: "host", withExtension: "cjs"), let library,
          let handle = dlopen(library.path, RTLD_NOW), let symbol = dlsym(handle, "node_start") else {
      throw failure("当前开发包无法加载 CatPawOpen Node 主程序。")
    }
    let run = unsafeBitCast(symbol, to: NodeStart.self)
    let control = root.appendingPathComponent("control-" + UUID().uuidString + ".json")
    let token = UUID().uuidString + UUID().uuidString
    let arguments = ["node", entry.path, control.path, token]
    let thread = Thread {
      let strings = arguments.map { Array($0.utf8CString) }
      let buffer = UnsafeMutablePointer<CChar>.allocate(capacity: strings.reduce(0) { $0 + $1.count })
      defer { buffer.deallocate() }
      var argv: [UnsafeMutablePointer<CChar>?] = []
      var offset = 0
      for string in strings {
        let start = buffer.advanced(by: offset)
        start.initialize(from: string, count: string.count)
        argv.append(start)
        offset += string.count
      }
      argv.append(nil)
      _ = argv.withUnsafeMutableBufferPointer { run(Int32(arguments.count), $0.baseAddress) }
    }
    thread.name = "MarcoCatPawNode"
    thread.stackSize = 2 * 1024 * 1024
    thread.start()

    let deadline = ContinuousClock.now + .seconds(20)
    while ContinuousClock.now < deadline {
      if let data = try? Data(contentsOf: control), let settings = try? JSONDecoder().decode(Control.self, from: data),
         (1024...65535).contains(settings.port) {
        return Connection(port: settings.port, token: token, control: control)
      }
      try await Task.sleep(nanoseconds: 80_000_000)
    }
    throw failure("CatPawOpen Node 运行时启动超时。")
  }

  private static func hex<S: Sequence>(_ bytes: S) -> String where S.Element == UInt8 {
    bytes.map { String(format: "%02x", $0) }.joined()
  }

  private static func revision(_ data: Data, config: Data?, scope: String) -> String {
    var digest = SHA256()
    digest.update(data: Data(scope.utf8))
    digest.update(data: Data([0]))
    if let config {
      digest.update(data: Data([0]))
      digest.update(data: Data(SHA256.hash(data: data)))
      digest.update(data: Data(SHA256.hash(data: config)))
    } else {
      digest.update(data: data)
    }
    return hex(digest.finalize())
  }

  private static func failure(_ message: String) -> NSError {
    NSError(domain: "MarcoCatPaw", code: 1, userInfo: [NSLocalizedDescriptionKey: message])
  }
}

private final class MarcoCatPawRedirectPolicy: NSObject, URLSessionTaskDelegate {
  func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                  newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
    guard let next = request.url, next.scheme == "https", next.host == task.originalRequest?.url?.host else {
      completionHandler(nil)
      return
    }
    completionHandler(request)
  }
}
