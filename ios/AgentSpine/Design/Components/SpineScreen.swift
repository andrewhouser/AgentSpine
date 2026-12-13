import SwiftUI

extension View {
    /// The ground a whole screen sits on: the token background, with the system's own list and
    /// form backgrounds hidden so it shows through. Apply it once, on a screen's navigation
    /// container, not on each list. Plain lists and the gaps between grouped sections take the
    /// token ground; the rows of grouped lists still use the system's cell fill until they are
    /// restyled one by one.
    ///
    /// On iOS 18 the ground is a navigation container background, which also
    /// covers screens pushed onto the stack. On iOS 17 a plain background only reaches the
    /// root screen of each tab; pushed screens keep the system ground there.
    @ViewBuilder func spineScreen() -> some View {
        #if os(iOS)
        if #available(iOS 18.0, *) {
            self
                .scrollContentBackground(.hidden)
                .containerBackground(Spine.Palette.bg, for: .navigation)
        } else {
            self
                .scrollContentBackground(.hidden)
                .background(Spine.Palette.bg.ignoresSafeArea())
        }
        #else
        // `.navigation` container backgrounds do not exist on macOS.
        self
            .scrollContentBackground(.hidden)
            .background(Spine.Palette.bg.ignoresSafeArea())
        #endif
    }
}

extension EnvironmentValues {
    /// False on a screen that is built but not drawn: the half or tab of a place that is not in
    /// front (`placeLayer`). True everywhere else.
    @Entry var placeFront = true
}

extension View {
    /// One screen of a place that keeps all its screens built and draws only the one in front.
    ///
    /// Swapping one list for another, the obvious way, moved the switch and left the first list on
    /// screen and live on an iPhone under the More tab (iOS 26 simulator, 2026-12-13). `.id`, a
    /// wrapping stack and moving the state all failed the same way; not removing anything works.
    func placeLayer(front: Bool) -> some View {
        opacity(front ? 1 : 0)
            .allowsHitTesting(front)
            .accessibilityHidden(!front)
            .environment(\.placeFront, front)
    }

    /// Runs when this screen comes to the front of its place. A screen that stays built gets no
    /// `onAppear` or `task` on the way back, so its loader goes here as well.
    func onPlaceFront(_ action: @escaping () async -> Void) -> some View {
        modifier(PlaceFrontAction(action: action))
    }
}

private struct PlaceFrontAction: ViewModifier {
    @Environment(\.placeFront) private var front
    let action: () async -> Void

    func body(content: Content) -> some View {
        content.onChange(of: front) { _, now in
            if now { Task { await action() } }
        }
    }
}

/// One place that holds two screens which used to be places of their own (the 2026-11-27 menu
/// review, PLAN-open-work section 15, R12): Heads-up holds the check-in, Knowledge holds the drop
/// zone, Activity holds the coding runs. A switch in the bar picks which; each screen keeps its own
/// code. The web's `TabbedPlace` is the same idea.
///
/// On iPhone both screens stay built (`placeLayer`), so a screen with its own toolbar buttons shows
/// them only while `placeFront` is true, and reloads with `onPlaceFront`. The Mac swaps them, which
/// works there and keeps each Mac screen's toolbar its own.
struct PlacePicker<First: View, Second: View>: View {
    let title: String
    let firstLabel: String
    let secondLabel: String
    @Binding var showSecond: Bool
    @ViewBuilder let first: () -> First
    @ViewBuilder let second: () -> Second

    var body: some View {
        screens
        .navigationTitle(title)
        .toolbar {
            ToolbarItem(placement: .principal) {
                Picker(title, selection: $showSecond) {
                    Text(firstLabel).tag(false)
                    Text(secondLabel).tag(true)
                }
                .pickerStyle(.segmented)
                .fixedSize()
                .accessibilityLabel("\(title) section")
            }
        }
    }

    @ViewBuilder private var screens: some View {
        #if os(iOS)
        ZStack {
            first().placeLayer(front: !showSecond)
            second().placeLayer(front: showSecond)
        }
        #else
        if showSecond { second() } else { first() }
        #endif
    }
}
