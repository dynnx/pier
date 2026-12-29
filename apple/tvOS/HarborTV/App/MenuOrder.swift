import SwiftUI

extension SettingKey where Value == [String] {
    /// The rooms in the order the viewer gave them (RoomID raw values). Empty: Pier's own order.
    static let roomOrder = SettingKey("appearance.roomOrder", default: [])
}

/// The viewer's own order of the rooms. Every menu keeps its groups; the order counts inside each of them.
enum MenuOrder {
    /// Search is always first and Settings always last.
    static let fixed: Set<RoomID> = [.search, .settings]

    /// `rooms` with the ones named in `order` in that order. A room it doesn't name (new, or hidden until now) keeps its place.
    static func sorted(_ rooms: [RoomID], by order: [String]) -> [RoomID] {
        guard !order.isEmpty else { return rooms }
        let rank = Dictionary(order.enumerated().map { ($1, $0) }, uniquingKeysWith: min)
        func place(_ room: RoomID) -> Int? { fixed.contains(room) ? nil : rank[room.rawValue] }
        var named = rooms.filter { place($0) != nil }.sorted { place($0)! < place($1)! }.makeIterator()
        return rooms.map { place($0) == nil ? $0 : named.next() ?? $0 }
    }

    /// The order to keep after `room` moved one place up or down inside its group. Nil when it can't go further.
    static func moving(_ room: RoomID, by offset: Int, in groups: [[RoomID]], from order: [String]) -> [String]? {
        var groups = groups.map { $0.filter { !fixed.contains($0) } }
        guard let group = groups.firstIndex(where: { $0.contains(room) }), let index = groups[group].firstIndex(of: room),
              groups[group].indices.contains(index + offset) else { return nil }
        groups[group].swapAt(index, index + offset)
        let shown = groups.joined().map(\.rawValue)
        return shown + order.filter { !shown.contains($0) }
    }

    @MainActor static func sorted(_ rooms: [RoomID]) -> [RoomID] { sorted(rooms, by: AppSettings.shared[.roomOrder]) }
}

/// Settings, Appearance: the rooms as the menu shows them, to move up and down.
struct MenuOrderScreen: View {
    @State private var settings = AppSettings.shared
    @Environment(\.theme) private var theme
    @FocusState private var focus: RoomID?

    static func route() -> Route { Route(id: "settings-menu-order") { MenuOrderScreen() } }

    var body: some View {
        let groups = MenuGroups.shown(AppGates.visibleRooms)
            .map { (title: $0.title, rooms: $0.rooms.filter { !MenuOrder.fixed.contains($0) }) }
            .filter { !$0.rooms.isEmpty }
        ScrollView {
            VStack(alignment: .leading, spacing: 10) {
                if Studio.on {
                    SettingsTitle("Order of the menu", subtitle: "Pick a room to move it.")
                } else {
                    Text("Order of the menu").font(.harborTitle).foregroundStyle(theme.ink)
                    Text("Pick a room to move it.").font(.harborBody).foregroundStyle(theme.inkMuted)
                }
                ForEach(groups, id: \.title) { group in
                    SettingsHeading(group.title)
                    if Studio.on { StudioGroup { rows(group.rooms, groups.map(\.rooms)) } } else { rows(group.rooms, groups.map(\.rooms)) }
                }
                if !settings[.roomOrder].isEmpty {
                    Button { settings.reset(.roomOrder) } label: { ListRowLabel(symbol: "arrow.counterclockwise", title: "Back to Pier's order") }
                        .buttonStyle(ListRowButtonStyle())
                        .padding(.top, 20)
                }
            }
            .frame(maxWidth: 1000, alignment: .leading)
            .padding(.horizontal, Metrics.gutter)
            .padding(.top, 40)
            .padding(.bottom, 80)
            .frame(maxWidth: .infinity, alignment: .leading)
        }
    }

    private func rows(_ rooms: [RoomID], _ groups: [[RoomID]]) -> some View {
        ForEach(rooms) { room in
            Menu {
                if room != rooms.first {
                    Button { move(room, -1, groups) } label: { Label("Move up", systemImage: "arrow.up") }
                }
                if room != rooms.last {
                    Button { move(room, 1, groups) } label: { Label("Move down", systemImage: "arrow.down") }
                }
            } label: {
                ListRowLabel(symbol: room.symbol, title: room.title, showsChevron: rooms.count > 1)
            }
            .buttonStyle(ListRowButtonStyle())
            .focused($focus, equals: room)
        }
    }

    private func move(_ room: RoomID, _ offset: Int, _ groups: [[RoomID]]) {
        guard let order = MenuOrder.moving(room, by: offset, in: groups, from: settings[.roomOrder]) else { return }
        settings[.roomOrder] = order
        focus = room
    }
}
