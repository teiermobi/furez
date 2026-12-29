import Foundation
import FujiBridgeCore
@preconcurrency import ImageCaptureCore

/// PTP over ImageCaptureCore's pass-through (`requestSendPTPCommand`). ImageCaptureCore speaks PTP next to macOS's
/// `ptpcamerad` instead of fighting it for the USB interface as libusb does (ADR 0001).
///
/// One command at a time; each times out; pulling the cable fails the command in flight at once. ImageCaptureCore
/// renumbers transaction ids, so replies are matched by callback, not by id.
@MainActor
final class ImageCaptureTransport: NSObject, PTPTransport {
    nonisolated static let baseTimeout: Duration = .seconds(20)
    /// Extra time per MB of data-out (a whole settings file is ~70 KB).
    nonisolated static let timeoutPerMegabyte: Duration = .seconds(1)
    static let sessionAttempts = 5
    static let sessionRetryDelay: Duration = .milliseconds(700)
    static let sessionCloseWait: Duration = .seconds(2)

    let device: ICCameraDevice
    /// One request at a time, PTP commands and card requests alike.
    let gate = AsyncLock()
    private var transactionID: UInt32 = 1
    /// The request waiting for the camera; a pulled cable ends it at once.
    var inFlight: (any Abortable)?
    private(set) var isRemoved = false
    /// The card's files by path; kept for as long as the camera stays attached (see `MediaHandles`).
    var mediaHandles = MediaHandles()

    init(device: ICCameraDevice) {
        self.device = device
        super.init()
    }

    var displayName: String { device.name ?? "Fujifilm-Kamera" }

    func send(_ operation: PTPOperationCode, parameters: [UInt32], dataOut: Data?) async throws -> PTPReply {
        try await gate.withLock { try await self.sendNow(operation, parameters: parameters, dataOut: dataOut) }
    }

    func closeSession() async {
        _ = try? await gate.withLock { await self.closeSessionNow() }
    }

    /// Called by the browser when the camera disappears.
    func deviceWasRemoved() {
        isRemoved = true
        inFlight?.abort(.disconnected)
    }

    // MARK: - Implementation

    private func sendNow(_ operation: PTPOperationCode, parameters: [UInt32], dataOut: Data?) async throws -> PTPReply {
        guard !isRemoved else { throw BridgeError.disconnected }
        try await openSessionIfNeeded()

        let command = PTPCommand(operation: operation, parameters: parameters, transactionID: nextTransactionID()).encoded()
        let timeout = Self.timeout(forDataOut: dataOut?.count ?? 0)
        let pending = PendingReply()
        inFlight = pending
        let timer = Task {
            do { try await Task.sleep(for: timeout) } catch { return }
            pending.resolve(.failure(.timeout(operation: operation, seconds: Int(timeout.components.seconds))))
        }
        defer {
            timer.cancel()
            inFlight = nil
        }

        return try await withCheckedThrowingContinuation { continuation in
            guard pending.arm(continuation) else { return }
            // ImageCaptureCore may call back on any queue: the closure must not inherit the main actor.
            device.requestSendPTPCommand(command, outData: dataOut) { @Sendable dataIn, response, error in
                pending.resolve(Self.reply(dataIn: dataIn, response: response, errorText: error?.localizedDescription))
            }
        }
    }

    func openSessionIfNeeded() async throws {
        if device.hasOpenSession { return }
        device.delegate = self
        var lastError = ""
        for attempt in 1...Self.sessionAttempts {
            let errorText: String? = await withCheckedContinuation { continuation in
                device.requestOpenSession(options: [:]) { @Sendable error in
                    continuation.resume(returning: error.map { "\($0.localizedDescription) (\(($0 as NSError).code))" })
                }
            }
            if errorText == nil || device.hasOpenSession { return }
            lastError = errorText ?? ""
            // -9954 right after plugging in: the camera is still enumerating; waiting helps.
            if attempt < Self.sessionAttempts { try await Task.sleep(for: Self.sessionRetryDelay) }
        }
        throw BridgeError.sessionFailed(lastError)
    }

    private func closeSessionNow() async {
        guard device.hasOpenSession, !isRemoved else { return }
        let _: Void = await withCheckedContinuation { continuation in
            device.requestCloseSession(options: [:]) { @Sendable _ in continuation.resume() }
        }
        let deadline = ContinuousClock.now + Self.sessionCloseWait
        while device.hasOpenSession, ContinuousClock.now < deadline {
            try? await Task.sleep(for: .milliseconds(100))
        }
    }

    private func nextTransactionID() -> UInt32 {
        defer { transactionID &+= 1 }
        return transactionID
    }

    nonisolated static func timeout(forDataOut bytes: Int) -> Duration {
        baseTimeout + timeoutPerMegabyte * (Double(bytes) / 1_000_000)
    }

    nonisolated static func reply(dataIn: Data, response: Data, errorText: String?) -> Result<PTPReply, BridgeError> {
        do {
            let decoded = try PTPResponse.decode(response)
            return .success(PTPReply(response: decoded.code, data: dataIn))
        } catch {
            return .failure(.transport(errorText ?? "keine PTP-Antwort"))
        }
    }
}

// ImageCaptureCore requires a device delegate for sessions; the browser tracks arrival and removal, so these are empty.
extension ImageCaptureTransport: ICCameraDeviceDelegate {
    nonisolated func device(_ device: ICDevice, didCloseSessionWithError error: (any Error)?) {}
    nonisolated func didRemove(_ device: ICDevice) {}
    nonisolated func device(_ device: ICDevice, didOpenSessionWithError error: (any Error)?) {}
    nonisolated func cameraDevice(_ camera: ICCameraDevice, didAdd items: [ICCameraItem]) {}
    nonisolated func cameraDevice(_ camera: ICCameraDevice, didRemove items: [ICCameraItem]) {}
    nonisolated func cameraDevice(_ camera: ICCameraDevice, didRenameItems items: [ICCameraItem]) {}
    nonisolated func cameraDevice(_ camera: ICCameraDevice, didReceiveThumbnail thumbnail: CGImage?, for item: ICCameraItem, error: (any Error)?) {}
    nonisolated func cameraDevice(_ camera: ICCameraDevice, didReceiveMetadata metadata: [AnyHashable: Any]?, for item: ICCameraItem, error: (any Error)?) {}
    nonisolated func cameraDeviceDidChangeCapability(_ camera: ICCameraDevice) {}
    nonisolated func cameraDevice(_ camera: ICCameraDevice, didReceivePTPEvent eventData: Data) {}
    nonisolated func deviceDidBecomeReady(withCompleteContentCatalog device: ICCameraDevice) {}
    nonisolated func cameraDeviceDidRemoveAccessRestriction(_ device: ICDevice) {}
    nonisolated func cameraDeviceDidEnableAccessRestriction(_ device: ICDevice) {}
}
