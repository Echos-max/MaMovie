import Dispatch
import ExpoModulesCore
import Foundation
import Darwin
import CoreFoundation


private let marcoQuickJSHTTPRequestHandler: MarcoQuickJSHTTPRequestHandler = {
  context,
  requestJSON,
  responseJSON in

  guard
    let context,
    let requestJSON,
    let responseJSON
  else {
    return -1
  }

  let handle = Unmanaged<MarcoQuickJSSessionHandle>
    .fromOpaque(context)
    .takeUnretainedValue()
  let requestText = String(cString: requestJSON)
  let responseText = MarcoQuickJSModule.handleSynchronousHTTPRequest(requestText, client: handle.client)

  guard let responsePointer = strdup(responseText) else {
    return -1
  }

  responseJSON.pointee = responsePointer
  return 0
}

private final class MarcoQuickJSRedirectPolicy: NSObject, URLSessionTaskDelegate {
  func urlSession(_ session: URLSession, task: URLSessionTask,
                  willPerformHTTPRedirection response: HTTPURLResponse,
                  newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
    guard let next = request.url, let old = response.url,
          let scheme = next.scheme?.lowercased(), ["http", "https"].contains(scheme),
          next.host != nil, next.user == nil, next.password == nil,
          !(old.scheme == "https" && scheme != "https") else {
      completionHandler(nil); return
    }
    var safe = request
    if old.host?.lowercased() != next.host?.lowercased() || old.port != next.port || old.scheme != next.scheme {
      guard ["GET", "HEAD"].contains(task.currentRequest?.httpMethod ?? "GET"),
            ["GET", "HEAD"].contains(request.httpMethod ?? "GET") else { completionHandler(nil); return }
      let allowed = Set(["accept", "accept-language", "user-agent", "range"])
      for name in (safe.allHTTPHeaderFields ?? [:]).keys where !allowed.contains(name.lowercased()) {
        safe.setValue(nil, forHTTPHeaderField: name)
      }
      safe.httpShouldHandleCookies = false
    }
    completionHandler(safe)
  }
}

private final class MarcoQuickJSSessionHandle {
  let client = URLSession(configuration: .ephemeral, delegate: MarcoQuickJSRedirectPolicy(), delegateQueue: nil)
  private let condition = NSCondition()
  private var session: OpaquePointer?
  private var activeOperations = 0
  private var isClosing = false

  init(session: OpaquePointer) {
    self.session = session
  }

  func withSession<T>(_ operation: (OpaquePointer) -> T) -> T? {
    condition.lock()

    guard !isClosing, let session else {
      condition.unlock()
      return nil
    }

    activeOperations += 1
    condition.unlock()

    defer {
      condition.lock()
      activeOperations -= 1

      if activeOperations == 0 {
        condition.broadcast()
      }

      condition.unlock()
    }

    return operation(session)
  }

  func close() {
    condition.lock()
    isClosing = true

    while activeOperations > 0 {
      condition.wait()
    }

    let session = self.session
    self.session = nil
    condition.unlock()

    if let session {
      client.invalidateAndCancel()
      MarcoQuickJSDestroySession(session)
    }
  }
}

public final class MarcoQuickJSModule: Module {
  private let executionQueueKey = DispatchSpecificKey<UInt8>()

  private lazy var executionQueue: DispatchQueue = {
    let queue = DispatchQueue(
      label: "com.marco.movie.quickjs.execution",
      qos: .userInitiated
    )
    queue.setSpecific(key: executionQueueKey, value: 1)
    return queue
  }()

  private let sessionsLock = NSLock()
  private var sessions: [String: MarcoQuickJSSessionHandle] = [:]

