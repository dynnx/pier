import Foundation

extension IPTVStore {
    /// The rows above the category rails: "Continue watching", "Your favorites", then one row per pinned group.
    var homeRails: [IPTVRail] {
        var rails: [IPTVRail] = []
        let recent = recentChannels(limit: 20)
        if !recent.isEmpty { rails.append(IPTVRail(id: "recent", title: "Continue watching", group: nil, countryCode: nil, channels: recent)) }
        let favorites = favoriteChannels
        if !favorites.isEmpty { rails.append(IPTVRail(id: "fav", title: "Your favorites", group: nil, countryCode: nil, channels: favorites)) }
        for group in pinnedGroups {
            let members = lineup.channels(inGroup: group)
            guard !members.isEmpty else { continue }
            rails.append(IPTVRail(id: "cat:\(group)", title: IPTVCountry.stripPrefix(group), group: group,
                                  countryCode: IPTVCountry.detect(group: group)?.code, channels: Array(members.prefix(30))))
        }
        return rails
    }

    /// Category rails without the groups already shown as pinned rows.
    var categoryRails: [IPTVRail] { lineup.categoryRails }
}
