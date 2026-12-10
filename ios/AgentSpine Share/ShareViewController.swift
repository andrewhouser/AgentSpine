import SwiftUI
import UIKit
import UniformTypeIdentifiers

/// The share sheet's "AgentSpine" entry (K3 in docs/PLAN-open-work.md): whatever you share from
/// another app (a PDF, screenshots, a web link, selected text) goes to the Knowledge Inbox, the same
/// place the Drop zone sends it. Files go to `POST /api/inbox/files`, text and links to
/// `POST /api/inbox/paste`, both marked `via: "share"` so the item records where it came from.
///
/// The extension knows the server only through what the app shares with it (`AppGroup`, and the token
/// in the shared keychain group), so it works only after the app has been set up once.
///
/// It stays small on purpose: no `APIClient`, which drags in every model in the app, and an
/// extension is killed past roughly 120 MB, so files are uploaded from disk rather than held in memory.
final class ShareViewController: UIViewController {
    private var model: ShareModel?

    override func viewDidLoad() {
        super.viewDidLoad()
        let items = (extensionContext?.inputItems as? [NSExtensionItem]) ?? []
        let model = ShareModel(items: items) { [weak self] sent in
            if sent {
                self?.extensionContext?.completeRequest(returningItems: nil)
            } else {
                self?.extensionContext?.cancelRequest(withError: CocoaError(.userCancelled))
            }
        }
        self.model = model
        let host = UIHostingController(rootView: ShareView(model: model))
        addChild(host)
        host.view.translatesAutoresizingMaskIntoConstraints = false
        view.addSubview(host.view)
        NSLayoutConstraint.activate([
            host.view.topAnchor.constraint(equalTo: view.topAnchor),
            host.view.bottomAnchor.constraint(equalTo: view.bottomAnchor),
            host.view.leadingAnchor.constraint(equalTo: view.leadingAnchor),
            host.view.trailingAnchor.constraint(equalTo: view.trailingAnchor),
        ])
        host.didMove(toParent: self)
        Task { await model.load() }
    }
}

// MARK: - Model

/// One thing being shared, as it will be sent.
struct SharePiece: Identifiable {
    enum Body {
        /// A copy in the extension's temp folder: the provider deletes its own file when its callback returns.
        case file(URL, name: String)
        /// `kind` is "note" for a link (not a conversation) and "paste" for text, which the server
        /// parses for speakers and times when it looks like a copied thread.
        case text(String, kind: String)
    }

    enum Status: Equatable {
        case waiting, sending, added, alreadyThere
        case failed(String)
    }

    let id = UUID()
    let body: Body
    var status: Status = .waiting

    var label: String {
        switch body {
        case .file(_, let name): name
        case .text(let text, _):
            String(text.split(whereSeparator: \.isNewline).first?.prefix(80) ?? "Text")
        }
    }

    var symbol: String {
        switch body {
        case .file(let url, _):
            let type = UTType(filenameExtension: url.pathExtension)
            if type?.conforms(to: .image) == true { return "photo" }
            if type?.conforms(to: .pdf) == true { return "doc.richtext" }
            return "doc"
        case .text(_, let kind): return kind == "note" ? "link" : "text.alignleft"
        }
    }
}

struct ShareProject: Decodable, Identifiable, Hashable {
    let id: Int
    let name: String
}

enum ShareError: LocalizedError {
    case notSetUp
    case server(Int, String)

    var errorDescription: String? {
        switch self {
        case .notSetUp: "Open AgentSpine and set the server and token in Settings first."
        case .server(let code, let message): message.isEmpty ? "The server answered \(code)." : message
        }
    }
}

@MainActor
@Observable
final class ShareModel {
    private(set) var pieces: [SharePiece] = []
    private(set) var projects: [ShareProject] = []
    var projectID: Int?
    private(set) var loading = true
    private(set) var sending = false
    /// A problem with the whole share (not set up, nothing readable), as opposed to one piece failing.
    private(set) var problem: String?

    private let items: [NSExtensionItem]
    private let finish: (Bool) -> Void
    private let server: URL?
    private let token: String?

    init(items: [NSExtensionItem], finish: @escaping (Bool) -> Void) {
        self.items = items
        self.finish = finish
        server = ServerAddress.normalized(AppGroup.defaults.string(forKey: AppGroup.Key.baseURL) ?? "")
        if case .found(let value) = Keychain.read(AppGroup.Key.token), !value.isEmpty { token = value } else { token = nil }
    }

    var canSend: Bool {
        !loading && !sending && problem == nil && pieces.contains { $0.status != .added && $0.status != .alreadyThere }
    }

    var allDone: Bool { !pieces.isEmpty && pieces.allSatisfy { $0.status == .added || $0.status == .alreadyThere } }

