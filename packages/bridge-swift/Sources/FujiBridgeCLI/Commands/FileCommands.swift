import Foundation
import FujiBridgeCore

extension CLI {
    static let fsColumnWidth = 26

    // MARK: fs

    func showFS() throws {
        let file = try Files.read(try arguments.positional(0, "DATEI"))
        let map = try loadMap()
        let readings = try map.read(file)
        let keyWidth = map.fields.map(\.key.count).max() ?? 10

        Terminal.out("Feld".padding(toLength: keyWidth, withPad: " ", startingAt: 0) + "  "
                     + readings.map { $0.slot.padding(toLength: Self.fsColumnWidth, withPad: " ", startingAt: 0) }.joined())
        for (index, field) in map.fields.enumerated() {
            let cells = readings.map { reading -> String in
                let value = reading.fields[index]
                return "\(value.display) [\(value.raw)]".padding(toLength: Self.fsColumnWidth, withPad: " ", startingAt: 0)
            }
            let mark = field.evidence == FSMap.unverified ? " *" : ""
            Terminal.out(field.key.padding(toLength: keyWidth, withPad: " ", startingAt: 0) + "  " + cells.joined() + mark)
        }
        Terminal.out("\n[Rohwert in der Datei]   * = Offset noch unbestätigt")
    }

    // MARK: diff

    func diff() throws {
        let oldPath = try arguments.positional(0, "ALT"), newPath = try arguments.positional(1, "NEU")
        let old = try Files.read(oldPath), new = try Files.read(newPath)
        let map = try? loadMap()
        let changes = SettingsFile.differences(old, new)
        if old.count != new.count { Terminal.out("⚠︎ Unterschiedliche Größe: \(old.count) vs. \(new.count) Bytes") }
        guard !changes.isEmpty else {
            Terminal.out("Identisch (\(old.count) Bytes).")
            return
        }
        for change in changes {
            if let map {
                Terminal.out(describeChange(change, map: map))
            } else {
                Terminal.out("\(change.offset)  \(Terminal.hex(change.offset, digits: 5))  \(change.old.map(String.init) ?? "–") → \(change.new.map(String.init) ?? "–")")
            }
        }
        let relevant = map.map { map in changes.filter { !map.isVolatile($0.offset) && map.locate($0.offset) == nil
            && $0.offset != map.checksum.offset && $0.offset != map.checksum.offset + 1 } } ?? []
        Terminal.out("\n\(changes.count) Bytes anders" + (relevant.isEmpty ? "." : ", davon \(relevant.count) in keinem bekannten Feld: Kandidaten für neue Offsets."))
    }

    // MARK: checksum

    func checksum() throws {
        guard !arguments.positional.isEmpty else { throw UsageError("DATEI fehlt") }
        let files = try arguments.positional.map { (path: $0, data: try Files.read($0)) }
        var constants: [String: Set<UInt16>] = [:]
        for file in files {
            try SettingsFile.validate(file.data)
            let stored = SettingsFile.storedChecksum(file.data) ?? 0
            Terminal.out("\(URL(fileURLWithPath: file.path).lastPathComponent): gespeichert \(Terminal.hex(Int(stored))) bei 0x120")
            for candidate in SettingsFile.checksumCandidates(file.data) {
                constants[candidate.range, default: []].insert(candidate.storedMinusSum)
                let exact = candidate.matchesExactly ? "  ← exakt" : ""
                Terminal.out("  Bytesumme \(candidate.range.padding(toLength: 10, withPad: " ", startingAt: 0)) \(Terminal.hex(Int(candidate.byteSum)))   gespeichert − Summe = \(Terminal.hex(Int(candidate.storedMinusSum)))\(exact)")
            }
        }
        guard files.count > 1 else {
            Terminal.out("\nMit zwei oder mehr Sicherungen aufrufen: Ein Bereich, dessen Differenz in allen Dateien gleich bleibt, ist die Prüfsummen-Formel.")
            return
        }
        let stable = constants.filter { $0.value.count == 1 }.keys.sorted()
        Terminal.out(stable.isEmpty
            ? "\nKein Bereich mit konstanter Differenz: keine einfache Bytesumme."
            : "\nKonstante Differenz über alle Dateien in: \(stable.joined(separator: ", ")) → additive Bytesumme bestätigt."
                + "\nAussagekräftig nur, wenn sich die Dateien an vielen, verstreuten Stellen unterscheiden (z. B. zwei echte Sicherungen).")
    }

    // MARK: patch

    func patch() throws {
        let path = try arguments.positional(0, "DATEI")
        guard let slot = arguments.value("slot"), let key = arguments.value("field"), let value = arguments.value("value"),
              let outPath = arguments.value("out") else {
            throw UsageError("patch braucht --slot, --field, --value und --out")
        }
        let file = try Files.read(path)
        let map = try loadMap()
        try map.check(file: file)
        guard let field = map.fields.first(where: { $0.key == key }) else {
            throw UsageError("Feld \(key) unbekannt; möglich: \(map.fields.map(\.key).joined(separator: ", "))")
        }
        if field.evidence == FSMap.unverified, !arguments.has("force") {
            throw UsageError("Der Offset von \(key) ist unbestätigt. Erst per diff bestätigen, oder bewusst --force")
        }

        let edits = try map.edits(slot: slot, key: key, value: value, in: file)
        let patched = try SettingsFile.applying(edits, to: file, checksumOffset: map.checksum.offset)
        try Files.write(patched, to: URL(fileURLWithPath: outPath))

        let before = try map.read(file), after = try map.read(patched)
        let slotIndex = map.slots.firstIndex { $0.caseInsensitiveCompare(slot) == .orderedSame } ?? 0
        let fieldIndex = map.fields.firstIndex { $0.key == key } ?? 0
        let old = before[slotIndex].fields[fieldIndex], new = after[slotIndex].fields[fieldIndex]
        Terminal.out("""
        \(map.slots[slotIndex]) \(key): \(old.display) [\(old.raw)] → \(new.display) [\(new.raw)]  (Offset \(old.offset))
        Prüfsumme: \(Terminal.hex(Int(SettingsFile.storedChecksum(file) ?? 0))) → \(Terminal.hex(Int(SettingsFile.storedChecksum(patched) ?? 0)))
        Geschrieben: \(outPath)
        Nächster Schritt: fuji-bridge restore "\(outPath)" --ich-schaue-zu
        """)
    }
}
