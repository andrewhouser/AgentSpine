import SwiftUI

/// Meetings on the Mac, laid out as the web's page since 2026-12-01 (Andrew: "more like the web
/// UI"): the title, one card that holds the recording (start or stop, the live transcript with
/// its context beside it), then everything recorded as rows with their tags. Until then it was
/// three panes (the history, the transcript, the coach), which put the same things in different
/// places from the web. A finished meeting opens the phone's detail screen, pushed on this stack.
///
/// Not here yet, and on the web: importing a recording, and asking a question about the meeting
/// in progress. Neither has a route in `APIClient`.
///
/// Recording itself is unchanged by this screen: it starts and stops the server-side capture the
/// phone uses, or this Mac's own microphone through `MacRecorder`.
struct MacMeetingsView: View {
    @Environment(AppState.self) private var state
    @State private var meetings: [Meeting] = []
    @State private var live: MeetingLiveStatus?
    @State private var error: String?
    @State private var showStart = false
    @State private var showRecord = false
    @State private var pendingDelete: Meeting?
    /// The tags the list is narrowed to. The server answers with meetings that have all of them.
    @State private var filterTags: [String] = []
    @State private var tagCounts: [MeetingTagCount] = []
    private let recorder = MacRecorder.shared

    /// The meeting being recorded, from the server's poll, or from this Mac's recorder in the
    /// seconds before the first poll answers.
    private var liveID: Int? {
        if live?.recording == true, let id = live?.meetingID { return id }
        return recorder.isRecording ? recorder.meetingID : nil
    }

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spine.Space.lg) {
                MacPageHeader(title: MacSection.meetings.title, subtitle: MacSection.meetings.subtitle)
                if let error {
                    Text(error)
                        .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
                        .foregroundStyle(Spine.Palette.danger)
                }
                deck
                recorded
            }
            .padding(MacPage.padding)
            .frame(maxWidth: MacPage.column, alignment: .leading)
            .frame(maxWidth: .infinity)
        }
        .background(Spine.Palette.bg)
        .navigationTitle("Meetings")
        .confirmationDialog(
            "Delete “\(pendingDelete?.displayTitle ?? "this meeting")”?",
            isPresented: Binding(get: { pendingDelete != nil }, set: { if !$0 { pendingDelete = nil } }),
            titleVisibility: .visible
        ) {
            Button("Delete meeting", role: .destructive) {
                if let meeting = pendingDelete { Task { await delete(meeting) } }
            }
        } message: {
            Text("Its transcript, summary, chat and kept audio are removed for good, along with the copy in its project. Tasks already added to a project stay.")
        }
        .sheet(isPresented: $showStart) {
            StartMeetingSheet { await load() }
        }
        .sheet(isPresented: $showRecord) {
            MacRecordSheet { await load() }
        }
        .onChange(of: filterTags) { Task { await load() } }
        .task {
            // Fast while something records, slow otherwise. `.task` ends with the screen, and
            // starts again on the way back from a meeting, which is when the list has changed.
            while !Task.isCancelled {
                await load()
                try? await Task.sleep(for: .seconds(live?.recording == true ? 3 : 15))
            }
        }
        .task {
            // Not in the poll loop: the vocabulary only changes when someone edits tags.
            tagCounts = (try? await APIClient.shared.meetingTags()) ?? []
        }
    }

    // MARK: The recording card

    /// The web's `.deck`: one card, outlined in red while something records.
    private var deck: some View {
        let shape = RoundedRectangle(cornerRadius: Spine.Radius.lg, style: .continuous)
        return VStack(alignment: .leading, spacing: Spine.Space.md) {
            if let liveID {
                MacLiveMeeting(meetingID: liveID) { await load() }
                    .id(liveID)
            } else {
                HStack(spacing: Spine.Space.md) {
                    Menu("Start recording") {
                        Button("Record from this Mac") { showRecord = true }
                        Button("Record from the server's microphone…") { showStart = true }
                    }
                    .menuStyle(.button)
                    .buttonStyle(.borderedProminent)
                    .tint(Spine.Palette.accent)
                    .fixedSize()
                    Text("From this Mac's microphone, or one of the server's.")
                        .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
                        .foregroundStyle(Spine.Palette.textDim)
                    Spacer(minLength: 0)
                }
                // What the last recording from this Mac left to say, once it is over.
                if let notice = recorder.notice {
                    Text(notice)
                        .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
                        .foregroundStyle(Spine.Palette.warn)
                }
            }
        }
        .padding(Spine.Space.lg)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Spine.Palette.bgElevated, in: shape)
        .overlay(shape.strokeBorder(
            liveID == nil ? Spine.Palette.border : Spine.Palette.dangerLine,
            lineWidth: liveID == nil ? 1 : 1.5
        ))
    }

    // MARK: Recorded

    @ViewBuilder private var recorded: some View {
        Text("RECORDED")
            .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote).weight(.semibold))
            .tracking(0.6)
            .foregroundStyle(Spine.Palette.text)
            .padding(.top, Spine.Space.md)
            .accessibilityAddTraits(.isHeader)

        if !tagCounts.isEmpty {
            FlowLayout(spacing: 6) {
                ForEach(tagCounts) { entry in
                    let on = filterTags.contains(entry.tag)
                    Button { toggle(entry.tag) } label: { TagPill(text: entry.tag, on: on) }
                        .buttonStyle(.plain)
                        .accessibilityAddTraits(on ? .isSelected : [])
                        .help("\(entry.count) meeting\(entry.count == 1 ? "" : "s")")
                }
                if !filterTags.isEmpty {
                    Button("Clear") { filterTags = [] }
                        .buttonStyle(.link)
                        .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                }
            }
        }

        let shown = meetings.filter { $0.id != liveID }
        if shown.isEmpty, error == nil {
            Text(filterTags.isEmpty ? "Nothing recorded yet." : "No meetings have all of: \(filterTags.joined(separator: ", ")).")
                .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
                .foregroundStyle(Spine.Palette.textFaint)
        }
        VStack(alignment: .leading, spacing: 0) {
            ForEach(shown) { meeting in
                row(meeting)
            }
        }
    }

    /// The web's `.row`: the title to open it, its state, when and how long, the project it is
    /// filed under at the right, then its tags.
    private func row(_ meeting: Meeting) -> some View {
        VStack(alignment: .leading, spacing: Spine.Space.sm) {
            HStack(alignment: .firstTextBaseline, spacing: Spine.Space.md) {
                NavigationLink {
                    MeetingDetailView(meetingID: meeting.id)
                } label: {
                    Text(meeting.displayTitle)
                        .font(SpineFont.display(Spine.TypeSize.title3, relativeTo: .title3))
                        .foregroundStyle(Spine.Palette.text)
                        .lineLimit(1)
                }
                .buttonStyle(.plain)
                .help("Open the transcript, summary and to-dos")
                StatusChip(text: meeting.status, tone: tone(meeting.status))
                Text("\(SpineDate.relative(meeting.started)) · \(meeting.wordCount) words")
                    .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                    .foregroundStyle(Spine.Palette.textDim)
                    .lineLimit(1)
                Spacer(minLength: Spine.Space.sm)
                if let id = meeting.projectID, let project = state.projects.first(where: { $0.id == id }) {
                    StatusChip(text: project.name, symbol: "folder")
                }
            }
            if let keeps = meeting.projectKeeps {
                Text(keeps)
                    .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                    .foregroundStyle(Spine.Palette.textFaint)
            }
            if !meeting.tagList.isEmpty {
                FlowLayout(spacing: 6) {
                    ForEach(meeting.tagList, id: \.self) { TagPill(text: $0, on: false) }
                }
            }
            if let note = meeting.note, !note.isEmpty {
                Text(note)
                    .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                    .foregroundStyle(Spine.Palette.textDim)
            }
        }
        .padding(.vertical, Spine.Space.md)
        .frame(maxWidth: .infinity, alignment: .leading)
        .overlay(alignment: .top) { Rectangle().fill(Spine.Palette.border).frame(height: 1) }
        .contentShape(Rectangle())
        .contextMenu {
            Button("Delete meeting…", role: .destructive) { pendingDelete = meeting }
                .disabled(meeting.isRecording || meeting.status == "transcribing")
        }
    }

    private func tone(_ status: String) -> StatusChip.Tone {
        switch status {
        case "recording": return .danger
        case "transcribing": return .warn
        case "done": return .ok
        default: return .neutral
        }
    }

    private func toggle(_ tag: String) {
        if let index = filterTags.firstIndex(of: tag) {
            filterTags.remove(at: index)
        } else {
            filterTags.append(tag)
        }
    }

    private func delete(_ meeting: Meeting) async {
        do {
            try await APIClient.shared.deleteMeeting(meeting.id)
            meetings.removeAll { $0.id == meeting.id }
            error = nil
        } catch {
            self.error = error.localizedDescription
        }
        pendingDelete = nil
    }

    private func load() async {
        do {
            // Filtering happens on the server, as on the phone: the `limit` window then holds
            // 50 matches, not 50 of everything.
            async let list = APIClient.shared.meetings(tags: filterTags)
            async let status = APIClient.shared.meetingLive()
            (meetings, live) = try await (list, status)
            error = nil
        } catch {
            self.error = error.localizedDescription
        }
    }
}

