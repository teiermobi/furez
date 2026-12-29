import Foundation
import FujiBridgeCore

extension CLI {
    // MARK: doctor

    /// Walks the connection chain and stops at the first broken link, with what to do about it.
    func doctor() async -> Int32 {
        func pass(_ step: String, _ text: String) { Terminal.out("✓ \(step)  \(text)") }
        func fail(_ step: String, _ text: String, _ hint: String) -> Int32 {
            Terminal.out("✗ \(step)  \(text)\n\n  → \(hint)")
            return 1
        }

        let onUSB = USBProbe.fujifilmOnUSB()
        if onUSB { pass("1. USB      ", "Fujifilm-Gerät am USB") }
        guard let camera = await browser.camera(waitingUpTo: Self.cameraWait) else {
            if !onUSB {
                return fail("1. USB      ", "keine Fujifilm am USB",
                            "Kamera aus, USB-C-DATENkabel direkt am Mac einstecken, Kamera an. Reine Ladekabel sehen gleich aus.")
            }
            let others = browser.allDeviceNames
            return fail("2. Kamera   ", "macOS bietet sie nicht als PTP-Kamera an",
                        "Am USB, aber im Kartenleser-Modus. An der Kamera: MENU ▸ Netzwerk/USB ▸ VERBINDUNGSMODUS ▸ "
                            + "\(FujiUSBMode.rawConversionBackupRestore.label); dann Kabel neu stecken."
                            + (others.isEmpty ? "" : " Andere Kameras: \(others.joined(separator: ", "))."))
        }
        pass("2. Kamera   ", "macOS bietet \(browser.firstCameraName ?? "sie") als PTP-Kamera an")

        let status: CameraStatus
        do {
            status = try await camera.status()
        } catch {
            return fail("3. Sitzung  ", "keine Sitzung", "\(describe(error)) FUJIFILM TETHER APP, Fotos und Digitale Bilder beenden.")
        }
        pass("3. Sitzung  ", "\(status.model), Firmware \(status.firmware), Seriennr. \(Terminal.masked(status.serialNumber))")

        guard status.usbMode.allowsSettingsAccess else {
            return fail("4. Modus    ", status.usbMode.label,
                        "USB-Modus auf \(FujiUSBMode.rawConversionBackupRestore.label) stellen, Kabel neu stecken.")
        }
        pass("4. Modus    ", status.usbMode.label)

        do {
            let slots = try await camera.readSlots()
            pass("5. Slots    ", "C1–C\(slots.count) lesbar: " + slots.map { $0.name.flatMap { $0.isEmpty ? nil : $0 } ?? $0.label }.joined(separator: ", "))
        } catch {
            return fail("5. Slots    ", "nicht lesbar", describe(error))
        }

        do {
            let file = try await camera.readSettingsFile()
            pass("6. Datei    ", "Einstellungsdatei \(file.data.count) Bytes, Modell laut Datei: \(SettingsFile.model(in: file.data))")
        } catch {
            return fail("6. Datei    ", "Einstellungsdatei nicht lesbar", describe(error))
        }
        Terminal.out("\nAlles bereit.")
        return 0
    }

    // MARK: status

    /// The lens lines print the extracted model name only: the raw lens value holds the lens serial number.
    func status() async throws {
        let camera = try await requireCamera()
        let status = try await camera.status()
        Terminal.out("""
        Kamera     \(status.manufacturer) \(status.model)
        Firmware   \(status.firmware)
        Seriennr.  \(Terminal.masked(status.serialNumber))
        USB-Modus  \(status.usbMode.label)\(status.usbMode.allowsSettingsAccess ? "" : "  ← Einstellungen nicht zugänglich")
        Meldet     Slot-Wähler 0xD18C: \(status.advertisesSlotSelector ? "ja" : "nein"), Objekt-Transfer: \(status.advertisesObjectTransfer ? "ja" : "nein")
        Objektiv   \(status.lens ?? "kein Name erkannt")
        """)
        let advertised = Set(status.advertisedLensProperties ?? [])
        for property in DevicePropertyCode.fujiLensNameCandidates {
            Terminal.out("           Kandidat \(property): gemeldet \(advertised.contains(property.hex) ? "ja" : "nein")")
        }

        guard arguments.has("lens-probe") else {
            if status.lens == nil { Terminal.out("           Mit --lens-probe auch ungemeldete Kandidaten lesen (nur lesen).") }
            return
        }
        Terminal.out("\nObjektiv-Probe: jeder Kandidat, auch ungemeldet, nur lesen, ohne Rohwert")
        for probe in try await camera.probeLens() {
            let shape = probe.fields.map { ", PTP-String mit \($0) \($0 == 1 ? "Feld" : "Feldern")" }
                ?? (probe.accepted ? ", kein PTP-String" : "")
            let name = probe.accepted ? ", Name: \(probe.name ?? "keiner erkannt")" : ""
            Terminal.out("  \(probe.code)  gemeldet \(probe.advertised ? "ja" : "nein")  Antwort \(probe.response)\(shape)\(name)")
        }
    }

