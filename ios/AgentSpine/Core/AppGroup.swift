import Foundation

/// What the iPhone app shares with its share extension (K3): the server address, through the App
/// Group's defaults, and the token, through the shared keychain group in `Keychain.swift`.
///
/// The extension is a separate process with its own container, so `UserDefaults.standard` in the
/// app is invisible to it. Both read the group id from their Info.plist (`AgentSpineAppGroup`,
/// `group.$(AGENTSPINE_BUNDLE_ID)`), so the bundle id stays a one-line edit in Local.xcconfig.
///
/// Foundation only: this file is compiled into the app, the Mac app and the extension. The Mac app
/// has no App Group and no key in its Info.plist, so it gets `.standard`, exactly as before.
nonisolated enum AppGroup {
    static let identifier: String? = Bundle.main.object(forInfoDictionaryKey: "AgentSpineAppGroup") as? String

    /// The group's defaults, or `.standard` where there is no group (the Mac app, or an unsigned
    /// build that the system refuses a group container).
    static let defaults: UserDefaults = {
        guard let identifier, let shared = UserDefaults(suiteName: identifier) else { return .standard }
        return shared
    }()

    static var isShared: Bool { defaults !== UserDefaults.standard }

    /// Keys the extension reads. Values only the app needs stay in `.standard`.
    enum Key {
        static let baseURL = "baseURL"
        /// The keychain account of the dashboard token (the item itself is in `Keychain`, not in defaults).
        static let token = "dashboardToken"
        /// Set once the address has been copied from `.standard`, so a later clear in Settings is not undone.
        static let migrated = "appGroupMigrated1"
    }

    /// Copies the address saved before the extension existed into the group, once. Without it the
    /// first launch after this update would look unconfigured.
    static func migrateFromStandard() {
        guard isShared, !defaults.bool(forKey: Key.migrated) else { return }
        if defaults.string(forKey: Key.baseURL) == nil, let old = UserDefaults.standard.string(forKey: Key.baseURL) {
            defaults.set(old, forKey: Key.baseURL)
        }
        defaults.set(true, forKey: Key.migrated)
    }
}

/// The base URL, repaired as far as it can be. Lives here rather than in `Settings` so the share
/// extension, which has no `Settings`, repairs a typed address the same way.
///
/// Typing a URL on a phone keyboard is miserable, so this forgives the three mistakes
/// everyone makes: no scheme, a trailing slash, and stray whitespace from a paste. It
/// deliberately does not guess a port — `:8787` and a `tailscale serve` setup on 443 are
/// both correct and nothing here can tell which you meant.
nonisolated enum ServerAddress {
    static func normalized(_ raw: String) -> URL? {
        var text = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return nil }
        if !text.contains("://") { text = "http://" + text }
        while text.hasSuffix("/") { text.removeLast() }
        guard let url = URL(string: text), url.host != nil else { return nil }
        return url
    }
}
