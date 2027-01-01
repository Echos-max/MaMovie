import ExpoModulesCore
import CryptoKit
import Foundation

@_silgen_name("TVAppleRuntimeRequest")
private func marcoRuntimeRequest(_ resources: UnsafePointer<CChar>, _ request: UnsafePointer<CChar>) -> UnsafeMutablePointer<CChar>?

public final class MarcoJVMModule: Module {
    private static let logsDirectory = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
        .appendingPathComponent("MarcoJVM", isDirectory: true)
    private static let trace = logsDirectory.appendingPathComponent("marco-jvm-startup-v2.log")
    private static let javaHome = Bundle.main.bundleURL.appendingPathComponent("lib", isDirectory: true)
    private static let pluginsDirectory = javaHome.appendingPathComponent("plugins", isDirectory: true)
    private static let bundledPlugins: [BundledPlugin] = {
        guard let data = try? Data(contentsOf: pluginsDirectory.appendingPathComponent("manifest.json")) else { return [] }
        return (try? JSONDecoder().decode([BundledPlugin].self, from: data)) ?? []
    }()

    public func definition() -> ModuleDefinition {
        Name("MarcoJVM")

        AsyncFunction("readStartupProbeTrace") { () -> String in
            (try? String(contentsOf: Self.trace, encoding: .utf8)) ?? ""
        }

        AsyncFunction("runStartupProbe") { () -> Int32 in
            let response = Self.requestRuntimeObject(["command": "trim"])
            return response?["result"] is String ? 42 : 0
        }

        Function("supportsBundledPlugin") { (className: String, archiveUrl: String, expectedMd5: String) -> Bool in
            Self.bundledArchive(className, archiveUrl, expectedMd5) != nil
        }

        AsyncFunction("invokeBundledPlugin") {
            (className: String, archiveUrl: String, expectedMd5: String, extensionValue: String, operation: String,
             first: String, second: String, flag: Bool, filters: [String: String], values: [String]) throws -> String in
            guard let archive = Self.bundledArchive(className, archiveUrl, expectedMd5) else {
                throw InvocationError(message: "CSP archive is not in the app bundle manifest.")
            }
            return try Self.invoke(archive: archive, className: className, extensionValue: extensionValue,
                                   operation: operation, first: first, second: second, flag: flag, filters: filters, values: values)
        }

        Function("trustedPluginFingerprint") { (binding: String) -> String in
            MarcoPluginStore.shared.fingerprint(binding)
        }

        Function("trustedPluginEntry") { (source: Int) -> String in
            MarcoPluginStore.shared.entry(source)
        }

        Function("supportsZipExtFiles") { () -> Bool in true }

        AsyncFunction("inspectPlugin") { (location: String, expectedMd5: String) async throws -> String in
            let bytes = try await MarcoPluginStore.read(location, expected: expectedMd5)
            return try MarcoPluginStore.shared.inspect(bytes, expected: expectedMd5) { archive in
                try Self.inspectArchive(archive)
            }
        }

        AsyncFunction("enableTrustedPlugin") { (fingerprint: String, bindings: [String]) throws in
            let previous = try MarcoPluginStore.shared.enable(fingerprint, bindings: bindings)
            Self.release(previous)
        }

        AsyncFunction("revokeTrustedPlugin") { (sourceId: Int, subscriptionId: Int) throws in
            let previous = try MarcoPluginStore.shared.revoke(source: sourceId, subscription: subscriptionId)
            Self.release(previous)
        }

        AsyncFunction("invokeTrustedPlugin") {
            (binding: String, operation: String, first: String, second: String,
             flag: Bool, filters: [String: String], values: [String]) throws -> String in
            let site = try MarcoPluginStore.decode(binding)
            let archive = try MarcoPluginStore.shared.trustedFile(binding)
            guard ["home", "recommendations", "category", "search", "detail", "playback"].contains(operation) else {
                throw InvocationError(message: "Unsupported media operation.")
            }
            let extensionValue = try Self.zipExtension(site)
            return try Self.invoke(archive: archive, className: site.className, extensionValue: extensionValue,
                                   operation: operation, first: first, second: second, flag: flag, filters: filters,
                                   values: values, scope: MarcoPluginStore.scope(binding),
                                   subscriptionOrigin: MarcoPluginStore.shared.subscriptionOrigin(MarcoPluginStore.scope(binding)))
        }

        AsyncFunction("invokeBundledFixture") {
            (format: String, extensionValue: String, operation: String, first: String, second: String,
             flag: Bool, filters: [String: String], values: [String]) throws -> String in
            let archive: String
            switch format {
            case "jar": archive = "catalog-fixture.jar"
            case "dex": archive = "catalog-fixture.dex"
            case "multidex": archive = "catalog-multidex-fixture.jar"
            default: throw InvocationError(message: "Unknown JVM fixture format.")
            }
            let text = try Self.invoke(archive: Self.javaHome.appendingPathComponent(archive),
                                       className: "com.github.catvod.spider.CatalogFixture", extensionValue: extensionValue,
                                       operation: operation, first: first, second: second, flag: flag, filters: filters, values: values)
            try Self.writeProbeLog(text, named: "fixture-\(format).txt")
            return text
        }

        #if targetEnvironment(simulator)
        AsyncFunction("recordSourceProbeResult") { (passed: Bool) throws in
            try Self.writeProbeLog(passed ? "passed\n" : "failed\n", named: "csp-source-probe.txt")
        }
        #endif
    }