    func load() async {
        defer { loading = false }
        guard server != nil, token != nil else {
            problem = ShareError.notSetUp.errorDescription
            return
        }
        async let projectList = fetchProjects()
        pieces = await ShareReader.pieces(from: items)
        if pieces.isEmpty { problem = "Nothing here can go to the Inbox." }
        projects = (try? await projectList) ?? []
    }

    func cancel() { finish(false) }

    func send() async {
        sending = true
        defer { sending = false }
        for index in pieces.indices where pieces[index].status != .added && pieces[index].status != .alreadyThere {
            pieces[index].status = .sending
            do {
                let duplicate = try await upload(pieces[index].body)
                pieces[index].status = duplicate ? .alreadyThere : .added
            } catch {
                pieces[index].status = .failed(error.localizedDescription)
            }
        }
        if allDone {
            // Long enough to see the ticks, short enough not to wait on.
            try? await Task.sleep(for: .milliseconds(700))
            finish(true)
        }
    }

    // MARK: Network

    private func request(_ path: String, query: [URLQueryItem] = []) throws -> URLRequest {
        guard let server, let token, var components = URLComponents(url: server, resolvingAgainstBaseURL: false) else {
            throw ShareError.notSetUp
        }
        components.path = path
        if !query.isEmpty { components.queryItems = query }
        guard let url = components.url else { throw ShareError.notSetUp }
        var req = URLRequest(url: url)
        // The header form, never `?token=`, as in APIClient: a token in a URL ends up in logs.
        req.setValue(token, forHTTPHeaderField: "X-Dashboard-Token")
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        return req
    }

    private func fetchProjects() async throws -> [ShareProject] {
        var req = try request("/api/projects")
        req.timeoutInterval = 15
        let (data, response) = try await URLSession.shared.data(for: req)
        try Self.check(response, data)
        return try JSONDecoder().decode([ShareProject].self, from: data)
    }

    /// Returns true when the server already had it (the same bytes or text again).
    private func upload(_ body: SharePiece.Body) async throws -> Bool {
        let data: Data
        let response: URLResponse
        switch body {
        case .file(let url, let name):
            var query = [URLQueryItem(name: "name", value: name), URLQueryItem(name: "via", value: "share")]
            if let projectID { query.append(URLQueryItem(name: "project", value: String(projectID))) }
            var req = try request("/api/inbox/files", query: query)
            req.httpMethod = "POST"
            req.setValue("application/octet-stream", forHTTPHeaderField: "Content-Type")
            req.timeoutInterval = 300
            (data, response) = try await URLSession.shared.upload(for: req, fromFile: url)
        case .text(let text, let kind):
            var payload: [String: Any] = ["text": text, "kind": kind, "via": "share"]
            if let projectID { payload["project"] = projectID }
            var req = try request("/api/inbox/paste")
            req.httpMethod = "POST"
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.httpBody = try JSONSerialization.data(withJSONObject: payload)
            req.timeoutInterval = 60
            (data, response) = try await URLSession.shared.data(for: req)
        }
        try Self.check(response, data)
        let result = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
        return result?["duplicate"] as? Bool ?? false
    }

    private static func check(_ response: URLResponse, _ data: Data) throws {
        guard let http = response as? HTTPURLResponse, !(200..<300).contains(http.statusCode) else { return }
        let body = (try? JSONSerialization.jsonObject(with: data) as? [String: Any])?["error"] as? String
        throw ShareError.server(http.statusCode, body ?? "")
    }
}

// MARK: - Reading what was shared

enum ShareReader {
    /// Each attachment becomes one piece: a file when it is one (anything with a name, or an image or
    /// PDF), otherwise a link, otherwise text. Text that only repeats a shared link is dropped: Safari
    /// sends both.
    static func pieces(from items: [NSExtensionItem]) async -> [SharePiece] {
        var files: [SharePiece] = []
        var links: [String] = []
        var texts: [String] = []
        for item in items {
            let title = item.attributedContentText?.string.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
            for provider in item.attachments ?? [] {
                if let type = fileType(of: provider), let copy = await copyFile(provider, type: type) {
                    files.append(SharePiece(body: .file(copy.url, name: copy.name)))
                } else if provider.hasItemConformingToTypeIdentifier(UTType.url.identifier),
                          let url = try? await provider.loadItem(forTypeIdentifier: UTType.url.identifier) as? URL {
                    let link = url.absoluteString
                    links.append(title.isEmpty || title == link ? link : "\(title)\n\(link)")
                } else if provider.hasItemConformingToTypeIdentifier(UTType.plainText.identifier),
                          let text = try? await provider.loadItem(forTypeIdentifier: UTType.plainText.identifier) as? String {
                    let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
                    if !trimmed.isEmpty { texts.append(trimmed) }
                }
            }
        }
        let linkPieces = links.map { SharePiece(body: .text($0, kind: "note")) }
        let textPieces = texts
            .filter { text in !links.contains { $0.contains(text) || text == $0 } }
            .map { SharePiece(body: .text($0, kind: "paste")) }
        return files + linkPieces + textPieces
    }

