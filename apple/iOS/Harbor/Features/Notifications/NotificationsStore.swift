import Foundation
import Observation
import UIKit
import UserNotifications

/// New-episode reminders: local notifications scheduled from the library calendar (`CalendarModel`).
/// Nothing leaves the device; the schedule is rebuilt every time the calendar refreshes.
@MainActor
@Observable
final class NotificationsStore {
    static let shared = NotificationsStore()

    enum LeadTime: Int, CaseIterable, Identifiable {
        case atAirTime = 0, fifteenMinutes = 15, oneHour = 60, threeHours = 180, oneDay = 1440
        var id: Int { rawValue }
        var title: String {
            switch self {
            case .atAirTime: "When it airs"
            case .fifteenMinutes: "15 minutes before"
            case .oneHour: "1 hour before"
            case .threeHours: "3 hours before"
            case .oneDay: "The day before"
            }
        }
        var seconds: TimeInterval { TimeInterval(rawValue * 60) }
    }

    enum Permission { case unknown, allowed, denied }

    /// iOS keeps at most 64 pending local notifications per app; leave headroom for anything else.
    static let maxScheduled = 48
    private static let idPrefix = "harbor.episode."
    private static let category = "harbor.newEpisode"

    @ObservationIgnored private let d = UserDefaults.standard
    /// Another queue than iOS's, for tests.
    @ObservationIgnored var queue: (any AlertQueue)?
    @ObservationIgnored private var alerts: any AlertQueue { queue ?? center }
    @ObservationIgnored private let center = UNUserNotificationCenter.current()
    @ObservationIgnored private let presenter = ForegroundPresenter()
    @ObservationIgnored private var generation = 0

    /// Whether reminders are wanted. Use `setEnabled` to switch on (it asks for permission).
    private(set) var isEnabled: Bool { didSet { d.set(isEnabled, forKey: "notifications.enabled") } }
    var leadTime: LeadTime {
        didSet {
            d.set(leadTime.rawValue, forKey: "notifications.leadMinutes")
            if oldValue != leadTime { reschedule() }
        }
    }
    /// A notification when a manga being read has a new chapter.
    private(set) var mangaEnabled: Bool { didSet { d.set(mangaEnabled, forKey: "notifications.manga") } }
    /// The title of a tapped manga notification, until the app has opened it.
    var openedManga: MangaSummary?
    /// The show of a tapped episode reminder, until the app has opened it.
    var openedShow: MetaItem?
    /// The Twitch channel of a tapped "is live" alert, until the app has opened it.
    var openedStream: String?
    /// The `SportsGame.uid` of a tapped close game alert, until the app has opened it.
    var openedGame: String?
    private(set) var permission: Permission = .unknown
    /// Reminders currently queued with the system.
    private(set) var scheduledCount = 0
    /// The next few reminders, soonest first (for the settings page).
    private(set) var upcoming: [Reminder] = []

    struct Reminder: Identifiable, Hashable {
        let id: String
        let showId: String
        let showType: String
        let title: String
        let body: String
        let fireDate: Date
    }

    private init() {
        isEnabled = d.bool(forKey: "notifications.enabled")
        mangaEnabled = d.bool(forKey: "notifications.manga")
        leadTime = LeadTime(rawValue: d.object(forKey: "notifications.leadMinutes") as? Int ?? 0) ?? .atAirTime
        // Banners are suppressed while the app is open unless a delegate asks for them.
        if center.delegate == nil { center.delegate = presenter }
    }

    // MARK: Switching on and off

    /// Switches reminders on or off. Switching on asks for permission; returns false if it was refused.
    @discardableResult
    func setEnabled(_ on: Bool) async -> Bool {
        guard on else {
            isEnabled = false
            reschedule()
            return true
        }
        let granted = (try? await center.requestAuthorization(options: [.alert, .sound, .badge])) ?? false
        await refreshPermission()
        guard granted else {
            isEnabled = false
            return false
        }
        isEnabled = true
        // The calendar may never have been opened: load it, which reschedules when it finishes.
        await CalendarModel.shared.load()
        reschedule()
        return true
    }

    @discardableResult
    func setMangaEnabled(_ on: Bool) async -> Bool {
        guard on else { mangaEnabled = false; return true }
        let granted = (try? await center.requestAuthorization(options: [.alert, .sound, .badge])) ?? false
        await refreshPermission()
        mangaEnabled = granted
        return granted
    }

