import Foundation

extension SettingKey where Value == String {
    /// The viewer's own Home: `HomeTiles.Saved.list` as JSON text.
    static let homeTiles = SettingKey("home.tiles", default: "")
}

extension SettingKey where Value == Bool {
    /// Home shows the tiles instead of the normal rows. Switching it off keeps them.
    static let homeTilesOn = SettingKey("home.tilesOn", default: false)
}

/// Where the viewer's own Home is kept, per profile.
enum HomeTileStore {
    static var isOn: Bool {
        get { AppSettings.shared[.homeTilesOn] }
        set { if newValue != isOn { AppSettings.shared[.homeTilesOn] = newValue } }
    }

    /// The ones this version knows. The others stay in `saved`.
    static var tiles: [HomeTile] {
        get { saved.shown }
        set { saved = saved.editing(newValue) }
    }
    static var saved: HomeTiles.Saved {
        get { HomeTiles.Saved(LinkValue(data: Data(AppSettings.shared[.homeTiles].utf8))) }
        set {
            let text = newValue.list.isEmpty ? "" : String(decoding: LinkValue.array(newValue.list).data, as: UTF8.self)
            if AppSettings.shared[.homeTiles] != text { AppSettings.shared[.homeTiles] = text }
        }
    }

    /// Children, the Classic Stremio Home and the old look have the normal one.
    static var isAllowed: Bool { Studio.on && !AppSettings.shared[.homeClassicMode] && !ParentalGate.isActive }
    static var isShown: Bool { isOn && isAllowed }
    /// A banner shows the featured picks, so Home has to find them.
    static var needsPicks: Bool { tiles.contains { $0.kind == .banner && ($0.source == HomeTiles.mix || $0.source == HomeTiles.picks) } }

    // MARK: Sync

    static var syncValue: LinkValue { saved.shared ?? .null }
    static func applySynced(_ value: LinkValue) { saved = saved.taking(value) }
}