    // MARK: media

    /// What the card shows in the current USB mode: counts per kind and the newest few names. Read-only.
    func media() async throws {
        let camera = try await requireCamera()
        let status = try await camera.status()
        let files = try await camera.mediaFiles()
        Terminal.out("USB-Modus  \(status.usbMode.label)")
        Terminal.out("Dateien    \(files.count) (RAW \(files.filter(\.raw).count), andere \(files.filter { !$0.raw }.count))")
        let kinds = Dictionary(grouping: files) { ($0.name as NSString).pathExtension.uppercased() }
        Terminal.out("Endungen   \(kinds.keys.sorted().map { "\($0) \(kinds[$0]?.count ?? 0)" }.joined(separator: ", "))")
        for file in files.sorted(by: { ($0.created ?? "") > ($1.created ?? "") }).prefix(5) {
            Terminal.out("  \(file.name)  \(file.size / 1_000) KB  \(file.created ?? "ohne Datum")")
        }
        if files.isEmpty {
            Terminal.out("Die Kamera zeigt in diesem Modus keine Aufnahmen. Probe: Verbindungsmodus USB-KARTENLESER.")
        }
    }

    // MARK: usb-modus

    /// Whether the camera lets the USB mode (0xD16E) be set over the cable, and to what. Asks for the property's
    /// description only; nothing is set.
    func usbMode() async throws {
        let property = try arguments.value("eigenschaft").map { text -> DevicePropertyCode in
            guard let code = UInt16(text.replacingOccurrences(of: "0x", with: ""), radix: 16) else {
                throw BridgeError.invalidParams("--eigenschaft erwartet einen Code wie 0xD18C.")
            }
            return DevicePropertyCode(rawValue: code)
        } ?? .fujiUSBMode
        let camera = try await requireCamera()
        let probe = try await camera.describeProperty(property)
        let isMode = property == .fujiUSBMode
        let name = { (value: Int64) -> String in
            isMode ? "\(value) (\(FujiUSBMode(raw: UInt16(clamping: value)).label))" : "\(value)"
        }
        Terminal.out("Meldet     GetDevicePropDesc: \(probe.describesProperties ? "ja" : "nein"), \(property): \(probe.advertised ? "ja" : "nein")")
        Terminal.out("Antwort    \(probe.response)")
        if let unreadable = probe.unreadable { Terminal.out("Unlesbar   \(unreadable)") }
        guard let description = probe.description else { return }
        Terminal.out(String(format: "Datentyp   0x%04X", description.dataType))
        Terminal.out("Setzbar    \(description.writable ? "ja, laut Kamera" : "nein, nur lesbar")")
        Terminal.out("Aktuell    \(name(description.current))")
        Terminal.out("Werkswert  \(name(description.factoryDefault))")
        switch description.form {
        case .none:
            Terminal.out("Werte      keine Angabe")
        case let .range(min, max, step):
            Terminal.out("Werte      \(min) bis \(max), Schritt \(step)")
        case let .enumeration(values):
            Terminal.out("Werte      \(values.map(name).joined(separator: ", "))")
        }
    }

    // MARK: slots

