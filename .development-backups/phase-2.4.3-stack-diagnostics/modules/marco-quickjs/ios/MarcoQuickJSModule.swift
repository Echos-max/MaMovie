import Dispatch
import ExpoModulesCore
import Foundation

private final class MarcoQuickJSSessionHandle {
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

      let sessionId = UUID().uuidString
      let handle = MarcoQuickJSSessionHandle(session: pointer)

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

    AsyncFunction("cancel") { (sessionId: String) -> Bool in
      guard let handle = self.sessionHandle(for: sessionId) else {
        return false
      }

      return handle.withSession { session in
        MarcoQuickJSCancel(session)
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