/// A tag, as the web's `.tag`: a small outlined pill, filled when it is one the list is narrowed to.
private struct TagPill: View {
    let text: String
    let on: Bool

    var body: some View {
        Text(text)
            .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
            .foregroundStyle(on ? Spine.Palette.onAccent : Spine.Palette.textDim)
            .padding(.horizontal, 9)
            .padding(.vertical, 3)
            .background(on ? Spine.Palette.accent : Color.clear, in: Capsule())
            .overlay(Capsule().strokeBorder(on ? Spine.Palette.accent : Spine.Palette.borderStrong, lineWidth: 1))
            .contentShape(Capsule())
    }
}

// MARK: - A meeting in progress

/// What the recording card holds while a meeting records, in the web's order: Stop and what is
/// being heard, "Mark this moment", then the transcript with the context beside it. Polled, never
/// streamed, like the phone: a held connection would not survive a sleeping laptop or a tailnet
/// reconnect.
struct MacLiveMeeting: View {
    let meetingID: Int
    var onChanged: () async -> Void = {}

    @State private var detail: MeetingDetail?
    @State private var cards: ContextCards?
    @State private var coach: CoachState?
    /// Lines offered unasked (section 18), polled with the coach.
    @State private var whispers: MeetingWhispers?
    @State private var dismissedWhisper: Int?
    @State private var error: String?
    @State private var asking = false
    @State private var stopping = false
    private let recorder = MacRecorder.shared
    @Environment(\.accessibilityReduceMotion) private var reduceMotion

