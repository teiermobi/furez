import CryptoKit
import Foundation

/// Finds the camera to talk to. The real one wraps ImageCaptureCore; tests pass a fake.
public protocol CameraProvider: Sendable {
    func camera(waitingUpTo timeout: Duration) async -> FujiCamera?
}

/// The bridge's JSON-RPC API (protocol version 1). It moves raw bytes and raw values only: what they mean is decided
/// in the TypeScript domain.
///
/// | Method                       | Params                         | Result              |
/// |------------------------------|--------------------------------|---------------------|
/// | bridge.hello                 | –                              | HelloResult         |
/// | camera.status                | –                              | StatusResult        |
/// | camera.readSlots             | { settleMs? }                  | SlotsResult         |
/// | camera.readSettingsFile      | –                              | SettingsFilePayload |
/// | camera.writeSlot             | { index, writes, name?, settleMs?, confirm: true } | SlotWriteReport |
/// | camera.restoreSettingsFile   | { base64, confirm: true }      | RestoreResult       |
/// | camera.offerSettingsFile     | { base64, confirm: true }      | OfferResult         |
/// | media.list                   | –                              | MediaListResult     |
/// | media.thumbnail              | { handle, maxPixels? }         | MediaBytes          |
/// | media.read                   | { handle, offset, length }     | MediaBytes          |
/// | media.download               | { handle, directory, name }    | MediaSaved          |
/// | bluetooth.state              | –                              | BluetoothStatus     |
/// | bluetooth.scan               | –                              | BluetoothFindings   |
/// | bluetooth.connect            | { id }                         | BluetoothIdentity   |
/// | bluetooth.disconnect         | –                              | {}                  |
/// | bluetooth.backup             | –                              | BluetoothPayload    |
/// | bluetooth.restore            | { base64, confirm: true }      | {}                  |
/// | bluetooth.offer              | { base64, confirm: true, fast? } | OfferResult       |
/// | photos.open                  | –                              | PhotosOpened        |
/// | photos.close                 | –                              | {}                  |
/// | photos.list                  | { start, count }               | PhotoPage           |
/// | photos.thumbnail             | { handle }                     | MediaBytes          |
/// | photos.preview               | { handle }                     | MediaBytes          |
/// | photos.read                  | { handle, offset, length }     | MediaBytes          |
/// | photos.download              | { handle, directory, name }    | MediaSaved          |
///
/// The photos.* methods are the media methods without a cable: `photos.open` moves the Mac onto the camera's own Wi-Fi,
/// `photos.close` brings it back.
///
/// Bluetooth starts with the first `bluetooth.*` call, so macOS asks for permission only when it is wanted.
/// The media methods only read the card; none of them deletes or changes a file there.
/// Notifications from the bridge: `camera.attached` and `camera.detached`, params `{ name }`; `photos.stage`, params
/// `{ stage }`; `photos.progress`, params `{ handle, received, size }`; `bluetooth.progress`, params `{ sent, total }`, for
/// `bluetooth.offer`.
///
/// The offer methods carry a part of an update for FUREZ in the clothes of a settings file. The camera refuses it as
/// settings, so `taken: false` is no failure; what it kept stands in the next settings file.
public final class BridgeService: Sendable {
    public static let protocolVersion = 1
    public static let name = "fuji-bridge"

    private let provider: any CameraProvider
    private let version: String
    private let cameraWait: Duration
    private let bluetooth: BluetoothSession?
    private let photos: PhotoSession?
    private let onOffer: @Sendable (OfferProgress) -> Void

    public init(
        provider: any CameraProvider,
        version: String,
        cameraWait: Duration = .seconds(2),
        bluetooth: BluetoothSession? = nil,
        photos: PhotoSession? = nil,
        onOffer: @escaping @Sendable (OfferProgress) -> Void = { _ in }
    ) {
        self.provider = provider
        self.onOffer = onOffer
        self.bluetooth = bluetooth
        self.photos = photos
        self.version = version
        self.cameraWait = cameraWait
    }

