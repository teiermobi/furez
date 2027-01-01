import ExpoModulesCore
import FujiBridgeCore
import FujiBridgeWireless
import os
import Photos
import UIKit

/// The camera's photos over its own Wi-Fi. It only reads the card. Pictures lie in a folder iOS may empty, under the
/// number they have in this session; what somebody wants to keep goes to Photos or through the share
/// sheet. Nothing here logs a network, a passphrase or the name of a file.
public final class CameraPhotosModule: Module {
  /// Somebody may come back soon. After that the camera would keep its Wi-Fi open for nobody.
  private static let patience: Duration = .seconds(20)
  /// So long away, the phone forgets the camera's Wi-Fi, and iOS asks again before it joins.
  private static let longAway: Duration = .seconds(600)

  private let relay = Relay()
  private lazy var photos: PhotoSession = {
    let relay = self.relay
    return PhotoSession(
      bluetooth: Camera.session,
      access: PhoneNetwork(note: { Camera.notes.add($0) }),
      clientName: Camera.clientName,
      note: { Camera.notes.add($0) },
      onStage: { relay.send("stage", ["stage": $0.rawValue]) },
      onProgress: { relay.send("progress", ["handle": $0.handle, "received": $0.received, "size": $0.size]) },
      // In the background nobody could answer iOS, and nobody looks at the pictures.
      attended: {
        while await MainActor.run(body: { UIApplication.shared.applicationState == .background }) {
          try? await Task.sleep(for: .milliseconds(300))
        }
      },
      // Whoever wants the photos switches the camera on when they hear that it is off, and not before.
      waits: true
    )
  }()
  private var leaving: Task<Void, Never>?
  private var left: ContinuousClock.Instant?
  private var watching: (any NSObjectProtocol)?
  /// Width and height by handle: the camera's small pictures do not have the shape of their files.
  private let shapes = OSAllocatedUnfairLock(initialState: [UInt32: [Int?]]())

  public func definition() -> ModuleDefinition {
    Name("CameraPhotos")
    Events("stage", "progress")

    OnCreate {
      self.relay.listener = { [weak self] name, body in self?.sendEvent(name, body) }
      Self.empty()
      Task { await PhoneNetwork.forgetLeftovers() }
      // A question of iOS makes the app inactive too, without taking it off the screen.
      self.watch()
    }

    OnDestroy { self.watching.map(NotificationCenter.default.removeObserver) }

    AsyncFunction("open") { () async -> [String: Any] in
      await CameraAnswer.of {
        // A session at rest goes on, with its pictures.
        if await self.photos.currentStage == .closed {
          Self.empty()
          self.shapes.withLock { $0 = [:] }
        }
        return try await self.photos.open()
      }
    }

    AsyncFunction("close") { () async -> Void in
      Camera.notes.add("Photos: closed by the page")
      await self.photos.close()
      // The page with the recipes starts with a connection of its own.
      await Camera.session.disconnect()
    }

    // `from` counts from the newest one.
    AsyncFunction("files") { (from: Int, count: Int) async -> [String: Any] in
      await CameraAnswer.of {
        let page = try await self.photos.files(from: from, count: count)
        self.shapes.withLock { shapes in
          for file in page.files { shapes[file.handle] = [file.width, file.height] }
        }
        return ["total": page.total, "files": page.files.map(Self.fields)] as [String: Any]
      }
    }

    AsyncFunction("thumbnail") { (handle: Int) async -> [String: Any] in
      await CameraAnswer.of {
        try await Self.kept("small", handle) {
          let picture = try await self.photos.thumbnail(handle: UInt32(handle))
          let shape = self.shapes.withLock { $0[UInt32(handle)] }
          return SmallPicture.withoutBars(picture, width: shape?.first ?? nil, height: shape?.last ?? nil)
        }
      }
    }

    AsyncFunction("preview") { (handle: Int) async -> [String: Any] in
      await CameraAnswer.of {
        try await Self.kept("large", handle) { try await self.photos.preview(handle: UInt32(handle)) }
      }
    }

    AsyncFunction("original") { (handle: Int, name: String) async -> [String: Any] in
      await CameraAnswer.of {
        // Two folders on the card can hold the same name.
        let folder = Self.folder.appendingPathComponent("files/\(handle)", isDirectory: true)
        let file = folder.appendingPathComponent(name)
        if FileManager.default.fileExists(atPath: file.path) { return file.absoluteString }
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
        _ = try await self.photos.download(handle: UInt32(handle), to: folder, as: name)
        return file.absoluteString
      }
    }

    // One entry per picture, the finished file first and its RAW file after it. Answers how many files Photos took.
    AsyncFunction("keep") { (pictures: [[URL]]) async -> [String: Any] in
      let allowed = await PHPhotoLibrary.requestAuthorization(for: .addOnly)
      guard allowed == .authorized || allowed == .limited else {
        return ["ok": false, "kind": "PHOTOS_DENIED", "message": ""]
      }
      var kept = 0
      for picture in pictures {
        if await Self.keep(picture) {
          kept += picture.count
        } else if picture.count > 1 {
          // Photos does not know every RAW file. Then at least the picture beside it is kept.
          for file in picture where await Self.keep([file]) { kept += 1 }
        }
      }
      return ["ok": true, "value": kept]
    }

    AsyncFunction("share") { (files: [URL], promise: Promise) in
      guard let page = self.appContext?.utilities?.currentViewController() else { return promise.resolve(false) }
      let sheet = UIActivityViewController(activityItems: files, applicationActivities: nil)
      sheet.popoverPresentationController?.sourceView = page.view
      sheet.completionWithItemsHandler = { _, done, _, _ in promise.resolve(done) }
      page.present(sheet, animated: true)
    }
    .runOnQueue(.main)

    OnAppEntersBackground {
      self.noteApp("in the background")
      self.leaveSoon()
    }
    OnAppEntersForeground {
      self.leaving?.cancel()
      if let left = self.left, ContinuousClock.now - left > Self.longAway { Task { await PhoneNetwork.forgetLeftovers() } }
    }
    OnAppBecomesActive { self.noteApp("active") }
  }