    /// The type to ask for a file in, or nil when this is a link or plain text. Text with a suggested
    /// name came from a file (a .txt in Files); text without one is a selection, sent as a paste.
    static func fileType(of provider: NSItemProvider) -> UTType? {
        let types = provider.registeredTypeIdentifiers.compactMap(UTType.init)
        if types.contains(where: { $0.conforms(to: .url) && !$0.conforms(to: .fileURL) }), !types.contains(where: { $0.conforms(to: .image) || $0.conforms(to: .pdf) }) {
            return nil
        }
        if let visual = types.first(where: { $0.conforms(to: .image) || $0.conforms(to: .pdf) }) { return visual }
        let named = provider.suggestedName?.isEmpty == false
        return types.first { type in
            type.conforms(to: .data) && !type.conforms(to: .url) && (named || !type.conforms(to: .text))
        }
    }

    /// Copies the provider's file into our temp folder, because the system deletes its copy as soon as
    /// the callback returns. The name keeps an extension, which is what the server reads a file by.
    static func copyFile(_ provider: NSItemProvider, type: UTType) async -> (url: URL, name: String)? {
        // Read before the call: the callback is @Sendable and NSItemProvider is not, so it must not be captured.
        let suggestedName = provider.suggestedName
        return await withCheckedContinuation { continuation in
            _ = provider.loadFileRepresentation(forTypeIdentifier: type.identifier) { url, _ in
                guard let url else { return continuation.resume(returning: nil) }
                var name = suggestedName ?? url.deletingPathExtension().lastPathComponent
                let ext = url.pathExtension.isEmpty ? (type.preferredFilenameExtension ?? "") : url.pathExtension
                if !ext.isEmpty, (name as NSString).pathExtension.lowercased() != ext.lowercased() { name += ".\(ext)" }
                let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
                let copy = folder.appendingPathComponent(name)
                do {
                    try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
                    try FileManager.default.copyItem(at: url, to: copy)
                    continuation.resume(returning: (copy, name))
                } catch {
                    continuation.resume(returning: nil)
                }
            }
        }
    }
}

// MARK: - View

struct ShareView: View {
    @Bindable var model: ShareModel

    var body: some View {
        NavigationStack {
            Form {
                if let problem = model.problem {
                    Section { Text(problem).foregroundStyle(.secondary) }
                }
                if model.loading {
                    Section { HStack { ProgressView(); Text("Reading what you shared…").foregroundStyle(.secondary) } }
                }
                if !model.pieces.isEmpty {
                    Section("Sending to the Inbox") {
                        ForEach(model.pieces) { piece in
                            PieceRow(piece: piece)
                        }
                    }
                    Section {
                        Picker("Project", selection: $model.projectID) {
                            Text("None (file it later)").tag(Int?.none)
                            ForEach(model.projects) { project in
                                Text(project.name).tag(Int?.some(project.id))
                            }
                        }
                        .disabled(model.sending || model.allDone)
                    } footer: {
                        Text("Items with no project stay private and wait in the Inbox to be filed.")
                    }
                }
            }
            .navigationTitle("Add to Inbox")
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) {
                    Button("Cancel") { model.cancel() }.disabled(model.sending)
                }
                ToolbarItem(placement: .confirmationAction) {
                    if model.sending {
                        ProgressView()
                    } else {
                        Button(model.pieces.contains { if case .failed = $0.status { true } else { false } } ? "Retry" : "Add") {
                            Task { await model.send() }
                        }
                        .bold()
                        .disabled(!model.canSend)
                    }
                }
            }
        }
    }
}

private struct PieceRow: View {
    let piece: SharePiece

    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 10) {
            Image(systemName: piece.symbol).foregroundStyle(.secondary).frame(width: 22)
            VStack(alignment: .leading, spacing: 2) {
                Text(piece.label).lineLimit(2)
                if let note { Text(note).font(.footnote).foregroundStyle(noteColor) }
            }
            Spacer(minLength: 8)
            statusMark
        }
    }

    private var note: String? {
        switch piece.status {
        case .alreadyThere: "Already in the Inbox"
        case .failed(let message): message
        default: nil
        }
    }

    private var noteColor: Color {
        if case .failed = piece.status { return .red }
        return .secondary
    }

    @ViewBuilder private var statusMark: some View {
        switch piece.status {
        case .sending: ProgressView()
        case .added, .alreadyThere: Image(systemName: "checkmark.circle.fill").foregroundStyle(.green)
        case .failed: Image(systemName: "exclamationmark.circle.fill").foregroundStyle(.red)
        case .waiting: EmptyView()
        }
    }
}
