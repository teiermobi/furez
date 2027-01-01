import Foundation

/// The Fujifilm protocol over any PTP transport: status, custom slots C1–C7, and the settings file that holds FS1–FS3.
/// Every public operation runs alone (the slot selector is shared state on the camera) and puts the selector back.
public final class FujiCamera: Sendable {
    private let transport: any PTPTransport
    private let media: (any MediaSource)?
    private let lock = AsyncLock()
    private let lensReads = LensReads()

    /// `media` lists the card; nil where the transport has no catalog (the card then counts as unavailable).
    public init(transport: any PTPTransport, media: (any MediaSource)? = nil) {
        self.transport = transport
        self.media = media
    }

    // MARK: - The card (read-only)

    // Under the same lock as everything else: a preview must never slip in between the steps of a restore.

    public func mediaFiles() async throws -> [MediaFile] {
        let media = try requireMedia()
        return try await lock.withLock { try await media.files() }
    }

    public func mediaThumbnail(handle: UInt32, maxPixels: Int?) async throws -> Data {
        let media = try requireMedia()
        return try await lock.withLock { try await media.thumbnail(handle: handle, maxPixels: maxPixels) }
    }

    public func mediaRead(handle: UInt32, offset: Int64, length: Int) async throws -> Data {
        let media = try requireMedia()
        return try await lock.withLock { try await media.read(handle: handle, offset: offset, length: length) }
    }

    public func mediaDownload(handle: UInt32, to directory: URL, as name: String) async throws -> String {
        let media = try requireMedia()
        return try await lock.withLock { try await media.download(handle: handle, to: directory, as: name) }
    }

    private func requireMedia() throws -> any MediaSource {
        guard let media else { throw BridgeError.mediaUnavailable }
        return media
    }

    // MARK: - Reading

    public func status() async throws -> CameraStatus {
        try await lock.withLock { try await self.readStatus() }
    }

    /// C1…C7 with every raw value. Stops at the first slot the selector refuses (bodies with fewer slots).
    public func readSlots(settle: Duration = .zero) async throws -> [SlotSnapshot] {
        try await lock.withLock { try await self.readAllSlots(settle: settle) }
    }

    /// The whole settings file. Read-only.
    public func readSettingsFile() async throws -> SettingsFileRead {
        try await lock.withLock { try await self.downloadSettingsFile() }
    }

    // MARK: - Writing

    /// Sends a whole settings file back and reads it back. THIS OVERWRITES EVERY CAMERA SETTING.
    ///
    /// Guards: the file must be a Fujifilm settings file of the connected model and exactly as long as the camera's
    /// own. The restore runs in a fresh session because the X-E5 refuses a restore in a session that already
    /// downloaded the file (fuji-recipes ADR 0004). Backups, diffs and confirmation are the caller's job.
    public func restoreSettingsFile(_ file: Data) async throws -> RestoreReport {
        try await lock.withLock { try await self.restore(file) }
    }

    /// Hands the camera a part of an update for FUREZ. It comes as a settings file with a wrong sum: a camera refuses it
    /// as settings, with or without FUREZ, and that is a normal end here. What the camera kept stands in the next
    /// settings file, so nothing is read back or compared. Returns whether the camera said it took the file.
    public func offerSettingsFile(_ file: Data) async throws -> Bool {
        try await lock.withLock { try await self.offer(file) }
    }

    /// Writes raw values into custom slot `index` in exactly the given order (the domain plans order and conditions),
    /// stops at the first refusal, reads the slot back and puts the selector back. Only codes of the stored slot block
    /// 0xD18E…0xD1A4 are allowed: 0xD1A5 and beyond change the live shooting state.
    public func writeSlot(index: Int, name: String?, writes: [SlotWrite], settle: Duration = .zero) async throws -> SlotWriteReport {
        guard (1...FujiSlots.maximum).contains(index) else {
            throw BridgeError.invalidParams("Slot C\(index) gibt es nicht (C1–C\(FujiSlots.maximum))")
        }
        let planned = try writes.map { try Self.validated($0) }
        let nameData = try name.map { try Self.validatedName($0) }
        return try await lock.withLock { try await self.write(index: index, nameData: nameData, writes: planned, settle: settle) }
    }

    /// Spike, way 2: does the slot selector accept values beyond C7 (pointing at FS1–FS3)? Only moves the edit
    /// pointer, never a setting, and puts it back.
    public func probeSelector(values: ClosedRange<Int>) async throws -> [SelectorProbe] {
        try await lock.withLock { try await self.probe(values) }
    }