    /// One notification per title with chapters that just came out.
    func announce(_ updates: [MangaUpdates.Update]) {
        guard mangaEnabled else { return }
        for u in updates.prefix(8) {
            let numbers = u.chapters.compactMap { $0.chapter.flatMap(Double.init) }.sorted()
            let content = UNMutableNotificationContent()
            content.title = u.manga.title
            let last = numbers.last.map { MangaFormat.number(String($0)) ?? "" } ?? ""
            content.body = u.chapters.count == 1 ? "\(u.chapters[0].label) is out." : "\(u.chapters.count) new chapters, up to \(last)."
            content.sound = .default
            content.threadIdentifier = u.manga.id
            if let data = try? JSONEncoder().encode(u.manga) { content.userInfo = ["manga": data] }
            center.add(UNNotificationRequest(identifier: "harbor.manga." + u.manga.id, content: content, trigger: nil))
        }
    }

    func refreshPermission() async {
        let settings = await center.notificationSettings()
        switch settings.authorizationStatus {
        case .authorized, .provisional, .ephemeral: permission = .allowed
        case .denied: permission = .denied
        default: permission = .unknown
        }
    }

    #if DEBUG
    /// Tests can't answer iOS's question.
    func pretendEnabled(_ on: Bool) { isEnabled = on }
    #endif

    /// Refreshes the calendar (if stale) and the schedule. Call on launch / return to foreground.
    func refreshInBackground() {
        guard isEnabled else { return }
        Task {
            await CalendarModel.shared.load()
            reschedule()
        }
    }

    /// A grown-up's reminders while a child has the phone. They would otherwise be gone without a connection to ask for them again.
    @ObservationIgnored private var setAside: [UNNotificationRequest] = []
    @ObservationIgnored private var changing: Task<Void, Never>?

    /// Somebody else is watching, or the one watching was made a child or a grown-up. The queue is the whole phone's, so for a child
    /// the last person's shows leave it at once instead of at the next start.
    func personChanged(wasChild: Bool) {
        if KidsGate.isActive {
            generation += 1   // One that is still being filled stops.
            scheduledCount = 0
            upcoming = []
        }
        // One after the other, so nothing is put back once a child is there.
        changing = Task { [changing] in
            await changing?.value
            if KidsGate.isActive {
                let old = await alerts.pendingNotificationRequests().filter { $0.identifier.hasPrefix(Self.idPrefix) }
                if KidsGate.isActive {
                    if !wasChild { setAside = old + setAside.filter { one in !old.contains { $0.identifier == one.identifier } } }
                    alerts.removePendingNotificationRequests(withIdentifiers: old.map(\.identifier))
                }
            } else {
                if !isEnabled { setAside = [] }
                while !KidsGate.isActive, !setAside.isEmpty {
                    let request = setAside.removeFirst()
                    // What came out in the meantime isn't news any more.
                    if let trigger = request.trigger as? UNCalendarNotificationTrigger, trigger.nextTriggerDate() == nil { continue }
                    try? await alerts.add(request)
                }
            }
            if !OfflineMode.shared.isOn { refreshInBackground() }
        }
    }

    // MARK: Scheduling

    /// Rebuilds the queue from the calendar's current data. Called after every calendar refresh.
    func reschedule() {
        generation += 1
        let run = generation
        let reminders = isEnabled ? Self.reminders(from: CalendarModel.shared.days, lead: leadTime) : []
        let calendarLoaded = CalendarModel.shared.state == .loaded
        let planned = Set(reminders.map(\.showId)), unanswered = CalendarModel.shared.unanswered.subtracting(planned)
        Task {
            await refreshPermission()
            guard run == generation else { return }
            let pending = await alerts.pendingNotificationRequests().map(\.identifier).filter { $0.hasPrefix(Self.idPrefix) }
            guard run == generation else { return }
            // If the calendar hasn't loaded (offline, first launch) keep what's already queued.
            if isEnabled, !calendarLoaded, reminders.isEmpty {
                scheduledCount = pending.count
                return
            }
            // Shows that couldn't be looked up keep what was queued for them.
            let kept = isEnabled ? pending.filter { id in unanswered.contains { id.hasPrefix(Self.idPrefix + $0 + ".") } } : []
            alerts.removePendingNotificationRequests(withIdentifiers: pending.filter { !kept.contains($0) })
            guard isEnabled, permission == .allowed else {
                scheduledCount = 0
                upcoming = []
                return
            }
            var added = kept.count
            for r in reminders.prefix(max(0, Self.maxScheduled - kept.count)) {
                let content = UNMutableNotificationContent()
                content.title = r.title
                content.body = r.body
                content.sound = .default
                content.threadIdentifier = r.showId
                content.categoryIdentifier = Self.category
                content.userInfo = ["showId": r.showId, "showType": r.showType]
                let parts = Calendar.current.dateComponents([.timeZone, .year, .month, .day, .hour, .minute, .second], from: r.fireDate)
                let trigger = UNCalendarNotificationTrigger(dateMatching: parts, repeats: false)
                do {
                    try await alerts.add(UNNotificationRequest(identifier: r.id, content: content, trigger: trigger))
                    added += 1
                } catch {}
                guard run == generation else { return }
            }
            scheduledCount = added
            upcoming = Array(reminders.prefix(8))
        }
    }

