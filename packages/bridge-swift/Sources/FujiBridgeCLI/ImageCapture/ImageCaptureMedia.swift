import Foundation
import FujiBridgeCore
@preconcurrency import ImageCaptureCore

/// The card through ImageCaptureCore's catalog, the same way Photos and Image Capture see it. Read-only: nothing here
/// deletes, renames or changes a file on the card.
extension ImageCaptureTransport: MediaSource {
    /// How long the catalog may take to fill after the session opens. Large cards take a few seconds.
    nonisolated static let catalogWait: Duration = .seconds(30)
    nonisolated static let catalogPoll: Duration = .milliseconds(150)
    /// Base timeout per request, plus time per MB moved.
    nonisolated static let mediaTimeout: Duration = .seconds(20)
    nonisolated static let mediaTimeoutPerMegabyte: Duration = .milliseconds(400)

    func files() async throws -> [MediaFile] {
        try await gate.withLock { try await self.filesNow() }
    }

    func thumbnail(handle: UInt32, maxPixels: Int?) async throws -> Data {
        try await gate.withLock { try await self.thumbnailNow(handle: handle, maxPixels: maxPixels) }
    }

    func read(handle: UInt32, offset: Int64, length: Int) async throws -> Data {
        try await gate.withLock { try await self.readNow(handle: handle, offset: offset, length: length) }
    }

    func download(handle: UInt32, to directory: URL, as name: String) async throws -> String {
        try await gate.withLock { try await self.downloadNow(handle: handle, to: directory, as: name) }
    }

    // MARK: - Requests (call only while holding `gate`)
    // ImageCaptureCore answers on its own queue: the reply closures are @Sendable, so Swift does not treat them as
    // @MainActor (measured 2026-12-12: a download reply warned "data race detected" without it).

    private func filesNow() async throws -> [MediaFile] {
        try await openSessionIfNeeded()
        await waitForCatalog()
        return cameraFiles().map { describe($0.file, handle: mediaHandles.handle(for: $0.path)) }
    }

    private func thumbnailNow(handle: UInt32, maxPixels: Int?) async throws -> Data {
        let file = try await self.file(handle)
        let options: [ICCameraItemThumbnailOption: Any]? = maxPixels.map { [.imageSourceThumbnailMaxPixelSize: $0] }
        let name = file.name ?? "die Datei"
        return try await request(bytes: maxPixels == nil ? 0 : file.fileSize) { pending in
            file.requestThumbnailData(options: options) { @Sendable data, error in
                pending.resolve(Self.outcome(data, error, missing: "Kein Vorschaubild für \(name)"))
            }
        }
    }

    private func readNow(handle: UInt32, offset: Int64, length: Int) async throws -> Data {
        let file = try await self.file(handle)
        guard offset < file.fileSize else { return Data() }
        let count = min(Int64(length), file.fileSize - offset)
        let name = file.name ?? "der Datei"
        return try await request(bytes: count) { pending in
            file.requestReadData(atOffset: off_t(offset), length: off_t(count)) { @Sendable data, error in
                pending.resolve(Self.outcome(data, error, missing: "Keine Daten von \(name)"))
            }
        }
    }

    private func downloadNow(handle: UInt32, to directory: URL, as name: String) async throws -> String {
        let file = try await self.file(handle)
        let options: [ICDownloadOption: Any] = [
            .downloadsDirectoryURL: directory,
            .saveAsFilename: name,
            .overwrite: false,
        ]
        return try await request(bytes: file.fileSize) { pending in
            _ = file.requestDownload(options: options) { @Sendable filename, error in
                pending.resolve(Self.outcome(filename, error, missing: "Nicht gespeichert: \(name)"))
            }
        }
    }

    // MARK: - Catalog

    /// Waits until ImageCaptureCore has listed the card, or gives up and goes with what it has.
    private func waitForCatalog() async {
        let deadline = ContinuousClock.now + Self.catalogWait
        while device.contentCatalogPercentCompleted < 100, ContinuousClock.now < deadline, !isRemoved {
            try? await Task.sleep(for: Self.catalogPoll)
        }
    }

    /// Every media file with its path on the card, the RAW halves of RAW+JPEG pairs included (the catalog may list
    /// them only as sidecars). Told apart by path: `ptpObjectHandle` can be 0 for all of them (see `MediaHandles`).
    private func cameraFiles() -> [(file: ICCameraFile, path: String)] {
        var seen = Set<String>()
        var files: [(file: ICCameraFile, path: String)] = []
        for case let file as ICCameraFile in device.mediaFiles ?? [] {
            for candidate in [file] + (file.sidecarFiles ?? []).compactMap({ $0 as? ICCameraFile }) {
                let path = Self.path(of: candidate)
                if seen.insert(path).inserted { files.append((candidate, path)) }
            }
        }
        return files
    }

    private func file(_ handle: UInt32) async throws -> ICCameraFile {
        guard !isRemoved else { throw BridgeError.disconnected }
        guard let path = mediaHandles.path(for: handle) else { throw BridgeError.mediaNotFound(handle: handle) }
        try await openSessionIfNeeded()
        if let found = cameraFiles().first(where: { $0.path == path }) { return found.file }
        // A fresh session (after a restore) lists the card again; wait for it once before giving up.
        await waitForCatalog()
        guard let found = cameraFiles().first(where: { $0.path == path }) else {
            throw BridgeError.mediaNotFound(handle: handle)
        }
        return found.file
    }

    /// Where the item lies on the card, e.g. "DCIM/101_FUJI/DSCF0696.JPG".
    private static func path(of item: ICCameraItem) -> String {
        var parts = [item.name ?? ""]
        var folder = item.parentFolder
        while let current = folder, parts.count < 16 {
            parts.append(current.name ?? "")
            folder = current.parentFolder
        }
        return parts.reversed().joined(separator: "/")
    }

    /// Runs one ImageCaptureCore request with a timeout that grows with the bytes it moves.
    private func request<Value: Sendable>(bytes: Int64, _ start: (Pending<Value>) -> Void) async throws -> Value {
        guard !isRemoved else { throw BridgeError.disconnected }
        let pending = Pending<Value>()
        let timeout = Self.mediaTimeout + Self.mediaTimeoutPerMegabyte * (Double(bytes) / 1_000_000)
        inFlight = pending
        let timer = Task {
            do { try await Task.sleep(for: timeout) } catch { return }
            pending.resolve(.failure(.transport("Die Kamera liefert die Datei nicht (nach \(timeout.components.seconds) s).")))
        }
        defer {
            timer.cancel()
            inFlight = nil
        }
        start(pending)
        return try await withCheckedThrowingContinuation { continuation in
            _ = pending.arm(continuation)
        }
    }

    nonisolated private static func outcome<Value>(_ value: Value?, _ error: (any Error)?, missing: String) -> Result<Value, BridgeError> {
        if let error { return .failure(.transport(error.localizedDescription)) }
        guard let value else { return .failure(.transport(missing)) }
        return .success(value)
    }

    private func describe(_ file: ICCameraFile, handle: UInt32) -> MediaFile {
        let date = file.exifCreationDate ?? file.fileCreationDate ?? file.creationDate
        return MediaFile(
            handle: handle,
            name: file.name ?? "Datei \(handle)",
            uti: file.uti,
            size: file.fileSize,
            created: date.map { $0.formatted(.iso8601) },
            width: file.width > 0 ? file.width : nil,
            height: file.height > 0 ? file.height : nil,
            raw: file.isRaw
        )
    }
}
