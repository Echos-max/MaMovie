// swift-tools-version: 6.1
import PackageDescription

let package = Package(
    name: "MarcoAether",
    platforms: [.iOS("17.4")],
    products: [.library(name: "MarcoAether", type: .dynamic, targets: ["MarcoAether"])],
    dependencies: [
        .package(url: "https://github.com/superuser404notfound/AetherEngine", exact: "7.83.1",
                 traits: ["DualLayerDolbyVision", "DolbyVisionFelCurves"]),
    ],
    targets: [
        .target(name: "MarcoAether", dependencies: [.product(name: "AetherEngine", package: "AetherEngine")],
                swiftSettings: [.swiftLanguageMode(.v5)],
                linkerSettings: [.unsafeFlags(["-Xlinker", "-rpath", "-Xlinker", "@loader_path/.."])]),
    ]
)