    /// Diagnosis for the CLI: reads every lens-name candidate, advertised or not, read-only. Reports the answer, the
    /// shape of the value and the extracted name, never the value itself (it holds the lens serial number).
    public func probeLens() async throws -> [LensProbe] {
        try await lock.withLock { try await self.readLensCandidates() }
    }

    /// Diagnosis for the CLI: may a property (the USB mode by default) be set over the cable, and to which values?
    /// Asks the camera for the property's description (GetDevicePropDesc); reads only, never sets it.
    public func describeProperty(_ property: DevicePropertyCode = .fujiUSBMode) async throws -> PropertyProbe {
        try await lock.withLock { try await self.describe(property) }
    }

    // MARK: - Implementation (call only while holding `lock`)

    private func describe(_ property: DevicePropertyCode) async throws -> PropertyProbe {
        let info = try DeviceInfo.parse(try await expectOK(.getDeviceInfo))
        let reply = try await call(.getDevicePropDesc, [UInt32(property.rawValue)])
        var probe = PropertyProbe(describesProperties: info.advertises(.getDevicePropDesc), advertised: info.advertises(property),
                                 response: reply.response.description, description: nil, unreadable: nil)
        guard reply.isOK else { return probe }
        do {
            probe.description = try DevicePropDesc.parse(reply.data)
        } catch {
            probe.unreadable = (error as? BridgeError)?.message ?? String(describing: error)
        }
        return probe
    }

    private func readStatus(lens readLens: Bool = true) async throws -> CameraStatus {
        let info = try DeviceInfo.parse(try await expectOK(.getDeviceInfo))
        let mode = try await call(.getDevicePropValue, [UInt32(DevicePropertyCode.fujiUSBMode.rawValue)])
        let lens = readLens ? await lensName(advertisedIn: info) : nil
        return CameraStatus(deviceInfo: info, usbMode: FujiUSBMode(raw: mode.u16Value), lens: lens)
    }

    /// Best effort, after everything the status needs: asks each advertised lens-name candidate (GetDevicePropValue
    /// only) and keeps the first confident model name. A refusal, odd data or a failed command gives nil, never a
    /// failed status. After a failed command this body is not asked again: a timeout would hold up every later status.
    private func lensName(advertisedIn info: DeviceInfo) async -> String? {
        if await lensReads.stopped { return nil }
        for property in DevicePropertyCode.fujiLensNameCandidates where info.advertises(property) {
            guard let reply = try? await call(.getDevicePropValue, [UInt32(property.rawValue)]) else {
                await lensReads.stop()
                return nil
            }
            if reply.isOK, let name = LensName.extract(fromPropertyData: reply.data) { return name }
        }
        return nil
    }

    private func readLensCandidates() async throws -> [LensProbe] {
        let info = try DeviceInfo.parse(try await expectOK(.getDeviceInfo))
        var probes: [LensProbe] = []
        for property in DevicePropertyCode.fujiLensNameCandidates {
            let reply = try await call(.getDevicePropValue, [UInt32(property.rawValue)])
            let value = reply.isOK ? (try? PTPString.decode(reply.data)) : nil
            probes.append(LensProbe(code: property.hex, advertised: info.advertises(property), response: reply.response.description,
                                    accepted: reply.isOK,
                                    fields: value.map { $0.split(separator: ",", omittingEmptySubsequences: false).count },
                                    name: value.flatMap { LensName.extract(from: $0) }))
        }
        return probes
    }

    private func readAllSlots(settle: Duration) async throws -> [SlotSnapshot] {
        let saved = try await call(.getDevicePropValue, [UInt32(DevicePropertyCode.fujiSlotSelector.rawValue)])
        guard let savedSelector = saved.u16Value else { throw BridgeError.slotsUnavailable(response: saved.response) }

        var slots: [SlotSnapshot] = []
        do {
            for index in 1...FujiSlots.maximum {
                let response = try await setU16(.fujiSlotSelector, UInt16(index))
                guard response == .ok else {
                    if index == 1 || response == .deviceBusy {
                        throw BridgeError.ptp(operation: .setDevicePropValue, response: response)
                    }
                    break
                }
                if settle > .zero { try await Task.sleep(for: settle) }
                slots.append(try await readSelectedSlot(index))
            }
        } catch {
            _ = try? await setU16(.fujiSlotSelector, savedSelector)
            throw error
        }
        // The selector is only an edit pointer: failing to put it back loses nothing, so it doesn't fail the read.
        _ = try? await setU16(.fujiSlotSelector, savedSelector)
        return slots
    }

