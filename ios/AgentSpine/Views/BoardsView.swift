import SwiftUI

/// The sticky-note boards: the same ones the web page shows and the assistant reads and adds to.
///
/// A board is a canvas, as on the web page: a note sits wherever it was dragged, and all three
/// clients draw from the same x and y, so a note moved here is in the same place there. The first
/// version (2026-12-01) was a grid with placing left to the web page; that lasted a day, because
/// rearranging the notes is most of what a board is for.
///
/// The canvas is bigger than any phone, so it scrolls both ways, and that is why moving differs by
/// platform: on the phone a drag has to mean "scroll", so a note is picked up by pressing and
/// holding it first; on the Mac scrolling is the trackpad's, so a drag moves the note at once.
/// A tap opens the note to edit it on both.
struct BoardsView: View {
    @State private var boards: [Board] = []
    @State private var selected: Int?
    @State private var page: BoardPage?
    @State private var loaded = false
    @State private var loadError: String?
    @State private var actionError: String?
    @State private var editing: NoteDraft?
    @State private var naming: BoardNaming?
    @State private var nameText = ""
    @State private var confirmingDelete = false
    /// The colour new notes start in, picked from the swatches beside Add note on the Mac (the
    /// web's "New notes" row). Nil is the board's first colour.
    @State private var newNoteColor: String?
    /// Where a note was just dropped, until the server's copy of the board comes back. Without it
    /// the note would jump home for the length of the request.
    @State private var dropped: [Int: CGPoint] = [:]

    private var board: Board? { boards.first { $0.id == selected } }
    private var colors: [String] { page?.colors ?? ["yellow"] }

    /// Points per canvas unit. The web page draws one unit as one pixel; a phone at that size shows
    /// two notes across, so it draws smaller and shows three.
    #if os(iOS)
    private let scale: CGFloat = 0.7
    #else
    private let scale: CGFloat = 1
    #endif

    var body: some View {
        VStack(spacing: 0) {
            if let loadError {
                ErrorNotice(message: loadError) { Task { await load() } }
                    .padding(Spine.Space.lg)
            }
            #if os(macOS)
            macBar
            #endif
            if let page {
                canvas(page)
            } else if loadError == nil {
                EmptyNotice(
                    symbol: "note.text",
                    title: loaded ? "No boards yet" : "Loading…",
                    detail: "Start one for each thing you are tracking, then add notes here or ask in a thread."
                )
                .padding(Spine.Space.lg)
                Spacer(minLength: 0)
            } else {
                Spacer(minLength: 0)
            }
        }
        .frame(maxWidth: .infinity, maxHeight: .infinity)
        .background(Spine.Palette.bg)
        .navigationTitle(board?.name ?? "Boards")
        .task { await load() }
        // On the Mac the boards are tabs above the canvas (`macBar`), as on the web, so the menu is not needed.
        #if os(iOS)
        .toolbar {
            ToolbarItem(placement: .spineLeading) {
                Menu {
                    Picker("Board", selection: $selected) {
                        ForEach(boards) { board in
                            Text(board.name).tag(Int?.some(board.id))
                        }
                    }
                    Button {
                        nameText = ""
                        naming = .new
                    } label: {
                        Label("New board", systemImage: "plus")
                    }
                    // Pull to refresh needs a list that scrolls one way, and the canvas scrolls both.
                    Button {
                        Task { await load() }
                    } label: {
                        Label("Reload", systemImage: "arrow.clockwise")
                    }
                    if let board {
                        Button {
                            nameText = board.name
                            naming = .rename(board.id)
                        } label: {
                            Label("Rename", systemImage: "pencil")
                        }
                        Button(role: .destructive) {
                            confirmingDelete = true
                        } label: {
                            Label("Delete board", systemImage: "trash")
                        }
                    }
                } label: {
                    Image(systemName: "square.on.square")
                }
                .accessibilityLabel("Boards")
            }
            ToolbarItem(placement: .spineTrailing) {
                Button {
                    editing = NoteDraft(id: nil, text: "", color: colors.first ?? "yellow")
                } label: {
                    Image(systemName: "plus")
                }
                .accessibilityLabel("New note")
                .disabled(board == nil)
            }
        }
        #endif
        .onChange(of: selected) { Task { await loadPage() } }
        .sheet(item: $editing) { draft in
            NoteSheet(draft: draft, colors: colors, textMax: page?.canvas.textMax ?? 500) { text, color in
                try await save(draft, text: text, color: color)
            } remove: {
                if let id = draft.id { await remove(id) }
            }
        }
        .alert(
            naming?.title ?? "",
            isPresented: Binding(get: { naming != nil }, set: { if !$0 { naming = nil } })
        ) {
            TextField("Board name", text: $nameText)
            Button("Cancel", role: .cancel) {}
            Button("Save") {
                let pending = naming
                Task { await name(pending) }
            }
        }
        .confirmationDialog(
            "Delete this board?",
            isPresented: $confirmingDelete,
            titleVisibility: .visible
        ) {
            Button("Delete board", role: .destructive) { Task { await deleteBoard() } }
        } message: {
            Text("The board and every note on it are removed for good.")
        }
        .alert(
            "That didn't work",
            isPresented: Binding(get: { actionError != nil }, set: { if !$0 { actionError = nil } })
        ) {
            Button("OK", role: .cancel) {}
        } message: {
            Text(actionError ?? "")
        }
    }

