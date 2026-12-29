import Foundation
import FujiBridgeCore

/// `fuji-bridge`: the USB bridge to the X-E5. `serve` is what the Electron app runs; the other commands are
/// tools for a person at the terminal.
@MainActor
struct CLI {
    static let version = "0.1.0"
    static let defaultMapPath = "packages/domain/maps/fs-map.x-e5.json"
    static let defaultBackupDirectory = "spike/backups"
    static let cameraWait: Duration = .seconds(4)

    static let usage = """
    fuji-bridge \(version) – USB-Brücke zur Fujifilm X-E5

    Kamera (USB-Modus USB RAW CONV./BACKUP RESTORE, FUJIFILM TETHER APP vorher beenden):
      doctor                        Verbindung Schritt für Schritt prüfen
      status [--lens-probe]         Modell, Firmware, USB-Modus, Objektiv (Probe: alle Objektiv-Kandidaten lesen)
      slots [--json] [--settle-ms N]
                                    C1–C7 lesen (Rohwerte je Eigenschaft)
      backup [--out ORDNER] [--name ETIKETT]
                                    Einstellungsdatei lesen und speichern (nur lesen)
      restore DATEI --ich-schaue-zu [--out ORDNER] [--map TABELLE] [--force]
                                    Einstellungsdatei zurückspielen. SCHREIBT ALLE EINSTELLUNGEN.
                                    Vorher Sicherung, danach Rücklesen, bei Abweichung automatisch zurück.
      probe-selector [--bis N]      Weg 2: nimmt der Slot-Wähler 0xD18C Werte über 7 an?
      media                         Aufnahmen auf der Karte zählen (nur lesen, in jedem USB-Modus)
      usb-modus [--eigenschaft 0xD18C]
                                    Darf der USB-Modus (oder eine andere Eigenschaft) per Kabel gesetzt werden,
                                    auf welche Werte? (nur lesen)

    Dateien (ohne Kamera):
      fs DATEI [--map TABELLE]      FS1–FS3 laut Offset-Tabelle anzeigen
      diff ALT NEU [--map TABELLE]  Byte-Unterschiede, den FS-Feldern zugeordnet
      checksum DATEI…               Prüfsummen-Hypothesen (mehrere Dateien vergleichen)
      patch DATEI --slot FS1 --field KEY --value WERT --out NEU [--map TABELLE] [--force]
                                    Einen FS-Wert in einer Kopie ändern, Prüfsumme nachführen

    Electron:
      serve                         JSON-RPC 2.0 über stdin/stdout, eine Nachricht pro Zeile

    Standard für TABELLE: \(defaultMapPath), für ORDNER: \(defaultBackupDirectory) (beides vom aktuellen Ordner aufwärts gesucht).
    """

    private static let valueOptions: Set<String> = ["out", "name", "map", "slot", "field", "value", "settle-ms", "bis", "eigenschaft"]

    let command: String?
    let arguments: Arguments
    let browser = CameraBrowser()

    init(_ rawArguments: [String]) throws {
        command = rawArguments.first
        arguments = try Arguments(Array(rawArguments.dropFirst()), valueOptions: Self.valueOptions)
    }

    func run() async -> Int32 {
        do {
            switch command {
            case "doctor": return await doctor()
            case "status": try await status()
            case "slots": try await slots()
            case "backup": try await backup()
            case "restore": return try await restore()
            case "probe-selector": try await probeSelector()
            case "media": try await media()
            case "usb-modus": try await usbMode()
            case "fs": try showFS()
            case "diff": try diff()
            case "checksum": try checksum()
            case "patch": try patch()
            case "serve": return await Server(browser: browser, version: Self.version).run()
            case nil, "help", "-h", "--help":
                Terminal.out(Self.usage)
            case "--version", "version":
                Terminal.out(Self.version)
            default:
                Terminal.err("Unbekannter Befehl \(command ?? "").\n\n\(Self.usage)")
                return 2
            }
            return 0
        } catch let error as UsageError {
            Terminal.err("Aufruf: \(error.message). Hilfe: fuji-bridge help")
            return 2
        } catch let error as BridgeError {
            Terminal.err("✗ \(error.message)")
            return 1
        } catch {
            Terminal.err("✗ \(error.localizedDescription)")
            return 1
        }
    }

    // MARK: - Shared

    func requireCamera() async throws -> FujiCamera {
        guard let camera = await browser.camera(waitingUpTo: Self.cameraWait) else { throw BridgeError.noCamera }
        return camera
    }

    func loadMap() throws -> FSMap {
        if let path = arguments.value("map") { return try FSMap.load(from: URL(fileURLWithPath: path)) }
        guard let url = Files.findUpwards(Self.defaultMapPath) else {
            throw UsageError("Offset-Tabelle nicht gefunden; mit --map angeben")
        }
        return try FSMap.load(from: url)
    }

    func backupDirectory() -> URL {
        if let path = arguments.value("out") { return URL(fileURLWithPath: path) }
        return Files.findUpwards(Self.defaultBackupDirectory)
            ?? URL(fileURLWithPath: FileManager.default.currentDirectoryPath).appendingPathComponent(Self.defaultBackupDirectory)
    }

    /// Where a backup goes: `<timestamp>_<model>_fw<firmware>[_<label>].dat`.
    func backupURL(status: CameraStatus, label: String?) -> URL {
        let model = status.model.filter { $0.isLetter || $0.isNumber || $0 == "-" }
        let suffix = label.map { "_" + $0.filter { $0.isLetter || $0.isNumber || "-+_".contains($0) } } ?? ""
        return backupDirectory().appendingPathComponent("\(Files.timestamp())_\(model)_fw\(status.firmware)\(suffix).dat")
    }
}