  private func watch() {
    watching = NotificationCenter.default.addObserver(
      forName: UIApplication.willResignActiveNotification, object: nil, queue: nil
    ) { [weak self] _ in self?.noteApp("inactive") }
  }

  /// Only as long as it can matter to the photos.
  private func noteApp(_ state: String) {
    let photos = self.photos
    Task { if await photos.currentStage != .closed { Camera.notes.add("App: \(state)") } }
  }

  /// Whoever shares a picture is in another app for a while. The camera may close its Wi-Fi then, and the phone goes back to
  /// the usual one; the list stays, and the next question opens the way anew.
  private func leaveSoon() {
    leaving?.cancel()
    left = .now
    let (photos, patience) = (self.photos, Self.patience)
    leaving = Task { @MainActor in
      let task = UIApplication.shared.beginBackgroundTask(withName: "photos")
      defer { UIApplication.shared.endBackgroundTask(task) }
      guard await ![.closed, .resting].contains(photos.currentStage) else { return }
      do { try await Task.sleep(for: patience) } catch { return }
      Camera.notes.add("Photos: at rest, the app stayed in the background")
      await photos.rest()
      // What was not open yet has closed.
      if await photos.currentStage == .closed { await Camera.session.disconnect() }
    }
  }

  private static func keep(_ files: [URL]) async -> Bool {
    do {
      try await PHPhotoLibrary.shared().performChanges {
        let request = PHAssetCreationRequest.forAsset()
        for (index, file) in files.enumerated() {
          let options = PHAssetResourceCreationOptions()
          options.originalFilename = file.lastPathComponent
          let movie = ["mov", "mp4"].contains(file.pathExtension.lowercased())
          request.addResource(with: movie ? .video : index == 0 ? .photo : .alternatePhoto, fileURL: file, options: options)
        }
      }
      return true
    } catch {
      Camera.notes.add("Photos: not taken by the library, code \((error as NSError).code)")
      return false
    }
  }

  private static func fields(_ file: MediaFile) -> [String: Any] {
    var fields: [String: Any] = ["handle": file.handle, "name": file.name, "size": file.size, "raw": file.raw]
    if let created = file.created { fields["created"] = created }
    return fields
  }

  // MARK: - The folder of this connection

  private static let folder = FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask)[0]
    .appendingPathComponent("camera-photos", isDirectory: true)

  /// The camera counts anew with every connection: an old picture must not stand under a new number.
  private static func empty() {
    try? FileManager.default.removeItem(at: folder)
  }

  private static func kept(_ kind: String, _ handle: Int, _ fetch: () async throws -> Data) async throws -> String {
    let place = folder.appendingPathComponent(kind, isDirectory: true)
    let file = place.appendingPathComponent("\(handle).jpg")
    if FileManager.default.fileExists(atPath: file.path) { return file.absoluteString }
    let data = try await fetch()
    try FileManager.default.createDirectory(at: place, withIntermediateDirectories: true)
    try data.write(to: file, options: .atomic)
    return file.absoluteString
  }
}

/// The session speaks from any thread, and before the page listens.
private final class Relay: @unchecked Sendable {
  private let lock = NSLock()
  private var current: ((String, [String: Any]) -> Void)?
  var listener: ((String, [String: Any]) -> Void)? {
    get { lock.withLock { current } }
    set { lock.withLock { current = newValue } }
  }

  func send(_ name: String, _ body: [String: Any]) { listener?(name, body) }
}
