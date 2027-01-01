import Foundation

/// From the camera's network to a camera that answers there: it is up before the camera answers on it, and the address may
/// take a moment.
struct CameraReach: Sendable {
    let access: any CameraNetworkAccess
    let clientName: String
    let timing: PhotoSession.Timing
    let note: @Sendable (String) -> Void

    /// `check` throws once nobody wants it any more. `permit` is called when the system asks for the permission to reach
    /// devices on the local network.
    func connection(
        check: @Sendable () async throws -> Void, permit: @Sendable () async -> Void
    ) async throws -> PhotoConnection {
        let start = ContinuousClock.now
        var last: any Error = BridgeError.photosLost
        var attempt = 0
        var limit = timing.reach
        var isAsked = false
        while ContinuousClock.now - start < limit {
            attempt += 1
            do {
                let socket = try await access.socket(within: timing.socket)
                let connection = PhotoConnection(socket: socket, patience: timing.answer, note: note)
                do {
                    try await check()
                    try await connection.open(as: clientName, busy: timing.busy, settle: timing.settle)
                    note(String(format: "Photos: camera reached at attempt %d after %.1f s", attempt, PhotoNote.seconds(since: start)))
                    return connection
                } catch {
                    await connection.close()
                    throw error
                }
            } catch BridgeError.localNetworkDenied {
                // The system says so from the moment it asks, long before anyone has answered.
                last = BridgeError.localNetworkDenied
                if !isAsked {
                    isAsked = true
                    note("Photos: the system asks for permission")
                    limit = ContinuousClock.now - start + timing.permit
                    await permit()
                }
            } catch {
                last = error
            }
            try await check()
            try await Task.sleep(for: timing.retry)
        }
        note("Photos: not reached after \(attempt) attempts, last \(PhotoNote.word(last))")
        if case BridgeError.localNetworkDenied = last { throw last }
        throw BridgeError.networkJoinFailed("Die Kamera antwortet dort nicht")
    }
}