    private static func zipExtension(_ site: MarcoPluginStore.Binding) throws -> String {
        guard let files = site.extFiles, let revision = files.values.min() else { return site.config }
        guard revision > 0, files.count <= 2048 else {
            throw InvocationError(message: "Invalid ZIP ext attachment list.")
        }
        let prefix = "https://local-spider.invalid/__ext__/"
        let scope = "\(site.subscriptionId)-\(site.sourceId)-\(revision)"
        let cache = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
        let directory = cache
            .appendingPathComponent("MarcoZipExt", isDirectory: true)
            .appendingPathComponent(scope, isDirectory: true)
            .appendingPathComponent("files", isDirectory: true)
        let allowedRoot = directory.standardizedFileURL.resolvingSymlinksInPath().path + "/"
        guard allowedRoot.hasPrefix(cache.standardizedFileURL.resolvingSymlinksInPath().path + "/") else {
            throw InvocationError(message: "Invalid ZIP ext attachment directory.")
        }
        let invalidCharacters = CharacterSet.controlCharacters.union(CharacterSet(charactersIn: "/\\:"))
        var paths: [String: String] = [:]
        for key in files.keys {
            guard key.hasPrefix(prefix) else { throw InvocationError(message: "Invalid ZIP ext attachment URL.") }
            var url = directory
            for encoded in key.dropFirst(prefix.count).split(separator: "/", omittingEmptySubsequences: false) {
                guard let name = String(encoded).removingPercentEncoding, !name.isEmpty, name != ".", name != "..",
                      name.rangeOfCharacter(from: invalidCharacters) == nil else {
                    throw InvocationError(message: "Invalid ZIP ext attachment path.")
                }
                url.appendPathComponent(name)
            }
            let local = url.standardizedFileURL.resolvingSymlinksInPath()
            guard local.path.hasPrefix(allowedRoot),
                  try local.resourceValues(forKeys: [.isRegularFileKey]).isRegularFile == true else {
                throw InvocationError(message: "ZIP ext attachment is not available.")
            }
            paths[key] = url.absoluteString
        }
        if let location = paths[site.config] { return location }
        guard let json = try? JSONSerialization.jsonObject(with: Data(site.config.utf8)) else { return site.config }
        var changed = false
        func resolve(_ value: Any, depth: Int = 0) -> Any {
            guard depth <= 32 else { return value }
            if let text = value as? String, let path = paths[text] {
                changed = true
                return path
            }
            if let list = value as? [Any] { return list.map { resolve($0, depth: depth + 1) } }
            if let object = value as? [String: Any] { return object.mapValues { resolve($0, depth: depth + 1) } }
            return value
        }
        let resolved = resolve(json)
        guard changed else { return site.config }
        return String(decoding: try JSONSerialization.data(withJSONObject: resolved), as: UTF8.self)
    }

    private static func writeProbeLog(_ text: String, named name: String) throws {
        try FileManager.default.createDirectory(at: logsDirectory, withIntermediateDirectories: true)
        try text.write(to: logsDirectory.appendingPathComponent(name), atomically: true, encoding: .utf8)
    }

    private static func release(_ scopes: [String]) {
        guard !scopes.isEmpty else { return }
        _ = requestRuntimeObject(["command": "trim"])
    }

    private struct BundledPlugin: Decodable {
        let className: String
        let archiveUrl: String
        let file: String
        let expectedMd5: String?
    }

