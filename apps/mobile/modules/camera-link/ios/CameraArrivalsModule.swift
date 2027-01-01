import CoreBluetooth
import ExpoModulesCore
import FujiBridgeCore
import FujiBridgeWireless
import ImageIO
import os
import UIKit
import UniformTypeIdentifiers
import UserNotifications

/// New pictures, on the phone right after they were taken. The camera says over Bluetooth that some wait; the phone joins
/// its Wi-Fi, takes them and puts them into the Photos app. iOS joins a Wi-Fi only for an app somebody looks at: in the
/// background there is a message instead, and a tap on it brings the app to the front.
public final class CameraArrivalsModule: Module {
  public func definition() -> ModuleDefinition {
    Name("CameraArrivals")
    Events("report", "stage", "progress", "arrived")

    OnCreate {
      Arrivals.relay.listener = { [weak self] name, body in self?.sendEvent(name, body) }
      try? FileManager.default.removeItem(at: Arrivals.copies)
      if Camera.memory.isWanted { Task { await Arrivals.takeLeftovers() } }
    }

    // Looking asks nobody.
    AsyncFunction("state") { () async -> [String: Any] in
      ["wanted": Camera.memory.isWanted, "waiting": Camera.memory.isWaiting, "messages": await Notice.isAllowed()]
    }

    // What iOS has to be asked for, before the camera is told anything. Without messages the pictures still come while
    // the app is open.
    AsyncFunction("allow") { () async -> [String: Any] in
      guard await PictureLibrary.isAllowed() else { return ["ok": false, "kind": "PHOTOS_DENIED", "message": ""] }
      return ["ok": true, "value": await Notice.ask()]
    }

    // From now on the camera sends its pictures.
    AsyncFunction("want") { () async -> Void in
      Camera.memory.isWanted = true
      Camera.notes.add("New photos: switched on")
      await Camera.session.settlePictures()
    }

    AsyncFunction("unwant") { () async -> Void in
      Camera.memory.isWanted = false
      Camera.memory.isWaiting = false
      Camera.notes.add("New photos: switched off")
      await Arrivals.session.stop()
      Notice.clear()
      await Camera.session.settlePictures()
      await PhoneNetwork.forgetLeftovers()
    }

    // The message speaks the language of the app.
    Function("say") { (title: String, text: String) in Camera.memory.words = [title, text] }

    AsyncFunction("fetch") { () async -> [String: Any] in await CameraAnswer.of { try await Arrivals.fetch() } }

    // The camera is needed for something else. The picture that is on its way still comes.
    AsyncFunction("enough") { () async -> Void in await Arrivals.session.enough() }

    // For the simulated camera: what somebody sees when a picture waits and the app is in the background.
    AsyncFunction("announce") { () async -> Void in await Notice.show() }

    // Whoever looks at the app needs no message any more.
    OnAppBecomesActive { Notice.clear() }
  }
}

enum Arrivals {
  static let relay = Relay()
  /// Copies for the screen. iOS may empty this folder.
  static let copies = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
    .appendingPathComponent("new-pictures", isDirectory: true)

  static let session = PhotoArrivals(
    bluetooth: Camera.session,
    watch: Camera.watch,
    access: Camera.network,
    clientName: Camera.clientName,
    note: { Camera.notes.add($0) },
    onStage: { relay.send("stage", ["stage": $0.rawValue]) },
    onProgress: { relay.send("progress", ["at": $0.at, "count": $0.count, "received": $0.received, "size": $0.size]) }
  )

  /// The camera has said whether pictures wait.
  static func reported(_ isWaiting: Bool) {
    relay.send("report", ["waiting": isWaiting])
    guard isWaiting else { return }
    Task {
      guard await MainActor.run(body: { UIApplication.shared.applicationState == .background }) else { return }
      await Notice.show()
    }
  }

  /// Whoever leaves the app in the middle still gets the picture that is on its way, as long as iOS allows it.
  static func fetch() async throws -> Int {
    let task = await MainActor.run {
      UIApplication.shared.beginBackgroundTask(withName: "new pictures") { Task { await session.stop() } }
    }
    defer { Task { @MainActor in UIApplication.shared.endBackgroundTask(task) } }
    return try await session.fetch(into: folder()) { await take($0) }
  }

