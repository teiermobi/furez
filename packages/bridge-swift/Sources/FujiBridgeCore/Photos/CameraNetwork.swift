import Foundation

/// The Wi-Fi network a camera opens for its photos. The name holds part of the camera's serial number and the
/// passphrase is the camera's: neither may end up in a log, so printing one says nothing.
public struct CameraNetwork: Equatable, Sendable, CustomStringConvertible, CustomDebugStringConvertible {
    public var name: String
    /// Empty on older firmware, whose network is open.
    public var passphrase: String

    public init(name: String, passphrase: String) {
        self.name = name
        self.passphrase = passphrase
    }

    public var description: String { "CameraNetwork" }
    public var debugDescription: String { description }
}

/// Getting this device onto the camera's network and off it again. The real ones differ between Mac and iPhone; tests
/// pass a fake.
public protocol CameraNetworkAccess: Sendable {
    /// Returns once the system has accepted the network. An address on it may follow a moment later.
    func join(_ network: CameraNetwork) async throws
    /// Back to the network from before.
    func leave(_ network: CameraNetwork) async
    /// A fresh connection to the camera, over Wi-Fi only.
    func socket(within limit: Duration) async throws -> any CameraSocket
}

/// One TCP connection to the camera. After a failure it is done for; the next attempt takes a new one.
public protocol CameraSocket: Sendable {
    func send(_ data: Data, within limit: Duration) async throws
    /// Exactly `count` bytes.
    func receive(_ count: Int, within limit: Duration) async throws -> Data
    func close() async
    /// This device's own IPv4 address on the connection, 192.168.0.2 as 0xC0A80002; 0 when unknown.
    var ownAddress: UInt32 { get async }
}