    /// One reminder per show per air time. Several episodes landing together (a season drop) share one.
    static func reminders(from days: [CalendarModel.Day], lead: LeadTime, now: Date = Date(), calendar: Calendar = .current) -> [Reminder] {
        struct Slot: Hashable { let show: String; let date: Date; let dayOnly: Bool }
        var groups: [Slot: [CalendarModel.Episode]] = [:]
        var order: [Slot] = []
        for day in days {
            for episode in day.episodes {
                // Only the day is known: say so in the morning, not at midnight.
                let dayOnly = episode.dayOnly
                let date = dayOnly ? calendar.date(bySettingHour: 9, minute: 0, second: 0, of: episode.date) ?? episode.date : episode.date
                guard date > now else { continue }
                let slot = Slot(show: episode.show.id, date: date, dayOnly: dayOnly)
                if groups[slot] == nil { order.append(slot) }
                groups[slot, default: []].append(episode)
            }
        }
        var out: [Reminder] = []
        for slot in order {
            guard let episodes = groups[slot], let firstEpisode = episodes.first else { continue }
            var fire = slot.date.addingTimeInterval(slot.dayOnly ? 0 : -lead.seconds)
            // Already inside the lead window: remind at air time instead of dropping it.
            if fire <= now.addingTimeInterval(5) { fire = slot.date }
            guard fire > now.addingTimeInterval(5) else { continue }
            let early = fire < slot.date
            let showName = firstEpisode.show.name.isEmpty ? "New episode" : firstEpisode.show.name
            let body: String
            if episodes.count > 1 {
                let range = [episodes.first?.tag, episodes.last?.tag].compactMap { $0 }
                let span = range.count == 2 && range[0] != range[1] ? " (\(range[0]) to \(range[1]))" : ""
                body = "\(episodes.count) new episodes\(span) " + (early ? "air \(when(slot.date, from: fire))." : slot.dayOnly ? "come out today." : "are out now.")
            } else {
                body = firstEpisode.label + (early ? " airs \(when(slot.date, from: fire))." : slot.dayOnly ? " comes out today." : " is out now.")
            }
            let stamp = Int(slot.date.timeIntervalSince1970)
            out.append(Reminder(id: idPrefix + slot.show + "." + String(stamp), showId: slot.show,
                                showType: firstEpisode.show.type, title: showName, body: body, fireDate: fire))
        }
        return Array(out.sorted { ($0.fireDate, $0.title) < ($1.fireDate, $1.title) }.prefix(maxScheduled))
    }

    /// "in 1 hour", "tomorrow at 9:00 PM"…
    private static func when(_ air: Date, from fire: Date) -> String {
        let gap = air.timeIntervalSince(fire)
        if gap < 23 * 3600 {
            let f = DateComponentsFormatter()
            f.unitsStyle = .full
            f.allowedUnits = gap < 3600 ? [.minute] : [.hour, .minute]
            f.maximumUnitCount = 1
            return "in " + (f.string(from: gap) ?? "a while")
        }
        return "tomorrow at " + air.formatted(date: .omitted, time: .shortened)
    }

    func openSystemSettings() {
        guard let url = URL(string: UIApplication.openNotificationSettingsURLString) else { return }
        UIApplication.shared.open(url)
    }
}

/// Lets reminders show as banners while Harbor is in the foreground.
private final class ForegroundPresenter: NSObject, UNUserNotificationCenterDelegate {
    func userNotificationCenter(_ center: UNUserNotificationCenter, willPresent notification: UNNotification) async -> UNNotificationPresentationOptions {
        [.banner, .list, .sound]
    }

    /// Not the async form: that one reports back off the main thread, which UIKit doesn't allow.
    func userNotificationCenter(_ center: UNUserNotificationCenter, didReceive response: UNNotificationResponse,
                                withCompletionHandler completionHandler: @escaping () -> Void) {
        let manga = (response.notification.request.content.userInfo["manga"] as? Data)
            .flatMap { try? JSONDecoder().decode(MangaSummary.self, from: $0) }
        let info = response.notification.request.content.userInfo
        let stream = info["twitch"] as? String, game = info["game"] as? String
        let show = (info["showId"] as? String).map {
            MetaItem(id: $0, type: info["showType"] as? String ?? "series", name: response.notification.request.content.title)
        }
        DispatchQueue.main.async {
            if let manga { NotificationsStore.shared.openedManga = manga }
            if let stream { NotificationsStore.shared.openedStream = stream }
            if let game { NotificationsStore.shared.openedGame = game }
            if let show { NotificationsStore.shared.openedShow = show }
            completionHandler()
        }
    }
}
