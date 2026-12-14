import SwiftUI

/// Settings → Features: the per-person settings of each feature (a show's site, a home address, a
/// list of calendars), kept in `settings/<id>.json` on the server. Shared by the iPhone and the Mac,
/// and the same form as the web's.
///
/// The server validates and answers with the whole form it kept, so what this screen shows after a
/// save is the server's word, not a guess. A save applies when the dashboard restarts; until then
/// each field says what is in force. A secret is never read back: this screen sends it and forgets it.
struct FeatureSettingsView: View {
    @State private var forms: [FeatureForm] = []
    @State private var error: String?
    @State private var loaded = false

    var body: some View {
        List {
            if let error {
                ErrorNotice(message: error) { Task { await load() } }
            }
            Section {
                ForEach(forms) { form in
                    NavigationLink {
                        FeatureFormView(form: form) { updated in
                            if let i = forms.firstIndex(where: { $0.id == updated.id }) { forms[i] = updated }
                        }
                    } label: {
                        VStack(alignment: .leading, spacing: 2) {
                            Text(form.label).fontWeight(.semibold)
                            Text(form.about)
                                .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
                                .foregroundStyle(Spine.Palette.textDim)
                                .lineLimit(2)
                        }
                        .padding(.vertical, Spine.Space.xs)
                    }
                }
            } header: {
                Text("Features")
            } footer: {
                Text("What is particular to you: a place, a list, a key. A save applies when the dashboard restarts.")
            }
        }
        .navigationTitle("Features")
        .spineInlineTitle()
        .refreshable { await load() }
        .task { if !loaded { await load() } }
    }

    private func load() async {
        do {
            forms = try await APIClient.shared.featureSettings()
            error = nil
            loaded = true
        } catch {
            self.error = error.localizedDescription
        }
    }
}

/// One feature's form. Edits live as text until Save; only the keys that changed are sent.
private struct FeatureFormView: View {
    @State private var form: FeatureForm
    @State private var texts: [String: String]
    @State private var saving = false
    @State private var saveError: String?
    let onUpdate: (FeatureForm) -> Void

    init(form: FeatureForm, onUpdate: @escaping (FeatureForm) -> Void) {
        _form = State(initialValue: form)
        _texts = State(initialValue: Self.drafts(form))
        self.onUpdate = onUpdate
    }

    private static func drafts(_ form: FeatureForm) -> [String: String] {
        Dictionary(uniqueKeysWithValues: form.fields.map { ($0.key, $0.baselineText) })
    }

    private func text(_ field: FeatureField) -> String { texts[field.key] ?? field.baselineText }

    /// Why a field's text can't be sent, or nil. Only asked of a field that has changed.
    private func problem(_ field: FeatureField) -> String? {
        do { _ = try field.parse(text(field)); return nil } catch let e as FeatureInputError { return e.message } catch { return nil }
    }

    private var changed: [FeatureField] { form.fields.filter { $0.isChanged(text($0)) } }
    private var canSave: Bool {
        form.error == nil && !saving && !changed.isEmpty && changed.allSatisfy { problem($0) == nil }
    }

    var body: some View {
        List {
            if form.restartPending { restartBanner }
            if let formError = form.error {
                Section {
                    Text(formError)
                        .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
                        .foregroundStyle(Spine.Palette.danger)
                        .fixedSize(horizontal: false, vertical: true)
                        .textSelection(.enabled)
                } header: {
                    Text("The file can't be read")
                } footer: {
                    Text("Fix settings/\(form.id).json by hand. Saving is off until it reads cleanly.")
                }
            }
            Section {
                ForEach(form.fields) { field in
                    fieldRow(field)
                        .padding(.vertical, Spine.Space.xs)
                }
            } header: {
                Text(form.label)
            } footer: {
                VStack(alignment: .leading, spacing: Spine.Space.xs) {
                    Text(form.about)
                    if !form.unknownKeys.isEmpty {
                        Text("Kept from a newer version: \(form.unknownKeys.joined(separator: ", "))")
                    }
                }
            }
            Section {
                Button {
                    Task { await save() }
                } label: {
                    HStack {
                        Text("Save")
                        if saving { ProgressView().controlSize(.small) }
                    }
                }
                .disabled(!canSave)
                if let saveError {
                    Text(saveError)
                        .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
                        .foregroundStyle(Spine.Palette.danger)
                        .fixedSize(horizontal: false, vertical: true)
                        .textSelection(.enabled)
                }
            }
            if let secrets = form.secrets, !secrets.fields.isEmpty {
                secretsSection(secrets)
            }
        }
        .navigationTitle(form.label)
        .spineInlineTitle()
    }

