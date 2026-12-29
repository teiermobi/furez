import Foundation

/// Numbers the files on the card. ImageCaptureCore's `ptpObjectHandle` cannot name them: on the X-E5 in
/// USB-KARTENLESER mode it was 0 for every file (measured 2026-12-22 on macOS 27.2: 40 files, one handle), so a file is
/// known by its path on the card, e.g. "DCIM/101_FUJI/DSCF0696.JPG". As with the SD-card source in Electron, a file
/// keeps its handle for as long as the camera stays attached, and a file seen for the first time gets the next number.
public struct MediaHandles: Sendable {
    private var byPath: [String: UInt32] = [:]
    private var byHandle: [UInt32: String] = [:]
    private var next: UInt32 = 1

    public init() {}

    /// The file's handle, given on first sight. Never 0.
    public mutating func handle(for path: String) -> UInt32 {
        if let known = byPath[path] { return known }
        let handle = next
        next &+= 1
        byPath[path] = handle
        byHandle[handle] = path
        return handle
    }

    /// The path a handle was given for; nil for a handle never handed out.
    public func path(for handle: UInt32) -> String? {
        byHandle[handle]
    }
}