    /// Handles one line. Returns the response line, or nil for a notification (a request without id).
    public func handle(_ line: Data) async -> Data? {
        let head: RPCRequestHead
        do {
            head = try JSONDecoder().decode(RPCRequestHead.self, from: line)
        } catch {
            return Self.failure(id: nil, code: RPCErrorCode.parseError, message: "Kein gültiges JSON", kind: "PARSE_ERROR")
        }
        guard head.jsonrpc == "2.0", let method = head.method else {
            return Self.failure(id: head.id, code: RPCErrorCode.invalidRequest, message: "Keine JSON-RPC-2.0-Anfrage", kind: "INVALID_REQUEST")
        }
        do {
            let result = try await dispatch(method: method, line: line)
            guard let id = head.id else { return nil }
            return Self.success(id: id, result: result)
        } catch let error as MethodNotFound {
            return head.id == nil ? nil : Self.failure(id: head.id, code: RPCErrorCode.methodNotFound,
                                                       message: "Unbekannte Methode \(error.method)", kind: "METHOD_NOT_FOUND")
        } catch let error as BridgeError {
            guard head.id != nil else { return nil }
            let code = error.kind == "INVALID_PARAMS" ? RPCErrorCode.invalidParams : RPCErrorCode.bridgeError
            return Self.failure(id: head.id, code: code, message: error.message, kind: error.kind)
        } catch {
            guard head.id != nil else { return nil }
            return Self.failure(id: head.id, code: RPCErrorCode.bridgeError, message: error.localizedDescription, kind: "INTERNAL")
        }
    }

    /// A notification line, e.g. `camera.attached`.
    public static func notification<Params: Encodable>(method: String, params: Params) -> Data {
        let message = RPCNotification(method: method, params: params)
        return (try? RPCCoding.encoder().encode(message)) ?? Data()
    }

    // MARK: - Methods

    private func dispatch(method: String, line: Data) async throws -> any Encodable {
        switch method {
        case "bridge.hello":
            return HelloResult(name: Self.name, version: version, protocolVersion: Self.protocolVersion)
        case "camera.status":
            guard let camera = await provider.camera(waitingUpTo: cameraWait) else { return StatusResult(connected: false, camera: nil) }
            return StatusResult(connected: true, camera: try await camera.status())
        case "camera.readSlots":
            let params = try Self.params(ReadSlotsParams.self, from: line)
            let settle = Duration.milliseconds(max(0, min(params?.settleMs ?? 0, 1_000)))
            return SlotsResult(slots: try await requireCamera().readSlots(settle: settle))
        case "camera.readSettingsFile":
            let read = try await requireCamera().readSettingsFile()
            return SettingsFilePayload(read.data, announcedSize: read.announcedSize)
        case "camera.writeSlot":
            guard let params = try Self.params(WriteSlotParams.self, from: line) else {
                throw BridgeError.invalidParams("index und writes fehlen")
            }
            guard params.confirm else { throw BridgeError.invalidParams("confirm muss true sein: dieser Aufruf schreibt in die Kamera") }
            let settle = Duration.milliseconds(max(0, min(params.settleMs ?? 0, 1_000)))
            return try await requireCamera().writeSlot(index: params.index, name: params.name, writes: params.writes, settle: settle)
        case "camera.restoreSettingsFile":
            let file = try Self.file(from: line)
            let report = try await requireCamera().restoreSettingsFile(file)
            return RestoreResult(before: SettingsFilePayload(report.before), after: SettingsFilePayload(report.after),
                                 differingOffsets: report.differingOffsets)
        case "camera.offerSettingsFile":
            let file = try Self.file(from: line)
            return OfferResult(taken: try await requireCamera().offerSettingsFile(file))
        case "media.list":
            return MediaListResult(files: try await requireCamera().mediaFiles())
        case "media.thumbnail":
            guard let params = try Self.params(ThumbnailParams.self, from: line) else { throw BridgeError.invalidParams("handle fehlt") }
            if let pixels = params.maxPixels, !(1...MediaLimits.maxThumbnailPixels).contains(pixels) {
                throw BridgeError.invalidParams("maxPixels muss zwischen 1 und \(MediaLimits.maxThumbnailPixels) liegen")
            }
            return MediaBytes(try await requireCamera().mediaThumbnail(handle: params.handle, maxPixels: params.maxPixels))
        case "media.read":
            let params = try Self.readParams(from: line)
            return MediaBytes(try await requireCamera().mediaRead(handle: params.handle, offset: params.offset, length: params.length))
        case "media.download":
            let (handle, directory, name) = try Self.downloadParams(from: line)
            return MediaSaved(name: try await requireCamera().mediaDownload(handle: handle, to: directory, as: name))
        case "bluetooth.state":
            let state = await bluetooth?.state()
            return BluetoothStatus(power: state?.power ?? .unsupported, camera: state?.camera, known: await bluetooth?.known())
        case "bluetooth.scan":
            return BluetoothFindings(cameras: try await requireBluetooth().scan())
        case "bluetooth.connect":
            guard let params = try Self.params(BluetoothConnectParams.self, from: line), UUID(uuidString: params.id) != nil else {
                throw BridgeError.invalidParams("id fehlt")
            }
            return try await requireBluetooth().connect(to: params.id)
        case "bluetooth.disconnect":
            await bluetooth?.disconnect()
            return Nothing()
        case "bluetooth.backup":
            return BluetoothPayload(try await requireBluetooth().backup())
        case "bluetooth.restore":
            try await requireBluetooth().restore(try Self.packed(try Self.file(from: line)))
            return Nothing()
        case "bluetooth.offer":
            let wire = try Self.packed(try Self.file(from: line))
            let fast = try Self.params(OfferParams.self, from: line)?.fast ?? false
            let report = onOffer
            return OfferResult(taken: try await requireBluetooth().offer(wire, fast: fast) { report(OfferProgress(sent: $0, total: $1)) })
        case "photos.open":
            return PhotosOpened(total: try await requirePhotos().open())
        case "photos.close":
            await photos?.close()
            return Nothing()
        case "photos.list":
            guard let params = try Self.params(PhotoListParams.self, from: line), params.start >= 0,
                  (1...MediaLimits.maxPage).contains(params.count) else {
                throw BridgeError.invalidParams("start und count fehlen oder passen nicht")
            }
            return try await requirePhotos().files(from: params.start, count: params.count)
        case "photos.thumbnail":
            guard let params = try Self.params(ThumbnailParams.self, from: line) else { throw BridgeError.invalidParams("handle fehlt") }
            return MediaBytes(try await requirePhotos().thumbnail(handle: params.handle))
        case "photos.preview":
            guard let params = try Self.params(ThumbnailParams.self, from: line) else { throw BridgeError.invalidParams("handle fehlt") }
            return MediaBytes(try await requirePhotos().preview(handle: params.handle))
        case "photos.read":
            let params = try Self.readParams(from: line)
            return MediaBytes(try await requirePhotos().read(handle: params.handle, offset: params.offset, length: params.length))
        case "photos.download":
            let (handle, directory, name) = try Self.downloadParams(from: line)
            return MediaSaved(name: try await requirePhotos().download(handle: handle, to: directory, as: name))
        default:
            throw MethodNotFound(method: method)
        }
    }

