import Foundation
import UIKit

@MainActor
@objc(MarcoAetherDriving)
public protocol MarcoAetherDriving: NSObjectProtocol {
  var surface: UIView { get }
  var usable: Bool { get }
  var event: ((String, [String: Any]) -> Void)? { get set }
  func load(_ url: URL, headers: [String: String], upscale: Bool, fullDolbyVision: Bool)
  func setLayout(_ layout: String)
  func setRate(_ rate: Float)
  func setVolume(_ volume: Float)
  func play()
  func pause()
  func seek(_ seconds: Double)
  func previewFrame(_ seconds: Double) async -> String?
  func select(_ kind: String, id: Int)
  func stop()
}

@objc(MarcoStreamAudioReading)
public protocol MarcoStreamAudioReading: NSObjectProtocol, Sendable {
  func edges(_ url: URL, headers: [String: String]) -> [String: Data]?
}

enum MarcoAetherLoader {
  static var framework: Bundle? {
    guard #available(iOS 17.4, *), let root = Bundle.main.privateFrameworksURL else { return nil }
    return Bundle(url: root.appendingPathComponent("MarcoAether.framework"))
  }

  @MainActor
  static func make() -> MarcoAetherDriving? {
    guard let framework, (try? framework.loadAndReturnError()) != nil,
          let type = NSClassFromString("MarcoAetherRuntime") as? NSObject.Type,
          let runtime = type.init() as? MarcoAetherDriving, runtime.usable else { return nil }
    return runtime
  }

  static func audioReader() -> MarcoStreamAudioReading? {
    guard let framework, (try? framework.loadAndReturnError()) != nil,
          let type = NSClassFromString("MarcoStreamAudio") as? NSObject.Type else { return nil }
    return type.init() as? MarcoStreamAudioReading
  }
}