    #if os(macOS)
    /// The web page's tabs and the row under them (2026-12-01): a board to a tab with its note
    /// count, "+ New board" last, then Add note at the left and Rename and Delete at the right.
    /// Until then the Mac had the phone's toolbar menu, which hid the other boards behind a click.
    private var macBar: some View {
        VStack(alignment: .leading, spacing: Spine.Space.md) {
            ScrollView(.horizontal, showsIndicators: false) {
                HStack(spacing: Spine.Space.xs) {
                    ForEach(boards) { item in
                        Button { selected = item.id } label: {
                            tab(item.name, count: item.notes, on: item.id == selected)
                        }
                        .buttonStyle(.plain)
                        .accessibilityAddTraits(item.id == selected ? .isSelected : [])
                    }
                    Button {
                        nameText = ""
                        naming = .new
                    } label: {
                        tab("+ New board", count: nil, on: false)
                    }
                    .buttonStyle(.plain)
                }
            }
            .overlay(alignment: .bottom) { Rectangle().fill(Spine.Palette.border).frame(height: 1) }

            HStack(spacing: Spine.Space.sm) {
                if let board {
                    Button("Add note") {
                        editing = NoteDraft(id: nil, text: "", color: newNoteColor ?? colors.first ?? "yellow")
                    }
                    .buttonStyle(.borderedProminent)
                    .tint(Spine.Palette.accent)
                    Text("New notes")
                        .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                        .foregroundStyle(Spine.Palette.textDim)
                        .padding(.leading, Spine.Space.sm)
                    ForEach(colors, id: \.self) { name in
                        let on = name == (newNoteColor ?? colors.first)
                        Button { newNoteColor = name } label: {
                            Circle()
                                .fill(StickyPaper.color(name))
                                .frame(width: 16, height: 16)
                                .overlay(Circle().strokeBorder(on ? Spine.Palette.text : Spine.Palette.borderStrong, lineWidth: on ? 2 : 1))
                        }
                        .buttonStyle(.plain)
                        .accessibilityLabel("New notes in \(name)")
                        .accessibilityAddTraits(on ? .isSelected : [])
                    }
                    Spacer(minLength: 0)
                    Button("Reload") { Task { await load() } }
                    Button("Rename") {
                        nameText = board.name
                        naming = .rename(board.id)
                    }
                    Button("Delete board") { confirmingDelete = true }
                } else {
                    Spacer(minLength: 0)
                }
            }
        }
        // 28 is the web page's padding, the same the Mac's page header uses (MacPage.padding).
        .padding(.horizontal, 28)
        .padding(.bottom, Spine.Space.md)
    }

