// swift-tools-version: 6.0
import PackageDescription

let package = Package(
  name: "FixtureIntents",
  platforms: [.iOS(.v18)],
  targets: [
    .executableTarget(name: "FixtureIntents", path: ".", swiftSettings: [.swiftLanguageMode(.v6)]),
  ]
)
