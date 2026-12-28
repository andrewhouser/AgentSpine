import AppKit
import Carbon.HIToolbox

/// One shortcut that works while another app is in front.
///
/// Carbon's `RegisterEventHotKey` and not an `NSEvent` global monitor: a monitor needs the
/// Accessibility permission and is then shown every key pressed in every app. This is told only
/// that its own keys were pressed, asks for no permission, and works in the sandbox.
@MainActor
final class MacHotKey {
    var onPress: (() -> Void)?

    private var hotKey: EventHotKeyRef?
    private var handler: EventHandlerRef?
    /// "ASPN". Tells ours apart from another hot key registered in this process.
    private static let signature: OSType = 0x4153_504E

    /// Replaces whatever was registered before. False when macOS refuses the keys.
    func register(_ shortcut: AskShortcut) -> Bool {
        unregister()
        guard installHandler() else { return false }
        let id = EventHotKeyID(signature: Self.signature, id: 1)
        let status = RegisterEventHotKey(
            UInt32(shortcut.keyCode), shortcut.modifiers.carbon, id, GetEventDispatcherTarget(), 0, &hotKey
        )
        return status == noErr && hotKey != nil
    }

    func unregister() {
        if let hotKey { UnregisterEventHotKey(hotKey) }
        hotKey = nil
    }

    private func installHandler() -> Bool {
        guard handler == nil else { return true }
        var pressed = EventTypeSpec(eventClass: OSType(kEventClassKeyboard), eventKind: UInt32(kEventHotKeyPressed))
        // Unretained is safe: the one owner, `MacAskBox.shared`, lives as long as the app.
        let me = Unmanaged.passUnretained(self).toOpaque()
        let status = InstallEventHandler(GetEventDispatcherTarget(), { _, event, context in
            var id = EventHotKeyID()
            let read = GetEventParameter(
                event, EventParamName(kEventParamDirectObject), EventParamType(typeEventHotKeyID), nil,
                MemoryLayout<EventHotKeyID>.size, nil, &id
            )
            guard read == noErr, let context, id.signature == 0x4153_504E else { return OSStatus(eventNotHandledErr) }
            let owner = Unmanaged<MacHotKey>.fromOpaque(context).takeUnretainedValue()
            // Carbon calls this on the main thread. A turn later, so the box is not built inside
            // the event handler.
            DispatchQueue.main.async { owner.onPress?() }
            return noErr
        }, 1, &pressed, me, &handler)
        return status == noErr
    }

    /// Whether macOS itself has these keys switched on (System Settings, Keyboard, Shortcuts).
    /// Other apps' shortcuts can't be asked about.
    static func usedByMacOS(_ shortcut: AskShortcut) -> Bool {
        var list: Unmanaged<CFArray>?
        guard CopySymbolicHotKeys(&list) == noErr,
              let entries = list?.takeRetainedValue() as? [[String: Any]] else { return false }
        return entries.contains { entry in
            entry[kHISymbolicHotKeyEnabled] as? Bool == true
                && entry[kHISymbolicHotKeyCode] as? Int == shortcut.keyCode
                && entry[kHISymbolicHotKeyModifiers] as? Int == Int(shortcut.modifiers.carbon)
        }
    }
}

extension AskShortcut.Modifiers {
    var carbon: UInt32 {
        var flags = 0
        if contains(.control) { flags |= controlKey }
        if contains(.option) { flags |= optionKey }
        if contains(.shift) { flags |= shiftKey }
        if contains(.command) { flags |= cmdKey }
        return UInt32(flags)
    }

    init(_ flags: NSEvent.ModifierFlags) {
        self = []
        if flags.contains(.control) { insert(.control) }
        if flags.contains(.option) { insert(.option) }
        if flags.contains(.shift) { insert(.shift) }
        if flags.contains(.command) { insert(.command) }
    }
}
