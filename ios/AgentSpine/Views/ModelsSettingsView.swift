import SwiftUI

/// Settings → Models: which model providers this server has, which stay on your own hardware, whether
/// each is answering, and the order each kind of work tries them in, for ordinary and for private
/// material. Shared by the iPhone and the Mac, with the same words as the web panel
/// (`ProvidersPanel`). The one action is saying a broken provider is fixed; the providers themselves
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
