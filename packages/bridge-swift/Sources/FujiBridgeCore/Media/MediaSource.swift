import Foundation

/// The photos and videos on the camera's card, as the system lists them. The real source wraps ImageCaptureCore's
/// catalog; tests pass a fake. Read-only: nothing here deletes or changes a file on the card.
///
/// Files are named by a handle the source gives out (`MediaHandles` for the camera: by path, since ImageCaptureCore's
/// PTP handle can be 0 for every file). A handle names the same file for as long as the camera stays attached.
public protocol MediaSource: Sendable {
    /// Every image and movie file, without regard to folders.
    func files() async throws -> [MediaFile]
    /// A JPEG preview of the file. `maxPixels` asks for a longer edge than the embedded thumbnail; nil takes that one.
    func thumbnail(handle: UInt32, maxPixels: Int?) async throws -> Data
    /// `length` bytes from `offset`, fewer at the end of the file.
    func read(handle: UInt32, offset: Int64, length: Int) async throws -> Data
    /// Copies the file into `directory` under `name`; returns the name it was saved under.
    func download(handle: UInt32, to directory: URL, as name: String) async throws -> String
}

/// One file on the card, as on the wire to Electron.
public struct MediaFile: Codable, Equatable, Sendable {
    public var handle: UInt32
    /// File name on the card, e.g. "DSCF1234.RAF".
    public var name: String
    /// Uniform type identifier, e.g. "com.fuji.raw-image"; nil when the system does not say.
    public var uti: String?
    public var size: Int64
    /// When the picture was taken (EXIF), or else when the file was written; ISO 8601.
    public var created: String?
    public var width: Int?
    public var height: Int?
    /// The system takes it for a RAW file.
    public var raw: Bool

    public init(handle: UInt32, name: String, uti: String?, size: Int64, created: String?, width: Int?, height: Int?, raw: Bool) {
        self.handle = handle
        self.name = name
        self.uti = uti
        self.size = size
        self.created = created
        self.width = width
        self.height = height
        self.raw = raw
    }
}

/// Limits for what one call may move, so one request can never fill the pipe to Electron.
public enum MediaLimits {
    /// Largest `media.read`: an embedded RAW preview fits, a whole RAW file does not.
    public static let maxRead = 8 * 1024 * 1024
    /// Most files one page of `photos.list` holds: the camera is asked about each of them.
    public static let maxPage = 200
    /// Largest preview edge a thumbnail request may ask for.
    public static let maxThumbnailPixels = 4096
}
