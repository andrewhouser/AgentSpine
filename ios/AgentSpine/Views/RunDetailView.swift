import SwiftUI

/// One run, in full.
///
/// The Activity tab lists what ran; this is where you find out what it *did*. Most of what
/// AgentSpine does has no thread — a watcher firing every few minutes, a 6am brief — so for
/// those runs this screen is the only account of them that exists anywhere on the phone.
///
/// The trace is behind a disclosure and is deliberately ugly. It is the raw message array
/// the model saw, including the standing context injected before the run: the profile and
/// the recalled memories. That is the first thing worth reading when a run behaves oddly,
/// because it shows what the assistant thought it knew going in — and a prettier rendering
/// would be a paraphrase of the one thing here that must not be paraphrased.
struct RunDetailView: View {
    let runID: Int

    @State private var detail: RunDetail?
    @State private var cachedAt: Date?
    @State private var error: String?
    @State private var showTrace = false

    var body: some View {
        ScrollView {
            LazyVStack(alignment: .leading, spacing: 16) {
                if let error {
                    ErrorNotice(message: error) { Task { await load() } }
                }
                if let cachedAt {
                    CachedNotice(savedAt: cachedAt) { Task { await load() } }
                    Text("The raw trace is not kept on this phone.")
                        .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                        .foregroundStyle(Spine.Palette.textDim)
                }

                if let detail {
                    header(detail.run)
                    alongTheWay(detail.notes ?? [])

                    if detail.actions.isEmpty {
                        Text("No tool calls — this run answered from what it already knew.")
                            .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
                            .foregroundStyle(Spine.Palette.textDim)
                    } else {
                        ForEach(detail.actions) { action in
                            ToolCallRow(
                                tool: action.tool,
                                target: action.target,
                                args: action.args,
                                output: action.output,
                                status: action.status,
                                refused: RefusalWords.isRefused(action.output)
                            )
                        }
                    }

                    if let note = detail.run.note, !note.isEmpty {
                        VStack(alignment: .leading, spacing: 6) {
                            Text("SUMMARY")
                                .font(SpineFont.sans(Spine.TypeSize.caption - 1, relativeTo: .caption2).weight(.semibold))
                                .foregroundStyle(Spine.Palette.textFaint)
                            MarkdownText(note)
                        }
                    }

                    trace(detail.trace)
                } else if error == nil {
                    ProgressView().frame(maxWidth: .infinity).padding(.top, 40)
                }
            }
            .padding(.horizontal)
            .padding(.vertical, 12)
        }
        .navigationTitle("Run #\(runID)")
        .spineInlineTitle()
        .modifier(FollowUpFoot(runID: runID, followUp: cachedAt == nil ? detail?.followUp : nil))
        .refreshable { await load() }
        .task { await load() }
    }

    @ViewBuilder private func header(_ run: Run) -> some View {
        VStack(alignment: .leading, spacing: 8) {
            Text(run.task ?? "(no task recorded)")
                .font(SpineFont.sans(Spine.TypeSize.body, relativeTo: .body).weight(.medium))
                .fixedSize(horizontal: false, vertical: true)

            HStack(spacing: 6) {
                Text(run.kind)
                Text("·")
                Text(run.status)
                Text("·")
                Text(SpineDate.relative(run.started))
                if let elapsed = elapsed(run) {
                    Text("·")
                    Text(elapsed)
                }
            }
            .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
            .foregroundStyle(Spine.Palette.textDim)

            // A failed run's note is the reason it failed, which belongs at the top rather
            // than at the bottom under the summary heading.
            if run.status == "failed", let note = run.note, !note.isEmpty {
                Label(note, systemImage: "exclamationmark.triangle.fill")
                    .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
                    .foregroundStyle(Spine.Palette.danger)
                    .fixedSize(horizontal: false, vertical: true)
            }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }

    /// What happened to the run that is not a tool call (LP3), in the web's words. A kind this
    /// build does not know is left out, heading and all if it was the only one.
    @ViewBuilder private func alongTheWay(_ notes: [RunNote]) -> some View {
        let lines = notes.compactMap { note in
            RunNoteWords.describe(note).map { (time: SpineDate.timeOfDay(note.ts), text: $0) }
        }
        if !lines.isEmpty {
            VStack(alignment: .leading, spacing: 6) {
                Text("ALONG THE WAY")
                    .font(SpineFont.sans(Spine.TypeSize.caption - 1, relativeTo: .caption2).weight(.semibold))
                    .foregroundStyle(Spine.Palette.textFaint)
                ForEach(Array(lines.enumerated()), id: \.offset) { _, line in
                    RunNoteLine(text: line.text, time: line.time)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    @ViewBuilder private func trace(_ messages: [TraceMessage]) -> some View {
        if !messages.isEmpty {
            VStack(alignment: .leading, spacing: 8) {
                Button {
                    withAnimation(.easeInOut(duration: 0.15)) { showTrace.toggle() }
                } label: {
                    HStack(spacing: 7) {
                        Image(systemName: showTrace ? "chevron.down" : "chevron.right")
                            .font(SpineFont.sans(Spine.TypeSize.caption - 1, relativeTo: .caption2))
                        Text("Raw trace — \(messages.count) message\(messages.count == 1 ? "" : "s")")
                            .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption).weight(.medium))
                        Spacer()
                    }
                    .foregroundStyle(Spine.Palette.textDim)
                }
                .buttonStyle(.plain)

                if showTrace {
                    Text("What the model actually saw, in order: the standing context, then the turn.")
                        .font(SpineFont.sans(Spine.TypeSize.caption - 1, relativeTo: .caption2))
                        .foregroundStyle(Spine.Palette.textFaint)

                    ForEach(messages) { message in
                        VStack(alignment: .leading, spacing: 3) {
                            Text(message.role.uppercased())
                                .font(SpineFont.sans(Spine.TypeSize.caption - 1, relativeTo: .caption2).weight(.semibold))
                                .foregroundStyle(Spine.Palette.textFaint)
                            Text(message.text)
                                .font(SpineFont.mono(Spine.TypeSize.caption - 1, relativeTo: .caption2))
                                .textSelection(.enabled)
                                .fixedSize(horizontal: false, vertical: true)
                        }
                        .frame(maxWidth: .infinity, alignment: .leading)
                        .padding(9)
                        .background(Spine.Palette.bgInset, in: RoundedRectangle(cornerRadius: 8))
                    }
                }
            }
            .padding(.top, 4)
        }
    }

    /// How long the run took, when it finished. Omitted rather than guessed for one still
    /// running — "0s" on a run that is three minutes in would be a lie.
    private func elapsed(_ run: Run) -> String? {
        guard let start = SpineDate.parse(run.started),
              let end = SpineDate.parse(run.finished)
        else { return nil }
        let seconds = Int(end.timeIntervalSince(start).rounded())
        if seconds < 60 { return "\(seconds)s" }
        return "\(seconds / 60)m \(seconds % 60)s"
    }

    private func load() async {
        do {
            let loaded = try await APIClient.shared.runKeepingCopy(runID)
            detail = loaded.value
            cachedAt = loaded.cachedAt
            error = nil
        } catch {
            self.error = error.localizedDescription
        }
    }
}
