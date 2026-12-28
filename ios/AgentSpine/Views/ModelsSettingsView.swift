import SwiftUI

/// Settings → Models: which model providers this server has, which stay on your own hardware, whether
/// each is answering, and the order each kind of work tries them in, for ordinary and for private
/// material. Shared by the iPhone and the Mac, with the same words as the web panel
/// (`ProvidersPanel`). Two actions: test one, and say a broken one is fixed. The providers themselves
/// are set in the server's `.env`.
struct ModelsSettingsView: View {
    @State private var view = ProvidersView(order: [:], providers: [])
    @State private var error: String?
    @State private var loaded = false
    @State private var busy: String?

    var body: some View {
        List {
            if let error {
                ErrorNotice(message: error) { Task { await load() } }
            }
            Section {
                ForEach(view.providers) { p in
                    HStack(alignment: .top) {
                        VStack(alignment: .leading, spacing: 2) {
                            HStack(spacing: 6) {
                                Text(p.model).fontWeight(.semibold)
                                Text(p.isLocal ? "Your machine" : "Cloud")
                                    .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                                    .foregroundStyle(p.isLocal ? Spine.Palette.textDim : Spine.Palette.danger)
                            }
                            Text("\(p.host) · set by \(p.declaredBy)\(leaseNote(p))")
                                .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
                                .foregroundStyle(Spine.Palette.textDim)
                            Text(p.stateLine)
                                .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
                                .foregroundStyle(p.state == "ready" ? Spine.Palette.textDim : Spine.Palette.danger)
                            if p.state != "ready", let why = p.why, !why.isEmpty {
                                Text(why)
                                    .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
                                    .foregroundStyle(Spine.Palette.textDim)
                            }
                            ProviderTestView(provider: p)
                            if !p.isLocal { AcceptanceSection(id: p.id) }
                        }
                        if p.state == "broken" {
                            Spacer()
                            Button(busy == p.id ? "Clearing…" : "It is fixed") { Task { await clear(p.id) } }
                                .disabled(busy != nil)
                        }
                    }
                    .padding(.vertical, Spine.Space.xs)
                }
            } header: {
                Text("Models")
            } footer: {
                Text("Where the assistant's thinking happens. A model on your machine can see anything; a cloud model gets no private material (mail, meetings, files, your projects) unless you accept it above, one kind at a time. When one is at its limit the next in line answers, and the reply says so. These come from .env on the server.")
            }
            Section {
                ForEach(ProvidersView.roles, id: \.key) { role in
                    if let o = view.order[role.key] {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(role.label).fontWeight(.semibold)
                            Text("Ordinary: \(view.list(o.normal, none: "None"))")
                            Text("Private: \(view.list(o.private, none: "Nowhere: private work is refused"))")
                        }
                        .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
                        .padding(.vertical, Spine.Space.xs)
                    }
                }
            } header: {
                Text("Order")
            }
        }
        .navigationTitle("Models")
        .spineInlineTitle()
        .refreshable { await load() }
        .task { if !loaded { await load() } }
    }

    /// As the web panel: " · one run at a time" when the provider has a single slot.
    private func leaseNote(_ p: ProviderRow) -> String {
        guard let slots = p.lease?.slots else { return "" }
        return slots == 1 ? " · one run at a time" : " · \(slots) runs at a time"
    }

    private func load() async {
        do {
            view = try await APIClient.shared.providers()
            error = nil
            loaded = true
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func clear(_ id: String) async {
        busy = id
        defer { busy = nil }
        do {
            view = try await APIClient.shared.clearProvider(id)
            error = nil
        } catch {
            self.error = error.localizedDescription
        }
    }
}

/// "Test local answer": is the host there, does the model take chat, did an answer come back, each shown
/// apart, with what to change under the one that failed. The server runs it and writes the words; this
/// starts it, reads it until it ends, and picks up one already going. Same layout as the web's `ProviderTest`.
struct ProviderTestView: View {
    let provider: ProviderRow
    @State private var mine: ProviderTestResult?
    @State private var busy = false
    @State private var error: String?

    private var test: ProviderTestResult? { mine ?? provider.test }
    private var going: Bool { test?.isLive ?? false }

    var body: some View {
        VStack(alignment: .leading, spacing: Spine.Space.sm) {
            HStack(spacing: Spine.Space.sm) {
                Button(going ? "Testing…" : test?.state == "failed" ? "Try again" : ProviderTestWords.label(isLocal: provider.isLocal)) {
                    Task { await act { try await APIClient.shared.startProviderTest(provider.id) } }
                }
                .disabled(busy || going)
                if test?.state == "waiting" {
                    Button("Cancel") { Task { await act { try await APIClient.shared.cancelProviderTest(provider.id) } } }
                        .disabled(busy)
                }
            }
            // Bordered, so each button in the row is its own target; a plain one in a List takes the whole row.
            .buttonStyle(.bordered)
            small(ProviderTestWords.note(isLocal: provider.isLocal), dim: true)
            if let error {
                small(error, dim: false).foregroundStyle(Spine.Palette.danger)
            }
            if let test {
                ForEach(test.steps) { step($0, reply: test.reply) }
                if test.state == "cancelled", !test.steps.isEmpty { small("Called off before anything was asked.", dim: true) }
                if let note = test.note { small(note, dim: false) }
            }
        }
        .padding(.top, Spine.Space.xs)
        // Runs while a test is going, and stops with the screen or the test.
        .task(id: going) { await follow() }
    }

    private func step(_ s: ProviderTestStep, reply: String?) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: Spine.Space.sm) {
            Image(systemName: Self.symbol(s.state))
                .foregroundStyle(s.state == "ok" ? Spine.Palette.ok : s.state == "failed" ? Spine.Palette.danger : Spine.Palette.textDim)
                .accessibilityLabel(ProviderTestWords.step(s.state))
            VStack(alignment: .leading, spacing: 2) {
                small(s.label, dim: false).fontWeight(.semibold)
                if !s.says.isEmpty { small(s.says, dim: true) }
                if s.key == "answer", let reply { small("It said: “\(reply)”", dim: true) }
                if let remedy = s.remedy { small(remedy, dim: false) }
            }
        }
        .accessibilityElement(children: .combine)
    }

    private func small(_ text: String, dim: Bool) -> Text {
        // Verbatim: a model's reply and a server's model names are shown as they are, never read as Markdown.
        Text(verbatim: text)
            .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
            .foregroundStyle(dim ? Spine.Palette.textDim : Spine.Palette.text)
    }

    private static func symbol(_ state: String) -> String {
        switch state {
        case "ok": return "checkmark.circle.fill"
        case "failed": return "xmark.circle.fill"
        case "running", "waiting": return "clock"
        case "unknown": return "questionmark.circle"
        default: return "circle"
        }
    }

    private func follow() async {
        while going, !Task.isCancelled {
            try? await Task.sleep(for: .seconds(1))
            if Task.isCancelled { return }
            do {
                if let next = try await APIClient.shared.providerTest(provider.id) {
                    mine = next
                    error = nil
                } else {
                    // The test went with a restart of the server, so say so rather than wait for ever.
                    mine = ProviderTestResult(at: "", provider: provider.id, state: "cancelled", steps: [], reply: nil, note: nil)
                    error = "The server restarted, so the test was lost. Run it again."
                }
            } catch {
                if !Task.isCancelled { self.error = error.localizedDescription }
            }
        }
    }

    private func act(_ call: () async throws -> ProviderTestResult?) async {
        busy = true
        error = nil
        defer { busy = false }
        do {
            mine = try await call()
        } catch {
            self.error = error.localizedDescription
        }
    }
}