    private static func bundledArchive(_ className: String, _ archiveUrl: String, _ expectedMd5: String) -> URL? {
        let entries = bundledPlugins.filter { $0.className == className && $0.archiveUrl == archiveUrl }
        guard entries.count == 1, let entry = entries.first,
              (entry.expectedMd5 ?? "").lowercased() == expectedMd5.lowercased(),
              entry.file.range(of: #"^[A-Za-z0-9_-][A-Za-z0-9_.-]*\.(jar|dex)$"#, options: .regularExpression) != nil else { return nil }
        let directory = pluginsDirectory.resolvingSymlinksInPath()
        let archive = directory.appendingPathComponent(entry.file).resolvingSymlinksInPath()
        guard archive.deletingLastPathComponent().path == directory.path,
              (try? archive.resourceValues(forKeys: [.isRegularFileKey]))?.isRegularFile == true else { return nil }
        return archive
    }

    private static func invoke(archive: URL, className: String, extensionValue: String, operation: String, first: String,
                               second: String, flag: Bool, filters: [String: String], values: [String], scope: String = "",
                               subscriptionOrigin: String = "") throws -> String {
        guard filters.count <= 256, values.count <= 256 else { throw InvocationError(message: "Too many CSP arguments.") }
        let digest = try fileHash(archive)
        let storage = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0]
            .appendingPathComponent("MarcoPluginRuntime", isDirectory: true)
        let runtime = storage.appendingPathComponent("Runtimes", isDirectory: true).appendingPathComponent(digest, isDirectory: true)
        let sessionKey = scope.isEmpty ? "bundle-" + digest.prefix(24) : scope
        let session = storage.appendingPathComponent("Sessions", isDirectory: true).appendingPathComponent(sessionKey, isDirectory: true)
        var params: [String: String] = [:]
        switch operation {
        case "recommendations":
            break
        case "category":
            params["t"] = first
            params["pg"] = second.isEmpty ? "1" : second
            params["filters"] = String(data: try JSONSerialization.data(withJSONObject: filters, options: [.sortedKeys]), encoding: .utf8) ?? "{}"
        case "search":
            params["wd"] = first
            params["pg"] = second.isEmpty ? "1" : second
        case "detail":
            guard let value = values.first ?? (first.isEmpty ? nil : first) else {
                throw InvocationError(message: "CSP detail request has no video id.")
            }
            params["ids"] = value
        case "playback":
            params["flag"] = first
            params["play"] = second.isEmpty ? (values.first ?? "") : second
        case "home":
            break
        default:
            throw InvocationError(message: "Unsupported media operation.")
        }
        let shortName = className.replacingOccurrences(of: "com.github.catvod.spider.", with: "")
        let api = "csp_\(shortName)"
        let key = scope.isEmpty ? sessionKey : "binding-" + sessionKey
        let payload: [String: Any] = [
            "session": sessionKey,
            "runtime": digest,
            "runtimeCache": runtime.path,
            "jar": archive.path,
            "cache": session.path,
            "conversionCache": storage.appendingPathComponent("Converted", isDirectory: true).path,
            "profile": storage.appendingPathComponent("Profiles", isDirectory: true).appendingPathComponent(sessionKey, isDirectory: true).path,
            "api": api,
            "key": key,
            "ext": extensionValue,
            "subscription": subscriptionOrigin,
            "params": params,
            "request": UUID().uuidString,
            "deadline": operation == "playback" ? 90 : operation == "search" ? 60 : 150,
        ]
        let request = try JSONSerialization.data(withJSONObject: payload, options: [.sortedKeys])
        guard request.count <= 128 * 1024 else { throw InvocationError(message: "CSP request is too large.") }
        guard let envelope = requestRuntimeObject(request) else {
            throw InvocationError(message: "The embedded Java runtime did not return a response.")
        }
        if let error = envelope["error"] as? String {
            throw InvocationError(message: (envelope["detail"] as? String) ?? error)
        }
        guard let text = envelope["result"] as? String else {
            throw InvocationError(message: "The CSP plugin returned no content.")
        }
        return text
    }

    private static func inspectArchive(_ archive: URL) throws -> String {
        guard let envelope = requestRuntimeObject(["command": "inspect", "jar": archive.path]) else {
            throw InvocationError(message: "The embedded Java runtime did not return an inspection result.")
        }
        if let error = envelope["error"] as? String {
            throw InvocationError(message: (envelope["detail"] as? String) ?? error)
        }
        guard let report = envelope["result"] as? String else {
            throw InvocationError(message: "Plugin inspection returned no report.")
        }
        return report
    }


    private struct InvocationError: LocalizedError {
        let message: String
        var errorDescription: String? { message }
    }

    private static func fileHash(_ file: URL) throws -> String {
        let data = try Data(contentsOf: file, options: .mappedIfSafe)
        return SHA256.hash(data: data).map { String(format: "%02x", $0) }.joined()
    }

    private static func requestRuntimeObject(_ object: [String: Any]) -> [String: Any]? {
        guard JSONSerialization.isValidJSONObject(object),
              let data = try? JSONSerialization.data(withJSONObject: object, options: [.sortedKeys]) else { return nil }
        return requestRuntimeObject(data)
    }

    private static func requestRuntimeObject(_ data: Data) -> [String: Any]? {
        let request = String(decoding: data, as: UTF8.self)
        let raw: UnsafeMutablePointer<CChar>? = Bundle.main.bundleURL.path.withCString { path in
            request.withCString { input in marcoRuntimeRequest(path, input) }
        }
        guard let raw else { return nil }
        defer { free(raw) }
        guard let response = try? JSONSerialization.jsonObject(with: Data(String(cString: raw).utf8)) as? [String: Any] else { return nil }
        return response
    }
}
