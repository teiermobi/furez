@preconcurrency import CoreBluetooth
import Foundation
import FujiBridgeCore

/// One camera over CoreBluetooth. Everything happens on the main thread, where CoreBluetooth calls back. Errors carry
/// numbers only: names and other texts of a peripheral can hold part of its serial number.
@MainActor
final class BluetoothLink: NSObject, GattLink {
    /// From the first answer of a camera to everything it offers.
    private static let discoveryLimit: Duration = .seconds(20)
    private static let answerLimit: Duration = .seconds(10)

    private let central: CBCentralManager
    private let peripheral: CBPeripheral
    /// Hears everything the camera reports by itself.
    private let heard: @Sendable (FujiCharacteristic, Data) -> Void
    /// One line for the log, when a connection ends that nobody has ended from here.
    private let note: @Sendable (String) -> Void
    private(set) var isHeld = false
    private var characteristics: [FujiCharacteristic: CBCharacteristic] = [:]
    private var servicesLeft = 0

    private var opening: Waiter<Void>?
    private var reads: [FujiCharacteristic: Waiter<Data>] = [:]
    private var writes: [FujiCharacteristic: Waiter<Void>] = [:]
    private var subscriptions: [FujiCharacteristic: Waiter<Void>] = [:]
    /// Reports that came while nobody was asking, in order.
    private var reports: [FujiCharacteristic: [Data]] = [:]
    private var listeners: [FujiCharacteristic: Waiter<Data>] = [:]

    init(
        central: CBCentralManager, peripheral: CBPeripheral,
        heard: @escaping @Sendable (FujiCharacteristic, Data) -> Void, note: @escaping @Sendable (String) -> Void
    ) {
        self.central = central
        self.peripheral = peripheral
        self.heard = heard
        self.note = note
        super.init()
        peripheral.delegate = self
    }

    var isOpen: Bool { peripheral.state == .connected && !characteristics.isEmpty }

    var isHeard: Bool { peripheral.state == .connected }

    /// What fits into one packet. With response longer writes are cut into pieces, which the camera may not expect.
    var writeLimit: Int { peripheral.maximumWriteValueLength(for: .withoutResponse) }

    /// The system hands over a connection it has held while the app was gone. What it has found out about the camera is still
    /// there; only a camera that reports its states has settled this client in.
    func takeOver() {
        for service in peripheral.services ?? [] { keep(service.characteristics) }
        isHeld = peripheral.state == .connected && characteristics[.imageState]?.isNotifying == true
        if !isHeld { characteristics = [:] }
    }

    func has(_ characteristic: FujiCharacteristic) -> Bool { characteristics[characteristic] != nil }

    func open(within limit: Duration?) async throws {
        guard !isOpen else { return }
        characteristics = [:]
        reports = [:]
        let waiter = Waiter<Void>()
        opening = waiter
        defer { opening = nil }
        do {
            try await waiter.wait(limit) {
                if peripheral.state == .connected {
                    linkIsUp()
                } else {
                    central.connect(peripheral)
                }
            }
        } catch {
            characteristics = [:]
            central.cancelPeripheralConnection(peripheral)
            throw error
        }
    }

    func close() {
        isHeld = false
        characteristics = [:]
        central.cancelPeripheralConnection(peripheral)
        failAll(LinkError.closed)
    }

    func read(_ characteristic: FujiCharacteristic) async throws -> Data {
        let target = try target(characteristic)
        let waiter = Waiter<Data>()
        reads[characteristic] = waiter
        defer { if reads[characteristic] === waiter { reads[characteristic] = nil } }
        return try await waiter.wait(Self.answerLimit) { peripheral.readValue(for: target) }
    }

    func write(_ data: Data, to characteristic: FujiCharacteristic) async throws {
        let target = try target(characteristic)
        let waiter = Waiter<Void>()
        writes[characteristic] = waiter
        defer { if writes[characteristic] === waiter { writes[characteristic] = nil } }
        try await waiter.wait(Self.answerLimit) { peripheral.writeValue(data, for: target, type: .withResponse) }
    }

    func subscribe(to characteristic: FujiCharacteristic) async throws {
        let target = try target(characteristic)
        reports[characteristic] = []
        guard !target.isNotifying else { return }
        let waiter = Waiter<Void>()
        subscriptions[characteristic] = waiter
        defer { if subscriptions[characteristic] === waiter { subscriptions[characteristic] = nil } }
        try await waiter.wait(Self.answerLimit) { peripheral.setNotifyValue(true, for: target) }
    }

    func forget(_ characteristic: FujiCharacteristic) {
        if reports[characteristic] != nil { reports[characteristic] = [] }
    }

    func next(_ characteristic: FujiCharacteristic, within timeout: Duration) async throws -> Data {
        if let first = reports[characteristic]?.first {
            reports[characteristic]?.removeFirst()
            return first
        }
        _ = try target(characteristic)
        let waiter = Waiter<Data>()
        listeners[characteristic] = waiter
        defer { if listeners[characteristic] === waiter { listeners[characteristic] = nil } }
        return try await waiter.wait(timeout) {}
    }

    private func target(_ characteristic: FujiCharacteristic) throws -> CBCharacteristic {
        guard peripheral.state == .connected, let target = characteristics[characteristic] else { throw LinkError.closed }
        return target
    }