/// The first thing on Today until a model has answered once. Everything else there needs one, so an install
/// whose model does not work says so before a chat fails. Same words as the web's `FirstRun`.
struct FirstRunSection: View {
    @State private var main: ProviderRow?

    var body: some View {
        Section {
            VStack(alignment: .leading, spacing: Spine.Space.xs) {
                Text("First, check that your model answers")
                    .font(SpineFont.sans(Spine.TypeSize.body, relativeTo: .headline).weight(.semibold))
                    .foregroundStyle(Spine.Palette.text)
                if let main {
                    Text(verbatim: "AgentSpine is set to use \(main.model) at \(main.host). This goes away once a model has answered. All of your models are under Settings, Models.")
                        .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
                        .foregroundStyle(Spine.Palette.textDim)
                    ProviderTestView(provider: main)
                }
            }
            .padding(.vertical, Spine.Space.xs)
            // The provider most work goes to; the others are in Settings.
            .task { main = try? await APIClient.shared.providers().providers.first { $0.id == "local" } }
        }
    }
}

/// Accepting a cloud provider for kinds of private material. Off by default, one kind at a time, each
/// recorded with its date by the server; only this switch turns one on. Same words as the web's `Acceptance`.
private struct AcceptanceSection: View {
    let id: String
    @State private var view: ProviderAcceptance?
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        VStack(alignment: .leading, spacing: Spine.Space.xs) {
            Text("Private material it may see").fontWeight(.semibold).padding(.top, Spine.Space.xs)
            Text("Off, it never sees mail, meetings, files or anything else private: that work stays on your machine. Turning a kind on sends that kind to this company when the work calls for it. Projects marked \"never leaves this machine\", meetings not yet filed under a project, and the assistant's own reflection and learning never go, whatever is on here.")
                .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
                .foregroundStyle(Spine.Palette.textDim)
            if let error {
                Text(error)
                    .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
                    .foregroundStyle(Spine.Palette.danger)
            }
            if let view {
                ForEach(view.kinds) { k in
                    Toggle(isOn: Binding(get: { k.on }, set: { on in Task { await set(k.kind, on) } })) {
                        VStack(alignment: .leading, spacing: 0) {
                            Text(k.label)
                            if k.on, let at = k.at, let date = SpineDate.parse(at) {
                                Text("since \(date.formatted(date: .abbreviated, time: .omitted))")
                                    .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                                    .foregroundStyle(Spine.Palette.textDim)
                            }
                        }
                    }
                    .disabled(busy)
                }
                if !view.kinds.isEmpty, !view.kinds.contains(where: { $0.on }) {
                    Text("Nothing private is sent here.")
                        .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
                        .foregroundStyle(Spine.Palette.textDim)
                }
            }
        }
        .task { await load() }
    }

    private func load() async {
        do {
            view = try await APIClient.shared.providerAcceptance(id)
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func set(_ kind: String, _ on: Bool) async {
        busy = true
        error = nil
        defer { busy = false }
        do {
            view = try await APIClient.shared.setProviderAcceptance(id, kind: kind, on: on)
        } catch {
            self.error = error.localizedDescription
        }
    }
}
