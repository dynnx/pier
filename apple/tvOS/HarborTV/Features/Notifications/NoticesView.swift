import SwiftUI

extension Route {
    static var notices: Route { Route(id: "notices") { NoticesView() } }
}

/// What is new, what passed over the screen, and what comes next, in one list.
struct NoticesView: View {
    @Environment(\.theme) private var theme

    var body: some View {
        ScrollView {
            VStack(alignment: .leading, spacing: 32) {
                if Studio.on {
                    StudioPageHeader(title: "Notifications")
                } else {
                    Text("Notifications").font(.harborTitle).foregroundStyle(theme.ink)
                        .padding(.horizontal, Metrics.gutter).accessibilityAddTraits(.isHeader)
                }
                NoticesList().padding(.horizontal, Metrics.gutter)
            }
            .padding(.top, 40)
            .padding(.bottom, 80)
        }
    }
}

/// The same list inside Settings.
struct NoticesSettingsSection: View {
    var body: some View {
        SettingsStack(spacing: 14) { NoticesList() }
    }
}

struct Notice: Identifiable {
    enum Goal { case none, update, route(Route) }
    var id: String
    var symbol: String
    var cover: URL? = nil
    var title: String
    var detail: String? = nil
    var date: Date? = nil
    /// Only the day is known.
    var isWholeDay = false
    var goal = Goal.none
    var dismiss: (@MainActor () -> Void)? = nil
    var dismissLabel = "Dismiss"

    /// "2 hours ago", "in 3 hours", and the day and hour for what is further off.
    func when(now: Date = Date(), calendar: Calendar = .current) -> String? {
        guard let date else { return nil }
        if isWholeDay {
            let days = calendar.dateComponents([.day], from: calendar.startOfDay(for: now), to: calendar.startOfDay(for: date)).day ?? 0
            switch days {
            case 0: return "today"
            case 1: return "tomorrow"
            case -1: return "yesterday"
            default: return date.formatted(.dateTime.weekday(.wide).day().month(.abbreviated))
            }
        }
        if abs(date.timeIntervalSince(now)) > 20 * 3600 { return date.formatted(.dateTime.weekday(.abbreviated).day().month(.abbreviated).hour().minute()) }
        return date.formatted(.relative(presentation: .named))
    }
}

private struct NoticesList: View {
    @State private var episodes: [HomeNewEpisode] = []
    @State private var next: [CalendarEntry] = []
    @State private var loading = true
    @State private var asking: Notice?
    @Environment(\.goBack) private var goBack
    @Environment(\.navigate) private var navigate
    @Environment(\.theme) private var theme

    var body: some View {
        let news = news, coming = coming
        VStack(alignment: .leading, spacing: 40) {
            if news.isEmpty, coming.isEmpty {
                if loading {
                    ProgressView().frame(maxWidth: .infinity).padding(60)
                } else {
                    // Something to stand on, so Back and the menu keep working.
                    StatusView(symbol: "bell", title: "No notices", message: "New episodes, manga chapters, reminders and Pier updates show up here.", goesBack: true)
                        .focusable(goBack == nil)
                }
            }
            if !news.isEmpty { group("New", news) }
            if !coming.isEmpty { group("Coming up", coming) }
        }
        .focusSection()
        .task { await load() }
        .onReceive(NotificationCenter.default.publisher(for: .harborProfileChanged)) { _ in
            episodes = []; next = []; loading = true
            Task { await load() }
        }
        .confirmsStep(asking?.title ?? "", message: asking?.detail, yes: asking?.dismissLabel ?? "Dismiss",
                      isPresented: Binding(get: { asking != nil }, set: { if !$0 { asking = nil } })) { [asking] in asking?.dismiss?() }
    }

    private func load() async {
        let person = AppSettings.shared.activeProfileID
        async let new = HomeNewEpisodes.load().cards
        async let soon = HomeNewEpisodes.coming()
        let (a, b) = await (new, soon)
        guard person == AppSettings.shared.activeProfileID, !Task.isCancelled else { return }
        episodes = a; next = b; loading = false
    }

    // MARK: Rows

    @ViewBuilder private func group(_ title: String, _ notices: [Notice]) -> some View {
        if Studio.on {
            StudioGroup(title) { ForEach(notices) { row($0) } }
        } else {
            LazyVStack(alignment: .leading, spacing: 12) {
                Text(title).font(.harborRowTitle).foregroundStyle(theme.ink).accessibilityAddTraits(.isHeader)
                ForEach(notices) { row($0) }
            }
        }
    }

    private func row(_ notice: Notice) -> some View {
        Button { open(notice) } label: { label(notice) }
            .buttonStyle(ListRowButtonStyle())
            .contextMenu {
                if let dismiss = notice.dismiss { Button(notice.dismissLabel, role: .destructive) { dismiss() } }
            }
    }