    private func tab(_ name: String, count: Int?, on: Bool) -> some View {
        HStack(spacing: 6) {
            Text(name)
                .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote).weight(on ? .semibold : .regular))
                .foregroundStyle(on ? Spine.Palette.text : Spine.Palette.textDim)
            if let count {
                Text("\(count)")
                    .font(SpineFont.sans(Spine.TypeSize.caption - 1, relativeTo: .caption2))
                    .foregroundStyle(Spine.Palette.textFaint)
            }
        }
        .padding(.horizontal, Spine.Space.md)
        .padding(.vertical, Spine.Space.sm)
        .overlay(alignment: .bottom) {
            Rectangle().fill(on ? Spine.Palette.accent : Color.clear).frame(height: 2)
        }
        .contentShape(Rectangle())
    }
    #endif

    /// The board itself: every note at its own place, on a surface that scrolls both ways.
    private func canvas(_ page: BoardPage) -> some View {
        // Converted once: the server's numbers are Doubles and everything drawn here is CGFloat.
        let unit = CGFloat(page.canvas.note)
        let width = CGFloat(page.canvas.width)
        let height = CGFloat(page.canvas.height)
        let side = unit * scale
        return ScrollView([.horizontal, .vertical]) {
            ZStack(alignment: .topLeading) {
                Spine.Palette.bgInset
                if page.notes.isEmpty {
                    Text("Nothing here yet. Add a note, or ask in a thread: \"add this to the \(page.board.name) board\".")
                        .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
                        .foregroundStyle(Spine.Palette.textDim)
                        .frame(maxWidth: 280, alignment: .leading)
                        .padding(Spine.Space.lg)
                }
                ForEach(page.notes) { note in
                    let at = dropped[note.id] ?? CGPoint(x: note.x, y: note.y)
                    MovableSticky(
                        note: note, side: side, origin: CGPoint(x: at.x * scale, y: at.y * scale),
                        // Just dropped: on top until the server's stacking order arrives.
                        order: dropped[note.id] == nil ? Double(note.z) : 1_000_000
                    ) {
                        editing = NoteDraft(id: note.id, text: note.text, color: note.color)
                    } remove: {
                        Task { await remove(note.id) }
                    } moved: { by in
                        let to = CGPoint(
                            x: min(max(0, at.x + by.width / scale), width - unit),
                            y: min(max(0, at.y + by.height / scale), height - unit)
                        )
                        Task { await move(note.id, to: to) }
                    }
                }
            }
            .frame(width: width * scale, height: height * scale, alignment: .topLeading)
        }
    }

    private func move(_ id: Int, to point: CGPoint) async {
        dropped[id] = point
        do {
            try await APIClient.shared.moveBoardNote(id, x: Double(point.x), y: Double(point.y))
            await loadPage()
        } catch {
            actionError = error.localizedDescription
        }
        // Cleared either way: after a failure the note goes back to where the server still has it.
        dropped[id] = nil
    }

    private func load() async {
        do {
            boards = try await APIClient.shared.boards()
            loadError = nil
            if board == nil {
                // Setting it starts `loadPage` through `onChange`.
                selected = boards.first?.id
                if selected == nil { page = nil }
            } else {
                await loadPage()
            }
        } catch {
            loadError = error.localizedDescription
        }
        loaded = true
    }

    private func loadPage() async {
        guard let id = selected else { page = nil; return }
        do {
            let fetched = try await APIClient.shared.board(id)
            // A slow answer for a board since switched away from must not replace the one on screen.
            if selected == id { page = fetched }
            loadError = nil
        } catch {
            loadError = error.localizedDescription
        }
    }

    private func save(_ draft: NoteDraft, text: String, color: String) async throws {
        if let id = draft.id {
            try await APIClient.shared.updateBoardNote(id, text: text, color: color)
        } else if let boardID = selected {
            try await APIClient.shared.addBoardNote(boardID: boardID, text: text, color: color)
        }
        await loadPage()
    }

    private func remove(_ id: Int) async {
        do {
            try await APIClient.shared.deleteBoardNote(id)
            await loadPage()
        } catch {
            actionError = error.localizedDescription
        }
    }

    private func name(_ naming: BoardNaming?) async {
        let name = nameText.trimmingCharacters(in: .whitespaces)
        guard let naming, !name.isEmpty else { return }
        do {
            switch naming {
            case .new:
                let made = try await APIClient.shared.addBoard(name: name)
                boards = try await APIClient.shared.boards()
                selected = made.id
            case .rename(let id):
                try await APIClient.shared.renameBoard(id, name: name)
                await load()
            }
        } catch {
            actionError = error.localizedDescription
        }
    }

    private func deleteBoard() async {
        guard let id = selected else { return }
        do {
            try await APIClient.shared.deleteBoard(id)
            selected = nil
            page = nil
            await load()
        } catch {
            actionError = error.localizedDescription
        }
    }
}