    private var restartBanner: some View {
        Label("Saved. Applies when the dashboard restarts.", systemImage: "arrow.clockwise")
            .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote).weight(.semibold))
            .foregroundStyle(Spine.Palette.warn)
            .frame(maxWidth: .infinity, alignment: .leading)
            .padding(Spine.Space.md)
            .background(Spine.Palette.warnSoft, in: RoundedRectangle(cornerRadius: Spine.Radius.md))
            .listRowSeparator(.hidden)
    }

    // MARK: Fields

    private func fieldRow(_ field: FeatureField) -> some View {
        VStack(alignment: .leading, spacing: Spine.Space.sm) {
            Text(field.key).fontWeight(.semibold)
            editor(field)
            if field.isChanged(text(field)), let why = problem(field) {
                Text(why)
                    .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
                    .foregroundStyle(Spine.Palette.danger)
            }
            Text(field.describe)
                .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
                .foregroundStyle(Spine.Palette.textDim)
                .fixedSize(horizontal: false, vertical: true)
            HStack(spacing: Spine.Space.sm) {
                Text(field.sourceLine)
                    .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                    .foregroundStyle(Spine.Palette.textFaint)
                if field.source == "file" {
                    Button("Reset") { Task { await reset(field) } }
                        .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption).weight(.semibold))
                        .buttonStyle(.borderless)
                        .disabled(saving || form.error != nil)
                        .accessibilityHint("Removes the saved value, so .env or the default applies again")
                }
            }
            if field.running != field.next {
                Text("In force until restart: \(FeatureField.display(field.running))")
                    .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                    .foregroundStyle(Spine.Palette.warn)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    @ViewBuilder private func editor(_ field: FeatureField) -> some View {
        let binding = Binding<String>(get: { text(field) }, set: { texts[field.key] = $0 })
        switch field.type {
        case "boolean":
            Toggle(isOn: Binding(get: { text(field) == "true" }, set: { texts[field.key] = $0 ? "true" : "false" })) {
                Text(text(field) == "true" ? "On" : "Off")
                    .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
                    .foregroundStyle(Spine.Palette.textDim)
            }
        case "number":
            let range = rangeHint(field)
            TextField(range ?? "Number", text: binding)
                #if os(iOS)
                .keyboardType(.numbersAndPunctuation)
                #endif
                .textFieldStyle(.roundedBorder)
        case "list":
            multiline(binding, hint: "One item per line")
        case "map":
            multiline(binding, hint: "One pair per line: heard = meant")
        default:
            if let choices = field.choices, !choices.isEmpty {
                Picker(field.key, selection: binding) {
                    ForEach(choices, id: \.self) { Text($0).tag($0) }
                }
                .pickerStyle(.segmented)
                .labelsHidden()
            } else {
                TextField(field.key, text: binding)
                    #if os(iOS)
                    .textInputAutocapitalization(.never)
                    #endif
                    .autocorrectionDisabled()
                    .textFieldStyle(.roundedBorder)
            }
        }
    }

    private func rangeHint(_ field: FeatureField) -> String? {
        switch (field.min, field.max) {
        case (let lo?, let hi?): return "\(FeatureField.editText(.number(lo))) to \(FeatureField.editText(.number(hi)))"
        case (let lo?, nil): return "At least \(FeatureField.editText(.number(lo)))"
        case (nil, let hi?): return "At most \(FeatureField.editText(.number(hi)))"
        default: return nil
        }
    }

    private func multiline(_ binding: Binding<String>, hint: String) -> some View {
        VStack(alignment: .leading, spacing: 2) {
            TextEditor(text: binding)
                .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
                .autocorrectionDisabled()
                #if os(iOS)
                .textInputAutocapitalization(.never)
                #endif
                .scrollContentBackground(.hidden)
                .frame(minHeight: 84)
                .padding(Spine.Space.xs)
                .overlay(RoundedRectangle(cornerRadius: Spine.Radius.sm).stroke(Spine.Palette.border, lineWidth: 1))
            Text(hint)
                .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                .foregroundStyle(Spine.Palette.textFaint)
        }
    }

    // MARK: Saving

    /// `keeping`: keys whose unsaved edits survive (a Reset must not throw away the other fields' typing).
    private func apply(_ updated: FeatureForm, keeping: Set<String> = []) {
        let typed = texts
        form = updated
        texts = Self.drafts(updated)
        for key in keeping where updated.fields.contains(where: { $0.key == key }) { texts[key] = typed[key] }
        saveError = nil
        onUpdate(updated)
    }

    private func fail(_ error: Error) {
        if case APIError.server(_, let detail) = error, !detail.isEmpty {
            saveError = detail
        } else {
            saveError = error.localizedDescription
        }
    }

    private func save() async {
        var values: [String: Any] = [:]
        for field in changed {
            guard let value = try? field.parse(text(field)) else { return }
            values[field.key] = value.json
        }
        await send(values)
    }

    /// Sends null for the key: the file drops it and `.env` or the default applies again.
    private func reset(_ field: FeatureField) async {
        await send([field.key: NSNull()], keeping: Set(changed.map(\.key)).subtracting([field.key]))
    }

    private func send(_ values: [String: Any], keeping: Set<String> = []) async {
        saving = true
        defer { saving = false }
        do {
            apply(try await APIClient.shared.saveFeatureSettings(form.id, values: values), keeping: keeping)
        } catch {
            fail(error)
        }
    }

    // MARK: Secrets

    private func secretsSection(_ secrets: FeatureSecrets) -> some View {
        Section {
            if let secretsError = secrets.error {
                Text(secretsError)
                    .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
                    .foregroundStyle(Spine.Palette.danger)
                    .fixedSize(horizontal: false, vertical: true)
            }
            if secrets.restartPending { restartBanner }
            ForEach(secrets.fields) { secret in
                SecretRow(secret: secret, disabled: secrets.error != nil) { value in
                    try await changeSecret(secret.key, value)
                }
                .padding(.vertical, Spine.Space.xs)
            }
        } header: {
            Text("Keys and tokens")
        } footer: {
            Text("Never shown again once saved. They go to the server and nowhere else.")
        }
    }

    private func changeSecret(_ key: String, _ value: String?) async throws {
        let sent: Any = value ?? NSNull()
        let updated = try await APIClient.shared.saveFeatureSecrets(form.id, values: [key: sent])
        var next = form
        next.secrets = updated
        form = next
        onUpdate(next)
    }
}

