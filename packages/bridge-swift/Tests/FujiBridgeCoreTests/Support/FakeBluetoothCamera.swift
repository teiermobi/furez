import Foundation
@testable import FujiBridgeCore

/// The camera's side of the Bluetooth protocol, written from its description and not from the code under test. It
/// checks every frame it gets and reports a failure like the real one, by state 0.
actor FakeBluetoothCamera: GattLink {
    var file: Data
    var unpackedSize = 70_524
    var model = "X-E5"
    var firmware = "01.12"
    var status = Data([0x07, 0x96, 0x00, 0x00])
    var missing: Set<FujiCharacteristic> = []
    var writeLimit = 512
    /// Reads refused with "not encrypted" while the person compares the digits.
    var unencryptedReads = 0
    /// How often the link drops right after the status came back, as after a first pairing.
    var dropsAfterPairing = 0
    var pairingLost = false
    /// So many calls end as if the camera had forgotten this client.
    var forgetsFor = 0
    var answersConnect = true
    /// Switched off: a call with a limit runs into it, one without waits until `comeIntoReach` or `close`.
    var isAway = false
    /// Bluetooth is switched off on this side.
    var isRadioOff = false
    var isBusy = false
    /// Never says whether it is ready.
    var isSilent = false
    /// Reports state 0 instead of taking this frame.
    var refusesFrame: Int?
    /// Takes every frame and then does not want the file as settings, as with every part of an update.
    var refusesFile = false
    private(set) var refusedFile: Data?
    var endsEarly = false
    /// Starts nothing for a client that does not listen to `locationRequest`, as an X-T50 does.
    var wantsLocationListener = true
    /// States whose subscription the camera refuses.
    var refusesListening: Set<FujiCharacteristic> = []
    /// Transfers asked for right after another one are answered with "busy".
    var isBusyAfterTransfer = false
    var damagesSum = false
    var skipsPiece: Int?
    var hasTrailer = false
    /// The number of the first piece.
    var firstPiece = 0
    /// Every piece comes padded to this many bytes.
    var paddedTo = 0
    /// The sum comes in a piece of its own, as from an X-E5.
    var sendsSumAlone = false
    /// Hands this piece out a second time.
    var repeatsPiece: Int?
    /// Reports a state as soon as someone listens, before anything was asked for.
    var greetsListener = false
    var closesAtFrame: Int?

    var remembered: String?
    var networkName = "FAKE-NETWORK"
    var passphrase = "not-a-real-passphrase"
    /// What the camera reports about its Wi-Fi after each request, in turn; the last one stays.
    var networkReports: [[UInt16]] = [[0x8002, 0x8001]]
    var rawOverNetwork: UInt8 = 0
    var refusesRaw = false
    /// Whether new pictures are to be sent, as last written.
    var sendsPictures = false
    /// What its switch for RAW files takes: an X-E5 1 for on and 2 for off.
    var rawChoices: [UInt8] = [1, 2, 3]
    /// It says so when it is asked.
    var showsOrder = true
    /// What it says about its Wi-Fi when it is asked: closed 0x8000, going up 0x8002, open for its card 0x8001, open for new
    /// pictures 0x8003, where a launch only ends that. Nothing if it cannot be asked.
    var accessPoint: UInt16? = 0x8000
    /// A network from before closes after it was asked so often.
    var closesAfterLooks = 0
    /// Pictures wait, and it opens its own network for whoever connects.
    var opensForPictures = false
    /// The same once it has counted anew what waits.
    var opensWhenRawChanges = false
    /// What it reports about its Wi-Fi does not arrive.
    var losesReports = false
    /// What it answers when somebody reads the state of its pictures. Nothing: that state can only be listened to.
    var imageState: UInt8?
    /// Gets every report, as the radio passes them on.
    var heard: (@Sendable (FujiCharacteristic, Data) -> Void)?
    /// The connection was there before this app was.
    var isHeld = false

    private(set) var isOpen = false
    private(set) var opens = 0
    private var caller: CheckedContinuation<Void, any Error>?
    var isHeard: Bool { isOpen }
    var isCalled: Bool { caller != nil }
    private(set) var log: [String] = []
    private(set) var clientName: Data?
    private(set) var frames: [Data] = []
    private(set) var result: Data?
    private(set) var reads: [FujiCharacteristic] = []
    private(set) var listens: [FujiCharacteristic] = []
    private var reports: [FujiCharacteristic: [Data]] = [:]
    private var lastResult: ContinuousClock.Instant?
    private var pieces: [Data] = []
    private var incoming = Data()
    private var expected = 0
    /// How large a full piece is, as the client said last.
    private(set) var pieceSize = 120
    /// Takes no larger ones.
    var largestPiece = 240
    private var isUploading = false

    init(file: Data) { self.file = file }

    func configure(_ change: @Sendable (isolated FakeBluetoothCamera) -> Void) { change(self) }

    func open(within limit: Duration?) async throws {
        opens += 1
        guard answersConnect else { throw LinkError.timeout }
        if isAway {
            guard limit == nil else { throw LinkError.timeout }
            try await withCheckedThrowingContinuation { caller = $0 }
        }
        if forgetsFor > 0 {
            forgetsFor -= 1
            throw LinkError.pairingLost
        }
        isOpen = true
        reports = [:]
        if opensForPictures { accessPoint = 0x8003 }
    }

    /// Says something by itself.
    func report(_ state: FujiCharacteristic, _ bytes: [UInt8]) {
        if state == .accessPointState, bytes.count == 2 { accessPoint = UInt16(bytes[0]) | UInt16(bytes[1]) << 8 }
        heard?(state, Data(bytes))
    }

    func comeIntoReach() {
        isAway = false
        caller?.resume()
        caller = nil
    }

    func close() async {
        (isOpen, isHeld) = (false, false)
        caller?.resume(throwing: LinkError.closed)
        caller = nil
    }

    func has(_ characteristic: FujiCharacteristic) async -> Bool { !missing.contains(characteristic) }

    func subscribe(to characteristic: FujiCharacteristic) async throws {
        try requireLink()
        if refusesListening.contains(characteristic) { throw LinkError.failed("Bluetooth-Antwort 6") }
        reports[characteristic] = []
        listens.append(characteristic)
        if greetsListener, characteristic == .transferState { announce(0) }
    }

    func forget(_ characteristic: FujiCharacteristic) async {
        if reports[characteristic] != nil { reports[characteristic] = [] }
    }

    func next(_ characteristic: FujiCharacteristic, within timeout: Duration) async throws -> Data {
        try requireLink()
        guard let first = reports[characteristic]?.first else { throw LinkError.timeout }
        reports[characteristic]?.removeFirst()
        return first
    }

    func read(_ characteristic: FujiCharacteristic) async throws -> Data {
        try requireLink()
        reads.append(characteristic)
        if pairingLost { throw LinkError.pairingLost }
        if unencryptedReads > 0 {
            unencryptedReads -= 1
            throw LinkError.notEncrypted
        }
        switch characteristic {
        case .model: return Data(model.utf8) + Data([0])
        case .firmware: return Data(firmware.utf8)
        case .pairingStatus: return status
        case .chunk: return nextPiece()
        case .networkName: return Data(networkName.utf8) + Data([0, 0])
        case .networkPassphrase: return Data(passphrase.utf8) + Data([0])
        case .rawOverNetwork: return Data([rawOverNetwork])
        case .newPictures where showsOrder: return Data([sendsPictures ? 1 : 0, 0])
        case .accessPointState:
            guard let state = accessPoint else { throw LinkError.failed("nicht lesbar") }
            if closesAfterLooks > 0 {
                closesAfterLooks -= 1
                if closesAfterLooks == 0 { accessPoint = 0x8000 }
            }
            return Self.bytes(of: state)
        case .imageState where imageState != nil: return Data([imageState ?? 0, 0])
        case .fileInformation:
            let size = UInt32(unpackedSize)
            return Data("backup.dat".utf8) + Data(count: 30) + Data((0..<4).map { UInt8(truncatingIfNeeded: size >> ($0 * 8)) })
        default: throw LinkError.failed("nicht lesbar")
        }
    }

    func write(_ data: Data, to characteristic: FujiCharacteristic) async throws {
        try requireLink()
        log.append("\(characteristic) \(characteristic == .chunk ? "\(data.count)" : data.hexString)")
        switch characteristic {
        case .pairingStatus:
            if dropsAfterPairing > 0 {
                dropsAfterPairing -= 1
                isOpen = false
                throw LinkError.closed
            }
        case .clientName: clientName = data
        case .rawOverNetwork:
            if refusesRaw || !rawChoices.contains(data.first ?? 0) { throw LinkError.failed("Bluetooth-Antwort 3") }
            rawOverNetwork = data.first ?? 0
            if opensWhenRawChanges { accessPoint = 0x8003 }
        case .newPictures: sendsPictures = data.first == 1
        case .launch:
            if accessPoint == 0x8003 {
                // It only ends what it was doing.
                accessPoint = 0x8000
                return
            }
            let states = networkReports.count > 1 ? networkReports.removeFirst() : networkReports.first ?? []
            for state in states where !losesReports { reports[.accessPointState]?.append(Self.bytes(of: state)) }
            if accessPoint != nil, let last = states.last { accessPoint = last }
        case .backupRequest: request(.backupState, uploading: false)
        case .restoreRequest: request(.restoreState, uploading: true)
        case .chunkSize: pieceSize = data.enumerated().reduce(0) { $0 | Int($1.element) << ($1.offset * 8) }
        case .fileIndex where !isUploading:
            cut()
            announce(1)
        case .fileInformation:
            guard data.count == 44, data.prefix(10) == Data("backup.dat".utf8) else { return announce(0) }
            expected = data.suffix(4).enumerated().reduce(0) { $0 | Int($1.element) << ($1.offset * 8) }
            announce(1)
        case .chunk: take(data)
        case .transferResult:
            result = data
            lastResult = .now
        default: break
        }
    }

    private static func bytes(of state: UInt16) -> Data { Data([UInt8(state & 0xFF), UInt8(state >> 8)]) }

    private func requireLink() throws {
        guard isOpen else { throw LinkError.closed }
    }

    private func request(_ state: FujiCharacteristic, uploading: Bool) {
        isUploading = uploading
        incoming = Data()
        frames = []
        result = nil
        guard !isSilent, !wantsLocationListener || reports[.locationRequest] != nil else { return }
        let isTooSoon = isBusyAfterTransfer && lastResult.map { ContinuousClock.now - $0 < .milliseconds(100) } == true
        reports[state]?.append(Data([isBusy || isTooSoon ? 0 : 1, 0]))
    }

    private func announce(_ state: UInt8) { reports[.transferState]?.append(Data([state, 0, 0xFF, 0xFF])) }

    private static func sum(_ data: Data) -> [UInt8] {
        let total = data.reduce(0) { ($0 + Int($1)) % 65_536 }
        return [UInt8(total % 256), UInt8(total / 256)]
    }

    private static func piece(_ sequence: Int, _ content: [UInt8]) -> Data {
        Data([UInt8(sequence % 256), UInt8(sequence / 256), UInt8(content.count % 256), UInt8(content.count / 256), 0, 0] + content)
    }

    /// The download as pieces of the size asked for.
    private func cut() {
        let bytes = [UInt8](file)
        var sum = Self.sum(file)
        if damagesSum { sum[0] ^= 1 }
        pieces = []
        var start = 0
        while bytes.count - start > pieceSize {
            let number = start / pieceSize
            if skipsPiece != number { pieces.append(Self.piece(number + firstPiece, Array(bytes[start..<(start + pieceSize)]))) }
            start += pieceSize
        }
        if sendsSumAlone {
            // An X-E5 takes what is left over as the last piece, and nothing is left of a whole number of pieces.
            let left = bytes.count % pieceSize == 0 ? [] : Array(bytes[start...])
            pieces.append(Self.piece(start / pieceSize + firstPiece, left))
            start = bytes.count
        }
        pieces.append(Self.piece(0xFFFF, Array(bytes[start...]) + sum))
        if let repeatsPiece { pieces.insert(pieces[repeatsPiece], at: repeatsPiece) }
        if hasTrailer { pieces = pieces.map { $0 + Data([0, 0]) } }
        pieces = pieces.map { $0 + Data(count: max(0, paddedTo - $0.count)) }
    }

    private func nextPiece() -> Data {
        let piece = pieces.removeFirst()
        announce(pieces.isEmpty || endsEarly ? 3 : 2)
        return piece
    }

    private func take(_ frame: Data) {
        if closesAtFrame == frames.count {
            isOpen = false
            return
        }
        if refusesFrame == frames.count || pieceSize > largestPiece { return announce(0) }
        let bytes = [UInt8](frame)
        let index = frames.count
        frames.append(frame)
        let left = expected - incoming.count
        if left > pieceSize - 2 {
            // A full piece, or the last bytes when they leave no room for the sum.
            let size = min(left, pieceSize)
            let end = 6 + size
            guard bytes.count == end + 2,
                  Data(bytes[0..<6]) == Data([UInt8(index % 256), UInt8(index / 256), UInt8(size), 0, 0, 0]),
                  bytes[end] == 0, bytes[end + 1] == 0 else { return announce(0) }
            incoming.append(Data(bytes[6..<end]))
            announce(2)
        } else {
            guard bytes.count == left + 10, bytes[0] == 0xFF, bytes[1] == 0xFF, Int(bytes[2]) == left + 2 else { return announce(0) }
            incoming.append(Data(bytes[6..<(6 + left)]))
            let sum = Self.sum(incoming)
            guard Array(bytes[(6 + left)...]) == sum + sum else { return announce(0) }
            if refusesFile {
                refusedFile = incoming
                return announce(0)
            }
            file = incoming
            announce(3)
        }
    }
}

struct FakeRadio: BluetoothRadio {
    var state: BluetoothPower = .on
    var camera: FakeBluetoothCamera?
    var id = "11111111-2222-4333-8444-555555555555"

    func power() async -> BluetoothPower { await camera?.isRadioOff == true ? .off : state }

    func scan(for duration: Duration) async throws -> [BluetoothFinding] {
        guard camera != nil else { return [] }
        return [BluetoothFinding(id: "66666666-2222-4333-8444-555555555555", model: "X100VI", signal: -80),
                BluetoothFinding(id: id, model: "X-E5", signal: -50)]
    }

    func link(to id: String) async -> (any GattLink)? { id == self.id ? camera : nil }

    func remember(_ id: String) async { await camera?.configure { $0.remembered = id } }
    func remembered() async -> String? { await camera?.remembered }
}
