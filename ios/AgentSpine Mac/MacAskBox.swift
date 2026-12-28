import AppKit
import SwiftUI

/// The ask box that opens over whatever app is in front, and the shortcut that opens it.
///
/// It is the menu bar's box in a panel of its own. Return sends, and the thread opens in its
/// window as it does from the menu. Escape, the shortcut again, or a click elsewhere closes it.
/// It never looks at the screen or at what is selected in the other app: that would be a separate
/// decision (docs/CLAUDE_OpenJarvis_eval.md, idea 4).
@MainActor
@Observable
final class MacAskBox: NSObject, NSWindowDelegate {
    static let shared = MacAskBox()

    private(set) var shortcut = AskShortcut.decode(UserDefaults.standard.string(forKey: AskShortcut.storageKey))
    private(set) var isOn = UserDefaults.standard.object(forKey: AskShortcut.onKey) as? Bool ?? true
    /// Why the shortcut isn't working, or why the keys just pressed weren't taken.
    private(set) var problem: String?
    /// Settings is waiting for the new keys to be pressed.
    private(set) var recording = false

    @ObservationIgnored private let hotKey = MacHotKey()
    @ObservationIgnored private let ask = MacQuickAsk()
    @ObservationIgnored private var panel: AskPanel?
    @ObservationIgnored private var monitor: Any?
    @ObservationIgnored private var state: AppState?
    @ObservationIgnored private var openThread: ((Int) -> Void)?

    /// Called by the menu bar icon, the one view that exists from launch to quit. SwiftUI's
    /// `openWindow` works only from inside a scene, which this panel is not, so it is lent.
    func start(state: AppState, openThread: @escaping (Int) -> Void) {
        self.state = state
        self.openThread = openThread
        hotKey.onPress = { [weak self] in self?.toggle() }
        apply()
    }

    // MARK: - The shortcut

    func setOn(_ on: Bool) {
        isOn = on
        UserDefaults.standard.set(on, forKey: AskShortcut.onKey)
        stopRecording()
    }

    func reset() { choose(.standard) }

    private func choose(_ next: AskShortcut) {
        shortcut = next
        UserDefaults.standard.set(next.encoded, forKey: AskShortcut.storageKey)
        stopRecording()
    }

    private func apply() {
        problem = nil
        guard isOn else { return hotKey.unregister() }
        if !hotKey.register(shortcut) {
            problem = "macOS would not give AgentSpine \(shortcut.display). Choose other keys."
        }
    }

    /// The next keys pressed in Settings are the shortcut. The current one is let go meanwhile, or
    /// pressing it again would open the box.
    func startRecording() {
        guard !recording else { return }
        hotKey.unregister()
        problem = nil
        recording = true
        monitor = NSEvent.addLocalMonitorForEvents(matching: .keyDown) { [weak self] event in
            self?.record(event)
            return nil
        }
    }

    func stopRecording() {
        if let monitor { NSEvent.removeMonitor(monitor) }
        monitor = nil
        recording = false
        apply()
    }

    private func record(_ event: NSEvent) {
        let modifiers = AskShortcut.Modifiers(event.modifierFlags)
        let code = Int(event.keyCode)
        if code == 53, modifiers.isEmpty { return stopRecording() }
        let pressed = AskShortcut(
            keyCode: code,
            modifiers: modifiers,
            key: AskShortcut.keyName(code: code, typed: event.characters(byApplyingModifiers: []))
        )
        if let refusal = pressed.refusal {
            problem = refusal
        } else if MacHotKey.usedByMacOS(pressed) {
            problem = "macOS already uses \(pressed.display)."
        } else {
            choose(pressed)
        }
    }

    // MARK: - The box

    func toggle() {
        if panel == nil { show() } else { hide() }
    }

    private func show() {
        guard let state else { return }
        let panel = AskPanel(
            contentRect: .zero, styleMask: [.borderless, .nonactivatingPanel], backing: .buffered, defer: false
        )
        panel.onCancel = { [weak self] in self?.hide() }
        panel.delegate = self
        panel.contentViewController = NSHostingController(
            rootView: MacAskBoxContent(ask: ask) { [weak self] id in self?.open(id) }
                .environment(state)
                .environment(Settings.shared)
                .tint(Spine.Palette.accent)
        )
        self.panel = panel
        panel.layoutIfNeeded()
        place(panel)
        panel.makeKeyAndOrderFront(nil)
    }

    func hide() {
        guard let closing = panel else { return }
        // First, because ordering it out resigns key, which comes back here.
        panel = nil
        // Said outright: a view in a panel is not promised an `onDisappear`, and the microphone
        // must not outlive the box.
        ask.leave()
        closing.delegate = nil
        closing.orderOut(nil)
        closing.contentViewController = nil
    }

