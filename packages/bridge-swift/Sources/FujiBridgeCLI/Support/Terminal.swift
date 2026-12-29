import Foundation
import FujiBridgeCore

/// Parsed command line: positionals, `--key value` options and `--flag` switches.
struct Arguments {
    private(set) var positional: [String] = []
    private var options: [String: String] = [:]
    private var flags: Set<String> = []

    /// `valueOptions` names the options that take a value; every other `--name` is a flag.
    init(_ arguments: [String], valueOptions: Set<String>) throws {
        var index = 0
        while index < arguments.count {
            let argument = arguments[index]
            if argument.hasPrefix("--") {
                let name = String(argument.dropFirst(2))
                if valueOptions.contains(name) {
                    guard index + 1 < arguments.count else { throw UsageError("--\(name) braucht einen Wert") }
                    options[name] = arguments[index + 1]
                    index += 1
                } else {
                    flags.insert(name)
                }
            } else {
                positional.append(argument)
            }
            index += 1
        }
    }

    func value(_ name: String) -> String? { options[name] }
    func has(_ flag: String) -> Bool { flags.contains(flag) }

    func positional(_ index: Int, _ label: String) throws -> String {
        guard index < positional.count else { throw UsageError("\(label) fehlt") }
        return positional[index]
    }
}

struct UsageError: Error {
    var message: String
    init(_ message: String) { self.message = message }
}

enum Terminal {
    static func out(_ text: String = "") { print(text) }

    static func err(_ text: String) {
        FileHandle.standardError.write(Data((text + "\n").utf8))
    }

    static var isInteractive: Bool { isatty(STDIN_FILENO) == 1 }

    /// Asks for an exact word on an interactive terminal; false without a terminal.
    static func confirm(_ prompt: String, word: String) -> Bool {
        guard isInteractive else { return false }
        Swift.print(prompt, terminator: " ")
        return readLine()?.trimmingCharacters(in: .whitespaces) == word
    }

    static func hex(_ value: Int, digits: Int = 4) -> String { String(format: "0x%0\(digits)X", value) }

    /// Shows only the last four characters: output gets pasted into chats and issues.
    static func masked(_ serial: String) -> String {
        serial.count <= 4 ? serial : String(repeating: "•", count: serial.count - 4) + serial.suffix(4)
    }
}

enum Files {
    static func read(_ path: String) throws -> Data {
        do {
            return try Data(contentsOf: URL(fileURLWithPath: path))
        } catch {
            throw UsageError("\(path) lässt sich nicht lesen: \(error.localizedDescription)")
        }
    }

    static func write(_ data: Data, to url: URL) throws {
        try FileManager.default.createDirectory(at: url.deletingLastPathComponent(), withIntermediateDirectories: true)
        try data.write(to: url, options: .withoutOverwriting)
    }

    static func timestamp(_ date: Date = Date()) -> String {
        let formatter = DateFormatter()
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.dateFormat = "yyyy-MM-dd_HH-mm-ss"
        return formatter.string(from: date)
    }

    /// Looks for `relativePath` in the current directory and its parents.
    static func findUpwards(_ relativePath: String) -> URL? {
        var directory = URL(fileURLWithPath: FileManager.default.currentDirectoryPath)
        while true {
            let candidate = directory.appendingPathComponent(relativePath)
            if FileManager.default.fileExists(atPath: candidate.path) { return candidate }
            let parent = directory.deletingLastPathComponent()
            if parent.path == directory.path { return nil }
            directory = parent
        }
    }

    /// The newest `.dat` in a directory, for "what changed since the last backup?".
    static func newestBackup(in directory: URL) -> URL? {
        let items = (try? FileManager.default.contentsOfDirectory(at: directory, includingPropertiesForKeys: [.contentModificationDateKey])) ?? []
        return items
            .filter { $0.pathExtension.lowercased() == "dat" }
            .max { modified($0) < modified($1) }
    }

    private static func modified(_ url: URL) -> Date {
        (try? url.resourceValues(forKeys: [.contentModificationDateKey]).contentModificationDate) ?? .distantPast
    }
}

enum USBProbe {
    /// Whether any Fujifilm device is on USB at all, whatever its mode (ioreg shows the vendor id in decimal).
    static func fujifilmOnUSB() -> Bool {
        let process = Process()
        process.executableURL = URL(fileURLWithPath: "/usr/sbin/ioreg")
        process.arguments = ["-p", "IOUSB", "-l", "-w0"]
        let pipe = Pipe()
        process.standardOutput = pipe
        process.standardError = FileHandle.nullDevice
        do { try process.run() } catch { return false }
        let output = pipe.fileHandleForReading.readDataToEndOfFile()
        process.waitUntilExit()
        return String(decoding: output, as: UTF8.self).contains("\"idVendor\" = \(CameraBrowser.fujifilmVendorID)")
    }
}