  /// The app was gone before they were in the library.
  static func takeLeftovers() async {
    guard let folder = try? folder() else { return }
    for file in PhotoArrivals.left(in: folder) {
      Camera.notes.add("New photos: one from an earlier start")
      await take(file)
    }
  }

  /// The camera has ticked the picture off: until it is in the library, this file is all there is beside the card.
  private static func take(_ file: URL) async {
    let copy = smallCopy(of: file)
    let isKept = await PictureLibrary.keep([file])
    if isKept { try? FileManager.default.removeItem(at: file.deletingLastPathComponent()) }
    relay.send("arrived", ["picture": copy?.absoluteString as Any, "kept": isKept])
  }

  /// Not in the caches: iOS must not take it away before it is in the library.
  private static func folder() throws -> URL {
    let folder = try PrivateFolder.url().appendingPathComponent("new-pictures", isDirectory: true)
    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    return folder
  }

  private static let longSide = 2048

  /// Large enough for the screen, and upright. Nothing for a file iOS cannot show.
  private static func smallCopy(of file: URL) -> URL? {
    let options: [CFString: Any] = [
      kCGImageSourceCreateThumbnailFromImageAlways: true, kCGImageSourceCreateThumbnailWithTransform: true,
      kCGImageSourceThumbnailMaxPixelSize: longSide,
    ]
    guard let source = CGImageSourceCreateWithURL(file as CFURL, nil),
          let image = CGImageSourceCreateThumbnailAtIndex(source, 0, options as CFDictionary) else { return nil }
    try? FileManager.default.createDirectory(at: copies, withIntermediateDirectories: true)
    let copy = copies.appendingPathComponent("\(UUID().uuidString).jpg")
    guard let target = CGImageDestinationCreateWithURL(copy as CFURL, UTType.jpeg.identifier as CFString, 1, nil) else { return nil }
    CGImageDestinationAddImage(target, image, [kCGImageDestinationLossyCompressionQuality: 0.85] as CFDictionary)
    return CGImageDestinationFinalize(target) ? copy : nil
  }
}

/// One quiet message for all pictures that wait: whoever takes twenty of them hears of it once.
enum Notice {
  private static let name = "new-pictures"

  static func isAllowed() async -> Bool {
    let settings = await UNUserNotificationCenter.current().notificationSettings()
    return [.authorized, .provisional, .ephemeral].contains(settings.authorizationStatus)
  }

  /// iOS asks the first time. No sound: whoever takes a picture hears the shutter.
  static func ask() async -> Bool {
    (try? await UNUserNotificationCenter.current().requestAuthorization(options: [.alert])) ?? false
  }

  static func show() async {
    let center = UNUserNotificationCenter.current()
    let isThere = await center.deliveredNotifications().contains { $0.request.identifier == name }
    guard !isThere, let words = Camera.memory.words, words.count == 2 else { return }
    let content = UNMutableNotificationContent()
    (content.title, content.body) = (words[0], words[1])
    do {
      try await center.add(UNNotificationRequest(identifier: name, content: content, trigger: nil))
      Camera.notes.add("New photos: message shown")
    } catch {
      Camera.notes.add("New photos: no message, code \((error as NSError).code)")
    }
  }

  static func clear() {
    UNUserNotificationCenter.current().removeDeliveredNotifications(withIdentifiers: [name])
  }
}

/// What has to outlive the app.
final class ArrivalMemory: PictureMemory, @unchecked Sendable {
  private let store = UserDefaults.standard

  var isWanted: Bool {
    get { store.bool(forKey: "newPictures.wanted") }
    set { store.set(newValue, forKey: "newPictures.wanted") }
  }
  var isWaiting: Bool {
    get { store.bool(forKey: "newPictures.waiting") }
    set { store.set(newValue, forKey: "newPictures.waiting") }
  }
  var told: [String: UInt8] {
    get { (store.dictionary(forKey: "newPictures.told") as? [String: Int] ?? [:]).mapValues { UInt8(truncatingIfNeeded: $0) } }
    set { store.set(newValue.mapValues(Int.init), forKey: "newPictures.told") }
  }
  /// Title and text of the message.
  var words: [String]? {
    get { store.stringArray(forKey: "newPictures.words") }
    set { store.set(newValue, forKey: "newPictures.words") }
  }
}