    /// The settings file of a restore or an offer; `confirm` keeps a slip from ever getting this far.
    private static func file(from line: Data) throws -> Data {
        guard let params = try params(RestoreParams.self, from: line) else {
            throw BridgeError.invalidParams("base64 und confirm fehlen")
        }
        guard params.confirm else {
            throw BridgeError.invalidParams("confirm muss true sein: dieser Aufruf schickt der Kamera eine Einstellungsdatei")
        }
        guard let file = Data(base64Encoded: params.base64) else { throw BridgeError.invalidParams("base64 ist ungültig") }
        return file
    }

    private static func packed(_ wire: Data) throws -> Data {
        guard wire.starts(with: [0x78, 0x9C]) else {
            throw BridgeError.invalidParams("base64 ist keine gepackte Einstellungsdatei")
        }
        return wire
    }

    private static func readParams(from line: Data) throws -> ReadParams {
        guard let params = try params(ReadParams.self, from: line) else { throw BridgeError.invalidParams("handle, offset und length fehlen") }
        guard params.offset >= 0 else { throw BridgeError.invalidParams("offset darf nicht negativ sein") }
        guard (1...MediaLimits.maxRead).contains(params.length) else {
            throw BridgeError.invalidParams("length muss zwischen 1 und \(MediaLimits.maxRead) liegen")
        }
        return params
    }

    private static func downloadParams(from line: Data) throws -> (handle: UInt32, directory: URL, name: String) {
        guard let params = try params(DownloadParams.self, from: line) else { throw BridgeError.invalidParams("handle, directory und name fehlen") }
        return (params.handle, try directory(params.directory), try fileName(params.name))
    }

    private func requirePhotos() throws -> PhotoSession {
        guard let photos else { throw BridgeError.mediaUnavailable }
        return photos
    }

    private func requireBluetooth() throws -> BluetoothSession {
        guard let bluetooth else { throw BridgeError.bluetoothOff }
        return bluetooth
    }

    private func requireCamera() async throws -> FujiCamera {
        guard let camera = await provider.camera(waitingUpTo: cameraWait) else { throw BridgeError.noCamera }
        return camera
    }

    /// An absolute path to an existing folder.
    static func directory(_ path: String) throws -> URL {
        guard path.hasPrefix("/") else { throw BridgeError.invalidParams("directory muss ein absoluter Pfad sein") }
        var isFolder: ObjCBool = false
        guard FileManager.default.fileExists(atPath: path, isDirectory: &isFolder), isFolder.boolValue else {
            throw BridgeError.invalidParams("directory gibt es nicht")
        }
        return URL(fileURLWithPath: path, isDirectory: true)
    }

