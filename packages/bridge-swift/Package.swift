// swift-tools-version:6.0
import PackageDescription

let package = Package(
    name: "FujiBridge",
    platforms: [.macOS(.v14), .iOS("16.4")],
    products: [
        .executable(name: "fuji-bridge", targets: ["FujiBridgeCLI"]),
        .library(name: "FujiBridgeCore", targets: ["FujiBridgeCore"]),
        .library(name: "FujiBridgeBluetooth", targets: ["FujiBridgeBluetooth"]),
        .library(name: "FujiBridgeWireless", targets: ["FujiBridgeWireless"]),
    ],
    targets: [
        // Pure logic: PTP containers, Fujifilm protocol, settings-file tools, JSON-RPC. No ImageCaptureCore, no CoreBluetooth, no I/O.
        .target(name: "FujiBridgeCore"),
        // The radio of the Bluetooth session over CoreBluetooth: on the Mac for the bridge, on the iPhone for the phone app.
        .target(
            name: "FujiBridgeBluetooth",
            dependencies: ["FujiBridgeCore"],
            linkerSettings: [.linkedFramework("CoreBluetooth")]
        ),
        // The camera's own Wi-Fi: joining it on a Mac or an iPhone, and the connection to the camera there.
        .target(
            name: "FujiBridgeWireless",
            dependencies: ["FujiBridgeCore"],
            linkerSettings: [
                .linkedFramework("Network"),
                .linkedFramework("CoreWLAN", .when(platforms: [.macOS])),
                .linkedFramework("NetworkExtension", .when(platforms: [.iOS])),
            ]
        ),
        // The process Electron starts: the ImageCaptureCore adapter, spike commands, `serve` (JSON-RPC over stdin/stdout).
        .executableTarget(
            name: "FujiBridgeCLI",
            dependencies: ["FujiBridgeCore", "FujiBridgeBluetooth", "FujiBridgeWireless"],
            exclude: ["Info.plist"],
            linkerSettings: [
                .linkedFramework("ImageCaptureCore"),
                // A command-line tool has no bundle; embedding Info.plist gives it an identity for ImageCaptureCore.
                .unsafeFlags(["-Xlinker", "-sectcreate", "-Xlinker", "__TEXT", "-Xlinker", "__info_plist",
                              "-Xlinker", "Sources/FujiBridgeCLI/Info.plist"]),
            ]
        ),
        .testTarget(name: "FujiBridgeCoreTests", dependencies: ["FujiBridgeCore"]),
    ]
)
