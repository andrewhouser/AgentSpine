import Foundation

/// The keys that open the ask box from any app: what is stored, what is allowed, how it reads.
/// `MacAskBox` registers them.
///
/// Foundation-only so `test/mac-ask-shortcut.test.mjs` can compile and run the real file.
struct AskShortcut: Equatable {
    struct Modifiers: OptionSet, Equatable {
        let rawValue: Int
        static let control = Modifiers(rawValue: 1)
        static let option = Modifiers(rawValue: 2)
        static let shift = Modifiers(rawValue: 4)
        static let command = Modifiers(rawValue: 8)

        /// In the order macOS writes them.
        static let named: [(name: String, symbol: String, value: Modifiers)] = [
            ("control", "⌃", .control), ("option", "⌥", .option), ("shift", "⇧", .shift), ("command", "⌘", .command),
        ]

        var count: Int { Self.named.filter { contains($0.value) }.count }
    }

    /// The key's position on the keyboard, which is what macOS registers.
    let keyCode: Int
    let modifiers: Modifiers
    /// What is printed on that key, kept from when it was chosen.
    let key: String

    /// `UserDefaults` keys. Per Mac, as a keyboard is.
    static let storageKey = "askShortcut"
    static let onKey = "askShortcutOn"

    /// Not ⌘⇧Space, the obvious one: 1Password's Quick Access and VS Code's parameter hints have
    /// it. ⌘Space, ⌥⌘Space, ⌃Space and ⌃⌥Space are macOS's own.
    static let standard = AskShortcut(keyCode: 49, modifiers: [.control, .shift], key: "Space")

    var display: String {
        Modifiers.named.filter { modifiers.contains($0.value) }.map(\.symbol).joined() + key
    }

    /// Why these keys can't be used, or nil. A shortcut that works everywhere takes the keys away
    /// from every other app: one modifier would take ⌘C or ⌃A, and ⌥⇧ types characters.
    var refusal: String? {
        guard modifiers.contains(.command) || modifiers.contains(.control) else { return "Include ⌘ or ⌃." }
        guard modifiers.count >= 2 else { return "Use at least two of ⌃ ⌥ ⇧ ⌘, so it doesn't take a shortcut other apps need." }
        return nil
    }

    var encoded: String {
        let names = Modifiers.named.filter { modifiers.contains($0.value) }.map(\.name).joined(separator: "+")
        return "\(keyCode)|\(names)|\(key)"
    }

    /// Anything unreadable or not allowed is the standard shortcut.
    static func decode(_ stored: String?) -> AskShortcut {
        let parts = (stored ?? "").split(separator: "|", maxSplits: 2, omittingEmptySubsequences: false).map(String.init)
        guard parts.count == 3, let code = Int(parts[0]), (0...127).contains(code), !parts[2].isEmpty else { return standard }
        var modifiers: Modifiers = []
        for name in parts[1].split(separator: "+") {
            guard let known = Modifiers.named.first(where: { $0.name == name }) else { return standard }
            modifiers.insert(known.value)
        }
        let shortcut = AskShortcut(keyCode: code, modifiers: modifiers, key: parts[2])
        return shortcut.refusal == nil ? shortcut : standard
    }

    /// The name of a key. `typed` is what it types with no modifiers held, which for these keys is
    /// a control character or nothing.
    static func keyName(code: Int, typed: String?) -> String {
        if let name = special[code] { return name }
        let text = (typed ?? "").trimmingCharacters(in: .whitespacesAndNewlines.union(.controlCharacters))
        return text.isEmpty ? "Key \(code)" : text.uppercased()
    }

    private static let special: [Int: String] = [
        36: "Return", 48: "Tab", 49: "Space", 51: "Delete", 53: "Esc", 76: "Enter", 117: "Fwd Delete",
        115: "Home", 119: "End", 116: "Page Up", 121: "Page Down", 123: "←", 124: "→", 125: "↓", 126: "↑",
        122: "F1", 120: "F2", 99: "F3", 118: "F4", 96: "F5", 97: "F6", 98: "F7", 100: "F8", 101: "F9", 109: "F10",
        103: "F11", 111: "F12", 105: "F13", 107: "F14", 113: "F15", 106: "F16", 64: "F17", 79: "F18", 80: "F19", 90: "F20",
    ]
}