    /// A plain file name: no folders, nothing hidden, nothing that climbs out of the target folder.
    static func fileName(_ name: String) throws -> String {
        guard !name.isEmpty, name.count <= 255, !name.contains("/"), !name.contains(":"), !name.hasPrefix("."),
              !name.unicodeScalars.contains(where: { $0.value < 0x20 }) else {
            throw BridgeError.invalidParams("name ist kein gültiger Dateiname")
        }
        return name
    }

    private static func params<P: Decodable>(_ type: P.Type, from line: Data) throws -> P? {
        do {
            return try JSONDecoder().decode(RPCParamsBox<P>.self, from: line).params
        } catch {
            throw BridgeError.invalidParams(error.localizedDescription)
        }
    }

    private static func success<Result: Encodable>(id: RPCID, result: Result) -> Data {
        do {
            return try RPCCoding.encoder().encode(RPCSuccess(id: id, result: result))
        } catch {
            return failure(id: id, code: RPCErrorCode.bridgeError, message: "Antwort nicht kodierbar", kind: "INTERNAL")
        }
    }

    private static func failure(id: RPCID?, code: Int, message: String, kind: String) -> Data {
        let failure = RPCFailure(id: id, error: .init(code: code, message: message, data: .init(kind: kind)))
        return (try? RPCCoding.encoder().encode(failure)) ?? Data()
    }
}

private struct MethodNotFound: Error {
    var method: String
}

struct ReadSlotsParams: Decodable {
    var settleMs: Int?
}

struct WriteSlotParams: Decodable {
    var index: Int
    var name: String?
    var writes: [SlotWrite]
    var settleMs: Int?
    var confirm: Bool
}

struct RestoreParams: Decodable {
    var base64: String
    var confirm: Bool
}

struct OfferParams: Decodable {
    var fast: Bool?
}

struct ThumbnailParams: Decodable {
    var handle: UInt32
    var maxPixels: Int?
}

struct ReadParams: Decodable {
    var handle: UInt32
    var offset: Int64
    var length: Int
}

struct DownloadParams: Decodable {
    var handle: UInt32
    var directory: String
    var name: String
}

struct PhotoListParams: Decodable {
    var start: Int
    var count: Int
}

struct BluetoothConnectParams: Decodable {
    var id: String
}

struct Nothing: Encodable {}

public struct BluetoothStatus: Codable, Equatable, Sendable {
    public var power: BluetoothPower
    public var camera: BluetoothIdentity?
    /// The id of the camera connected last.
    public var known: String?
}

public struct BluetoothFindings: Codable, Equatable, Sendable {
    public var cameras: [BluetoothFinding]
}

/// `base64` holds the file as the camera packed it, `size` is its size once unpacked.
public struct BluetoothPayload: Codable, Equatable, Sendable {
    public var size: Int
    public var base64: String

    init(_ file: BluetoothFile) {
        size = file.size
        base64 = file.wire.base64EncodedString()
    }
}

/// `taken` is false when the camera refused the file as settings, as it does with every part of an update.
public struct OfferResult: Codable, Equatable, Sendable {
    public var taken: Bool
}

/// Packed bytes of a part of an update.
public struct OfferProgress: Codable, Equatable, Sendable {
    public var sent: Int
    public var total: Int
}

public struct PhotosOpened: Codable, Equatable, Sendable {
    public var total: Int
}

public struct MediaListResult: Codable, Equatable, Sendable {
    public var files: [MediaFile]
}

/// Bytes from the card, base64 on the wire.
public struct MediaBytes: Codable, Equatable, Sendable {
    public var length: Int
    public var base64: String

    public init(_ data: Data) {
        length = data.count
        base64 = data.base64EncodedString()
    }
}

public struct MediaSaved: Codable, Equatable, Sendable {
    public var name: String
}

public struct HelloResult: Codable, Equatable, Sendable {
    public var name: String
    public var version: String
    public var protocolVersion: Int
}

public struct StatusResult: Codable, Equatable, Sendable {
    public var connected: Bool
    public var camera: CameraStatus?
}

public struct SlotsResult: Codable, Equatable, Sendable {
    public var slots: [SlotSnapshot]

    public init(slots: [SlotSnapshot]) { self.slots = slots }
}

public struct SettingsFilePayload: Codable, Equatable, Sendable {
    public var size: Int
    public var sha256: String
    public var model: String
    public var announcedSize: Int?
    public var base64: String

    public init(_ data: Data, announcedSize: Int? = nil) {
        size = data.count
        sha256 = Data(SHA256.hash(data: data)).hexString
        model = SettingsFile.model(in: data)
        self.announcedSize = announcedSize
        base64 = data.base64EncodedString()
    }
}

public struct RestoreResult: Codable, Equatable, Sendable {
    public var before: SettingsFilePayload
    public var after: SettingsFilePayload
    public var differingOffsets: [Int]
}
