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
                            Text("\(p.host) · set by \(p.declaredBy)")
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
                Text("Where the assistant's thinking happens. A model on your machine can see anything; a cloud model never gets private material (mail, meetings, files, your projects). When one is at its limit the next in line answers, and the reply says so. These come from .env on the server.")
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
