import SwiftUI

/// Settings → What can leave: every way something can leave the server's machine, on one page. Shared by the iPhone
/// and the Mac, with the same rows and words as the web panel (`WaysOutPanel`). Read only: every row says where its
/// own switch is, and the server asks the code that enforces each one (src/ways-out.ts).
struct WaysOutView: View {
    @State private var view: WaysOut?
    @State private var error: String?

    var body: some View {
        List {
            if let error {
                // Said out loud: an empty page here would read as "nothing can leave".
                ErrorNotice(message: "This list could not be loaded, so it says nothing about what can leave: \(error)") {
                    Task { await load() }
                }
            }
            if let view {
                Section {
                    Text(view.open == 1 ? "1 way out is open" : "\(view.open) ways out are open").fontWeight(.semibold)
                    ForEach(view.limits, id: \.self) { dim($0) }
                } footer: {
                    Text("With your settings as they are now.")
                }
                ForEach(view.groups, id: \.label) { group in
                    Section(group.label) {
                        ForEach(group.rows) { row($0) }
                    }
                }
            }
        }
        .navigationTitle("What can leave")
        .spineInlineTitle()
        .refreshable { await load() }
        .task { await load() }
    }

    private func row(_ w: WayRow) -> some View {
        VStack(alignment: .leading, spacing: Spine.Space.xs) {
            Text(w.name).fontWeight(.semibold)
            Text(w.on ? (w.isOutside ? "Can leave" : "Stays on your hardware") : "Off")
                .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption).weight(.semibold))
                .foregroundStyle(w.on && w.isOutside ? Spine.Palette.danger : Spine.Palette.textDim)
            fact("Goes to", w.to)
            fact("What is sent", w.sends)
            fact("What limits it", w.stops)
            if let why = w.why { fact("Why", why) }
            if let accepted = w.accepted {
                fact("Private kinds you accepted", accepted.isEmpty ? "None" : accepted.map(words).joined(separator: "; "))
            }
            if let credential = w.credential { fact("Key or sign-in", credential == "set" ? "Set" : "Not set") }
            fact("Change it in", w.change)
        }
        .padding(.vertical, Spine.Space.xs)
        .opacity(w.on ? 1 : 0.7)
        .accessibilityElement(children: .combine)
    }

    private func words(_ kind: WayRow.Accepted) -> String {
        guard let date = SpineDate.parse(kind.at) else { return kind.label }
        return "\(kind.label), since \(date.formatted(date: .abbreviated, time: .omitted))"
    }

    private func fact(_ label: String, _ value: String) -> some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(label)
                .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                .foregroundStyle(Spine.Palette.textFaint)
            dim(value)
        }
    }

    private func dim(_ text: String) -> some View {
        Text(text)
            .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
            .foregroundStyle(Spine.Palette.textDim)
            .fixedSize(horizontal: false, vertical: true)
    }

    private func load() async {
        do {
            view = try await APIClient.shared.waysOut()
            error = nil
        } catch {
            // The old list goes too: it may no longer be true.
            view = nil
            self.error = error.localizedDescription
        }
    }
}