    // MARK: - What the central manager sees

    func linkIsUp() {
        opening?.end(after: Self.discoveryLimit)
        // All of them: the states a client listens to are spread over most of the services.
        peripheral.discoverServices(nil)
    }

    func linkIsDown(_ error: (any Error)?) {
        if let error { note("Bluetooth: \(characteristics.isEmpty ? "no connection" : "the connection has ended"), code \((error as NSError).code)") }
        isHeld = false
        characteristics = [:]
        let reason = error.map(Self.meaning)
        failAll(reason == .pairingLost ? LinkError.pairingLost : LinkError.closed)
    }

    // MARK: - Answers

    private func failAll(_ error: LinkError) {
        opening?.finish(.failure(error))
        reads.values.forEach { $0.finish(.failure(error)) }
        writes.values.forEach { $0.finish(.failure(error)) }
        subscriptions.values.forEach { $0.finish(.failure(error)) }
        listeners.values.forEach { $0.finish(.failure(error)) }
        reports = [:]
    }

    private func foundServices(_ error: (any Error)?) {
        if let error { return opening?.finish(.failure(Self.meaning(error))) ?? () }
        let services = peripheral.services ?? []
        servicesLeft = services.count
        guard !services.isEmpty else { return opening?.finish(.failure(LinkError.failed("keine Dienste"))) ?? () }
        services.forEach { peripheral.discoverCharacteristics(nil, for: $0) }
    }

    private func foundCharacteristics(of service: CBService, _ error: (any Error)?) {
        if let error { return opening?.finish(.failure(Self.meaning(error))) ?? () }
        keep(service.characteristics)
        servicesLeft -= 1
        if servicesLeft == 0 { opening?.finish(.success(())) }
    }

    private func keep(_ found: [CBCharacteristic]?) {
        for one in found ?? [] {
            if let known = Self.known(one) { characteristics[known] = one }
        }
    }

    private func updated(_ characteristic: CBCharacteristic, _ error: (any Error)?) {
        guard let known = Self.known(characteristic) else { return }
        let result: Result<Data, any Error> = error.map { .failure(Self.meaning($0)) } ?? .success(characteristic.value ?? Data())
        if let read = reads.removeValue(forKey: known) { return read.finish(result) }
        guard case .success(let data) = result else { return }
        heard(known, data)
        if let listener = listeners.removeValue(forKey: known) { return listener.finish(.success(data)) }
        guard !FujiCharacteristic.listened.contains(known) else { return }
        reports[known]?.append(data)
    }

    private func answered(_ waiters: inout [FujiCharacteristic: Waiter<Void>], _ characteristic: CBCharacteristic, _ error: (any Error)?) {
        guard let known = Self.known(characteristic), let waiter = waiters.removeValue(forKey: known) else { return }
        waiter.finish(error.map { .failure(Self.meaning($0)) } ?? .success(()))
    }

    private static func known(_ characteristic: CBCharacteristic) -> FujiCharacteristic? {
        FujiCharacteristic(rawValue: characteristic.uuid.uuidString.uppercased())
    }

    private static func meaning(_ error: any Error) -> LinkError {
        if let error = error as? CBATTError {
            switch error.code {
            case .insufficientEncryption, .insufficientAuthentication, .insufficientAuthorization: return .notEncrypted
            default: return .failed("Bluetooth-Antwort \(error.errorCode)")
            }
        }
        if let error = error as? CBError {
            switch error.code {
            case .peerRemovedPairingInformation: return .pairingLost
            // The camera was not ready yet. The next call finds it.
            case .encryptionTimedOut, .notConnected, .peripheralDisconnected, .connectionTimeout, .connectionFailed: return .closed
            default: return .failed("Bluetooth-Fehler \(error.errorCode)")
            }
        }
        return .failed("Bluetooth-Fehler \((error as NSError).code)")
    }
}

// The central manager was made without a queue of its own, so CoreBluetooth calls these on the main thread.
extension BluetoothLink: CBPeripheralDelegate {
    nonisolated func peripheral(_ peripheral: CBPeripheral, didDiscoverServices error: (any Error)?) {
        MainActor.assumeIsolated { foundServices(error) }
    }

    nonisolated func peripheral(_ peripheral: CBPeripheral, didDiscoverCharacteristicsFor service: CBService, error: (any Error)?) {
        MainActor.assumeIsolated { foundCharacteristics(of: service, error) }
    }

    nonisolated func peripheral(_ peripheral: CBPeripheral, didUpdateValueFor characteristic: CBCharacteristic, error: (any Error)?) {
        MainActor.assumeIsolated { updated(characteristic, error) }
    }

    nonisolated func peripheral(_ peripheral: CBPeripheral, didWriteValueFor characteristic: CBCharacteristic, error: (any Error)?) {
        MainActor.assumeIsolated { answered(&writes, characteristic, error) }
    }

    nonisolated func peripheral(
        _ peripheral: CBPeripheral,
        didUpdateNotificationStateFor characteristic: CBCharacteristic,
        error: (any Error)?
    ) {
        MainActor.assumeIsolated { answered(&subscriptions, characteristic, error) }
    }
}
