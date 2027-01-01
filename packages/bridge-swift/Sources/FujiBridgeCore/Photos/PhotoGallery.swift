import Foundation

/// The camera's pictures once it has opened its Wi-Fi: the list, thumbnails, and whole files. It only reads. The few
/// values it sets on the camera belong to this session (which files to show, whether to shrink them) and are put back
/// at the end. Sources: libfuji lib/fuji.c, fujikit docs/FUJIFILM-PROTOCOL.md §5.4–5.6 (both MIT).
actor PhotoGallery {
    private enum Property {
        static let shrink: UInt32 = 0xD226
        static let trueSizes: UInt32 = 0xD227
        /// The most the camera hands out at once.
        static let largestPiece: UInt32 = 0xD235
        static let currentPhoto: UInt32 = 0xD22B
        static let photoCount: UInt32 = 0xD620
        static let photoList: UInt32 = 0xD621
        static let state: UInt32 = 0xDF00
        static let mode: UInt32 = 0xDF01
        static let version: UInt32 = 0xDF28
        /// Read once by every client that is known to work.
        static let versions: [UInt32] = [0xDF22, 0xDF25, 0xDF21, 0xDF24]
    }

    /// "Look at pictures on the camera", as mode and, once it is reached, as state.
    private static let viewing: UInt16 = 20
    private static let newestVersion: UInt32 = 3
    private static let photoOnScreen: UInt32 = 0x1000_0001
    private static let original: UInt16 = 2
    private static let small: UInt16 = 1
    /// Far more than the camera's small copies have.
    private static let largestPreview = 32 * 1024 * 1024
    /// The camera reads at full speed only from multiples of this.
    private static let block = 512
    private static let window = 1024 * 1024
    private static let largestWindow: UInt32 = 12 * 1024 * 1024
    private static let headLength = 64 * 1024
    private static let busyAnswers = 5
    private static let mostPictures = 200
    /// So many places away a file is looked for when others came or went. Every look takes the camera half a second.
    private static let farthest = 8
    private static let jpegEnd = Data([0xFF, 0xD9])

    private let connection: PhotoConnection
    private let timing: PhotoSession.Timing
    private let note: @Sendable (String) -> Void
    /// Newest first. Whoever asks for a file uses these numbers as long as the session lasts, over every connection.
    private(set) var handles: [UInt32] = []
    private(set) var known: [UInt32: MediaFile] = [:]
    /// The numbers of this connection, newest first, once it goes on for an earlier one: the camera may count anew.
    private var anew: [UInt32]?
    /// How far a file has moved in the list since then. The files in front of them have come since.
    private var shift = 0
    private var newer = 0
    /// Pictures that came with the description of their files and that nobody has asked for yet.
    private var pictures: [UInt32: Data] = [:]
    /// The camera hands out a file only after it was asked about that file, and an X-E5 fell silent for good when other
    /// questions came while it was handing one out: everything about one file is one turn, and nobody comes in between.
    private let turn = AsyncLock()
    private var sizesAreTrue = false

    init(connection: PhotoConnection, timing: PhotoSession.Timing, note: @escaping @Sendable (String) -> Void) {
        self.connection = connection
        self.timing = timing
        self.note = note
    }

    // MARK: - Opening and closing

    /// `confirm` is called when the camera waits for someone to press OK on it.
    func open(confirm: @Sendable () async -> Void) async throws {
        try await waitForPermission(confirm)
        for property in Property.versions { _ = try await connection.send(.getDevicePropValue, [property]) }
        // The camera may ask here as well.
        let mode = try await set(Property.mode, Self.viewing, within: timing.permission)
        guard mode.isOK else { throw BridgeError.ptp(operation: .setDevicePropValue, response: mode.response) }
        let version = try await connection.send(.getDevicePropValue, [Property.version])
        if version.isOK, version.data.count == 4 {
            var reader = ByteReader(version.data)
            let number = try reader.u32()
            guard number <= Self.newestVersion else {
                throw BridgeError.networkJoinFailed("Diese Kamera verlangt eine neuere Art der Übertragung (\(number))")
            }
            _ = try await connection.send(.setDevicePropValue, [Property.version], dataOut: version.data)
        }
        _ = try await set(Property.shrink, 0)
        _ = try await set(Property.trueSizes, 0)
        for _ in 0..<timing.looks {
            if try await events()[Property.state] == UInt32(Self.viewing) { break }
            try await Task.sleep(for: timing.look)
        }
        // The order every known client keeps; none of the answers is needed.
        _ = try await ask(.fujiCurrentPhotoInfo, [Self.photoOnScreen])
        _ = try await ask(.fujiCurrentPhotoThumb, [Self.photoOnScreen])
        _ = try await ask(.fujiPhotoFolders)
        _ = try await ask(.getDevicePropValue, [Property.currentPhoto])
        _ = try await ask(.fujiPhotoDates, [0, 30_000])
        handles = try await list()
        guard try await set(Property.shrink, Self.original).isOK else {
            throw BridgeError.networkJoinFailed("Die Kamera gibt nur verkleinerte Bilder heraus")
        }
        sizesAreTrue = try await set(Property.trueSizes, 1).isOK
        note("Photos: \(handles.count) files listed\(sizesAreTrue ? "" : ", sizes not certain")")
    }

    /// Goes on where an earlier connection ended, with its list and what is known from it. Pictures taken since then come in
    /// front of it. False if none of the newest files is there any more: then it is another card.
    func goOn(from earlier: PhotoGallery) async throws -> Bool {
        let (list, files, pictures) = await (earlier.handles, earlier.known, earlier.pictures)
        guard !files.isEmpty else { return true }
        let now = handles
        anew = now
        shift = now.count - list.count
        (handles, known, self.pictures) = (list, files, pictures)
        for handle in list.filter({ files[$0] != nil }).prefix(3) {
            guard try await turn.withLock({ try await self.announce(handle) }) != nil else { continue }
            let place = list.firstIndex(of: handle) ?? 0
            // Whatever was in front of this one is gone, or it would have been found. What is in front of it now is new.
            newer = place + shift
            shift = -place
            handles = Self.numbers(for: now.prefix(newer), besides: list) + list
            if newer > 0 { note("Photos: \(newer) new files") }
            return true
        }
        return false
    }

    /// The camera may give a new file the number another one had before.
    private static func numbers(for files: ArraySlice<UInt32>, besides list: [UInt32]) -> [UInt32] {
        let taken = Set(list)
        var free = max(list.max() ?? 0, files.max() ?? 0)
        return files.map { number in
            guard taken.contains(number) else { return number }
            free += 1
            return free
        }
    }

    /// A copy under way ends here: nobody waits for the rest of a film.
    func close() async {
        _ = try? await set(Property.shrink, 0, within: timing.goodbye)
        _ = try? await set(Property.trueSizes, 0, within: timing.goodbye)
        await connection.close()
    }

    /// Asked something every few seconds, the camera keeps its network open. Returns how long it can wait for the next word.
    func keepAwake(after idle: Duration) async throws -> Duration {
        if await silence >= idle {
            try await turn.withLock {
                // A file may have come in the meantime.
                if await self.silence >= idle { _ = try await self.events() }
            }
        }
        return max(idle - (await silence), .milliseconds(100))
    }

    private var silence: Duration { get async { ContinuousClock.now - (await connection.lastAnswer) } }

    private func waitForPermission(_ confirm: @Sendable () async -> Void) async throws {
        let end = ContinuousClock.now + timing.permission
        var told = false
        while try await events()[Property.state, default: 0] == 0 {
            guard ContinuousClock.now < end else { throw BridgeError.photosNotAllowed }
            if !told {
                told = true
                note("Photos: waiting for OK on the camera")
                await confirm()
            }
            try await Task.sleep(for: timing.look)
        }
    }

    /// Just after opening, the camera may still answer with an empty list.
    private func list() async throws -> [UInt32] {
        for look in 1...timing.looks {
            _ = try await ask(.getDevicePropValue, [Property.photoCount])
            let reply = try await ask(.getDevicePropValue, [Property.photoList])
            if let handles = try Self.handles(reply), !handles.isEmpty { return handles }
            if look < timing.looks { try await Task.sleep(for: timing.look) }
        }
        let everything = try await ask(.getObjectHandles, [0xFFFF_FFFF, 0, 0])
        note("Photos: no list of its own from the camera, \(everything.response.hex) to the general question")
        return try Self.handles(everything) ?? []
    }

    /// The camera numbers its files in the order they were taken.
    private static func handles(_ reply: PTPReply) throws -> [UInt32]? {
        guard reply.isOK, !reply.data.isEmpty else { return nil }
        var reader = ByteReader(reply.data)
        let handles = try reader.u32Array()
        guard let first = handles.first, let last = handles.last else { return [] }
        return first < last ? handles.reversed() : handles
    }

    // MARK: - Files

    /// Files `start` up to `start + count` of the list, newest first. Files the camera no longer has are left out.
    func files(from start: Int, count: Int) async throws -> [MediaFile] {
        var files: [MediaFile] = []
        for handle in handles.dropFirst(start).prefix(count) {
            if let file = try await describe(handle) { files.append(file) }
        }
        return files
    }

    func thumbnail(_ handle: UInt32) async throws -> Data {
        if let picture = pictures.removeValue(forKey: handle) { return picture }
        let reply = try await turn.withLock {
            guard let file = try await self.announce(handle) else { throw BridgeError.mediaNotFound(handle: handle) }
            return try await self.ask(.getThumb, [file.number])
        }
        guard reply.isOK, !reply.data.isEmpty else { throw BridgeError.ptp(operation: .getThumb, response: reply.response) }
        return reply.data
    }

    /// The small copy the camera makes for telephones: large enough for a screen, here in a moment. The camera gives
    /// small copies of everything until it is told otherwise, so nothing else may come in between.
    func preview(_ handle: UInt32) async throws -> Data {
        try await turn.withLock { try await self.smallCopy(handle) }
    }

    private func smallCopy(_ handle: UInt32) async throws -> Data {
        let change = try await set(Property.shrink, Self.small)
        guard change.isOK else { throw BridgeError.ptp(operation: .setDevicePropValue, response: change.response) }
        let copy: Result<Data, any Error>
        do { copy = .success(try await wholeCopy(handle)) } catch { copy = .failure(error) }
        // Without the way back every later file would be a small one.
        guard try await set(Property.shrink, Self.original).isOK else { throw BridgeError.photosLost }
        return try copy.get()
    }

    /// The size the camera names is still the original's: the copy ends with the picture, or where nothing more comes.
    private func wholeCopy(_ handle: UInt32) async throws -> Data {
        guard let number = try await announce(handle)?.number else { throw BridgeError.mediaNotFound(handle: handle) }
        var copy = Data()
        while copy.count < Self.largestPreview {
            do {
                let part = try await partial(number, at: Int64(copy.count), length: Self.window, isEven: true)
                if part.isEmpty { break }
                copy.append(part)
                if part.count < Self.window - Self.block, copy.suffix(2) == Self.jpegEnd { break }
            } catch BridgeError.ptp where !copy.isEmpty {
                break
            }
        }
        guard !copy.isEmpty else { throw BridgeError.photoIncomplete(received: 0, expected: 0) }
        return copy
    }

    func read(_ handle: UInt32, offset: Int64, length: Int) async throws -> Data {
        guard let file = known[handle] else { throw BridgeError.mediaNotFound(handle: handle) }
        return try await turn.withLock { try await self.range(file, from: offset, length: length) }
    }

    /// Asks from the even place before `offset` on, and from there exactly where the last piece ended: an X-E5 hands a
    /// file out in sections of 12,582,880 bytes, and no piece reaches into the next one. Going back to an even place
    /// there would only give the end of the old section again, and look like the end of the file.
    private func range(_ file: MediaFile, from offset: Int64, length: Int) async throws -> Data {
        guard let number = try await announce(file.handle)?.number else { throw BridgeError.mediaNotFound(handle: file.handle) }
        let end = min(offset + Int64(length), sizesAreTrue ? file.size : .max)
        var data = Data()
        while offset + Int64(data.count) < end {
            let position = offset + Int64(data.count)
            let wanted = Int(min(Int64(Self.window), end - position))
            var part = data.isEmpty ? try await partial(number, at: position, length: wanted, isEven: true) : Data()
            if part.isEmpty { part = try await partial(number, at: position, length: wanted) }
            data.append(part)
            if part.isEmpty || !sizesAreTrue && part.count < wanted - Self.block { break }
        }
        return data
    }

    /// Hands the whole file over piece by piece and tells how far it is. Throws when the camera ends before the size it gave.
    func fetch(
        _ handle: UInt32, arrived: @escaping @Sendable (_ received: Int64, _ size: Int64) -> Void, _ take: @Sendable (Data) async throws -> Void
    ) async throws {
        guard let file = known[handle] else { throw BridgeError.mediaNotFound(handle: handle) }
        try await turn.withLock { try await self.whole(file, arrived, take) }
    }

    private func whole(
        _ file: MediaFile, _ arrived: @escaping @Sendable (Int64, Int64) -> Void, _ take: @Sendable (Data) async throws -> Void
    ) async throws {
        guard let number = try await announce(file.handle)?.number else { throw BridgeError.mediaNotFound(handle: file.handle) }
        let window = try await largestPiece()
        var received: Int64 = 0
        while !sizesAreTrue || received < file.size {
            let wanted = sizesAreTrue ? Int(min(Int64(window), file.size - received)) : window
            let start = received
            let part = try await partial(number, at: start, length: wanted) { count in
                arrived(start + Int64(count), max(file.size, start + Int64(count)))
            }
            if part.count < wanted { note("Photos: \(part.count) of \(wanted) bytes at \(start) of \(file.size)") }
            if part.isEmpty { break }
            received += Int64(part.count)
            try await take(part)
            arrived(received, max(file.size, received))
            if !sizesAreTrue, part.count < wanted - Self.block { break }
        }
        guard received > 0, !sizesAreTrue || received == file.size else {
            throw BridgeError.photoIncomplete(received: Int(received), expected: Int(file.size))
        }
    }

    /// Every known client asks for it anew before a file.
    private func largestPiece() async throws -> Int {
        let reply = try await ask(.getDevicePropValue, [Property.largestPiece])
        guard reply.isOK, reply.data.count == 4 else { return Self.window }
        var reader = ByteReader(reply.data)
        let size = try reader.u32()
        return size < UInt32(Self.block) ? Self.window : Int(min(size, Self.largestWindow))
    }

    /// At most `length` bytes from `offset` on, fewer if the camera gives fewer, none at the end of the file. `isEven`
    /// asks from the even place before `offset` and drops what lies in between.
    private func partial(
        _ handle: UInt32, at offset: Int64, length: Int, isEven: Bool = false, arrived: (@Sendable (Int) -> Void)? = nil
    ) async throws -> Data {
        let skipped = isEven ? Int(offset % Int64(Self.block)) : 0
        let (start, length) = (offset - Int64(skipped), length + skipped)
        var parameters = [handle, UInt32(truncatingIfNeeded: start), UInt32(length)]
        if start > Int64(UInt32.max) { parameters.append(UInt32(start >> 32)) }
        let reply = try await ask(.getPartialObject, parameters, within: timing.piece, arrived: arrived)
        guard reply.isOK else {
            throw reply.response == .invalidObjectHandle
                ? BridgeError.mediaNotFound(handle: handle)
                : BridgeError.ptp(operation: .getPartialObject, response: reply.response)
        }
        guard reply.data.count <= length else { throw BridgeError.malformed("Mehr Bytes als gefragt") }
        return Data(reply.data.dropFirst(skipped))
    }

    /// Takes the picture along: an X-E5 needs half a second to describe a file and almost nothing for the picture after it,
    /// and wants to describe the file again if anything else comes in between.
    private func describe(_ handle: UInt32) async throws -> MediaFile? {
        if let file = known[handle] { return file }
        let answer = try await turn.withLock { () -> (reply: PTPReply, picture: Data?)? in
            guard let file = try await self.announce(handle) else { return nil }
            let picture = try await self.ask(.getThumb, [file.number])
            return (file.reply, picture.isOK && !picture.data.isEmpty ? picture.data : nil)
        }
        guard let answer, let info = PhotoInfo(answer.reply.data) else { return nil }
        // Something was deleted meanwhile, and the others have moved up.
        if anew != nil, known.values.contains(where: { info.isSame(as: $0) }) { return nil }
        let kind = info.name.split(separator: ".").last?.lowercased() ?? ""
        let isMovie = ["mov", "mp4"].contains(kind)
        var file = MediaFile(handle: handle, name: info.name, uti: nil, size: info.size, created: nil,
                             width: info.width, height: info.height, raw: kind == "raf")
        known[handle] = file
        if pictures.count >= Self.mostPictures { pictures = [:] }
        pictures[handle] = answer.picture
        var taken = info.created
        if taken == nil, !isMovie {
            taken = PhotoDate.taken(in: try await read(handle, offset: 0, length: Self.headLength))
        }
        file.created = taken.map { $0.formatted(.iso8601) }
        known[handle] = file
        return file
    }

    /// The camera wants to be asked about a file before it hands anything of it out. Answers its number in this
    /// connection, or nothing if it is gone. After a return the number alone says nothing: name, size and time have to be
    /// the same. It is most likely where it was, counted from the oldest.
    private func announce(_ handle: UInt32) async throws -> (number: UInt32, reply: PTPReply)? {
        guard let anew else {
            let reply = try await ask(.getObjectInfo, [handle])
            return reply.isOK ? (handle, reply) : nil
        }
        guard let place = handles.firstIndex(of: handle) else { return nil }
        let (file, middle) = (known[handle], place < newer ? place : place + shift)
        for distance in 0...(file == nil ? 0 : Self.farthest) {
            for index in distance == 0 ? [middle] : [middle - distance, middle + distance] where anew.indices.contains(index) {
                let reply = try await ask(.getObjectInfo, [anew[index]])
                guard reply.isOK, let info = PhotoInfo(reply.data) else { continue }
                guard let file else { return (anew[index], reply) }
                guard info.isSame(as: file) else { continue }
                if place >= newer { shift = index - place }
                return (anew[index], reply)
            }
        }
        return nil
    }

    // MARK: - Questions

    private func events() async throws -> [UInt32: UInt32] {
        let reply = try await connection.send(.getDevicePropValue, [CameraEvents.property])
        return reply.isOK ? CameraEvents.numbers(in: reply.data) : [:]
    }

    private func set(_ property: UInt32, _ value: UInt16, within limit: Duration? = nil) async throws -> PTPReply {
        var writer = ByteWriter()
        writer.u16(value)
        return try await ask(.setDevicePropValue, [property], dataOut: writer.data, within: limit)
    }

    /// Asks again while the camera is busy with itself.
    private func ask(
        _ operation: PTPOperationCode, _ parameters: [UInt32] = [], dataOut: Data? = nil, within limit: Duration? = nil,
        arrived: (@Sendable (Int) -> Void)? = nil
    ) async throws -> PTPReply {
        for _ in 1..<Self.busyAnswers {
            let reply = try await connection.send(operation, parameters, dataOut: dataOut, within: limit, arrived: arrived)
            guard reply.response == .deviceBusy else { return reply }
            try await Task.sleep(for: timing.busy)
        }
        return try await connection.send(operation, parameters, dataOut: dataOut, within: limit, arrived: arrived)
    }
}
