import Foundation

/// The parts of the camera's Bluetooth profile the bridge uses (cameras with the newer, encrypted pairing).
public enum FujiService: String, Sendable {
    case pairing = "123D8F06-62A1-4935-9322-833C531EE225"

    /// Services a camera names in its advertisement while it waits for a computer or phone.
    public static let advertised = [
        "804DAA8E-FFEB-4AB3-8E75-6EDD7303208D",
        "123D8F06-62A1-4935-9322-833C531EE225",
        "A9D2B304-E8D6-4902-8336-352B772D7597",
        "AF854C2E-B214-458E-97E2-912C4ECF2CB8",
        "117C4142-EDD4-4C77-8696-DD18EEBB770A",
    ]
}

/// Device Information also holds the serial number (2A25). The bridge has no name for it on purpose: it never reads it.
public enum FujiCharacteristic: String, CaseIterable, Sendable {
    case model = "2A24"
    case firmware = "2A26"
    case pairingStatus = "F557D96B-8284-4667-8793-B971C1DECA2A"
    case clientName = "85B9163E-62D1-49FF-A6F5-054B4630D4A1"
    case backupRequest = "F14E7A88-6F57-4872-A69B-B47EF3295C9B"
    case restoreRequest = "F1897EB9-A9AA-40F0-8CE6-2FA7915BC459"
    case backupState = "11438C83-CFB0-4511-841B-759E0D2321C8"
    case restoreState = "4B3A413C-230F-42BC-B3ED-B1DB2EADEE82"
    /// Here the camera asks its phone for a location. It hands over settings only to a client that listens.
    case locationRequest = "AD06C7B7-F41A-46F4-A29A-712055319122"
    case chunkSize = "7F3400FE-17E7-4B80-8A0E-81B0343C1B49"
    case fileIndex = "051DD980-DF9D-4472-A2E1-35811DD24EE1"
    case fileInformation = "C922AC69-9480-4348-8F4B-9EE29BC30D1D"
    case chunk = "AC0C799A-FA6C-4DF5-BBC5-BB95CCE7E6EA"
    case transferState = "2E27ED9F-5506-41CD-BA48-DAC06669AD95"
    case transferResult = "68052E8A-FB91-404F-8847-0EB4BE24308C"

    // The camera's own Wi-Fi, which it opens to hand out its photos.
    case networkName = "BF6DC9CF-3606-4EC9-A4C8-D77576E93EA4"
    case networkPassphrase = "E809256A-915C-4967-92E8-53B7D4CAD213"
    /// Starts something on the camera, by a number; the photos are number 3.
    case launch = "600655E6-3637-42F1-8FB2-44EFC5C63B13"
    case accessPointState = "A68E3F66-0FCC-4395-8D4C-AA980B5877FA"
    /// Whether the camera also offers its RAW files over Wi-Fi, and sends them along with new pictures.
    case rawOverNetwork = "98934B2C-756C-4632-AA2F-DCBA1BFEC824"
    /// Whether it makes the pictures smaller before it hands them out. Only read.
    case smallerOverNetwork = "82A9F452-C5CE-4EF5-8203-3FC9A47F8171"
    /// Whether the camera sends every new picture by itself. See `PictureWatch`.
    case newPictures = "BD45F887-A6BE-4CB7-8565-390DF38BF5BF"
    /// Reports that new pictures wait.
    case imageState = "BD17BA04-B76B-4892-A545-B73BA1F74DAE"

    // Only listened to, never read or written, and what they report is thrown away.
    case timeRequest = "F9150137-5D40-4801-A8DC-F7FC5B01DA50"
    case remoteStart = "7170FD5A-56D9-4C19-B043-7A7047D8E1A0"
    case networkUse = "75823784-FBB7-4B71-ABAE-CD9A34072E3C"
    case unnamed1 = "E6692C5C-B7CD-44F4-95FC-EDA07CE32560"
    case unnamed2 = "AAB609C4-94DD-4D89-BC60-665D5090B828"
    case unnamed3 = "2A125640-706D-4DD1-B420-C0F4AB93C361"
    case unnamed5 = "DEEF7187-3F43-4364-9E22-11A8C8A15951"
    case locationInterval = "C95D91AE-B247-4D6D-8661-7DD5D6A0F85B"

    /// Everything a client listens to after giving its name, in the order that is known to work with an X-E5. A camera
    /// keeps a new client only once it has settled in like this.
    public static let listened: [FujiCharacteristic] = [
        .accessPointState, .imageState, .timeRequest, .locationRequest, .remoteStart, .networkName, .networkUse,
        .unnamed1, .unnamed2, .unnamed3, .smallerOverNetwork, .unnamed5, .locationInterval,
    ]
}

