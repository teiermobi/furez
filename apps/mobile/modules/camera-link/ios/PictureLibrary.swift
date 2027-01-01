import Photos

/// The Photos app of the phone. This app only adds to it.
enum PictureLibrary {
  /// iOS asks the first time.
  static func isAllowed() async -> Bool {
    let status = await PHPhotoLibrary.requestAuthorization(for: .addOnly)
    return status == .authorized || status == .limited
  }

  /// One picture with all its files, the finished one first.
  static func keep(_ files: [URL]) async -> Bool {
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
}
