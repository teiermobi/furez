@preconcurrency import CoreBluetooth
import Foundation
import FujiBridgeCore

/// Bluetooth on this Mac or iPhone. CoreBluetooth starts with the first question, not with the app, so the system asks
/// for permission only when someone wants to use it.
@MainActor
public final class BluetoothCentral: NSObject, BluetoothRadio {
    private static let powerWait: Duration = .seconds(2)
    private static let pollInterval: Duration = .milliseconds(100)
    /// A second camera nearby gets this long to show up after the first.
    private static let afterFirst: Duration = .seconds(2)
    /// A camera that knows this Mac can be connected without being heard first.
    private static let forKnown: Duration = .seconds(10)
    /// The number macOS made up for the camera that was connected last. It says nothing about the camera.
    private static let lastCamera = "lastCamera"

    /// Under this name iOS starts the app again when the camera reports something and the app is gone by then. The Mac has
    /// no such thing.
    private let name: String?
    private let heard: @Sendable (FujiCharacteristic, Data) -> Void
    private let note: @Sendable (String) -> Void
    private lazy var manager = CBCentralManager(delegate: self, queue: nil, options: options)
    private var links: [UUID: BluetoothLink] = [:]
    private var findings: [UUID: BluetoothFinding] = [:]

    /// `heard` gets everything the camera reports by itself, over every connection. `note` gets a line for the log when one
    /// ends by itself.
    public nonisolated init(
        restoredAs name: String? = nil, heard: @escaping @Sendable (FujiCharacteristic, Data) -> Void = { _, _ in },
        note: @escaping @Sendable (String) -> Void = { _ in }
    ) {
        self.name = name
        self.heard = heard
        self.note = note
        super.init()
    }

    private var options: [String: Any] {
        var options: [String: Any] = [CBCentralManagerOptionShowPowerAlertKey: false]
        #if os(iOS)
        options[CBCentralManagerOptionRestoreIdentifierKey] = name
        #endif
        return options
    }

    /// Starts Bluetooth now and not with the first question: what iOS has kept for the app, it hands over only then.
    public func begin() { _ = manager }

    public func power() async -> BluetoothPower {
        let deadline = ContinuousClock.now + Self.powerWait
        while currentPower == .unknown, ContinuousClock.now < deadline {
            try? await Task.sleep(for: Self.pollInterval)
        }
        return currentPower
    }

    private var currentPower: BluetoothPower {
        switch manager.state {
        case .poweredOn: .on
        case .poweredOff: .off
        case .unauthorized: .denied
        case .unsupported: .unsupported
        default: .unknown
        }
    }

    public func scan(for duration: Duration) async throws -> [BluetoothFinding] {
        findings = [:]
        // A camera that is already connected no longer advertises.
        for peripheral in manager.retrieveConnectedPeripherals(withServices: [CBUUID(string: FujiService.pairing.rawValue)]) {
            findings[peripheral.identifier] = BluetoothFinding(id: peripheral.identifier.uuidString,
                                                               model: BluetoothFinding.model(inAdvertisedName: peripheral.name),
                                                               signal: 0)
        }
        manager.scanForPeripherals(withServices: nil)
        defer { manager.stopScan() }
        let known = lastPeripheral()
        let end = ContinuousClock.now + (known == nil ? duration : min(duration, Self.forKnown))
        var lastCall: ContinuousClock.Instant?
        while ContinuousClock.now < min(end, lastCall ?? end) {
            try await Task.sleep(for: Self.pollInterval)
            if lastCall == nil, !findings.isEmpty { lastCall = ContinuousClock.now + Self.afterFirst }
        }
        if findings.isEmpty, let known { discovered(known, name: nil, signal: 0) }
        return Array(findings.values)
    }

    public func remember(_ id: String) { UserDefaults.standard.set(id, forKey: Self.lastCamera) }

    public func remembered() -> String? { lastPeripheral()?.identifier.uuidString }

    private func lastPeripheral() -> CBPeripheral? {
        guard let id = UserDefaults.standard.string(forKey: Self.lastCamera).flatMap(UUID.init(uuidString:)) else { return nil }
        return manager.retrievePeripherals(withIdentifiers: [id]).first
    }

    public func link(to id: String) async -> (any GattLink)? {
        guard let uuid = UUID(uuidString: id) else { return nil }
        if let link = links[uuid] { return link }
        guard let peripheral = manager.retrievePeripherals(withIdentifiers: [uuid]).first else { return nil }
        let link = BluetoothLink(central: manager, peripheral: peripheral, heard: heard, note: note)
        links[uuid] = link
        return link
    }

    private func discovered(_ peripheral: CBPeripheral, name: String?, signal: Int) {
        findings[peripheral.identifier] = BluetoothFinding(id: peripheral.identifier.uuidString,
                                                           model: BluetoothFinding.model(inAdvertisedName: name ?? peripheral.name),
                                                           signal: signal)
    }
}

// Made without a queue of its own, so CoreBluetooth calls these on the main thread.
extension BluetoothCentral: CBCentralManagerDelegate {
    #if os(iOS)
    public nonisolated func centralManager(_ central: CBCentralManager, willRestoreState dict: [String: Any]) {
        // Handed over and used on the main thread, like everything here.
        nonisolated(unsafe) let peripherals = dict[CBCentralManagerRestoredStatePeripheralsKey] as? [CBPeripheral] ?? []
        MainActor.assumeIsolated {
            for peripheral in peripherals where links[peripheral.identifier] == nil {
                let link = BluetoothLink(central: central, peripheral: peripheral, heard: heard, note: note)
                link.takeOver()
                links[peripheral.identifier] = link
            }
        }
    }
    #endif

    /// Switched off, Bluetooth forgets every call without a word. Whoever waits for an answer has to hear of it.
    public nonisolated func centralManagerDidUpdateState(_ central: CBCentralManager) {
        let isOn = central.state == .poweredOn
        MainActor.assumeIsolated { if !isOn { links.values.forEach { $0.linkIsDown(nil) } } }
    }

    public nonisolated func centralManager(
        _ central: CBCentralManager,
        didDiscover peripheral: CBPeripheral,
        advertisementData: [String: Any],
        rssi: NSNumber
    ) {
        let services = (advertisementData[CBAdvertisementDataServiceUUIDsKey] as? [CBUUID] ?? []).map(\.uuidString)
        let maker = advertisementData[CBAdvertisementDataManufacturerDataKey] as? Data
        guard BluetoothFinding.isCamera(manufacturerData: maker, services: services) else { return }
        let name = advertisementData[CBAdvertisementDataLocalNameKey] as? String
        let signal = rssi.intValue
        MainActor.assumeIsolated { discovered(peripheral, name: name, signal: signal) }
    }

    public nonisolated func centralManager(_ central: CBCentralManager, didConnect peripheral: CBPeripheral) {
        MainActor.assumeIsolated { links[peripheral.identifier]?.linkIsUp() }
    }

    public nonisolated func centralManager(_ central: CBCentralManager, didFailToConnect peripheral: CBPeripheral, error: (any Error)?) {
        MainActor.assumeIsolated { links[peripheral.identifier]?.linkIsDown(error) }
    }

    public nonisolated func centralManager(_ central: CBCentralManager, didDisconnectPeripheral peripheral: CBPeripheral, error: (any Error)?) {
        MainActor.assumeIsolated { links[peripheral.identifier]?.linkIsDown(error) }
    }
}