/// iOS starts the app in the background when the camera reports something and the app is gone by then. What it has kept for
/// the app, it hands over only to somebody who starts Bluetooth right away.
public final class CameraLaunch: ExpoAppDelegateSubscriber {
  public func application(
    _ application: UIApplication, didFinishLaunchingWithOptions launchOptions: [UIApplication.LaunchOptionsKey: Any]? = nil
  ) -> Bool {
    CameraWatch.shared.listen()
    guard CameraWatch.isWanted else { return true }
    Camera.radio.begin()
    Task { @MainActor in
      // At the very start an app that somebody opens looks the same.
      try? await Task.sleep(for: .seconds(2))
      guard UIApplication.shared.connectedScenes.isEmpty else { return }
      Camera.notes.add("App: started in the background")
      CameraWatch.shared.begin()
    }
    return true
  }
}

/// Keeps the camera connected while nobody looks at the app, when its new pictures are to come by themselves: the
/// connection is all there is to hear of one. The pages do that while they are seen; behind the screen their clocks stand
/// still, and iOS lets the app run only for the moment in which the camera comes or goes.
@MainActor final class CameraWatch {
  static let shared = CameraWatch()
  nonisolated static let isSentAway = OSAllocatedUnfairLock(initialState: false)

  /// Starting Bluetooth would ask somebody who has not been asked yet.
  nonisolated static var isWanted: Bool {
    Camera.memory.isWanted && CBCentralManager.authorization == .allowedAlways && !isSentAway.withLock { $0 }
  }

  /// A camera that answers and hangs up at once gets a little more time. Not more than that: what is not being called when
  /// iOS lets the app sleep is not called until somebody opens the app.
  private static let pauses: [Duration] = [.seconds(1), .seconds(2), .seconds(5)]

  private var watching: Task<Void, Never>?
  private var observers: [any NSObjectProtocol] = []
  /// The camera has answered the call that is under way.
  private var isAnswering = false

  nonisolated init() {}

  nonisolated func listen() {
    Task { @MainActor in
      guard observers.isEmpty else { return }
      let center = NotificationCenter.default
      observers = [
        center.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { _ in
          MainActor.assumeIsolated { CameraWatch.shared.begin() }
        },
        center.addObserver(forName: UIApplication.willEnterForegroundNotification, object: nil, queue: .main) { _ in
          MainActor.assumeIsolated { CameraWatch.shared.end() }
        },
        // An app that iOS has started for the camera, and that somebody opens now.
        center.addObserver(forName: UIScene.willConnectNotification, object: nil, queue: .main) { _ in
          MainActor.assumeIsolated { CameraWatch.shared.end() }
        },
      ]
    }
  }

  func begin() {
    guard watching == nil, Self.isWanted else { return }
    watching = Task {
      var failures = 0
      while !Task.isCancelled, Self.isWanted {
        guard await Camera.session.state().camera == nil, let id = await Camera.session.known() else {
          try? await Task.sleep(for: .seconds(1))
          continue
        }
        // iOS keeps a call for the app while it sleeps, but only one that was made before.
        let awake = Awake()
        awake.begin()
        // The pages let go of their own call first.
        try? await Task.sleep(for: Self.pauses[min(failures, Self.pauses.count - 1)])
        if !Task.isCancelled { failures = await call(id, until: awake) ? 0 : failures + 1 }
        awake.end()
      }
    }
  }

  private func call(_ id: String, until awake: Awake) async -> Bool {
    isAnswering = false
    Camera.notes.add("App: calls the camera in the background")
    // The call is out after a moment, and the app may sleep.
    let resting = Task {
      try? await Task.sleep(for: .seconds(3))
      awake.end()
    }
    defer { (isAnswering, _) = (false, resting.cancel()) }
    do {
      _ = try await Camera.call(id) { isSilent in Task { @MainActor in CameraWatch.shared.isAnswering = !isSilent } }
      return true
    } catch {
      return false
    }
  }

  /// From now on the pages call the camera. A connection that is there stays, and so does one that is being made.
  private func end() {
    guard let watching else { return }
    watching.cancel()
    self.watching = nil
    if !isAnswering { Task { if await Camera.session.state().camera == nil { await Camera.session.disconnect() } } }
  }
}