    private func open(_ notice: Notice) {
        switch notice.goal {
        case .route(let route): navigate(route)
        case .update: UpdateChecker.shared.showFound()
        case .none: if notice.dismiss != nil { asking = notice }
        }
    }

    @ViewBuilder private func label(_ notice: Notice) -> some View {
        if Studio.on {
            StudioRowLabel(title: notice.title, detail: notice.detail) {
                Group {
                    if let cover = notice.cover {
                        RemoteImage(url: cover, maxPixel: 160) { theme.raised }
                            .frame(width: 52, height: 76).clipShape(RoundedRectangle(cornerRadius: 8, style: .continuous))
                    } else {
                        Image(systemName: notice.symbol).font(.system(size: 26)).frame(width: 52, height: 52)
                    }
                }
                .accessibilityHidden(true)
            } trailing: {
                if let when = notice.when() { Text(when).font(.studio(20)).lineLimit(1).opacity(0.7) }
            }
        } else {
            ListRowLabel(symbol: notice.symbol, title: notice.title, detail: notice.detail, value: notice.when())
        }
    }

    // MARK: What the app knows

    private var news: [Notice] {
        let settings = AppSettings.shared, isKid = ParentalGate.isActive
        let hidden = Set(settings[.dismissedNotices])
        var out: [Notice] = []
        if !isKid, let found = UpdateChecker.shared.found {
            out.append(Notice(id: "update:" + found.tag, symbol: "arrow.down.app", title: "Pier \(found.version?.description ?? found.tag) is out",
                              detail: "See what's new", date: found.published, goal: .update))
        }
        if AppGates.roomAllowed(.manga) {
            out += MangaUpdates.shared.unread.map { update in
                Notice(id: "manga:\(update.id):\(update.foundAt.timeIntervalSince1970)", symbol: "book", cover: update.manga.cover, title: update.manga.title,
                       detail: update.chapters.count == 1 ? "A new chapter is out" : "\(update.chapters.count) new chapters", date: update.foundAt,
                       goal: .route(.mangaTitle(update.manga)), dismiss: { MangaUpdates.shared.dismiss(update) })
            }
        }
        let week = Date().addingTimeInterval(-7 * 86_400)
        out += episodes.filter { ($0.episode.released ?? .distantPast) > week && ParentalGate.allows($0.show) }.map { new in
            Notice(id: "episode:" + new.key, symbol: "tv", cover: new.show.poster, title: new.show.title, detail: "\(new.episode.code) is out",
                   date: new.episode.released?.releaseDay(), isWholeDay: true, goal: .route(.detail(new.show)))
        }
        out += settings[.pastNotices].filter { past in NoticeLog.room(past.id).map { AppGates.roomAllowed($0) } ?? !isKid }.map { past in
            Notice(id: past.id, symbol: past.symbol, title: past.title, detail: past.message, date: past.at, dismiss: { NoticeLog.remove(past.id) })
        }
        return out.filter { !hidden.contains($0.id) }
            .sorted { ($0.date ?? .distantPast) > ($1.date ?? .distantPast) }
            .prefix(NoticeLog.most)
            .map { notice in
                var notice = notice
                if notice.dismiss == nil {
                    let id = notice.id
                    notice.dismiss = { AppSettings.shared[.dismissedNotices] = Array((AppSettings.shared[.dismissedNotices].filter { $0 != id } + [id]).suffix(400)) }
                }
                return notice
            }
    }

    private var coming: [Notice] {
        let now = Date()
        var out = next.filter { ParentalGate.allows($0.item) }.map { entry in
            Notice(id: "coming:" + entry.id, symbol: "tv", cover: entry.item.poster, title: entry.item.title, detail: entry.shownLabel,
                   date: entry.airsAt ?? entry.date, isWholeDay: entry.airsAt == nil, goal: .route(.detail(entry.item)))
        }
        if AppGates.roomAllowed(.sports) {
            out += SportsAlerts.shared.reminders.filter { $0.isOff != true && ($0.start > now || $0.allDay) }.map { reminder in
                Notice(id: "game:" + reminder.id, symbol: "sportscourt", title: reminder.title, detail: reminder.place, date: reminder.start, isWholeDay: reminder.allDay,
                       dismiss: { SportsAlerts.shared.remove(reminder.id) }, dismissLabel: "Remove reminder")
            }
        }
        if AppGates.roomAllowed(.live) {
            out += LiveReminders.shared.current.filter { $0.show.end > now }.map { reminder in
                let show = reminder.show, on = show.start <= now
                return Notice(id: "live:" + reminder.id, symbol: "antenna.radiowaves.left.and.right", title: show.title,
                              detail: on ? "On now on \(show.channel.name)" : show.channel.name, date: on ? nil : show.start,
                              dismiss: { LiveReminders.shared.remove(reminder.id) }, dismissLabel: "Remove reminder")
            }
        }
        return out.sorted { ($0.date ?? .distantPast) < ($1.date ?? .distantPast) }
    }
}
