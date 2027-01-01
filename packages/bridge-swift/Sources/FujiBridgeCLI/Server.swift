import Foundation
import FujiBridgeBluetooth
import FujiBridgeCore
import FujiBridgeWireless

/// `fuji-bridge serve`: JSON-RPC 2.0, one message per line. Requests run concurrently; `FujiCamera` serialises camera
/// access. stdout carries only protocol messages, logs go to stderr. When stdin closes (the app quit), the bridge exits.
@MainActor
struct Server {
    let browser: CameraBrowser
    let version: String

    func run() async -> Int32 {
        let output = LineWriter()
        // One after the other, so the last stage the app hears of is the last one there was.
        let (newsStream, news) = AsyncStream.makeStream(of: Data.self)
        Task { for await line in newsStream { await output.write(line) } }
        // The app may already be gone while the Mac is still on its way back from the camera's network.
        let note: @Sendable (String) -> Void = { try? FileHandle.standardError.write(contentsOf: Data(($0 + "\n").utf8)) }
        let bluetooth = BluetoothSession(radio: BluetoothCentral(note: note), note: note)
        let photos = PhotoSession(
            bluetooth: bluetooth,
            access: MacNetwork(note: note),
            note: note,
            onStage: { news.yield(BridgeService.notification(method: "photos.stage", params: ["stage": $0])) },
            onProgress: { news.yield(BridgeService.notification(method: "photos.progress", params: $0)) },
            // A window is there to be looked at: a connection that ends by itself comes back with the next question.
            attended: {}
        )
        let service = BridgeService(
            provider: browser,
            version: version,
            bluetooth: bluetooth,
            photos: photos,
            onOffer: { news.yield(BridgeService.notification(method: "bluetooth.progress", params: $0)) }
        )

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
            await photos.close()
            return 1
        }
        // The app is gone: the Mac must not stay on the camera's network.
        await photos.close()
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