/// What the name alert is for.
private enum BoardNaming: Equatable {
    case new
    case rename(Int)

    var title: String {
        switch self {
        case .new: return "New board"
        case .rename: return "Rename board"
        }
    }
}

/// A note being written: a new one has no id yet.
private struct NoteDraft: Identifiable {
    let id: Int?
    let text: String
    let color: String
}

/// The paper colours, by the names the server uses. Not design tokens on purpose: a sticky note is
/// the same yellow in light and dark, and its ink is fixed with it, so the text's contrast never
/// depends on the theme. The web page's stylesheet (BoardsView.module.css) has the same six.
private enum StickyPaper {
    static let ink = Color(light: SpineRGBA(0x23262B), dark: SpineRGBA(0x23262B))

    static func color(_ name: String) -> Color {
        let rgb: UInt32
        switch name {
        case "pink": rgb = 0xFBD3DE
        case "blue": rgb = 0xCFE5FB
        case "green": rgb = 0xD2EFCB
        case "orange": rgb = 0xFCDCB6
        case "purple": rgb = 0xE3D6F7
        default: rgb = 0xFDF0A6
        }
        return Color(light: SpineRGBA(rgb), dark: SpineRGBA(rgb))
    }
}

private struct StickyCard: View {
    let note: BoardNote
    /// A note is a square, as on the web page; longer text is cut off at the bottom edge there too.
    let side: CGFloat

    var body: some View {
        Text(note.text)
            .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
            .foregroundStyle(StickyPaper.ink)
            .multilineTextAlignment(.leading)
            .padding(Spine.Space.sm + 2)
            .frame(width: side, height: side, alignment: .topLeading)
            .background(StickyPaper.color(note.color))
            .clipShape(RoundedRectangle(cornerRadius: 3))
            .contentShape(Rectangle())
    }
}

/// One note on the canvas: where it is, and the gesture that moves it.
///
/// Its own view so each note has its own gesture state; one shared state would move every note.
/// `held` is how far the note has been carried, and nil when it is not picked up. The distance is
/// read in the screen's coordinates, not the note's own: the note moves under the finger, and a
/// distance measured against a moving view chases itself.
private struct MovableSticky: View {
    let note: BoardNote
    let side: CGFloat
    /// The top left corner, in points.
    let origin: CGPoint
    let order: Double
    let open: () -> Void
    let remove: () -> Void
    /// Dropped this far, in points, from where it was picked up.
    let moved: (CGSize) -> Void

    @GestureState private var held: CGSize? = nil

    var body: some View {
        StickyCard(note: note, side: side)
            .scaleEffect(held == nil ? 1 : 1.05)
            .shadow(color: .black.opacity(held == nil ? 0.12 : 0.3), radius: held == nil ? 3 : 10, y: held == nil ? 1 : 6)
            // The tap comes first: on iOS 18 a long press on its own stops the scroll view under it from scrolling.
            .onTapGesture(perform: open)
            .gesture(carry)
            // The Mac only. On the phone a context menu opens on the same press and hold that picks the
            // note up, and the two fight; there, Remove is in the sheet a tap opens.
            #if os(macOS)
            .contextMenu {
                Button(role: .destructive, action: remove) {
                    Label("Remove", systemImage: "trash")
                }
            }
            #endif
            .accessibilityElement(children: .ignore)
            .accessibilityLabel("\(note.color) note: \(note.text)")
            .accessibilityHint(Self.hint)
            .accessibilityAddTraits(.isButton)
            .offset(x: origin.x + (held?.width ?? 0), y: origin.y + (held?.height ?? 0))
            .zIndex(held == nil ? order : 2_000_000)
            .animation(.easeOut(duration: 0.12), value: held == nil)
    }

