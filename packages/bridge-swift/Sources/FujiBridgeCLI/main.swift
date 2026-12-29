import Foundation

// Writing to a closed stdout (Electron gone) should fail the write, not kill the process mid-operation.
signal(SIGPIPE, SIG_IGN)

let cli: CLI
do {
    cli = try CLI(Array(CommandLine.arguments.dropFirst()))
} catch let error as UsageError {
    FileHandle.standardError.write(Data("Aufruf: \(error.message). Hilfe: fuji-bridge help\n".utf8))
    exit(2)
}

Task { @MainActor in
    exit(await cli.run())
}

// ImageCaptureCore delivers its callbacks through the main run loop.
RunLoop.main.run()
