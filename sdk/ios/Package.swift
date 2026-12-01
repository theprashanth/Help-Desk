// swift-tools-version:5.9
import PackageDescription

let package = Package(
    name: "HelpDesk",
    defaultLocalization: "en",
    platforms: [.iOS(.v16)],
    products: [
        .library(name: "HelpDesk", targets: ["HelpDesk"]),
    ],
    targets: [
        .target(name: "HelpDesk", path: "Sources/HelpDesk"),
        .testTarget(name: "HelpDeskTests", dependencies: ["HelpDesk"], path: "Tests/HelpDeskTests"),
    ]
)