    private var meeting: Meeting? { detail?.meeting }
    /// True until the first load says otherwise: this view is only drawn for a live meeting, and
    /// Stop must not be missing for the length of a request.
    private var recording: Bool { meeting?.isRecording ?? true }

    /// The transcript and the context scroll inside the card at this height, as the web's do,
    /// so Stop and "Mark this moment" never scroll out of reach while someone is talking.
    private let liveHeight: CGFloat = 380

    var body: some View {
        VStack(alignment: .leading, spacing: Spine.Space.md) {
            header
            captureStatus
            if let error {
                Text(error)
                    .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                    .foregroundStyle(Spine.Palette.danger)
            }
            Rectangle().fill(Spine.Palette.border).frame(height: 1)
            if recording { LiveMomentsView(meetingID: meetingID) }
            HStack(alignment: .top, spacing: Spine.Space.lg) {
                transcript
                    .frame(maxWidth: .infinity)
                Rectangle().fill(Spine.Palette.border).frame(width: 1)
                contextColumn
                    .frame(width: 280)
            }
            .frame(height: liveHeight)
        }
        .task {
            while !Task.isCancelled {
                await load()
                try? await Task.sleep(for: .seconds(recording ? 3 : 15))
            }
        }
    }

    // MARK: Capture status

    /// Only when this Mac is the microphone: whether the audio is getting through, and if not,
    /// that nothing is lost. The server's own capture has no such state to show.
    @ViewBuilder private var captureStatus: some View {
        if recorder.meetingID == meetingID, recorder.isRecording {
            HStack(spacing: Spine.Space.sm) {
                switch recorder.link {
                case .sending where recorder.phase == .finishing:
                    ProgressView().controlSize(.small)
                    Text("Sending the last of the audio… \(recorder.unsentSeconds) s left")
                case .sending:
                    Image(systemName: "mic.fill").accessibilityHidden(true)
                    Text("Recording from this Mac")
                    MacSourcesRow()
                case .buffering:
                    Image(systemName: "externaldrive.badge.exclamationmark").foregroundStyle(Spine.Palette.warn)
                        .accessibilityHidden(true)
                    Text("Can't reach the server. \(recorder.unsentSeconds) s of audio is kept on this Mac and will be sent when it's back.")
                }
                Spacer()
                if case .buffering = recorder.link, recorder.phase == .finishing {
                    Button("Stop without sending") { Task { await recorder.abandon(); await load(); await onChanged() } }
                        .buttonStyle(.link)
                }
            }
            .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
            .foregroundStyle(Spine.Palette.textDim)
        } else if let device = meeting?.device, !device.isEmpty {
            Text("recording from \(device)")
                .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                .foregroundStyle(Spine.Palette.textDim)
        }
    }

