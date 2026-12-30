import ExpoModulesCore

public final class MarcoCatPawModule: Module {
  public func definition() -> ModuleDefinition {
    Name("MarcoCatPaw")

    Function("available") { MarcoCatPawHost.available }

    AsyncFunction("invoke") { (address: String, scope: String, request: String) async throws -> String in
      try await MarcoCatPawHost.shared.invoke(address: address, scope: scope, input: request)
    }
  }
}
