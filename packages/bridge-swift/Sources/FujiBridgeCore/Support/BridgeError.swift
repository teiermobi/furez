import Foundation

/// Every failure the bridge reports. `kind` is the stable machine-readable id the Electron side switches on;
/// `message` is German text a person can act on.
public enum BridgeError: Error, Equatable, Sendable {
    case noCamera
    case disconnected
    case timeout(operation: PTPOperationCode, seconds: Int)
    case sessionFailed(String)
    case transport(String)
    case ptp(operation: PTPOperationCode, response: PTPResponseCode)
    case malformed(String)
    case slotsUnavailable(response: PTPResponseCode)
    case invalidSettingsFile(String)
    case modelMismatch(file: String, camera: String)
    case sizeMismatch(file: Int, camera: Int)
    case invalidParams(String)
    case invalidMap(String)
    /// The camera lists no card contents in its current USB mode, or this bridge has no catalog to ask.
    case mediaUnavailable
    /// A file handle that is no longer on the card or belongs to an earlier session.
    case mediaNotFound(handle: UInt32)
    case bluetoothOff
    case bluetoothDenied
    /// The camera chosen in the list does not answer any more.
    case bluetoothNotFound
    case bluetoothLost
    case bluetoothTimeout
    /// The camera hands out no settings over Bluetooth right now, because a menu is open or the USB cable is in.
    case bluetoothBusy
    case pairingFailed(String)
    case transferFailed(String)
    /// No camera has been paired with this device yet.
    case notPaired
    /// The camera does not open its Wi-Fi right now.
    case networkBusy
    case networkJoinFailed(String)
    case localNetworkDenied
    /// Nobody pressed OK on the camera.
    case photosNotAllowed
    case photosLost
    case photoIncomplete(received: Int, expected: Int)
    case noRoom

    public var kind: String {
        switch self {
        case .noCamera: "NO_CAMERA"
        case .disconnected: "DISCONNECTED"
        case .timeout: "TIMEOUT"
        case .sessionFailed: "SESSION_FAILED"
        case .transport: "TRANSPORT"
        case .ptp(_, let response) where response == .deviceBusy: "CAMERA_BUSY"
        case .ptp: "PTP_ERROR"
        case .malformed: "MALFORMED_DATA"
        case .slotsUnavailable: "SLOTS_UNAVAILABLE"
        case .invalidSettingsFile: "INVALID_SETTINGS_FILE"
        case .modelMismatch: "MODEL_MISMATCH"
        case .sizeMismatch: "SIZE_MISMATCH"
        case .invalidParams: "INVALID_PARAMS"
        case .invalidMap: "INVALID_MAP"
        case .mediaUnavailable: "MEDIA_UNAVAILABLE"
        case .mediaNotFound: "MEDIA_NOT_FOUND"
        case .bluetoothOff: "BLUETOOTH_OFF"
        case .bluetoothDenied: "BLUETOOTH_DENIED"
        case .bluetoothNotFound: "NO_CAMERA"
        case .bluetoothLost: "DISCONNECTED"
        case .bluetoothTimeout: "TIMEOUT"
        case .bluetoothBusy: "CAMERA_BUSY"
        case .pairingFailed: "PAIRING_FAILED"
        case .transferFailed: "TRANSFER_FAILED"
        case .notPaired: "NOT_PAIRED"
        case .networkBusy: "CAMERA_BUSY"
        case .networkJoinFailed: "NETWORK_FAILED"
        case .localNetworkDenied: "NETWORK_DENIED"
        case .photosNotAllowed: "TIMEOUT"
        case .photosLost: "DISCONNECTED"
        case .photoIncomplete: "TRANSFER_FAILED"
        case .noRoom: "NO_ROOM"
        }
    }

