import SwiftUI

/// One row of the sidebar, drawn as the web's `.navItem` (Sidebar.module.css): the icon, the name
/// at body size, a count at the right, and the lighter green ground when it is the open place or
/// under the pointer. Today, Ask, the sections and Settings all use it, so they line up.
struct MacSidebarRowLabel: View {
    let title: String
    let symbol: String
    var count = 0
    /// Amber, for a count of things waiting on you (Today, Heads-up). Otherwise a plain dim number.
    var attention = false
    var active = false
    @State private var hovering = false

    var body: some View {
        HStack(spacing: Spine.Space.md) {
            Image(systemName: symbol)
                .frame(width: 20)
                .accessibilityHidden(true)
            Text(title)
                .lineLimit(1)
                .truncationMode(.tail)
            Spacer(minLength: 0)
            if count > 0 {
                if attention {
                    Text("\(count)")
                        .font(SpineFont.sans(Spine.TypeSize.caption - 1, relativeTo: .caption2).weight(.bold))
                        .foregroundStyle(Color.white)
                        .padding(.horizontal, 7)
                        .padding(.vertical, 1)
                        .background(Spine.Palette.attention, in: Capsule())
                } else {
                    Text("\(count)")
                        .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                        .foregroundStyle(Spine.Palette.sidebarDim)
                }
            }
        }
        .font(SpineFont.sans(Spine.TypeSize.body, relativeTo: .body).weight(active ? .semibold : .regular))
        .foregroundStyle(active || hovering ? Spine.Palette.sidebarText : Spine.Palette.sidebarDim)
        .padding(.horizontal, Spine.Space.md)
        .padding(.vertical, 7)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(
            active || hovering ? Spine.Palette.sidebarActive : Color.clear,
            in: RoundedRectangle(cornerRadius: Spine.Radius.md)
        )
        .contentShape(Rectangle())
        .onHover { hovering = $0 }
    }
}

/// The section menu, laid out as the web's sidebar since 2026-12-01 (Andrew: "more like the web UI").
/// It is drawn in two parts: the pinned sections as full rows under Today and Ask at the top, and
/// More with the folded ones at the foot, above Settings. Until then it was one grid at the foot,
/// two to a row, which kept the threads list tall but read as a different app from the web.
struct MacSidebarMenu: View {
    enum Part { case pinned, folded }

    let part: Part
    @Binding var selection: MacSidebarItem?

    @Environment(AppState.self) private var state
    @Environment(\.accessibilityReduceMotion) private var reduceMotion
    @AppStorage(MacSection.orderKey) private var storedOrder = ""
    @AppStorage("sidebarMoreExpanded") private var moreExpanded = false
    @AppStorage(MenuLayout.countKey) private var storedCount = 0
    /// The section a drag is over, outlined so you can see where it will land.
    @State private var dropTarget: MacSection?

    /// A row's height, for sizing the open More list: 7 + 7 padding around a body line.
    private let rowHeight: CGFloat = 34
    /// The open More list scrolls past this, as the web's does past 40vh, so Settings stays in reach.
    private let foldedMax: CGFloat = 240

    private var order: [MacSection] { MacSection.ordered(storedOrder) }
    private var pinnedCount: Int { MenuLayout.count(storedCount) }
    private var pinned: [MacSection] { Array(order.prefix(pinnedCount)) }
    private var folded: [MacSection] { Array(order.dropFirst(pinnedCount)) }

    /// With More shut, the open section has no row of its own, so More carries the highlight.
    private var openSectionIsFolded: Bool {
        guard case .section(let open) = selection else { return false }
        return folded.contains(open)
    }

    var body: some View {
        switch part {
        case .pinned:
            VStack(spacing: 2) {
                ForEach(pinned, id: \.self) { row($0) }
            }
        case .folded:
            if !folded.isEmpty {
                VStack(spacing: 2) {
                    moreRow
                    if moreExpanded {
                        ScrollView {
                            VStack(spacing: 1) {
                                ForEach(folded, id: \.self) { row($0) }
                            }
                            .padding(.leading, 10)
                        }
                        .frame(height: min(CGFloat(folded.count) * (rowHeight + 1), foldedMax))
                    }
                }
            }
        }
    }

    private func row(_ item: MacSection) -> some View {
        Button {
            selection = .section(item)
        } label: {
            MacSidebarRowLabel(
                title: item.title, symbol: item.symbol, count: count(for: item),
                attention: item == .headsup, active: selection == .section(item)
            )
            .overlay(
                RoundedRectangle(cornerRadius: Spine.Radius.md)
                    .strokeBorder(Spine.Palette.sidebarText, lineWidth: dropTarget == item ? 1.5 : 0)
            )
        }
        .buttonStyle(.plain)
        .help(item.hint)
        .accessibilityAddTraits(selection == .section(item) ? .isSelected : [])
        // Drag a section onto another to take its place (2026-11-27, section 15, R12), as the web's
        // sidebar does. Dropping across the line into More, or onto More, unpins it; the item it
        // displaces slides over the line. Settings → Sidebar menu still has the list and arrows.
        .draggable(item.rawValue)
        .dropDestination(for: String.self) { names, _ in
            dropTarget = nil
            guard let name = names.first, MacSection(rawValue: name) != nil else { return false }
            drop(name, on: item)
            return true
        } isTargeted: { over in
            if over { dropTarget = item } else if dropTarget == item { dropTarget = nil }
        }
    }