  public func definition() -> ModuleDefinition {
    Name("MarcoQuickJS")

    OnDestroy { [weak self] in
      self?.destroyAllSessions()
    }

    AsyncFunction("createSession") { () throws -> String in
      guard let pointer = MarcoQuickJSCreateSession(0, 0) else {
        throw NSError(
          domain: "MarcoQuickJS",
          code: 1,
          userInfo: [
            NSLocalizedDescriptionKey: "Unable to create QuickJS session."
          ]
        )
      }

      let handle = MarcoQuickJSSessionHandle(session: pointer)
      MarcoQuickJSSetHTTPRequestHandler(
        pointer,
        marcoQuickJSHTTPRequestHandler,
        Unmanaged.passUnretained(handle).toOpaque()
      )

      let sessionId = UUID().uuidString

      self.sessionsLock.lock()
      self.sessions[sessionId] = handle
      self.sessionsLock.unlock()

      return sessionId
    }.runOnQueue(executionQueue)

    AsyncFunction("evaluate") {
      (
        sessionId: String,
        source: String,
        timeoutMs: Double
      ) throws -> [String: Any] in

      guard timeoutMs.isFinite,
            timeoutMs >= 1,
            timeoutMs <= 120_000 else {
        throw NSError(
          domain: "MarcoQuickJS",
          code: 2,
          userInfo: [
            NSLocalizedDescriptionKey:
              "timeoutMs must be between 1 and 120000 milliseconds."
          ]
        )
      }

      let boundedTimeoutMs = UInt64(timeoutMs.rounded(.up))
      let sourceLength = source.utf8.count

      guard sourceLength <= 2 * 1024 * 1024 else {
        throw NSError(
          domain: "MarcoQuickJS",
          code: 5,
          userInfo: [
            NSLocalizedDescriptionKey:
              "JavaScript source exceeds the 2 MiB size limit."
          ]
        )
      }

      guard let handle = self.sessionHandle(for: sessionId) else {
        throw NSError(
          domain: "MarcoQuickJS",
          code: 3,
          userInfo: [
            NSLocalizedDescriptionKey: "QuickJS session was not found."
          ]
        )
      }

      guard let response = handle.withSession({ session -> [String: Any] in
        var resultPointer: UnsafeMutablePointer<CChar>?
        var messagePointer: UnsafeMutablePointer<CChar>?

        defer {
          MarcoQuickJSFreeString(resultPointer)
          MarcoQuickJSFreeString(messagePointer)
        }

        let status = source.withCString { sourcePointer in
          MarcoQuickJSEvaluate(
            session,
            sourcePointer,
            sourceLength,
            boundedTimeoutMs,
            &resultPointer,
            &messagePointer
          )
        }

        var response: [String: Any] = [
          "status": Int(status.rawValue)
        ]

        if let resultPointer {
          response["result"] = String(cString: resultPointer)
        }

        if let messagePointer {
          response["message"] = String(cString: messagePointer)
        }

        return response
      }) else {
        throw NSError(
          domain: "MarcoQuickJS",
          code: 4,
          userInfo: [
            NSLocalizedDescriptionKey: "QuickJS session is closing."
          ]
        )
      }

      return response
    }.runOnQueue(executionQueue)

    AsyncFunction("evaluateModule") {
      (
        sessionId: String,
        source: String,
        moduleURL: String,
        timeoutMs: Double
      ) throws -> [String: Any] in

      guard timeoutMs.isFinite,
            timeoutMs >= 1,
            timeoutMs <= 120_000 else {
        throw NSError(
          domain: "MarcoQuickJS",
          code: 2,
          userInfo: [
            NSLocalizedDescriptionKey:
              "timeoutMs must be between 1 and 120000 milliseconds."
          ]
        )
      }
      guard let parsedURL = URL(string: moduleURL),
            let scheme = parsedURL.scheme?.lowercased(),
            scheme == "http" || scheme == "https" else {
        throw NSError(
          domain: "MarcoQuickJS",
          code: 6,
          userInfo: [
            NSLocalizedDescriptionKey: "ES Module entry URL must use HTTP or HTTPS."
          ]
        )
      }
      let sourceLength = source.utf8.count
      guard sourceLength <= 2 * 1024 * 1024 else {
        throw NSError(
          domain: "MarcoQuickJS",
          code: 5,
          userInfo: [
            NSLocalizedDescriptionKey: "JavaScript source exceeds the 2 MiB size limit."
          ]
        )
      }
      guard let handle = self.sessionHandle(for: sessionId) else {
        throw NSError(
          domain: "MarcoQuickJS",
          code: 3,
          userInfo: [NSLocalizedDescriptionKey: "QuickJS session was not found."]
        )
      }
      guard let response = handle.withSession({ session -> [String: Any] in
        var resultPointer: UnsafeMutablePointer<CChar>?
        var messagePointer: UnsafeMutablePointer<CChar>?
        defer {
          MarcoQuickJSFreeString(resultPointer)
          MarcoQuickJSFreeString(messagePointer)
        }
        let status = source.withCString { sourcePointer in
          moduleURL.withCString { urlPointer in
            MarcoQuickJSEvaluateModule(
              session,
              sourcePointer,
              sourceLength,
              urlPointer,
              UInt64(timeoutMs.rounded(.up)),
              &resultPointer,
              &messagePointer
            )
          }
        }
        var response: [String: Any] = ["status": Int(status.rawValue)]
        if let resultPointer { response["result"] = String(cString: resultPointer) }
        if let messagePointer { response["message"] = String(cString: messagePointer) }
        return response
      }) else {
        throw NSError(
          domain: "MarcoQuickJS",
          code: 4,
          userInfo: [NSLocalizedDescriptionKey: "QuickJS session is closing."]
        )
      }
      return response
    }.runOnQueue(executionQueue)

    AsyncFunction("cancel") { (sessionId: String) -> Bool in
      guard let handle = self.sessionHandle(for: sessionId) else {
        return false
      }

      return handle.withSession { session in
        MarcoQuickJSCancel(session)
        handle.client.getAllTasks { tasks in tasks.forEach { $0.cancel() } }
        return true
      } ?? false
    }

    AsyncFunction("destroySession") { (sessionId: String) throws -> Bool in
      self.sessionsLock.lock()
      let handle = self.sessions.removeValue(forKey: sessionId)
      self.sessionsLock.unlock()

      guard let handle else {
        return false
      }

      handle.close()
      return true
    }.runOnQueue(executionQueue)
  }

