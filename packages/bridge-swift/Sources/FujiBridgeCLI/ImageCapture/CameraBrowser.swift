import Foundation
import FujiBridgeCore
@preconcurrency import ImageCaptureCore

/// Watches USB for Fujifilm cameras through ImageCaptureCore and hands out one `FujiCamera` per attached body.
/// Start it once per process on the main thread; the main run loop must keep running for its callbacks.
@MainActor
final class CameraBrowser: NSObject, CameraProvider {
    /// Fujifilm's USB vendor id (1227).
    nonisolated static let fujifilmVendorID = 0x04CB
    static let pollInterval: Duration = .milliseconds(200)

    private let browser = ICDeviceBrowser()
    private var attached: [(device: ICCameraDevice, transport: ImageCaptureTransport, camera: FujiCamera)] = []
    private var isStarted = false

    /// Called with the camera's name when a Fujifilm camera arrives (true) or leaves (false).
    var onChange: ((String, Bool) -> Void)?

    func start() {
        guard !isStarted else { return }
        isStarted = true
        browser.delegate = self
        let mask = ICDeviceTypeMask.camera.rawValue | ICDeviceLocationTypeMask.local.rawValue
        browser.browsedDeviceTypeMask = ICDeviceTypeMask(rawValue: mask) ?? .camera
        browser.start()
    }

    /// Every camera ImageCaptureCore sees, Fujifilm or not, for diagnosis.
    var allDeviceNames: [String] {
        (browser.devices ?? []).map { "\($0.name ?? "Gerät") (USB \(String(format: "0x%04X", $0.usbVendorID)))" }
    }

    var firstCameraName: String? { attached.first?.device.name }

    func camera(waitingUpTo timeout: Duration) async -> FujiCamera? {
        start()
        let deadline = ContinuousClock.now + timeout
        while true {
            if let first = attached.first { return first.camera }
            if ContinuousClock.now >= deadline { return nil }
            try? await Task.sleep(for: Self.pollInterval)
        }
    }

    private func add(_ device: ICDevice) {
        guard let camera = device as? ICCameraDevice, camera.usbVendorID == Self.fujifilmVendorID,
              !attached.contains(where: { $0.device === camera }) else { return }
        let transport = ImageCaptureTransport(device: camera)
        attached.append((camera, transport, FujiCamera(transport: transport, media: transport)))
        onChange?(camera.name ?? "Fujifilm-Kamera", true)
    }

    private func remove(_ device: ICDevice) {
        guard let index = attached.firstIndex(where: { $0.device === device }) else { return }
        attached[index].transport.deviceWasRemoved()
        attached.remove(at: index)
        onChange?(device.name ?? "Fujifilm-Kamera", false)
    }
}

// ImageCaptureCore calls the browser delegate on the main thread (ICDeviceBrowser.h).
extension CameraBrowser: ICDeviceBrowserDelegate {
    nonisolated func deviceBrowser(_ browser: ICDeviceBrowser, didAdd device: ICDevice, moreComing: Bool) {
        MainActor.assumeIsolated { add(device) }
    }

    nonisolated func deviceBrowser(_ browser: ICDeviceBrowser, didRemove device: ICDevice, moreGoing: Bool) {
        MainActor.assumeIsolated { remove(device) }
    }
}