public enum BluetoothPower: String, Codable, Sendable {
    case unknown, on, off, denied, unsupported
}

/// A camera that can be connected. `id` is made by macOS for this Mac and says nothing about the camera; the
/// advertised name holds part of the serial number and stays in the adapter.
public struct BluetoothFinding: Codable, Equatable, Sendable {
    public var id: String
    public var model: String
    public var signal: Int

    public init(id: String, model: String, signal: Int) {
        self.id = id
        self.model = model
        self.signal = signal
    }

    private static let models = [
        "X-E5", "X100VI", "X-T50", "X-T5", "X-T30 III", "X-M5", "X-S20", "X-H2S", "X-H2", "X-Pro3", "X-T4", "X-E4",
        "GFX100RF", "GFX100S II", "GFX100 II", "GFX50S II", "GFX100S", "GFX100",
    ].sorted { $0.count > $1.count }

    /// Whether an advertisement comes from a Fujifilm camera with the encrypted pairing: Fujifilm's company number and
    /// type 1, or one of its services.
    public static func isCamera(manufacturerData: Data?, services: [String]) -> Bool {
        manufacturerData?.starts(with: [0xD8, 0x04, 0x01]) == true
            || services.contains { FujiService.advertised.contains($0.uppercased()) }
    }

    /// The model in an advertised name such as "1234X-E5-1234", without the body's own part.
    public static func model(inAdvertisedName name: String?) -> String {
        guard let name else { return "Fujifilm-Kamera" }
        return models.first { name.localizedCaseInsensitiveContains($0) } ?? "Fujifilm-Kamera"
    }
}

public struct BluetoothIdentity: Codable, Equatable, Sendable {
    public var model: String
    public var firmware: String

    public init(model: String, firmware: String) {
        self.model = model
        self.firmware = firmware
    }

    /// What Device Information says. The X-E5 gives the number of its type approval there instead of its name; a
    /// number not measured on a camera stays as it is, and nothing is written to such a camera.
    public init(reported model: String, firmware: String) {
        self.init(model: Self.names[model] ?? model, firmware: firmware)
    }

    private static let names = ["FF250001": "X-E5"]
}

/// What a link reports. The session turns it into a `BridgeError` once it knows what it means at that point.
public enum LinkError: Error, Equatable, Sendable {
    /// The camera wants an encrypted link; while the six digits are being compared, every read ends like this.
    case notEncrypted
    /// Camera and Mac no longer agree on their pairing.
    case pairingLost
    case closed
    case timeout
    case failed(String)
}

/// One Bluetooth connection to a camera. The real one wraps CoreBluetooth; tests pass a fake.
public protocol GattLink: Sendable {
    /// Connects and finds the characteristics. Can be called again after the camera has dropped the link. Without a limit
    /// it waits until the camera is there, without searching, or until somebody closes the link.
    func open(within limit: Duration?) async throws
    /// The camera has answered the call, whatever still has to be asked.
    var isHeard: Bool { get async }
    func close() async
    var isOpen: Bool { get async }
    /// The system has held this connection while the app was gone. The camera has settled its client in long ago.
    var isHeld: Bool { get async }
    /// Bytes that fit into one write.
    var writeLimit: Int { get async }
    func has(_ characteristic: FujiCharacteristic) async -> Bool
    func read(_ characteristic: FujiCharacteristic) async throws -> Data
    /// Returns after the camera has acknowledged it.
    func write(_ data: Data, to characteristic: FujiCharacteristic) async throws
    /// Returns once the camera has confirmed the subscription; forgets what it reported before.
    func subscribe(to characteristic: FujiCharacteristic) async throws
    /// Drops the reports nobody asked for yet.
    func forget(_ characteristic: FujiCharacteristic) async
    /// The next report of a subscribed characteristic, in order; none is lost between two calls.
    func next(_ characteristic: FujiCharacteristic, within timeout: Duration) async throws -> Data
}

/// Bluetooth on this Mac.
public protocol BluetoothRadio: Sendable {
    /// The first call starts Bluetooth, and macOS may ask the person for permission. Waits a moment for an answer other
    /// than unknown.
    func power() async -> BluetoothPower
    func scan(for duration: Duration) async throws -> [BluetoothFinding]
    /// Nil when macOS no longer knows the id.
    func link(to id: String) async -> (any GattLink)?
    /// This camera took the Mac in. A later search names it even when it was not heard: connecting waits for it.
    func remember(_ id: String) async
    /// The camera remembered last, if the system still knows it.
    func remembered() async -> String?
}