    /// The dragged section takes the target's slot: after it when coming from above, before it
    /// when coming from below. `MenuLayout.place` is the rule the web shares.
    private func drop(_ name: String, on target: MacSection) {
        let raw = order.map(\.rawValue)
        guard let from = raw.firstIndex(of: name), let to = raw.firstIndex(of: target.rawValue) else { return }
        storedOrder = MenuLayout.encode(MenuLayout.place(raw, item: name, target: target.rawValue, after: from < to))
    }

    private var moreRow: some View {
        Button {
            withAnimation(reduceMotion ? nil : .default) { moreExpanded.toggle() }
        } label: {
            MacSidebarRowLabel(title: "More", symbol: "ellipsis", active: !moreExpanded && openSectionIsFolded)
                .overlay(alignment: .trailing) {
                    Image(systemName: moreExpanded ? "chevron.down" : "chevron.up")
                        .imageScale(.small)
                        .foregroundStyle(Spine.Palette.sidebarDim)
                        .padding(.trailing, Spine.Space.md)
                        .accessibilityHidden(true)
                }
        }
        .buttonStyle(.plain)
        .accessibilityValue(moreExpanded ? "Expanded" : "Collapsed")
        // With More shut, dropping on it puts the section first under More: the way to unpin one.
        .dropDestination(for: String.self) { names, _ in
            guard let name = names.first, let first = folded.first, name != first.rawValue else { return false }
            storedOrder = MenuLayout.encode(MenuLayout.place(order.map(\.rawValue), item: name, target: first.rawValue, after: false))
            return true
        }
    }

    /// Zero hides a badge. Builds has none: "a build" is a view over the actions log with no
    /// cheap count that means anything.
    private func count(for item: MacSection) -> Int {
        switch item {
        case .headsup: return state.headsupWaiting
        case .tasks: return state.openTaskCount ?? 0
        case .schedules: return state.scheduleCount ?? 0
        default: return 0
        }
    }
}

/// Settings → Assistant → Sidebar menu: how many items are pinned (2 to 8, 2026-11-27), which, and
/// their order. It lives in `UserDefaults` because it describes this Mac's window, not the assistant.
struct MacMenuSettingsView: View {
    @AppStorage(MacSection.orderKey) private var storedOrder = ""
    @AppStorage(MenuLayout.countKey) private var storedCount = 0

    private var pinnedCount: Int { MenuLayout.count(storedCount) }

    private var order: [MacSection] { MacSection.ordered(storedOrder) }

    var body: some View {
        List {
            Section {
                Picker("Items in the menu", selection: Binding(get: { pinnedCount }, set: { storedCount = $0 })) {
                    ForEach(Array(MenuLayout.pinnedRange), id: \.self) { Text("\($0)").tag($0) }
                }
            } footer: {
                Text("\(MenuLayout.pinnedRange.lowerBound) to \(MenuLayout.pinnedRange.upperBound). The rest fold under More.")
            }

            Section {
                ForEach(Array(order.enumerated()), id: \.element) { index, item in
                    row(item, index: index)
                }
                .onMove { source, destination in
                    var next = order
                    next.move(fromOffsets: source, toOffset: destination)
                    save(next)
                }
            } header: {
                Text("Order")
            } footer: {
                Text("Drag here or in the sidebar, or use the arrows. The first \(pinnedCount) are in the sidebar menu; the rest are under More.")
            }

            Section {
                Button("Reset to default") {
                    storedOrder = ""
                    storedCount = 0
                }
                .disabled(storedOrder.isEmpty && storedCount == 0)
            }
        }
        .navigationTitle("Sidebar menu")
    }

    private func row(_ item: MacSection, index: Int) -> some View {
        let isPinned = index < pinnedCount
        return HStack(spacing: Spine.Space.md) {
            Image(systemName: item.symbol)
                .frame(width: 24)
                .foregroundStyle(isPinned ? Spine.Palette.accent : Spine.Palette.sidebarDim)
                .accessibilityHidden(true)
            Text(item.title)
            Spacer()
            StatusChip(text: isPinned ? "Menu" : "More", tone: isPinned ? .accent : .neutral)
            Button { move(index, by: -1) } label: { Image(systemName: "chevron.up") }
                .buttonStyle(.borderless)
                .disabled(index == 0)
                .accessibilityLabel("Move \(item.title) up")
            Button { move(index, by: 1) } label: { Image(systemName: "chevron.down") }
                .buttonStyle(.borderless)
                .disabled(index == order.count - 1)
                .accessibilityLabel("Move \(item.title) down")
        }
    }

    private func move(_ index: Int, by delta: Int) {
        let target = index + delta
        guard order.indices.contains(target) else { return }
        var next = order
        next.swapAt(index, target)
        save(next)
    }

    private func save(_ next: [MacSection]) {
        storedOrder = MenuLayout.encode(next.map(\.rawValue))
    }
}