/// One secret: whether it is set and from where, and a field to send a new one. The typed value is
/// cleared the moment it is sent, whether or not the server took it.
private struct SecretRow: View {
    let secret: FeatureSecret
    let disabled: Bool
    let change: (String?) async throws -> Void

    @State private var input = ""
    @State private var busy = false
    @State private var error: String?

    var body: some View {
        VStack(alignment: .leading, spacing: Spine.Space.sm) {
            Text(secret.key).fontWeight(.semibold)
            Text(secret.describe)
                .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
                .foregroundStyle(Spine.Palette.textDim)
                .fixedSize(horizontal: false, vertical: true)
            Text(secret.statusLine)
                .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                .foregroundStyle(secret.next ? Spine.Palette.ok : Spine.Palette.textFaint)
            if secret.running != secret.next {
                Text("In force until restart: \(secret.running ? "set" : "not set")")
                    .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                    .foregroundStyle(Spine.Palette.warn)
            }
            HStack(spacing: Spine.Space.sm) {
                SecureField("New value", text: $input)
                    .textFieldStyle(.roundedBorder)
                Button("Save") { Task { await send(input) } }
                    .buttonStyle(.borderless)
                    .disabled(busy || disabled || input.trimmingCharacters(in: .whitespaces).isEmpty)
            }
            if secret.source == "file" {
                Button("Remove", role: .destructive) { Task { await send(nil) } }
                    .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption).weight(.semibold))
                    .buttonStyle(.borderless)
                    .disabled(busy || disabled)
            }
            if let error {
                Text(error)
                    .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
                    .foregroundStyle(Spine.Palette.danger)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
    }

    private func send(_ value: String?) async {
        busy = true
        defer { busy = false }
        // Forgotten before the request goes, so it cannot outlive the call on any path.
        input = ""
        do {
            try await change(value)
            error = nil
        } catch {
            if case APIError.server(_, let detail) = error, !detail.isEmpty {
                self.error = detail
            } else {
                self.error = error.localizedDescription
            }
        }
    }
}
