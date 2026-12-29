import Foundation
import os
import UIKit

/// Files that hold what a person made or did, and that nothing else can bring back. One that can't be read is never
/// taken for an empty one: it is kept beside the new one, what can be saved is saved, and the sync is told (`lostAt`).
extension Storage {
    private static let lostKey = "harbor.storage.lost"
    /// Files that are there but couldn't be opened, as before the first unlock after a restart.
    private static let closed = OSAllocatedUnfairLock(initialState: Set<String>())

    /// Something couldn't be opened, so what is in memory isn't what is on the phone.
    static var isClosed: Bool { closed.withLock { !$0.isEmpty } }
    static func isClosed(_ name: String) -> Bool { closed.withLock { $0.contains(name) } }

    /// One of them can be opened by now, or is gone.
    static var canOpenAgain: Bool {
        closed.withLock { $0 }.contains { !FileManager.default.fileExists(atPath: url($0).path) || (try? Data(contentsOf: url($0))) != nil }
    }
    static func forgetClosed(_ name: String) { closed.withLock { _ = $0.remove(name) } }

    /// False from a restart until the phone is unlocked for the first time. Files, settings and keys look empty until then.
    @MainActor static var isUnlocked: Bool {
        if wasUnlocked { return true }
        let sign = url("unlocked")
        wasUnlocked = FileManager.default.fileExists(atPath: sign.path) ? (try? Data(contentsOf: sign)) != nil
            : (try? Data("1".utf8).write(to: sign)) != nil || UIApplication.shared.isProtectedDataAvailable
        return wasUnlocked
    }
    @MainActor private static var wasUnlocked = false

    /// The copy made the last time a file was read well.
    static func goodCopy(_ name: String) -> String { (name as NSString).deletingPathExtension + ".good.json" }

    static func restore<T: Codable>(_ type: T.Type, from name: String) -> T? {
        let files = FileManager.default, place = url(name), good = url(goodCopy(name))
        guard files.fileExists(atPath: place.path) else {
            closed.withLock { _ = $0.remove(name) }
            // Taken off on purpose, the copy went with it.
            guard let data = try? Data(contentsOf: good), let held = Salvage.read(type, data) else { return nil }
            noteLost(name)
            save(held.value, to: name)
            return held.value
        }
        guard let data = try? Data(contentsOf: place) else {
            closed.withLock { _ = $0.insert(name) }
            return nil
        }
        closed.withLock { _ = $0.remove(name) }
        if let value = try? JSONDecoder().decode(type, from: data) {
            saveCopy(data, of: name)
            return value
        }
        let older = try? Data(contentsOf: good)
        // A whole file of another kind, as "[]" for a library, holds nothing to save either.
        let saved = (Salvage.read(type, data, good: older) ?? older.flatMap { Salvage.read(type, $0) })?.value
        // The damaged one stays on the phone. Without room to keep it, it isn't written over either.
        let aside = url((name as NSString).deletingPathExtension + ".unreadable-\(Int(Date().timeIntervalSince1970 * 1000)).json")
        do { try files.moveItem(at: place, to: aside) } catch {
            closed.withLock { _ = $0.insert(name) }
            return saved
        }
        noteLost(name)
        if let saved { save(saved, to: name) }
        return saved
    }

    /// For what goes along in the sync. Also gone when there is neither the file nor its copy: what the book knows was taken off by
    /// nobody (BUG 615). `empty` is saved then, so that it counts as lost once. Before the first sync the book knows nothing.
    static func restoreSynced<T: Codable>(_ type: T.Type, from name: String, empty: T) -> T {
        if let value = restore(type, from: name) { return value }
        noteGone(name)
        if !FileManager.default.fileExists(atPath: url(name).path) { save(empty, to: name) }
        return empty
    }
    static func noteGone(_ name: String) {
        if !isClosed(name), !FileManager.default.fileExists(atPath: url(name).path) { noteLost(name) }
    }

    static func noteLost(_ name: String) {
        var all = lost
        all[name] = (Date().timeIntervalSince1970 * 1000).rounded()
        UserDefaults.standard.set(all, forKey: lostKey)
    }
    private static var lost: [String: Double] { UserDefaults.standard.dictionary(forKey: lostKey) as? [String: Double] ?? [:] }

    /// When one of these files last turned out to be unreadable, or was erased on this device only. What is missing since then was not taken off by anyone.
    /// `.infinity` while one of them is there but can't be opened: nobody knows yet what it holds.
    static func lostAt(_ names: [String]) -> Double? {
        if names.contains(where: isClosed) { return .infinity }
        let all = lost
        return all.isEmpty ? nil : names.compactMap { all[$0] }.max()
    }
    /// For a file, or a folder with everything in it.
    static func forgetLost(_ name: String) {
        let all = lost, left = all.filter { $0.key != name && !$0.key.hasPrefix(name + "/") }
        if left.count != all.count { UserDefaults.standard.set(left, forKey: lostKey) }
    }
}

private protocol JSONRows {}
extension Array: JSONRows {}
extension Dictionary: JSONRows {}

/// Reads what can be read of a damaged file.
enum Salvage {
    /// `isWhole` is false when something had to be left out or came from the older copy.
    static func read<T: Decodable>(_ type: T.Type, _ data: Data, good: Data? = nil) -> (value: T, isWhole: Bool)? {
        if let value = decode(type, data) { return (value, true) }
        let raw = try? JSONSerialization.jsonObject(with: data), older = good.flatMap { try? JSONSerialization.jsonObject(with: $0) }
        let isRows = type is any JSONRows.Type
        if isRows, let rows = raw as? [String: Any] {
            // One broken entry never costs the others. The older copy only stands in for the broken ones: what else
            // it holds may have been taken off since.
            let before = older as? [String: Any] ?? [:]
            var kept: [String: Any] = [:]
            for (key, row) in rows {
                if reads(type, [key: row]) { kept[key] = row }
                else if let row = before[key], reads(type, [key: row]) { kept[key] = row }
            }
            return value(type, kept).map { ($0, false) }
        }
        if isRows, let rows = raw as? [Any] {
            let before = older as? [Any] ?? []
            let kept = rows.compactMap { row -> Any? in
                if reads(type, [row]) { return row }
                guard let id = name(row), let row = before.first(where: { name($0) == id }), reads(type, [row]) else { return nil }
                return row
            }
            return value(type, kept).map { ($0, false) }
        }
        if !isRows, let fields = raw as? [String: Any] {
            let before = older as? [String: Any] ?? [:]
            for key in fields.keys.sorted() {
                var fixed = fields
                fixed[key] = before[key]
                if let value = value(type, fixed) { return (value, false) }
            }
        }
        return good.flatMap { decode(type, $0) }.map { ($0, false) }
    }

    private static func decode<T: Decodable>(_ type: T.Type, _ data: Data) -> T? { try? JSONDecoder().decode(type, from: data) }
    private static func value<T: Decodable>(_ type: T.Type, _ raw: Any) -> T? {
        (try? JSONSerialization.data(withJSONObject: raw)).flatMap { decode(type, $0) }
    }
    private static func reads<T: Decodable>(_ type: T.Type, _ raw: Any) -> Bool { value(type, raw) != nil }
    private static func name(_ row: Any) -> String? { (row as? [String: Any])?["id"].map { "\($0)" } }
}
