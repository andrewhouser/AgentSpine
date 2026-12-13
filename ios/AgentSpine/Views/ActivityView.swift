import SwiftUI

/// Every recent run, whatever started it — a chat turn, a schedule, a watcher, the heartbeat.
///
/// This is the "is it actually doing anything" screen, and the reason it is a tab rather than
/// a section of the thread list is that most of what AgentSpine does has no thread: a watcher
/// firing every few minutes and a 6am brief are invisible everywhere else.
struct ActivityView: View {
    @Environment(AppState.self) private var state
    /// Calls refused whoever approves (D2), listed apart from the runs.
    @State private var refusals: [RefusedCall] = []

    var body: some View {
        List {
            if let error = state.loadError {
                ErrorNotice(message: error) { Task { await state.refresh() } }
                    .listRowInsets(EdgeInsets())
                    .listRowBackground(Color.clear)
            }

            if !refusals.isEmpty {
                Section {
                    ForEach(refusals) { call in
                        if let run = call.runID {
                            NavigationLink(value: run) { RefusedCallRow(call: call) }
                        } else {
                            RefusedCallRow(call: call)
                        }
                    }
                } header: {
                    RefusedCallsHeader()
                }
            }

            if state.recentRuns.isEmpty && state.loadError == nil {
                EmptyNotice(
                    symbol: "list.bullet.rectangle",
                    title: state.lastLoaded == nil ? "Loading…" : "Nothing has run yet",
                    detail: "Chat turns, scheduled jobs and watchers all show up here."
                )
                .listRowBackground(Color.clear)
            }

            ForEach(state.recentRuns) { run in
                // Every row opens: a list of what ran is only half the point, and for a
                // watcher or a scheduled brief there is no thread to read it in instead.
                NavigationLink(value: run.id) {
                    HStack(alignment: .top, spacing: 10) {
                        Image(systemName: symbol(for: run))
                            .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                            .foregroundStyle(tint(for: run))
                            .frame(width: 18)

                        VStack(alignment: .leading, spacing: 3) {
                            Text(run.task ?? "(no task recorded)")
                                .font(SpineFont.sans(Spine.TypeSize.body, relativeTo: .subheadline))
                                .lineLimit(2)
                            HStack(spacing: 6) {
                                Text(run.kind)
                                Text("·")
                                Text(run.status)
                                Text("·")
                                Text(SpineDate.relative(run.started))
                            }
                            .font(SpineFont.sans(Spine.TypeSize.caption - 1, relativeTo: .caption2))
                            .foregroundStyle(Spine.Palette.textDim)
                            if let note = run.note, !note.isEmpty, run.status == "failed" {
                                Text(note)
                                    .font(SpineFont.sans(Spine.TypeSize.caption - 1, relativeTo: .caption2))
                                    .foregroundStyle(Spine.Palette.danger)
                                    .lineLimit(3)
                            }
                        }
                    }
                    .padding(.vertical, 2)
                }
            }
        }
        .listStyle(.plain)
        .navigationTitle("Activity")
        .navigationDestination(for: Int.self) { RunDetailView(runID: $0) }
        .refreshable {
            await state.refresh()
            await loadRefusals()
        }
        .task { await loadRefusals() }
        .onPlaceFront {
            await state.refresh()
            await loadRefusals()
        }
    }

    /// A server that predates this route, or one out of reach, leaves the list as it was.
    private func loadRefusals() async {
        if let found = try? await APIClient.shared.refusals() { refusals = found }
    }

    private func symbol(for run: Run) -> String {
        switch run.status {
        case "running", "queued": return "circle.dotted"
        case "failed": return "exclamationmark.triangle.fill"
        default:
            switch run.kind {
            case "chat": return "bubble.left.fill"
            case "schedule": return "clock.fill"
            case "heartbeat": return "waveform.path.ecg"
            default: return "checkmark.circle.fill"
            }
        }
    }

    private func tint(for run: Run) -> Color {
        switch run.status {
        case "failed": return Spine.Palette.danger
        case "running", "queued": return Spine.Palette.warn
        default: return Spine.Palette.ok
        }
    }
}

/// The heading over the refused calls, in the web's words. Shared by the iPhone and the Mac.
struct RefusedCallsHeader: View {
    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            Text("Refused, whoever approves")
                .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption).weight(.semibold))
                .foregroundStyle(Spine.Palette.text)
            Text("Calls the code stopped outright, such as moving money or trading through the browser, or a page on "
                 + "a never-visit domain. No approval could have let these through.")
                .font(SpineFont.sans(Spine.TypeSize.caption - 1, relativeTo: .caption2))
                .foregroundStyle(Spine.Palette.textDim)
                .fixedSize(horizontal: false, vertical: true)
        }
        .textCase(nil)
    }
}

/// One refused call: the tool, the broker's reason, and which run it was in. Never its arguments.
struct RefusedCallRow: View {
    let call: RefusedCall

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            Text(call.tool)
                .font(SpineFont.mono(Spine.TypeSize.caption, relativeTo: .caption).weight(.semibold))
                .foregroundStyle(Spine.Palette.text)
            Text(call.reason)
                .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
                .foregroundStyle(Spine.Palette.text)
                .fixedSize(horizontal: false, vertical: true)
            Text(whenAndWhere)
                .font(SpineFont.sans(Spine.TypeSize.caption - 1, relativeTo: .caption2))
                .foregroundStyle(Spine.Palette.textDim)
        }
        .padding(.vertical, 2)
    }

    private var whenAndWhere: String {
        let when = SpineDate.relative(call.ts)
        guard let run = call.runID else { return when }
        return "\(when) · run #\(run)"
    }
}