    // MARK: Header

    /// The web's `.controls`: Stop first, where the eye lands, then what is being recorded.
    private var header: some View {
        HStack(spacing: Spine.Space.md) {
            if recording {
                StopRecordingButton(stopping: stopping) { Task { await stop() } }
            }
            Text(meeting?.displayTitle ?? "Meeting")
                .font(SpineFont.display(Spine.TypeSize.title3, relativeTo: .title3))
                .foregroundStyle(Spine.Palette.text)
                .lineLimit(1)
            if let started = SpineDate.parse(meeting?.started) {
                // A clock that ticks on its own, so the header does not wait on the 3-second poll.
                TimelineView(.periodic(from: .now, by: 1)) { context in
                    Text(Self.clock(context.date.timeIntervalSince(started)))
                        .font(SpineFont.mono(Spine.TypeSize.footnote, relativeTo: .footnote))
                        .foregroundStyle(Spine.Palette.textDim)
                }
            }
            Spacer(minLength: 0)
            // Meeting work never leaves the machine: SPEC 15, and the cloud tier cannot see it.
            Text("Stays on your network")
                .font(SpineFont.sans(Spine.TypeSize.caption - 1, relativeTo: .caption2).weight(.medium))
                .foregroundStyle(Spine.Palette.accent)
                .padding(.horizontal, 7)
                .padding(.vertical, 2)
                .background(Spine.Palette.accent.opacity(0.14), in: Capsule())
        }
    }

    private static func clock(_ seconds: TimeInterval) -> String {
        let total = max(0, Int(seconds))
        let h = total / 3600, m = (total % 3600) / 60, s = total % 60
        return h > 0 ? String(format: "%d:%02d:%02d", h, m, s) : String(format: "%02d:%02d", m, s)
    }

    // MARK: Transcript