    public var message: String {
        switch self {
        case .noCamera:
            "Keine Fujifilm-Kamera gefunden. Kamera aus, USB-C-Datenkabel einstecken, Kamera an. "
                + "USB-Modus muss \(FujiUSBMode.rawConversionBackupRestore.label) sein."
        case .disconnected:
            "Die Verbindung zur Kamera ist abgerissen (Kabel gezogen oder Kamera aus)."
        case .timeout(let operation, let seconds):
            "Die Kamera hat auf \(operation) nicht innerhalb von \(seconds) s geantwortet. Kamera aus- und wieder einschalten."
        case .sessionFailed(let detail):
            "Keine Sitzung mit der Kamera möglich: \(detail). Kabel ziehen, Kamera aus- und einschalten, erneut versuchen."
        case .transport(let detail):
            "USB-Fehler: \(detail)"
        case .ptp(let operation, let response) where response == .deviceBusy:
            "Die Kamera ist beschäftigt (\(operation)). Ein anderes Programm nutzt sie gerade? Kurz warten und erneut versuchen."
        case .ptp(let operation, let response):
            "Die Kamera hat \(operation) abgelehnt: \(response)."
        case .malformed(let detail):
            "Unerwartete Daten von der Kamera: \(detail)"
        case .slotsUnavailable(let response):
            "Die Kamera gibt ihre Custom-Slots nicht frei (\(response)). USB-Modus auf "
                + "\(FujiUSBMode.rawConversionBackupRestore.label) stellen und neu verbinden."
        case .invalidSettingsFile(let detail):
            "Keine gültige Fujifilm-Einstellungsdatei: \(detail)"
        case .modelMismatch(let file, let camera):
            "Die Datei stammt von einer \(file), angeschlossen ist eine \(camera). Nicht geschrieben."
        case .sizeMismatch(let file, let camera):
            "Die Datei hat \(file) Bytes, die Einstellungsdatei der Kamera \(camera). Nicht geschrieben."
        case .invalidParams(let detail):
            "Ungültige Parameter: \(detail)"
        case .invalidMap(let detail):
            "Offset-Tabelle passt nicht: \(detail)"
        case .mediaUnavailable:
            "Die Kamera zeigt ihre Aufnahmen gerade nicht. Steckt eine Karte drin? Sonst an der Kamera den "
                + "Verbindungsmodus USB-KARTENLESER wählen."
        case .mediaNotFound(let handle):
            "Die Aufnahme \(handle) ist nicht mehr auf der Karte. Die Liste wird neu geladen."
        case .bluetoothOff:
            "Bluetooth ist am Mac ausgeschaltet."
        case .bluetoothDenied:
            "FUREZ darf Bluetooth nicht benutzen. Erlaube es in den Systemeinstellungen unter Datenschutz & Sicherheit › Bluetooth."
        case .bluetoothNotFound:
            "Diese Kamera antwortet nicht mehr. Kamera wecken und noch einmal suchen."
        case .bluetoothLost:
            "Die Bluetooth-Verbindung ist abgerissen. Kamera einschalten und neu verbinden."
        case .bluetoothTimeout:
            "Die Kamera antwortet über Bluetooth nicht. Kamera wecken und noch einmal versuchen."
        case .bluetoothBusy:
            "Die Kamera gibt über Bluetooth gerade nichts heraus. Den Auslöser antippen, bis das Livebild zu sehen ist, und "
                + "das USB-Kabel abziehen."
        case .pairingFailed(let detail):
            "Das Koppeln hat nicht geklappt. \(detail)."
        case .transferFailed(let detail):
            "Die Übertragung über Bluetooth ist gescheitert. \(detail)."
        case .notPaired:
            "Diese Kamera ist noch nicht gekoppelt. Kopple sie zuerst über Bluetooth."
        case .networkBusy:
            "Die Kamera öffnet ihr WLAN gerade nicht. Den Auslöser antippen, bis das Livebild zu sehen ist, und das "
                + "USB-Kabel abziehen."
        case .networkJoinFailed(let detail):
            "Das WLAN der Kamera ließ sich nicht verbinden. \(detail)."
        case .localNetworkDenied:
            "FUREZ darf Geräte im lokalen Netzwerk nicht ansprechen. Erlaube es in den Systemeinstellungen unter "
                + "Datenschutz & Sicherheit › Lokales Netzwerk."
        case .photosNotAllowed:
            "An der Kamera wurde die Verbindung nicht bestätigt. Noch einmal verbinden und dort MENU/OK drücken."
        case .photosLost:
            "Die Verbindung zum WLAN der Kamera ist abgerissen. Bitte neu verbinden."
        case .photoIncomplete(let received, let expected):
            "Das Foto kam nicht vollständig an: \(received) von \(expected) Bytes. Bitte noch einmal laden."
        case .noRoom:
            "Für das Foto ist zu wenig Platz."
        }
    }
}

extension BridgeError: LocalizedError {
    public var errorDescription: String? { message }
}