    /// Nothing when the camera does not say.
    private func selectedName() async throws -> String? {
        let reply = try await call(.getDevicePropValue, [UInt32(DevicePropertyCode.fujiSlotName.rawValue)])
        return reply.isOK ? try? PTPString.decode(reply.data) : nil
    }

    private func readSelectedSlot(_ index: Int) async throws -> SlotSnapshot {
        var values: [String: Int] = [:]
        var refused: [String: String] = [:]

        let nameReply = try await call(.getDevicePropValue, [UInt32(DevicePropertyCode.fujiSlotName.rawValue)])
        let name = nameReply.isOK ? try? PTPString.decode(nameReply.data) : nil
        if !nameReply.isOK { refused[DevicePropertyCode.fujiSlotName.hex] = nameReply.response.hex }

        for property in DevicePropertyCode.fujiSlotSettings {
            let reply = try await call(.getDevicePropValue, [UInt32(property.rawValue)])
            if let value = reply.u16Value {
                values[property.hex] = Int(value)
            } else {
                refused[property.hex] = reply.response.hex
            }
        }
        return SlotSnapshot(index: index, name: name, values: values, refused: refused)
    }

    private func downloadSettingsFile() async throws -> SettingsFileRead {
        let info = try await expectOK(.getObjectInfo, [FujiSettingsObject.handle])
        var reader = ByteReader(info, offset: FujiSettingsObject.compressedSizeOffset)
        let announced = (try? reader.u32()).map(Int.init)
        let data = try await expectOK(.getObject, [FujiSettingsObject.handle])
        try SettingsFile.validate(data)
        return SettingsFileRead(data: data, announcedSize: announced)
    }

    private func restore(_ file: Data) async throws -> RestoreReport {
        try SettingsFile.validate(file)
        let status = try await readStatus(lens: false)
        let fileModel = SettingsFile.model(in: file)
        guard SettingsFile.modelsMatch(fileModel, status.model) else {
            throw BridgeError.modelMismatch(file: fileModel.isEmpty ? "unbekanntes Modell" : fileModel, camera: status.model)
        }
        let before = try await downloadSettingsFile().data
        guard before.count == file.count else {
            throw BridgeError.sizeMismatch(file: file.count, camera: before.count)
        }

        await transport.closeSession()
        _ = try await expectOK(.sendObjectInfo, FujiSettingsObject.sendObjectInfoParameters, data: Self.objectInfo(size: file.count))
        _ = try await expectOK(.sendObject, data: file)
        await transport.closeSession()

        let after = try await downloadSettingsFile().data
        let differing = SettingsFile.differences(file, after).map(\.offset)
        return RestoreReport(before: before, sent: file, after: after, differingOffsets: differing)
    }

    private func offer(_ file: Data) async throws -> Bool {
        try SettingsFile.validate(file)
        guard SettingsFile.isUpdatePart(file) else { throw BridgeError.invalidParams("kein Teil eines Updates") }
        // As for a restore: a session that already downloaded the file takes none.
        await transport.closeSession()
        _ = try await expectOK(.sendObjectInfo, FujiSettingsObject.sendObjectInfoParameters, data: Self.objectInfo(size: file.count))
        let reply = try await call(.sendObject, data: file)
        await transport.closeSession()
        return reply.isOK
    }

    private func write(index: Int, nameData: Data?, writes: [(DevicePropertyCode, UInt16)], settle: Duration) async throws -> SlotWriteReport {
        let saved = try await call(.getDevicePropValue, [UInt32(DevicePropertyCode.fujiSlotSelector.rawValue)])
        guard let savedSelector = saved.u16Value else { throw BridgeError.slotsUnavailable(response: saved.response) }

        var results: [SlotWriteResult] = []
        var completed = true
        let after: SlotSnapshot
        do {
            let selected = try await setU16(.fujiSlotSelector, UInt16(index))
            guard selected == .ok else { throw BridgeError.ptp(operation: .setDevicePropValue, response: selected) }
            if settle > .zero { try await Task.sleep(for: settle) }

            func writeName(_ data: Data) async throws {
                let response = try await call(.setDevicePropValue, [UInt32(DevicePropertyCode.fujiSlotName.rawValue)], data: data).response
                results.append(SlotWriteResult(code: DevicePropertyCode.fujiSlotName.hex, value: data.count, response: response.description, accepted: response == .ok))
                completed = response == .ok
            }
            // The name goes last (ILFforever docs/protocol.md write sequence), but not into a slot that has none: an X-E5 takes an
            // empty slot into use with its name, and fills it with the settings of the moment (tried with firmware 1.12 in an emulator).
            let isNamed = try await selectedName() != ""
            if !isNamed, let nameData { try await writeName(nameData) }
            for (property, value) in writes where completed {
                let response = try await setU16(property, value)
                results.append(SlotWriteResult(code: property.hex, value: Int(value), response: response.description, accepted: response == .ok))
                guard response == .ok else {
                    completed = false
                    break
                }
            }
            if completed, isNamed, let nameData { try await writeName(nameData) }
            after = try await readSelectedSlot(index)
        } catch {
            _ = try? await setU16(.fujiSlotSelector, savedSelector)
            throw error
        }
        _ = try? await setU16(.fujiSlotSelector, savedSelector)
        return SlotWriteReport(index: index, results: results, completed: completed, after: after)
    }

