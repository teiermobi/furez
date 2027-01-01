import CoreBluetooth
import ExpoModulesCore
import FujiBridgeBluetooth
import FujiBridgeCore
import FujiBridgeWireless
import UIKit

/// The Bluetooth session of the Mac app, on the phone. CoreBluetooth starts with the first call, so iOS asks for
/// permission only when someone wants to use it. Failures come back as values with the kind the app knows; nothing
/// here writes to a log, because settings files hold the camera's serial number.
public final class CameraLinkModule: Module {
  public func definition() -> ModuleDefinition {
    Name("CameraLink")

    Events("offered", "silence")

    AsyncFunction("state") { () async -> [String: Any] in
      let state = await Camera.session.state()
      var answer: [String: Any] = ["power": state.power.rawValue]
      if let camera = state.camera {
        answer["camera"] = Self.fields(camera)
      }
      if let known = await Camera.session.known() {
        answer["known"] = known
      }
      return answer
    }

    AsyncFunction("scan") { () async -> [String: Any] in
      await CameraAnswer.of {
        try await Camera.session.scan().map { ["id": $0.id, "model": $0.model, "signal": $0.signal] as [String: Any] }
      }
    }

    AsyncFunction("connect") { (id: String) async -> [String: Any] in
      await CameraAnswer.of { Self.fields(try await Camera.session.connect(to: id)) }
    }

    // Waits for a camera that knows this phone, without a search and as long as it takes: until `disconnect`.
    AsyncFunction("call") { [weak self] (id: String) async -> [String: Any] in
      await CameraAnswer.of {
        Self.fields(try await Camera.call(id) { [weak self] in self?.sendEvent("silence", ["silent": $0]) })
      }
    }

    AsyncFunction("disconnect") { () async -> Void in
      await Camera.session.disconnect()
    }

    // Somebody has sent the camera away: it is not called in the background either, until they want it again.
    Function("sentAway") { (isAway: Bool) in CameraWatch.isSentAway.withLock { $0 = isAway } }

    // Asks nobody and starts nothing: whoever wants to call the camera by itself looks here first.
    Function("permission") { () -> String in
      switch CBCentralManager.authorization {
      case .allowedAlways: "allowed"
      case .notDetermined: "unasked"
      default: "denied"
      }
    }

    // True once the app has been in the background for so long, false as soon as it is in front again. iOS lets the app
    // run that long, and a little longer for what the answer leads to.
    AsyncFunction("away") { (seconds: Double) async -> Bool in
      let task = await MainActor.run { UIApplication.shared.beginBackgroundTask(withName: "away") }
      let end = ContinuousClock.now + .seconds(seconds)
      var isAway = true
      while isAway, ContinuousClock.now < end {
        try? await Task.sleep(for: .milliseconds(300))
        isAway = await MainActor.run { UIApplication.shared.applicationState == .background }
      }
      Task {
        try? await Task.sleep(for: .seconds(3))
        await MainActor.run { UIApplication.shared.endBackgroundTask(task) }
      }
      return isAway
    }

    AsyncFunction("backup") { () async -> [String: Any] in
      await Self.whileInBackground {
        await CameraAnswer.of {
          let file = try await Camera.session.backup()
          return ["size": file.size, "wire": file.wire.base64EncodedString()] as [String: Any]
        }
      }
    }

    // Overwrites every setting of the camera. BluetoothService in @frs/application is the only caller: it has stored
    // a backup and written its journal by then.
    AsyncFunction("restore") { (wire: String) async -> [String: Any] in
      guard let bytes = Data(base64Encoded: wire), bytes.starts(with: [0x78, 0x9C]) else {
        return CameraAnswer.failure(BridgeError.invalidParams("keine gepackte Einstellungsdatei"))
      }
      return await Self.whileInBackground {
        await CameraAnswer.of {
          try await Camera.session.restore(bytes)
          return true
        }
      }
    }

    // A part of an update for FUREZ. The camera refuses it as settings, FUREZ on the camera collects it; what has
    // arrived stands in the next backup.
    AsyncFunction("offer") { [weak self] (wire: String, fast: Bool) async -> [String: Any] in
      guard let bytes = Data(base64Encoded: wire), bytes.starts(with: [0x78, 0x9C]) else {
        return CameraAnswer.failure(BridgeError.invalidParams("keine gepackte Einstellungsdatei"))
      }
      return await Self.whileInBackground {
        await CameraAnswer.of {
          try await Camera.session.offer(bytes, fast: fast) { [weak self] sent, total in
            self?.sendEvent("offered", ["sent": sent, "total": total])
          }
        }
      }
    }

    // For someone who wants to say what went wrong: which step, how long, how it ended.
    Function("notes") { () -> [String] in Camera.notes.all }

    Function("note") { (line: String) in Camera.notes.add(line) }

    Function("copy") { (text: String) in
      DispatchQueue.main.async { UIPasteboard.general.string = text }
    }

    // Where backups live: inside the app, never in an iCloud or computer backup of the phone.
    Function("privateFolder") { () throws -> String in try PrivateFolder.url().absoluteString }
  }

  private static func fields(_ camera: BluetoothIdentity) -> [String: Any] {
    ["model": camera.model, "firmware": camera.firmware]
  }

