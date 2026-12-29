import Foundation
// As much of the iPhone's own lists as its real `list|` line needs. One store for each phone in the test.
struct MetaItem { var id: String, type: String, name: String, poster: String? }
struct UserListItem: Hashable {
  var id: String, type: String, name: String, poster: String?
  init(meta: MetaItem) { id = meta.id; type = meta.type; name = meta.name; poster = meta.poster }
}
struct UserList: Hashable {
  var id: String, name: String, items: [UserListItem] = [], updatedAt = Date(timeIntervalSince1970: 0)
  init(id: String, name: String) { self.id = id; self.name = name }
}
@MainActor final class ListsStore {
  static var shared = ListsStore()
  var lists: [UserList] = []
  func adopt(_ id: String, _ list: UserList?) {
    let at = lists.firstIndex { $0.id == id }
    guard let list else { if let at { lists.remove(at: at) }; return }
    if let at { lists[at] = list } else { lists.append(list) }
  }
}
