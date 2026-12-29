// swift-tools-version:6.0
import PackageDescription

let package = Package(
    name: "FujiBridge",
    platforms: [.macOS(.v14)],
    products: [
        .executable(name: "fuji-bridge", targets: ["FujiBridgeCLI"]),
        .library(name: "FujiBridgeCore", targets: ["FujiBridgeCore"]),
    ],
    targets: [
        // Pure logic: PTP containers, Fujifilm protocol, settings-file tools, JSON-RPC. No ImageCaptureCore, no CoreBluetooth, no I/O.
        .target(name: "FujiBridgeCore"),
        // The process Electron starts: ImageCaptureCore and CoreBluetooth adapters, spike commands, `serve` (JSON-RPC over stdin/stdout).
        .executableTarget(
            name: "FujiBridgeCLI",
            dependencies: ["FujiBridgeCore"],
            exclude: ["Info.plist"],
            linkerSettings: [
                .linkedFramework("ImageCaptureCore"),
                .linkedFramework("CoreBluetooth"),
                // A command-line tool has no bundle; embedding Info.plist gives it an identity for ImageCaptureCore.
                .unsafeFlags(["-Xlinker", "-sectcreate", "-Xlinker", "__TEXT", "-Xlinker", "__info_plist",
                              "-Xlinker", "Sources/FujiBridgeCLI/Info.plist"]),
            ]
        ),
        .testTarget(name: "FujiBridgeCoreTests", dependencies: ["FujiBridgeCore"]),
    ]
)