    /// The upper part of the screen the pointer is on, clear of what you are likely reading.
    private func place(_ panel: NSPanel) {
        let pointer = NSEvent.mouseLocation
        guard let screen = NSScreen.screens.first(where: { $0.frame.contains(pointer) }) ?? NSScreen.main else { return }
        let area = screen.visibleFrame
        panel.setFrameTopLeftPoint(NSPoint(x: area.midX - panel.frame.width / 2, y: area.maxY - area.height * 0.22))
    }

    private func open(_ id: Int) {
        hide()
        openThread?(id)
        NSApplication.shared.activate(ignoringOtherApps: true)
    }

    /// A click elsewhere closes it, except while it is listening (you may be talking about what
    /// you just clicked, and the microphone prompt takes the keyboard too) or sending (a failure
    /// has to be seen).
    func windowDidResignKey(_ notification: Notification) {
        guard !ask.voice.isOn, !ask.sending else { return }
        hide()
    }
}

/// Takes the keyboard without bringing AgentSpine's other windows forward, so closing it leaves you
/// where you were.
private final class AskPanel: NSPanel {
    var onCancel: (() -> Void)?

    override init(contentRect: NSRect, styleMask: NSWindow.StyleMask, backing: NSWindow.BackingStoreType, defer flag: Bool) {
        super.init(contentRect: contentRect, styleMask: styleMask, backing: backing, defer: flag)
        level = .floating
        // On the space you are in, including over an app in full screen.
        collectionBehavior = [.canJoinAllSpaces, .fullScreenAuxiliary, .transient]
        // A panel hides whenever its app is not in front, which here is always.
        hidesOnDeactivate = false
        isReleasedWhenClosed = false
        isMovableByWindowBackground = true
        isOpaque = false
        backgroundColor = .clear
        hasShadow = true
        setAccessibilityLabel("Ask AgentSpine")
    }

    /// A borderless window refuses the keyboard otherwise.
    override var canBecomeKey: Bool { true }

    override func cancelOperation(_ sender: Any?) { onCancel?() }
}

private struct MacAskBoxContent: View {
    let ask: MacQuickAsk
    let open: (Int) -> Void

    @Environment(Settings.self) private var settings

    var body: some View {
        Group {
            if settings.isConfigured {
                MacQuickAskView(ask: ask, takesFocus: true, open: open)
                    .controlSize(.large)
            } else {
                Text("Add the server address and token in AgentSpine's Settings (⌘,).")
                    .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
                    .foregroundStyle(Spine.Palette.textDim)
            }
        }
        .padding(Spine.Space.lg)
        .frame(width: 520, alignment: .leading)
        .background(Spine.Palette.bg, in: RoundedRectangle(cornerRadius: Spine.Radius.lg))
        .overlay(RoundedRectangle(cornerRadius: Spine.Radius.lg).strokeBorder(Spine.Palette.border))
        .fixedSize(horizontal: false, vertical: true)
    }
}

/// Settings → Assistant → Ask shortcut. Mac only, and kept on this Mac.
struct MacAskShortcutSettings: View {
    private let box = MacAskBox.shared

    var body: some View {
        Form {
            Section {
                Toggle("Open the ask box from any app", isOn: Binding(get: { box.isOn }, set: { box.setOn($0) }))
                LabeledContent("Shortcut") {
                    HStack(spacing: Spine.Space.sm) {
                        Text(box.recording ? "Press the new keys…" : box.shortcut.display)
                            .foregroundStyle(box.recording ? Spine.Palette.textDim : Spine.Palette.text)
                        Button(box.recording ? "Cancel" : "Change…") {
                            box.recording ? box.stopRecording() : box.startRecording()
                        }
                        Button("Reset") { box.reset() }
                            .disabled(box.recording || box.shortcut == .standard)
                    }
                }
                .disabled(!box.isOn)
                if let problem = box.problem {
                    Text(problem)
                        .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
                        .foregroundStyle(Spine.Palette.danger)
                }
            } footer: {
                Text("Works while AgentSpine is running, with or without a window open. Return sends, Escape closes. If another app answers instead, it has the same shortcut: choose other keys here. The box never reads your screen or what you have selected.")
            }
        }
        .formStyle(.grouped)
        .navigationTitle("Ask shortcut")
        // The keys are taken only while you are looking at this page.
        .onDisappear { if box.recording { box.stopRecording() } }
        .onReceive(NotificationCenter.default.publisher(for: NSWindow.didResignKeyNotification)) { _ in
            if box.recording { box.stopRecording() }
        }
    }
}
