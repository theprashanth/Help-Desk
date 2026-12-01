import Foundation
import UIKit

/// What the SDK tells the help desk about this device (shown on the contact in the dashboard).
struct DeviceInfo: Encodable {
    let os: String
    let model: String
    let appVersion: String
    let sdkVersion: String

    @MainActor static var current: DeviceInfo {
        let bundle = Bundle.main
        let version = bundle.object(forInfoDictionaryKey: "CFBundleShortVersionString") as? String ?? "?"
        let build = bundle.object(forInfoDictionaryKey: "CFBundleVersion") as? String
        return DeviceInfo(
            os: "\(UIDevice.current.systemName) \(UIDevice.current.systemVersion)",
            model: modelName,
            appVersion: build.map { "\(version) (\($0))" } ?? version,
            sdkVersion: "ios \(HelpDesk.sdkVersion)"
        )
    }

    /// The app's bundle id, used as the "host" of this installation (Settings › Messenger lists it).
    static var appHost: String { Bundle.main.bundleIdentifier ?? "ios-app" }

    static var appName: String {
        Bundle.main.object(forInfoDictionaryKey: "CFBundleDisplayName") as? String
            ?? Bundle.main.object(forInfoDictionaryKey: "CFBundleName") as? String ?? "iOS app"
    }

    /// e.g. "iPhone16,1"; the Simulator reports the device it simulates.
    private static var modelName: String {
        if let sim = ProcessInfo.processInfo.environment["SIMULATOR_MODEL_IDENTIFIER"] { return "\(sim) (Simulator)" }
        var info = utsname()
        uname(&info)
        return withUnsafeBytes(of: &info.machine) { raw in
            String(decoding: raw.prefix { $0 != 0 }, as: UTF8.self)
        }
    }
}
