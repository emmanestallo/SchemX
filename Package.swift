// swift-tools-version:6.0
import PackageDescription

let package = Package(
    name: "SchemX",
    platforms: [.macOS(.v15)],
    targets: [
        .executableTarget(
            name: "SchemX",
            path: "Sources/SchemX",
            swiftSettings: [.unsafeFlags(["-Ounchecked"], .when(configuration: .release))]
        )
    ],
    swiftLanguageModes: [.v5]
)