  fileprivate static func handleSynchronousHTTPRequest(_ requestJSON: String, client: URLSession) -> String {
    func encode(_ object: [String: Any]) -> String {
      guard
        let data = try? JSONSerialization.data(
          withJSONObject: object,
          options: [.fragmentsAllowed, .sortedKeys]
        ),
        let text = String(data: data, encoding: .utf8)
      else {
        return "{\"ok\":false,\"status\":0,\"error\":\"Unable to serialize HTTP response.\",\"body\":\"\"}"
      }
      return text
    }

    guard
      let requestData = requestJSON.data(using: .utf8),
      let root = try? JSONSerialization.jsonObject(with: requestData) as? [String: Any],
      let urlText = root["url"] as? String,
      let url = URL(string: urlText),
      let scheme = url.scheme?.lowercased(),
      scheme == "http" || scheme == "https",
      url.host != nil, url.user == nil, url.password == nil
    else {
      return encode([
        "ok": false,
        "status": 0,
        "error": "Only valid HTTP/HTTPS URLs are allowed.",
        "body": ""
      ])
    }

    let options = root["options"] as? [String: Any] ?? [:]
    let method = (options["method"] as? String ?? "GET").uppercased()
    let timeoutMs = (options["timeoutMs"] as? NSNumber)?.doubleValue
      ?? ((options["timeout"] as? NSNumber)?.doubleValue ?? 15.0) * 1000.0
    let boundedTimeout = min(max(timeoutMs.isFinite ? timeoutMs / 1000.0 : 15.0, 0.05), 20.0)

    var urlRequest = URLRequest(
      url: url,
      cachePolicy: .reloadIgnoringLocalCacheData,
      timeoutInterval: boundedTimeout
    )
    urlRequest.httpMethod = method
    urlRequest.httpShouldHandleCookies = options["cookies"] as? Bool ?? true
    urlRequest.setValue(
      "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1",
      forHTTPHeaderField: "User-Agent"
    )
    urlRequest.setValue("*/*", forHTTPHeaderField: "Accept")

    if let headers = options["headers"] as? [String: Any] {
      for (key, value) in headers {
        if let text = value as? String, !key.contains("\r"), !key.contains("\n") {
          urlRequest.setValue(
            text.replacingOccurrences(of: "\r", with: "").replacingOccurrences(of: "\n", with: ""),
            forHTTPHeaderField: key
          )
        }
      }
    }

    if let base64 = options["bodyBase64"] as? String {
      guard let binary = Data(base64Encoded: base64) else {
        return encode(["ok": false, "status": 0, "error": "Invalid base64 request body.", "body": ""])
      }
      urlRequest.httpBody = binary
    } else if let body = options["body"] as? String {
      urlRequest.httpBody = body.data(using: .utf8)
    } else if let body = options["body"], !(body is NSNull) {
      urlRequest.httpBody = try? JSONSerialization.data(
        withJSONObject: body,
        options: [.fragmentsAllowed, .sortedKeys]
      )
      if urlRequest.value(forHTTPHeaderField: "Content-Type") == nil {
        urlRequest.setValue("application/json", forHTTPHeaderField: "Content-Type")
      }
    }

    let semaphore = DispatchSemaphore(value: 0)
    var receivedData: Data?
    var receivedResponse: URLResponse?
    var requestError: Error?

    let task = client.dataTask(with: urlRequest) { data, response, error in
      receivedData = data
      receivedResponse = response
      requestError = error
      semaphore.signal()
    }
    task.resume()

    if semaphore.wait(timeout: .now() + boundedTimeout + 0.1) == .timedOut {
      task.cancel()
      return encode([
        "ok": false,
        "status": 0,
        "error": "HTTP request timed out.",
        "body": "",
        "url": url.absoluteString
      ])
    }

    if let requestError {
      return encode([
        "ok": false,
        "status": 0,
        "error": requestError.localizedDescription,
        "body": "",
        "url": url.absoluteString
      ])
    }

    guard let data = receivedData else {
      return encode([
        "ok": false,
        "status": 0,
        "error": "HTTP response body is empty.",
        "body": "",
        "url": url.absoluteString
      ])
    }

    guard data.count <= 10 * 1024 * 1024 else {
      return encode([
        "ok": false,
        "status": 0,
        "error": "HTTP response exceeds 10 MiB.",
        "body": "",
        "url": url.absoluteString
      ])
    }

    let httpResponse = receivedResponse as? HTTPURLResponse
    let status = httpResponse?.statusCode ?? 0
    var responseHeaders: [String: String] = [:]
    for (key, value) in httpResponse?.allHeaderFields ?? [:] {
      responseHeaders[String(describing: key)] = String(describing: value)
    }

    let binary = (options["buffer"] as? NSNumber)?.intValue ?? 0
    let encodingName = (options["encoding"] as? String ?? "utf-8").lowercased()
    let encoding: String.Encoding
    switch encodingName {
      case "gbk", "gb2312", "gb18030": encoding = String.Encoding(rawValue: CFStringConvertEncodingToNSStringEncoding(CFStringEncoding(CFStringEncodings.GB_18030_2000.rawValue)))
      case "latin1", "iso-8859-1": encoding = .isoLatin1
      default: encoding = .utf8
    }
    let decoded = binary == 0 ? String(data: data, encoding: encoding) : nil
    let bodyText = decoded ?? data.base64EncodedString()
    let success = (200...299).contains(status)

    return encode([
      "ok": success,
      "status": status,
      "statusText": HTTPURLResponse.localizedString(forStatusCode: status),
      "headers": responseHeaders,
      "body": bodyText,
      "bodyEncoding": decoded == nil ? "base64" : encodingName,
      "url": httpResponse?.url?.absoluteString ?? url.absoluteString
    ])
  }

  private func sessionHandle(
    for sessionId: String
  ) -> MarcoQuickJSSessionHandle? {
    sessionsLock.lock()
    defer {
      sessionsLock.unlock()
    }

    return sessions[sessionId]
  }

  private func destroyAllSessions() {
    sessionsLock.lock()
    let remainingSessions = Array(sessions.values)
    sessions.removeAll()
    sessionsLock.unlock()

    let cleanup = {
      remainingSessions.forEach { $0.close() }
    }

    if DispatchQueue.getSpecific(key: executionQueueKey) == 1 {
      cleanup()
    } else {
      executionQueue.sync(execute: cleanup)
    }
  }
}