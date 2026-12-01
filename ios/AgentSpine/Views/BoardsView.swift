import SwiftUI

/// The sticky-note boards: the same ones the web page shows and the assistant reads and adds to.
///
/// The web page is a canvas where a note sits wherever it was dragged. A phone is too narrow for
/// that to be anything but scrolling in two directions, so here a board is a grid, in the order
/// the notes read on the canvas (rows, then left to right). You can add, reword, recolour and
/// remove a note; where it sits is decided on the web page, and a note added here takes the
/// board's next free spot there.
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

    private var board: Board? { boards.first { $0.id == selected } }
    private var colors: [String] { page?.colors ?? ["yellow"] }
    private let columns = [GridItem(.adaptive(minimum: 150), spacing: Spine.Space.md)]

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spine.Space.md) {
                if let loadError {
                    ErrorNotice(message: loadError) { Task { await load() } }
                }
                if boards.isEmpty && loadError == nil {
                    EmptyNotice(
                        symbol: "note.text",
                        title: loaded ? "No boards yet" : "Loading…",
                        detail: "Start one for each thing you are tracking, then add notes here or ask in a thread."
                    )
                } else if let page, page.notes.isEmpty {
                    EmptyNotice(
                        symbol: "note.text",
                        title: "Nothing on this board",
                        detail: "Tap + to add a note, or ask in a thread: \"add this to the \(page.board.name) board\"."
                    )
                }
                if let page {
                    LazyVGrid(columns: columns, spacing: Spine.Space.md) {
                        ForEach(page.inReadingOrder) { note in
                            Button {
                                editing = NoteDraft(id: note.id, text: note.text, color: note.color)
                            } label: {
                                StickyCard(note: note)
                            }
                            .buttonStyle(.plain)
                            .contextMenu {
                                Button(role: .destructive) {
                                    Task { await remove(note.id) }
                                } label: {
                                    Label("Remove", systemImage: "trash")
                                }
                            }
                        }
                    }
                }
            }
            .padding(Spine.Space.lg)
        }
        .background(Spine.Palette.bg)
        .navigationTitle(board?.name ?? "Boards")
        .refreshable { await load() }
        .task { await load() }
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

    var body: some View {
        Text(note.text)
            .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
            .foregroundStyle(StickyPaper.ink)
            .multilineTextAlignment(.leading)
            .frame(maxWidth: .infinity, minHeight: 120, alignment: .topLeading)
            .padding(Spine.Space.md)
            .background(StickyPaper.color(note.color))
            .clipShape(RoundedRectangle(cornerRadius: 3))
            .shadow(color: .black.opacity(0.12), radius: 3, y: 1)
            .accessibilityLabel("\(note.color) note: \(note.text)")
            .accessibilityHint("Opens the note to edit it")
    }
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