    func slots() async throws {
        let settle = Int(arguments.value("settle-ms") ?? "0") ?? 0
        let start = ContinuousClock.now
        let slots = try await requireCamera().readSlots(settle: .milliseconds(settle))
        let elapsed = ContinuousClock.now - start

        if arguments.has("json") {
            let encoder = JSONEncoder()
            encoder.outputFormatting = [.prettyPrinted, .sortedKeys]
            Terminal.out(String(decoding: try encoder.encode(SlotsResult(slots: slots)), as: UTF8.self))
            return
        }
        for slot in slots {
            Terminal.out("\(slot.label)  „\(slot.name ?? "?")“")
            for property in DevicePropertyCode.fujiSlotSettings {
                if let value = slot.values[property.hex] {
                    let signed = Int(Int16(truncatingIfNeeded: value))
                    let signedNote = signed < 0 ? "  (signed \(signed))" : ""
                    Terminal.out("  \(property.hex)  \(property.name.padding(toLength: 22, withPad: " ", startingAt: 0)) \(value)\t\(Terminal.hex(value))\(signedNote)")
                } else if let refused = slot.refused[property.hex] {
                    Terminal.out("  \(property.hex)  \(property.name.padding(toLength: 22, withPad: " ", startingAt: 0)) abgelehnt (\(refused))")
                }
            }
            Terminal.out()
        }
        Terminal.out(String(format: "%d Slots in %.2f s gelesen.", slots.count, Double(elapsed.components.seconds) + Double(elapsed.components.attoseconds) / 1e18))
    }

    // MARK: backup

    func backup() async throws {
        let camera = try await requireCamera()
        let status = try await camera.status()
        let read = try await camera.readSettingsFile()
        let directory = backupDirectory()
        let previous = Files.newestBackup(in: directory)
        let url = backupURL(status: status, label: arguments.value("name"))
        try Files.write(read.data, to: url)

        let payload = SettingsFilePayload(read.data, announcedSize: read.announcedSize)
        Terminal.out("""
        Gesichert   \(url.path)
        Größe       \(read.data.count) Bytes (GetObjectInfo meldet \(read.announcedSize.map(String.init) ?? "nichts"))
        SHA-256     \(payload.sha256)
        Modell      \(SettingsFile.model(in: read.data)) laut Datei, \(status.model) laut Kamera, Firmware \(status.firmware)
        Prüfsumme   \(SettingsFile.storedChecksum(read.data).map { Terminal.hex(Int($0)) } ?? "–") bei 0x120
        """)
        if let previous, let old = try? Data(contentsOf: previous) {
            let changes = SettingsFile.differences(old, read.data)
            Terminal.out("Seit \(previous.lastPathComponent): \(changes.count) Bytes anders"
                         + (changes.isEmpty ? "" : "  →  fuji-bridge diff \"\(previous.path)\" \"\(url.path)\""))
        }
    }

    // MARK: restore