    #if os(iOS)
    private static let hint = "Tap to edit. Press and hold, then drag, to move it."

    /// Press and hold, then drag: a plain drag has to stay the scroll view's.
    private var carry: some Gesture {
        LongPressGesture(minimumDuration: 0.25)
            .sequenced(before: DragGesture(minimumDistance: 0, coordinateSpace: .global))
            .updating($held) { value, state, _ in
                switch value {
                case .first(true): state = CGSize.zero
                case .second(true, let drag): state = drag?.translation ?? .zero
                default: state = nil
                }
            }
            .onEnded { value in
                if case .second(true, let drag?) = value, drag.translation != .zero { moved(drag.translation) }
            }
    }
    #else
    private static let hint = "Click to edit. Drag to move it."

    /// A few points of slack, so a click with a slightly unsteady hand is still a click.
    private var carry: some Gesture {
        DragGesture(minimumDistance: 4, coordinateSpace: .global)
            .updating($held) { value, state, _ in state = value.translation }
            .onEnded { value in moved(value.translation) }
    }
    #endif
}

private struct NoteSheet: View {
    @Environment(\.dismiss) private var dismiss
    let draft: NoteDraft
    let colors: [String]
    let textMax: Int
    let save: (String, String) async throws -> Void
    let remove: () async -> Void

    @State private var text = ""
    @State private var color = "yellow"
    @State private var saving = false
    @State private var error: String?

    private var trimmed: String { text.trimmingCharacters(in: .whitespacesAndNewlines) }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextEditor(text: $text)
                        .frame(minHeight: 120)
                        .accessibilityLabel("Note")
                } footer: {
                    if trimmed.count > textMax {
                        Text("A note holds \(textMax) characters, and this is \(trimmed.count).")
                            .foregroundStyle(Spine.Palette.danger)
                    }
                }
                Section("Colour") {
                    HStack(spacing: Spine.Space.md) {
                        ForEach(colors, id: \.self) { name in
                            Button {
                                color = name
                            } label: {
                                Circle()
                                    .fill(StickyPaper.color(name))
                                    .frame(width: 30, height: 30)
                                    .overlay(
                                        Circle().stroke(
                                            name == color ? Spine.Palette.text : Spine.Palette.borderStrong,
                                            lineWidth: name == color ? 2.5 : 1
                                        )
                                    )
                            }
                            .buttonStyle(.plain)
                            .accessibilityLabel(name)
                            .accessibilityAddTraits(name == color ? .isSelected : [])
                        }
                    }
                }
                if draft.id != nil {
                    Section {
                        Button("Remove this note", role: .destructive) {
                            Task {
                                await remove()
                                dismiss()
                            }
                        }
                    }
                }
                if let error {
                    Section {
                        Text(error)
                            .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
                            .foregroundStyle(Spine.Palette.danger)
                    }
                }
            }
            .navigationTitle(draft.id == nil ? "New note" : "Note")
            .spineInlineTitle()
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button("Cancel") { dismiss() } }
                ToolbarItem(placement: .confirmationAction) {
                    Button("Save") {
                        Task {
                            saving = true
                            defer { saving = false }
                            do {
                                try await save(trimmed, color)
                                dismiss()
                            } catch {
                                self.error = error.localizedDescription
                            }
                        }
                    }
                    .disabled(trimmed.isEmpty || trimmed.count > textMax || saving)
                }
            }
            .onAppear {
                text = draft.text
                color = draft.color
            }
        }
        // A Mac sheet takes its size from its content, and a Form alone collapses to a sliver.
        #if os(macOS)
        .frame(minWidth: 420, minHeight: 380)
        #endif
    }
}
