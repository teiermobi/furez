import ExpoModulesCore
import FujiBridgeBluetooth
import FujiBridgeCore
import UIKit

/// The Bluetooth session of the Mac app, on the phone. CoreBluetooth starts with the first call, so iOS asks for
/// permission only when someone wants to use it. Failures come back as values with the kind the app knows; nothing
/// here writes to a log, because settings files hold the camera's serial number.
public final class CameraLinkModule: Module {
  private let notes = Notes()
  private let session: BluetoothSession

  public required init(appContext: AppContext) {
    let notes = self.notes
    // The camera lists the devices it knows by name: this one is not the Mac.
    session = BluetoothSession(radio: BluetoothCentral(), clientName: "FUREZ iPhone", note: { notes.add($0) })
    super.init(appContext: appContext)
  }

  public func definition() -> ModuleDefinition {
    Name("CameraLink")

    AsyncFunction("state") { () async -> [String: Any] in
      let state = await self.session.state()
      var answer: [String: Any] = ["power": state.power.rawValue]
      if let camera = state.camera {
        answer["camera"] = Self.fields(camera)
      }
      return answer
    }

    AsyncFunction("scan") { () async -> [String: Any] in
      await Self.answer {
        try await self.session.scan().map { ["id": $0.id, "model": $0.model, "signal": $0.signal] as [String: Any] }
      }
    }

    Function("remembered") { () -> String? in BluetoothCentral.remembered }

    AsyncFunction("connect") { (id: String) async -> [String: Any] in
      await Self.answer { Self.fields(try await self.session.connect(to: id)) }
    }

    AsyncFunction("disconnect") { () async -> Void in
      await self.session.disconnect()
    }

    AsyncFunction("backup") { () async -> [String: Any] in
      await Self.whileInBackground {
        await Self.answer {
          let file = try await self.session.backup()
          return ["size": file.size, "wire": file.wire.base64EncodedString()] as [String: Any]
        }
      }
    }

    // Overwrites every setting of the camera. BluetoothService in @frs/application is the only caller: it has stored
    // a backup and written its journal by then.
    AsyncFunction("restore") { (wire: String) async -> [String: Any] in
      guard let bytes = Data(base64Encoded: wire), bytes.starts(with: [0x78, 0x9C]) else {
        return Self.failure(BridgeError.invalidParams("keine gepackte Einstellungsdatei"))
      }
      return await Self.whileInBackground {
        await Self.answer {
          try await self.session.restore(bytes)
          return true
        }
      }
    }

    // For someone who wants to say what went wrong: which step, how long, how it ended. Kept in memory only.
    Function("notes") { () -> [String] in self.notes.all }

    Function("note") { (line: String) in self.notes.add(line) }

    Function("copy") { (text: String) in
      DispatchQueue.main.async { UIPasteboard.general.string = text }
    }

    // Where backups live: inside the app, never in an iCloud or computer backup of the phone.
    Function("privateFolder") { () throws -> String in
      let files = FileManager.default
      let support = try files.url(for: .applicationSupportDirectory, in: .userDomainMask, appropriateFor: nil, create: true)
      var folder = support.appendingPathComponent("private", isDirectory: true)
      // Not `complete`: the journal has to be written even when the phone is locked during a transfer.
      try files.createDirectory(
        at: folder,
        withIntermediateDirectories: true,
        attributes: [.protectionKey: FileProtectionType.completeUntilFirstUserAuthentication]
      )
      var values = URLResourceValues()
      values.isExcludedFromBackup = true
      try folder.setResourceValues(values)
      return folder.absoluteString
    }
  }

  private static func fields(_ camera: BluetoothIdentity) -> [String: Any] {
    ["model": camera.model, "firmware": camera.firmware]
  }

  private static func answer(_ work: () async throws -> Any) async -> [String: Any] {
    do {
      return ["ok": true, "value": try await work()]
    } catch let error as BridgeError {
      return failure(error)
    } catch {
      return ["ok": false, "kind": "INTERNAL", "message": String(describing: type(of: error))]
    }
  }

  private static func failure(_ error: BridgeError) -> [String: Any] {
    ["ok": false, "kind": error.kind, "message": error.message]
  }

  /// A call that comes in the middle must not cut a transfer short: iOS then grants the app a little more time.
  private static func whileInBackground(_ work: () async -> [String: Any]) async -> [String: Any] {
    let task = await MainActor.run { UIApplication.shared.beginBackgroundTask(withName: "camera") }
    let answer = await work()
    await MainActor.run { UIApplication.shared.endBackgroundTask(task) }
    return answer
  }
}

/// The last steps of the session, with the time of day. BluetoothSession puts no name, id or value of a camera in them.
private final class Notes: @unchecked Sendable {
  private static let most = 100
  private let lock = NSLock()
  private var lines: [String] = []
  private let clock: DateFormatter = {
    let clock = DateFormatter()
    clock.locale = Locale(identifier: "en_US_POSIX")
    clock.dateFormat = "HH:mm:ss"
    return clock
  }()

  var all: [String] { lock.withLock { lines } }

  func add(_ line: String) {
    lock.withLock {
      lines.append("\(clock.string(from: Date()))  \(line)")
      if lines.count > Self.most { lines.removeFirst(lines.count - Self.most) }
    }
  }
}