  /// A call that comes in the middle must not cut a transfer short: iOS then grants the app a little more time.
  private static func whileInBackground(_ work: () async -> [String: Any]) async -> [String: Any] {
    let task = await MainActor.run { UIApplication.shared.beginBackgroundTask(withName: "camera") }
    let answer = await work()
    await MainActor.run { UIApplication.shared.endBackgroundTask(task) }
    return answer
  }
}

enum PrivateFolder {
  static func url() throws -> URL {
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
    return folder
  }
}

/// The one Bluetooth session of the app: recipes and photos go to the same camera, one after the other.
enum Camera {
  /// The camera lists the devices it knows by name: this one is not the Mac.
  static let clientName = "FUREZ iPhone"
  static let notes = Notes()
  static let memory = ArrivalMemory()
  static let watch = PictureWatch(memory: memory, note: { notes.add($0) }, onReport: { Arrivals.reported($0) })
  static let radio = BluetoothCentral(restoredAs: "camera", heard: { watch.heard($0, $1) }, note: { notes.add($0) })
  static let session = BluetoothSession(radio: radio, clientName: clientName, note: { notes.add($0) }, pictures: watch)
  static let network = PhoneNetwork(note: { notes.add($0) }, isKept: { memory.isWanted })

  /// In the background iOS wakes the app when the camera answers, and lets it sleep again at once. To settle in with the
  /// camera takes some seconds.
  static func call(_ id: String, onSilence: @escaping @Sendable (Bool) -> Void = { _ in }) async throws -> BluetoothIdentity {
    let awake = Awake()
    defer { awake.end() }
    return try await session.call(id) { silent in
      if !silent { awake.begin() }
      onSilence(silent)
    }
  }
}

/// A moment iOS grants the app in the background.
final class Awake: @unchecked Sendable {
  /// On the main thread only.
  private var task = UIBackgroundTaskIdentifier.invalid
  private var isOver = false

  func begin() {
    DispatchQueue.main.async { [self] in
      guard task == .invalid, !isOver else { return }
      task = UIApplication.shared.beginBackgroundTask(withName: "camera") { [self] in finish() }
    }
  }

  func end() {
    DispatchQueue.main.async { [self] in
      isOver = true
      finish()
    }
  }

  private func finish() {
    UIApplication.shared.endBackgroundTask(task)
    task = .invalid
  }
}

/// Failures travel as values.
enum CameraAnswer {
  static func of(_ work: () async throws -> Any) async -> [String: Any] {
    do {
      return ["ok": true, "value": try await work()]
    } catch let error as BridgeError {
      return failure(error)
    } catch {
      return ["ok": false, "kind": "INTERNAL", "message": String(describing: type(of: error))]
    }
  }

  static func failure(_ error: BridgeError) -> [String: Any] {
    ["ok": false, "kind": error.kind, "message": error.message]
  }
}

/// The last steps of this start of the app, with the time of day, and those of the starts before: something may go wrong in
/// one and be told much later. BluetoothSession and PhotoSession put no name, id or value of a camera, a
/// network or a file in them. They lie in the private folder and leave the phone only through the person's own hands.
final class Notes: @unchecked Sendable {
  private static let most = 200
  private static let mostBefore = 300
  private let lock = NSLock()
  private let before: [String]
  private var lines: [String] = []
  private let file: URL?
  private let writing = DispatchQueue(label: "notes", qos: .utility)
  private let clock = Notes.clock("HH:mm:ss")

  init() {
    guard let folder = try? PrivateFolder.url() else { (file, before) = (nil, []); return }
    let (file, earlier) = (folder.appendingPathComponent("notes.txt"), folder.appendingPathComponent("notes-before.txt"))
    // The app calls the camera at every start, so the start that matters is seldom the last one.
    let old = Self.lines(of: earlier), last = Self.lines(of: file)
    before = Array((old + last).suffix(Self.mostBefore))
    if !last.isEmpty {
      Self.write(before, to: earlier)
      _ = try? FileManager.default.removeItem(at: file)
    }
    self.file = file
  }

  private static func lines(of file: URL) -> [String] {
    ((try? String(contentsOf: file, encoding: .utf8)) ?? "").split(separator: "\n").map(String.init)
  }

  private static func write(_ lines: [String], to file: URL) {
    let text = lines.joined(separator: "\n")
    try? Data(text.utf8).write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
  }

  var all: [String] { before + lock.withLock { lines } }

  func add(_ line: String) {
    let all = lock.withLock {
      // Which start of the app this is.
      if lines.isEmpty { lines.append("-- \(Self.clock("yyyy-MM-dd HH:mm").string(from: Date()))") }
      lines.append("\(clock.string(from: Date()))  \(line)")
      if lines.count > Self.most { lines.removeSubrange(1...(lines.count - Self.most)) }
      return lines
    }
    guard let file else { return }
    writing.async { Self.write(all, to: file) }
  }

  private static func clock(_ format: String) -> DateFormatter {
    let clock = DateFormatter()
    clock.locale = Locale(identifier: "en_US_POSIX")
    clock.dateFormat = format
    return clock
  }
}