    /// Spike steps 5–7: write a settings file, read it back, roll back automatically if anything unexpected changed.
    func restore() async throws -> Int32 {
        let path = try arguments.positional(0, "DATEI")
        guard arguments.has("ich-schaue-zu") else {
            throw UsageError("""
            restore überschreibt ALLE Kameraeinstellungen. Nur mit --ich-schaue-zu, \
            während du neben der Kamera sitzt und das Kabel steckt
            """)
        }
        let file = try Files.read(path)
        let map = try loadMap()
        try map.check(file: file)

        let camera = try await requireCamera()
        let status = try await camera.status()
        Terminal.out("Kamera: \(status.model), Firmware \(status.firmware)")
        let knownFirmware = map.firmware.verifiedBySource + map.firmware.verifiedHere
        if !knownFirmware.contains(status.firmware) {
            let note = "Firmware \(status.firmware) ist in der Offset-Tabelle nicht geprüft (bekannt: \(knownFirmware.joined(separator: ", ")))."
            guard arguments.has("force") else { throw UsageError("\(note) Schutzregel: nur mit --force") }
            Terminal.out("⚠︎ \(note) Weiter wegen --force.")
        }

        let current = try await camera.readSettingsFile().data
        let backupURL = backupURL(status: status, label: "vor-restore")
        try Files.write(current, to: backupURL)
        Terminal.out("Sicherung: \(backupURL.path)")

        let planned = SettingsFile.differences(current, file).filter { !map.isVolatile($0.offset) }
        if planned.isEmpty {
            Terminal.out("Die Datei entspricht dem Kamerastand (Leerlauf-Test).")
        } else {
            Terminal.out("Ändert \(planned.count) Bytes:")
            planned.prefix(40).forEach { Terminal.out("  " + describeChange($0, map: map)) }
            if planned.count > 40 { Terminal.out("  … und \(planned.count - 40) weitere") }
        }
        if Terminal.isInteractive, !Terminal.confirm("Jetzt auf die Kamera schreiben? „ja“ eingeben:", word: "ja") {
            Terminal.out("Abgebrochen, nichts geschrieben.")
            return 1
        }

        let report = try await camera.restoreSettingsFile(file)
        let afterURL = self.backupURL(status: status, label: "nach-restore")
        try Files.write(report.after, to: afterURL)
        let unexpected = report.differingOffsets.filter { !map.isVolatile($0) }
        let bookkeeping = report.differingOffsets.count - unexpected.count

        if unexpected.isEmpty {
            Terminal.out("✓ Geschrieben und zurückgelesen: identisch bis auf \(bookkeeping) Buchhaltungs-Bytes der Kamera.\n  Rückgelesen: \(afterURL.path)")
            return 0
        }

        Terminal.out("✗ Rücklesen weicht an \(unexpected.count) Stellen ab:")
        SettingsFile.differences(report.sent, report.after).filter { !map.isVolatile($0.offset) }.prefix(40)
            .forEach { Terminal.out("  " + describeChange($0, map: map)) }
        Terminal.out("Spiele die Sicherung automatisch zurück …")
        let rollback = try await camera.restoreSettingsFile(report.before)
        let remaining = SettingsFile.differences(report.before, rollback.after).filter { !map.isVolatile($0.offset) }
        if remaining.isEmpty {
            Terminal.out("✓ Sicherung wiederhergestellt; die Kamera ist im Zustand von vorher.")
        } else {
            Terminal.out("""
            ✗ Auch nach dem Zurückspielen \(remaining.count) Abweichungen. Kamera aus- und einschalten, dann:
              fuji-bridge restore "\(backupURL.path)" --ich-schaue-zu --force
            """)
        }
        return 1
    }

    // MARK: probe-selector

    func probeSelector() async throws {
        let upper = max(8, Int(arguments.value("bis") ?? "10") ?? 10)
        let probes = try await requireCamera().probeSelector(values: 8...upper)
        for probe in probes {
            Terminal.out("0xD18C = \(probe.value)  →  \(probe.accepted ? "angenommen" : "abgelehnt") (\(probe.response))")
        }
        let accepted = probes.filter(\.accepted).map(\.value)
        Terminal.out(accepted.isEmpty
            ? "\nWeg 2 entfällt: Der Wähler nimmt nur C1–C7 an. FS1–FS3 gehen über die Einstellungsdatei."
            : "\nWerte \(accepted.map(String.init).joined(separator: ", ")) angenommen: mit `slots`-Lesen dieser Werte weiter prüfen, NICHT schreiben.")
    }

    // MARK: helpers

    func describe(_ error: any Error) -> String {
        (error as? BridgeError)?.message ?? error.localizedDescription
    }

    func describeChange(_ change: ByteChange, map: FSMap) -> String {
        let old = change.old.map { String(format: "%3d", $0) } ?? "  –"
        let new = change.new.map { String(format: "%3d", $0) } ?? "–"
        var line = "\(String(format: "%6d", change.offset))  \(Terminal.hex(change.offset, digits: 5))  \(old) → \(new)"
        if let (field, slot) = map.locate(change.offset) {
            line += "   \(slot) \(field.key)"
            if field.size == 1, let oldByte = change.old, let newByte = change.new {
                line += ": \(field.decode.display(Int(oldByte))) → \(field.decode.display(Int(newByte)))"
            }
            if field.evidence == FSMap.unverified { line += "  (unbestätigt)" }
        } else if change.offset == map.checksum.offset || change.offset == map.checksum.offset + 1 {
            line += "   Prüfsumme"
        } else if map.isVolatile(change.offset) {
            line += "   Buchhaltung der Kamera"
        }
        return line
    }
}
