import CryptoKit
import Foundation

/// An iPhone allowed to control this Apple TV. Only a digest of its token is kept.
struct RemoteDevice: Codable, Hashable, Identifiable {
    var id: String
    var name: String
    var tokenDigest: String
    var pairedAt: Date
    var lastSeen: Date
    /// The profile it was paired with, or first kept in sync with. Its choices never reach another one.
    var profile: String?
    /// False when "Keep in sync" was switched off here.
    var sync: Bool?
    var syncedAt: Date?
    /// The phone's own key, shown while pairing. One without it can't exchange channel lists and keys.
    var key: String?
    /// True when it may be given the channel lists and keys kept here.
    var gives: Bool?
    /// Channel lists and keys were exchanged with it before.
    var met: Bool?
    /// Nobody else's: paired since a deleted profile's iPhone stays out, or kept here by hand. An older Pier gave such an iPhone to
    /// whoever was open, and wrote nothing down about it (BUG 705).
    var sure: Bool?
}

extension SettingKey where Value == Bool {
    static let remoteEnabled = SettingKey("remote.enabled", default: true, scope: .global)
}
extension SettingKey where Value == [RemoteDevice] {
    static let remoteDevices = SettingKey("remote.devices", default: [], scope: .global)
}
extension SettingKey where Value == String {
    /// Tells this Apple TV apart from others on the network.
    static let remoteID = SettingKey("remote.id", default: "", scope: .global)
}
extension SettingKey where Value == Int {
    static let remotePort = SettingKey("remote.port", default: 0, scope: .global)
}

/// The paired iPhones.
@MainActor
enum RemoteDevices {
    private static let limit = 10

    static var all: [RemoteDevice] { AppSettings.shared[.remoteDevices] }

    /// Pairs (or re-pairs) a device and returns its new token, which is not stored.
    static func add(id: String, name: String, profile: String? = nil, key: String? = nil) -> String {
        let token = PhoneLinkSecurity.randomToken() + PhoneLinkSecurity.randomToken()
        let had = all, new = RemoteDevice(id: id, name: name, tokenDigest: digest(token), pairedAt: Date(), lastSeen: Date(), profile: profile, key: key, sure: true)
        var devices = had.filter { $0.id != id } + [new]
        if devices.count > limit {
            devices.sort { $0.lastSeen < $1.lastSeen }
            devices.removeFirst(devices.count - limit)
        }
        AppSettings.shared[.remoteDevices] = devices
        RemoteDeviceNote.write(gone: had.filter { !devices.contains($0) }, new: new)
        return token
    }

    static func device(token: String) -> RemoteDevice? {
        guard !token.isEmpty, token.count <= 256 else { return nil }
        let offered = digest(token)
        guard !RemoteDeviceNote.now.gone.contains(offered) else { return nil }
        var match: RemoteDevice?
        for device in all where PhoneLinkSecurity.constantTimeEquals(offered, device.tokenDigest) { match = device }
        if let match, Date().timeIntervalSince(match.lastSeen) > 600 { touch(match.id) }
        return match
    }

    static func update(_ id: String, _ change: (inout RemoteDevice) -> Void) {
        var devices = all
        guard let index = devices.firstIndex(where: { $0.id == id }) else { return }
        change(&devices[index])
        if devices != all { AppSettings.shared[.remoteDevices] = devices }
    }

    /// Whether someone has to say first that it may have the open profile's things. One that never belonged to anybody has nothing
    /// to hide: its first sync decides, as before.
    static func isUnsure(_ device: RemoteDevice) -> Bool {
        device.sure != true && device.profile == AppSettings.shared.activeProfileID && !AppSettings.shared.activeProfile.isKid
    }
    static func keep(_ id: String) { update(id) { $0.sure = true } }

    static func forget(_ id: String) { forget { $0.id == id } }
    static func forgetAll() { forget { _ in true } }
    private static func forget(_ which: (RemoteDevice) -> Bool) {
        let had = all
        AppSettings.shared[.remoteDevices] = had.filter { !which($0) }
        RemoteDeviceNote.write(gone: had.filter(which))
    }

    /// At the start of Pier: what was forgotten or paired just before the power went, and never reached the settings on the disk.
    static func catchUp() {
        let note = RemoteDeviceNote.now, saved = all
        let devices = saved.filter { !note.gone.contains($0.tokenDigest) }
        let late = note.new.filter { new in !devices.contains { $0.id == new.id } }
        if devices.count != saved.count || !late.isEmpty { AppSettings.shared[.remoteDevices] = Array((devices + late).suffix(limit)) }
        if late != note.new { RemoteDeviceNote.keep(new: late) }
    }

    private static func touch(_ id: String) {
        update(id) { $0.lastSeen = Date() }
    }

    private static func digest(_ token: String) -> String {
        SHA256.hash(data: Data(token.utf8)).map { String(format: "%02x", $0) }.joined()
    }
}

/// The last iPhones forgotten and paired, in a file of its own that is on the disk before the page goes on. tvOS writes settings down
/// up to ten seconds later and has no way to hurry it: without power in between, a forgotten iPhone was let in again (BUG 705).
/// The file lies in the caches, which tvOS may empty later on. By then the settings are written too.
struct RemoteDeviceNote: Codable, Equatable {
    /// What is left of the tokens (`tokenDigest`).
    var gone: [String] = []
    var new: [RemoteDevice] = []

    /// Changed by the tests only: another start reads the file again.
    @MainActor static var now = read()
    private static var file: URL? {
        FileManager.default.urls(for: .cachesDirectory, in: .userDomainMask).first?.appendingPathComponent("remote-devices-note.json")
    }

    static func read() -> RemoteDeviceNote {
        file.flatMap { try? Data(contentsOf: $0) }.flatMap { try? JSONDecoder().decode(RemoteDeviceNote.self, from: $0) } ?? RemoteDeviceNote()
    }

    @MainActor static func write(gone: [RemoteDevice], new: RemoteDevice? = nil) {
        guard !gone.isEmpty || new != nil else { return }
        let digests = gone.map(\.tokenDigest)
        now.gone = (now.gone + digests).suffix(60)
        now.new = (now.new.filter { !digests.contains($0.tokenDigest) } + (new.map { [$0] } ?? [])).suffix(10)
        save()
    }
    @MainActor static func keep(new: [RemoteDevice]) {
        now.new = new
        save()
    }

    @MainActor private static func save() {
        guard let file, let data = try? JSONEncoder().encode(now) else { return }
        let fresh = file.appendingPathExtension("new")
        guard FileManager.default.createFile(atPath: fresh.path, contents: data), let handle = try? FileHandle(forWritingTo: fresh) else { return }
        // Down to the disk itself, not only to its cache; first the file, then its name.
        _ = fcntl(handle.fileDescriptor, F_FULLFSYNC)
        try? handle.close()
        guard rename(fresh.path, file.path) == 0 else { return }
        let folder = Darwin.open(file.deletingLastPathComponent().path, O_RDONLY)
        guard folder >= 0 else { return }
        _ = fcntl(folder, F_FULLFSYNC)
        Darwin.close(folder)
    }
}
