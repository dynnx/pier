import Foundation

/// This phone's own book ids and the names every Pier app shares. A book from somebody's own server, or from an add-on in
/// Pier's own format, has no shared name and stays on this phone.
extension BookToRead {
    /// `addons`: the profile's novel add-ons.
    func sharedName(addons: [ForeignAddon]) -> String? {
        switch self {
        case .book(let book):
            guard let library = FreeLibrary(serverId: book.serverId) else { return nil }
            let item = String(book.id.dropFirst(library.serverId.count + 1))
            return switch library {
            case .gutenberg: BookNames.shared(.gutenberg, item: item)
            case .archive: BookNames.shared(.archive, item: item)
            case .openLibrary: BookNames.shared(.openlibrary, item: item)
            case .unglueit: BookNames.shared(.unglue, item: item)
            }
        case .novel(let novel):
            guard let addon = addons.first(where: { ForeignAddons.novelPrefix + $0.id == novel.sourceId }), addon.entry.format == "lnreader" else { return nil }
            return BookNames.shared(.ln, item: novel.key, plugin: addon.entry.id)
        }
    }

    /// The id a shared name has on this phone, or nil when nothing here can open it.
    static func localID(_ name: String, addons: [ForeignAddon]) -> String? {
        guard let parts = BookNames.parts(name) else { return nil }
        let library: FreeLibrary
        switch parts.library {
        case .gutenberg: library = .gutenberg
        case .archive: library = .archive
        case .openlibrary: library = .openLibrary
        case .unglue: library = .unglueit
        case .ln:
            guard let addon = addons.first(where: { $0.entry.format == "lnreader" && $0.entry.id == parts.plugin }) else { return nil }
            return "\(ForeignAddons.novelPrefix)\(addon.id)~\(parts.item)"
        case .anilist: return nil
        }
        return "\(library.serverId)~\(parts.item)"
    }
}
