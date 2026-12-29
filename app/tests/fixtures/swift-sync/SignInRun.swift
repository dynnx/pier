import Foundation

// Stand-ins for the iPhone around its real sign-in code and its real `key|subling` line.
@MainActor final class StorageStore {
  let space: ProfileSpace
  var held: String?
  init(space: ProfileSpace) { self.space = space }
  func text(_ area: String, _ key: String) -> String? { held }
  // Only for the parts that split and copy word files, which nothing here runs.
  func set(_ area: String, items: [String: String]) -> Bool { false }
  func save() {}
}
struct Person { let id: String }
@MainActor final class ProfileStore { static let shared = ProfileStore(); let profiles: [Person] = [] }
/// Nobody is signed in to Pier: the sign-in goes to a linked screen.
@MainActor final class CloudSync { static let shared = CloudSync(); struct Account { let login: String }; let account: Account? = nil }
@MainActor final class SublingRuntime {
  static var current: SublingRuntime? = SublingRuntime()
  var store = StorageStore(space: ProfileSpace(id: ProfileSpace.firstID))
  func send(_ message: [String: Any]) async throws -> Any? { nil }
}
enum Storage { static func url(_ name: String) -> URL { URL(fileURLWithPath: "/dev/null/\(name)") } }

extension LinkValue {
  var token: String? { string.flatMap { $0.isEmpty || $0.count > 8000 ? nil : $0 } }
}

// Sam, the first profile, signs Subling in on the iPhone. Prints what each profile sends, and whether the
// Apple TV signs that profile in. "kim-before" has Sam's sign-in in the sync book from a version that shared it.
@main @MainActor struct Run {
  static func choose(_ profile: String) {
    // Registered, so nothing is written to this Mac's preferences.
    UserDefaults.standard.register(defaults: [ProfileSpace.activeKey: profile])
  }
  static func main() {
    // As it is after a change of profile: Sam's Subling runs while Sam watches, the Keychain has it for every profile.
    let sams = #"{"token":"sams-token","login":"sam"}"#
    var phone = [SublingSignIn.account(ProfileSpace(id: ProfileSpace.firstID)): sams]
    let phones = SublingSecrets(read: { phone[$0].map(SublingSignIn.Kept.value) ?? .none }, write: { phone[$0] = $1; return true })
    func table() -> LinkTable { LinkTable([PhoneLine.sublingLine(.current, secrets: phones)]) }
    func open() {
      let store = StorageStore(space: .current)
      store.held = phone[SublingSignIn.account(.current)]
      SublingRuntime.current!.store = store
    }
    var keychain: [String: String] = [:]
    let secrets = TelevisionSecrets(read: { keychain[$0] }, write: { keychain[$0] = $1 })
    for profile in ["sam", "kim", "kim-before"] {
      let book = LinkBook()
      if profile == "kim-before" {
        choose(ProfileSpace.firstID)
        open()
        LinkSync.look(book, table(), now: 500)
      }
      choose(profile == "sam" ? ProfileSpace.firstID : profile)
      open()
      LinkSync.look(book, table(), now: 1000)
      let sent = LinkSync.pick(book, table(), theirs: [:], allowed: { _ in true }).items["key|subling"]
      if let value = sent?.v { SublingStorage.adoptSignIn(value, profile: profile, pier: nil, secrets: secrets) }
      let tv = SublingStorage.isConnected(profile: profile, secrets: secrets)
      print("\(profile)=\(sent?.v["login"]?.string ?? "nothing"),tv=\(tv ? "in" : "out")")
    }
  }
}
