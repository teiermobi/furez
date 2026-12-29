import Foundation
import FujiBridgeBluetooth
import FujiBridgeCore

/// `fuji-bridge serve`: JSON-RPC 2.0, one message per line. Requests run concurrently; `FujiCamera` serialises camera
/// access. stdout carries only protocol messages, logs go to stderr. When stdin closes (the app quit), the bridge exits.
@MainActor
struct Server {
    let browser: CameraBrowser
    let version: String

    func run() async -> Int32 {
        let output = LineWriter()
        let service = BridgeService(provider: browser, version: version, bluetooth: BluetoothSession(
            radio: BluetoothCentral(),
            note: { FileHandle.standardError.write(Data(($0 + "\n").utf8)) }
        ))

        browser.onChange = { name, attached in
            let message = BridgeService.notification(method: attached ? "camera.attached" : "camera.detached",
                                                      params: ["name": name])
            Task { await output.write(message) }
        }
        browser.start()

        do {
            for try await line in FileHandle.standardInput.bytes.lines where !line.isEmpty {
                Task {
                    if let response = await service.handle(Data(line.utf8)) { await output.write(response) }
                }
            }
        } catch {
            Terminal.err("stdin: \(error.localizedDescription)")
            return 1
        }
        return 0
    }
}

/// Writes whole lines to stdout so concurrent responses never interleave.
actor LineWriter {
    private static let newline = Data([0x0A])

    func write(_ line: Data) {
        try? FileHandle.standardOutput.write(contentsOf: line + Self.newline)
    }
}
