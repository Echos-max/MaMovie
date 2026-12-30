import ExpoModulesCore
import Foundation

public final class MarcoWebMediaModule: Module {
  @MainActor private var probes: [String: MarcoWebMediaProbe] = [:]
  private struct Options: Decodable {
    let adHosts: [String]
    let rules: [MarcoWebMediaRule]
    let headers: [String: String]
    let detect: Bool?
  }

  public func definition() -> ModuleDefinition {
    Name("MarcoWebMedia")

    AsyncFunction("probe") { (address: String, id: String, milliseconds: Int, promise: Promise) in
      Task { @MainActor in self.start(address, id, milliseconds, [], promise) }
    }

    AsyncFunction("probeWithAdHosts") { (address: String, id: String, milliseconds: Int, adHosts: [String], promise: Promise) in
      Task { @MainActor in self.start(address, id, milliseconds, adHosts, promise) }
    }

    AsyncFunction("probeWithOptions") { (address: String, id: String, milliseconds: Int, options: String, promise: Promise) in
      let decoded = options.utf8.count <= 128 * 1024 ? try? JSONDecoder().decode(Options.self, from: Data(options.utf8)) : nil
      Task { @MainActor in
        self.start(address, id, milliseconds, decoded?.adHosts ?? [], promise,
                   rules: Array((decoded?.rules ?? []).prefix(32)), headers: decoded?.headers ?? [:], detect: decoded?.detect ?? false)
      }
    }

    AsyncFunction("probeInteractively") { (address: String, id: String, options: String, promise: Promise) in
      let decoded = options.utf8.count <= 128 * 1024 ? try? JSONDecoder().decode(Options.self, from: Data(options.utf8)) : nil
      Task { @MainActor in
        guard self.interactiveID == nil, let decoded else { promise.resolve(nil); return }
        self.start(address, id, 90_000, decoded.adHosts, promise,
                   rules: Array(decoded.rules.prefix(32)), headers: decoded.headers, interactive: true)
      }
    }

    AsyncFunction("cancel") { (id: String) in
      Task { @MainActor in self.probes[id]?.stop() }
    }

    OnDestroy {
      Task { @MainActor in
        for probe in Array(self.probes.values) { probe.stop() }
      }
    }
  }

  @MainActor private var interactiveID: String?

  @MainActor
  private func start(_ address: String, _ id: String, _ milliseconds: Int, _ adHosts: [String], _ promise: Promise,
                     rules: [MarcoWebMediaRule] = [], headers: [String: String] = [:], detect: Bool = false,
                     interactive: Bool = false) {
    guard probes[id] == nil, probes.count < 2, id.utf8.count <= 64,
          let url = MarcoWebMediaProbe.publicAddress(URL(string: address)) else {
      promise.resolve(nil)
      return
    }
    let normalized = adHosts.prefix(256).filter { !$0.isEmpty && $0.utf8.count <= 253 }.map { $0.lowercased() }
    if interactive { interactiveID = id }
    let timeout = interactive ? milliseconds : min(max(milliseconds, 100), 8_000)
    probes[id] = MarcoWebMediaProbe(address: url, milliseconds: timeout, adHosts: normalized, rules: rules,
                                   headers: headers, detect: detect, interactive: interactive) { [weak self] result in
      self?.probes.removeValue(forKey: id)
      if self?.interactiveID == id { self?.interactiveID = nil }
      promise.resolve(result)
    }
  }
}