    /// The web's `.line`: the time in the mono face, then what was said, a line to a few seconds.
    private var transcript: some View {
        ScrollViewReader { proxy in
            ScrollView {
                VStack(alignment: .leading, spacing: Spine.Space.sm) {
                    let segments = detail?.segments ?? []
                    if segments.isEmpty {
                        Text(recording ? "Listening. The first words appear in a few seconds." : "No transcript yet.")
                            .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
                            .foregroundStyle(Spine.Palette.textDim)
                    }
                    ForEach(SpeakerTurn.group(segments)) { turn in
                        HStack(alignment: .firstTextBaseline, spacing: Spine.Space.md) {
                            Text(turn.segments[0].timestamp)
                                .font(SpineFont.mono(Spine.TypeSize.caption, relativeTo: .caption))
                                .foregroundStyle(Spine.Palette.textFaint)
                                .frame(width: 44, alignment: .leading)
                            VStack(alignment: .leading, spacing: 1) {
                                // Only once speakers are told apart; the live pass has none.
                                if let name = turn.speakerName, !name.isEmpty {
                                    Text(name)
                                        .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption).weight(.semibold))
                                        .foregroundStyle(color(for: turn.speaker))
                                }
                                Text(turn.text)
                                    .font(SpineFont.sans(Spine.TypeSize.body, relativeTo: .body))
                                    .foregroundStyle(Spine.Palette.text)
                                    .textSelection(.enabled)
                                    .frame(maxWidth: .infinity, alignment: .leading)
                            }
                        }
                    }
                    if recording {
                        HStack(spacing: Spine.Space.sm) {
                            ProgressView().controlSize(.small)
                            Text("Listening")
                                .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                                .foregroundStyle(Spine.Palette.textDim)
                        }
                        .padding(.leading, 44 + Spine.Space.md)
                    }
                    Color.clear.frame(height: 1).id("end")
                }
                .frame(maxWidth: .infinity, alignment: .leading)
            }
            .onChange(of: detail?.segments.count) { _, _ in
                withAnimation(reduceMotion ? nil : .default) { proxy.scrollTo("end", anchor: .bottom) }
            }
        }
    }

    /// A fixed handful of colours by speaker index; nil (the live pass, before speakers are
    /// told apart) is the plain dim colour.
    private func color(for speaker: Int?) -> Color {
        guard let speaker else { return Spine.Palette.textDim }
        let palette = [Spine.Palette.attention, Spine.Palette.accent, Spine.Palette.ok, Spine.Palette.danger]
        return palette[speaker % palette.count]
    }

    // MARK: Context

    /// The web's sidecar: "Context" with Help me at its right, what the coach said, then what was
    /// said before. It was a column of its own at the window's edge, called Coach, until 2026-12-01.
    private var contextColumn: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: Spine.Space.md) {
                // Above everything in the sidecar: it is the one thing here nobody asked for, so it has to be
                // where the eye already is. Nothing is drawn when there is none.
                if recording, let w = WhisperWords.current(whispers, dismissed: dismissedWhisper) {
                    LiveWhisperLine(whisper: w) { dismissedWhisper = w.id }
                }
                HStack {
                    label("Context")
                    Spacer()
                    Button {
                        Task { await askCoach() }
                    } label: {
                        if asking || coach?.thinking == true {
                            ProgressView().controlSize(.small)
                        } else {
                            Text("Help me")
                        }
                    }
                    .buttonStyle(.bordered)
                    .tint(Spine.Palette.accent)
                    .controlSize(.small)
                    .disabled(!recording || asking || coach?.thinking == true)
                    .help("Notes on what was just said. Needs MEETING_COACH_ENABLED on the server.")
                }

                if let answer = coach?.answer {
                    label("Suggested for you")
                    VStack(alignment: .leading, spacing: Spine.Space.sm) {
                        if !answer.question.isEmpty {
                            Text(answer.question)
                                .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                                .foregroundStyle(Spine.Palette.textDim)
                                .lineLimit(3)
                        }
                        Text(answer.notes.isEmpty ? "The coach had nothing to add." : answer.notes)
                            .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
                            .foregroundStyle(Spine.Palette.text)
                            .textSelection(.enabled)
                    }
                    .contextCard()
                }

                let related = (cards?.meetings ?? []) + (cards?.documents ?? []) + (cards?.memories ?? [])
                if !related.isEmpty {
                    label("Said before")
                    ForEach(Array(related.enumerated()), id: \.offset) { _, card in
                        // The words first and where they came from under them, small, as on the web.
                        VStack(alignment: .leading, spacing: Spine.Space.xs) {
                            Text(card.text)
                                .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                                .foregroundStyle(Spine.Palette.text)
                                .lineLimit(7)
                            Text(card.source)
                                .font(SpineFont.sans(Spine.TypeSize.caption - 1, relativeTo: .caption2))
                                .foregroundStyle(Spine.Palette.textFaint)
                                .lineLimit(1)
                                .truncationMode(.middle)
                        }
                        .contextCard()
                    }
                }

                let items = (detail?.workItems ?? []).filter { $0.awaitsReview || $0.wasQueued }
                if !items.isEmpty {
                    HStack {
                        label("Possible action items")
                        Spacer()
                        Text("\(items.count) to review")
                            .font(SpineFont.mono(Spine.TypeSize.caption, relativeTo: .caption))
                            .foregroundStyle(Spine.Palette.attention)
                    }
                    ForEach(items) { item in
                        // Hollow amber, as on the spine: a question waiting on you, not a result.
                        HStack(alignment: .top, spacing: Spine.Space.sm) {
                            Circle().strokeBorder(Spine.Palette.attention, lineWidth: 2).frame(width: 10, height: 10).padding(.top, 4)
                            Text(item.task)
                                .font(SpineFont.sans(Spine.TypeSize.footnote, relativeTo: .footnote))
                                .foregroundStyle(Spine.Palette.text)
                        }
                        .contextCard()
                    }
                    Text("These wait on the meeting's To-dos found list. Nothing goes on Tasks until you add it.")
                        .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                        .foregroundStyle(Spine.Palette.textFaint)
                }

                if coach?.answer == nil, related.isEmpty, items.isEmpty {
                    Text("Nothing yet. Notes and related material from earlier meetings appear here as the conversation goes.")
                        .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption))
                        .foregroundStyle(Spine.Palette.textFaint)
                }
            }
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private func label(_ text: String) -> some View {
        Text(text.uppercased())
            .font(SpineFont.sans(Spine.TypeSize.caption, relativeTo: .caption).weight(.semibold))
            .tracking(0.6)
            .foregroundStyle(Spine.Palette.textFaint)
    }

    // MARK: Loading

    private func load() async {
        do {
            detail = try await APIClient.shared.meeting(meetingID)
            if detail?.meeting.isRecording == true {
                cards = try? await APIClient.shared.meetingContext(meetingID)
                coach = try? await APIClient.shared.coachState(meetingID)
                if let fresh = try? await APIClient.shared.meetingWhispers(meetingID) { whispers = fresh }
            }
            error = nil
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func askCoach() async {
        asking = true
        defer { asking = false }
        do {
            try await APIClient.shared.askCoach(meetingID)
            coach = try? await APIClient.shared.coachState(meetingID)
        } catch {
            self.error = error.localizedDescription
        }
    }

    private func stop() async {
        stopping = true
        defer { stopping = false }
        do {
            // A recording from this Mac must hand over its last chunks before the server stops.
            if recorder.meetingID == meetingID, recorder.isRecording {
                await recorder.stop()
            } else {
                try await APIClient.shared.stopMeeting()
            }
            await load()
            await onChanged()
        } catch {
            self.error = error.localizedDescription
        }
    }
}

private extension View {
    /// A card in the context column: the inset ground, so it reads against the recording card it sits in.
    func contextCard() -> some View {
        self
            .padding(Spine.Space.md)
            .frame(maxWidth: .infinity, alignment: .leading)
            .background(Spine.Palette.bgInset, in: RoundedRectangle(cornerRadius: Spine.Radius.md))
            .overlay(RoundedRectangle(cornerRadius: Spine.Radius.md).strokeBorder(Spine.Palette.border))
    }
}