    /// Slot names: at most 25 printable ASCII characters (zgrimz docs/03-encodings.md, ILFforever docs/name-rules.md).
    static let maximumNameLength = 25

    static func validatedName(_ name: String) throws -> Data {
        let printableASCII = name.unicodeScalars.allSatisfy { $0.value >= 0x20 && $0.value < 0x7F }
        guard printableASCII, name.count <= maximumNameLength else {
            throw BridgeError.invalidParams("Slot-Name muss aus höchstens \(maximumNameLength) ASCII-Zeichen bestehen")
        }
        return try PTPString.encode(name)
    }

    static func validated(_ write: SlotWrite) throws -> (DevicePropertyCode, UInt16) {
        guard write.code.hasPrefix("0x"), let raw = UInt16(write.code.dropFirst(2), radix: 16) else {
            throw BridgeError.invalidParams("\(write.code) ist kein Eigenschaftscode")
        }
        let property = DevicePropertyCode(rawValue: raw)
        guard DevicePropertyCode.fujiSlotSettings.contains(property) else {
            throw BridgeError.invalidParams("\(write.code) liegt außerhalb des Slot-Blocks 0xD18E–0xD1A4")
        }
        guard let value = UInt16(exactly: write.value) else {
            throw BridgeError.invalidParams("\(write.value) passt nicht in 16 Bit")
        }
        return (property, value)
    }

    private func probe(_ values: ClosedRange<Int>) async throws -> [SelectorProbe] {
        let saved = try await call(.getDevicePropValue, [UInt32(DevicePropertyCode.fujiSlotSelector.rawValue)])
        guard let savedSelector = saved.u16Value else { throw BridgeError.slotsUnavailable(response: saved.response) }
        var probes: [SelectorProbe] = []
        for value in values {
            let response = try await setU16(.fujiSlotSelector, UInt16(clamping: value))
            probes.append(SelectorProbe(value: value, response: response.description, accepted: response == .ok))
        }
        _ = try? await setU16(.fujiSlotSelector, savedSelector)
        return probes
    }

    /// The ObjectInfo dataset announcing a settings file: format 0x5000 and the size, everything else zero.
    static func objectInfo(size: Int) -> Data {
        var info = Data(count: FujiSettingsObject.objectInfoLength)
        var format = ByteWriter()
        format.u16(FujiSettingsObject.objectFormat)
        info.replaceSubrange(FujiSettingsObject.objectFormatOffset..<FujiSettingsObject.objectFormatOffset + 2, with: format.data)
        var length = ByteWriter()
        length.u32(UInt32(size))
        info.replaceSubrange(FujiSettingsObject.compressedSizeOffset..<FujiSettingsObject.compressedSizeOffset + 4, with: length.data)
        return info
    }

    // MARK: - PTP helpers

    private func call(_ operation: PTPOperationCode, _ parameters: [UInt32] = [], data: Data? = nil) async throws -> PTPReply {
        try await transport.send(operation, parameters: parameters, dataOut: data)
    }

    private func expectOK(_ operation: PTPOperationCode, _ parameters: [UInt32] = [], data: Data? = nil) async throws -> Data {
        let reply = try await call(operation, parameters, data: data)
        guard reply.isOK else { throw BridgeError.ptp(operation: operation, response: reply.response) }
        return reply.data
    }

    private func setU16(_ property: DevicePropertyCode, _ value: UInt16) async throws -> PTPResponseCode {
        var writer = ByteWriter()
        writer.u16(value)
        return try await call(.setDevicePropValue, [UInt32(property.rawValue)], data: writer.data).response
    }
}

/// Remembers that a lens read failed as a command on this body, so later status reads skip it.
private actor LensReads {
    private(set) var stopped = false
    func stop() { stopped = true }
}
