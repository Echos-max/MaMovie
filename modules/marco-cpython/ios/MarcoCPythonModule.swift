import Dispatch
import ExpoModulesCore
import Foundation

private enum MarcoCPythonError: LocalizedError {
    case native(String)
    case notInitialized

    var errorDescription: String? {
        switch self {
        case .native(let message):
            return message
        case .notInitialized:
            return "CPython runtime is not initialized"
        }
    }
}

public final class MarcoCPythonModule: Module {
    private let executionQueue = DispatchQueue(
        label: "com.marco.movie.cpython.execution"
    )

    private var initialized = false
    private var sessions = Set<String>()

    public func definition() -> ModuleDefinition {
        Name("MarcoCPython")

        OnDestroy {
            for sessionID in self.sessions {
                sessionID.withCString { identifier in
                    var errorMessage: UnsafeMutablePointer<CChar>?

                    _ = mc_python_destroy_session(
                        identifier,
                        &errorMessage
                    )

                    if let errorMessage {
                        mc_python_free_string(errorMessage)
                    }
                }
            }

            self.sessions.removeAll()
        }

        AsyncFunction("initialize") { (homePath: String) throws -> Bool in
            var errorMessage: UnsafeMutablePointer<CChar>?

            let success = homePath.withCString { path in
                mc_python_initialize(path, &errorMessage)
            }

            if let errorMessage {
                let message = String(cString: errorMessage)
                mc_python_free_string(errorMessage)

                if success == 0 {
                    throw MarcoCPythonError.native(message)
                }
            }

            guard success != 0 else {
                throw MarcoCPythonError.native(
                    "Unable to initialize CPython"
                )
            }

            self.initialized = true
            return true
        }
        .runOnQueue(executionQueue)

        AsyncFunction("createSession") { (sessionID: String) throws -> Bool in
            guard self.initialized else {
                throw MarcoCPythonError.notInitialized
            }

            var errorMessage: UnsafeMutablePointer<CChar>?

            let success = sessionID.withCString { identifier in
                mc_python_create_session(identifier, &errorMessage)
            }

            if let errorMessage {
                let message = String(cString: errorMessage)
                mc_python_free_string(errorMessage)

                if success == 0 {
                    throw MarcoCPythonError.native(message)
                }
            }

            guard success != 0 else {
                throw MarcoCPythonError.native(
                    "Unable to create Python session"
                )
            }

            self.sessions.insert(sessionID)
            return true
        }
        .runOnQueue(executionQueue)

        AsyncFunction("evaluate") {
            (sessionID: String, source: String, timeoutMs: Int) throws -> [String: String] in

            guard self.initialized else {
                throw MarcoCPythonError.notInitialized
            }

            var output: UnsafeMutablePointer<CChar>?
            var errorMessage: UnsafeMutablePointer<CChar>?

            let success = sessionID.withCString { identifier in
                source.withCString { code in
                    mc_python_evaluate(
                        identifier,
                        code,
                        Int32(max(100, min(timeoutMs, 60000))),
                        &output,
                        &errorMessage
                    )
                }
            }

            let outputText: String

            if let output {
                outputText = String(cString: output)
                mc_python_free_string(output)
            } else {
                outputText = ""
            }

            if let errorMessage {
                let message = String(cString: errorMessage)
                mc_python_free_string(errorMessage)

                if success == 0 {
                    throw MarcoCPythonError.native(message)
                }
            }

            guard success != 0 else {
                throw MarcoCPythonError.native(
                    "Python execution failed"
                )
            }

            return ["output": outputText]
        }
        .runOnQueue(executionQueue)

        AsyncFunction("destroySession") {
            (sessionID: String) throws -> Bool in

            guard self.initialized else {
                throw MarcoCPythonError.notInitialized
            }

            var errorMessage: UnsafeMutablePointer<CChar>?

            let success = sessionID.withCString { identifier in
                mc_python_destroy_session(identifier, &errorMessage)
            }

            if let errorMessage {
                let message = String(cString: errorMessage)
                mc_python_free_string(errorMessage)

                if success == 0 {
                    throw MarcoCPythonError.native(message)
                }
            }

            guard success != 0 else {
                throw MarcoCPythonError.native(
                    "Unable to destroy Python session"
                )
            }

            self.sessions.remove(sessionID)
            return true
        }
        .runOnQueue(executionQueue)
    }
}
