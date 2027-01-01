import Foundation

nonisolated struct CarrierRecord: Identifiable, Codable, Equatable, Sendable {
    enum Kind: String, Codable { case sms = "SMS", mms = "MMS", rcs = "RCS" }
    enum State: String, Codable { case received, unknown, submitted }

    let id: UUID
    let lineID: String
    let sender: String // The other party, including the recipient for outbound SMS.
    let body: String
    let receivedAt: Date
    let kind: Kind
    let carrierID: String
    var state: State

    var inbound: Bool { state == .received }
    var isSMS: Bool { kind == .sms }
}

/// A separate atomic file per event keeps a failed write from replacing the inbox.
/// Only committed records can reach the publisher used for sync.
struct CarrierHistory {
    nonisolated struct Entry: Codable {
        let record: CarrierRecord
        var payload: Data? // Original MMS or RCS, including parts the pilot cannot display.
    }

    // Avoid decoding archived attachments when rebuilding the text inbox.
    private struct IndexEntry: Decodable {
        let record: CarrierRecord
    }

    private let directory: URL
    private var prepared = false
    private var pending: [Entry] = []
    private(set) var records: [CarrierRecord] = []
    private(set) var loaded = false
    var available: Bool { loaded && pending.isEmpty }

    init(directory: URL = URL.applicationSupportDirectory.appending(path: "CarrierHistory")) {
        self.directory = directory
    }

    mutating func recover() {
        do {
            if !loaded {
                var folder = directory
                let manager = FileManager.default
                try manager.createDirectory(at: folder, withIntermediateDirectories: true)
                var values = URLResourceValues()
                values.isExcludedFromBackup = true
                try folder.setResourceValues(values)
                prepared = true

                let files = try manager.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)
                var restored: [CarrierRecord] = []
                var complete = true
                for file in files where file.pathExtension == "plist" {
                    do {
                        let entry = try PropertyListDecoder().decode(IndexEntry.self, from: Data(contentsOf: file))
                        guard file.lastPathComponent == url(for: entry.record).lastPathComponent else { complete = false; continue }
                        restored.append(entry.record)
                    } catch {
                        complete = false
                    }
                }
                records = restored.sorted { $0.receivedAt > $1.receivedAt }
                loaded = complete
            }
            while let next = pending.first {
                try save(next)
                pending.removeFirst()
            }
        } catch {
            // Keep uncommitted events in memory. Refresh retries after unlock or disk recovery.
        }
    }

    mutating func receive(_ entry: Entry) {
        guard prepared else {
            pending.append(entry)
            return
        }
        do {
            try save(entry)
        } catch {
            pending.append(entry)
        }
    }

    func used(_ id: UInt32) -> Bool {
        records.contains { !$0.inbound && $0.carrierID == String(id) }
    }

    mutating func save(_ entry: Entry) throws {
        let record = entry.record
        // Carrier replay can repeat an event. Identical replies with different IDs remain distinct.
        if record.inbound && records.contains(where: {
            $0.inbound && $0.kind == record.kind && $0.lineID == record.lineID &&
            $0.carrierID == record.carrierID && $0.sender == record.sender && $0.body == record.body
        }) { return }

        let data = try PropertyListEncoder().encode(entry)
        try data.write(to: url(for: record), options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
        records.removeAll { $0.id == record.id }
        let index = records.firstIndex { $0.receivedAt < record.receivedAt } ?? records.endIndex
        records.insert(record, at: index)
    }

    private func url(for record: CarrierRecord) -> URL {
        directory.appending(path: record.id.uuidString + ".plist")
    }
}

/// Exact addresses only. Never collapse short codes, country prefixes or different SIMs.
nonisolated struct CarrierThread: Identifiable {
    struct Key: Hashable {
        let line: String
        let peer: String
        // MMS/RCS previews lack reliable group membership. Keep them out of SMS replies.
        let standalone: UUID?

        init(_ record: CarrierRecord) {
            line = record.lineID
            peer = record.sender
            standalone = record.isSMS && !peer.isEmpty ? nil : record.id
        }

        func canReply(on currentLine: String?) -> Bool {
            guard standalone == nil, !line.isEmpty, line == currentLine else { return false }
            let digits = peer.hasPrefix("+") ? peer.dropFirst() : peer[...]
            return (1...15).contains(digits.count) && digits.utf8.allSatisfy { (48...57).contains($0) }
        }
    }

    let id: Key
    let latest: CarrierRecord

    static func inbox(_ records: [CarrierRecord]) -> [Self] {
        var seen = Set<Key>()
        return ordered(records).compactMap { record in
            let key = Key(record)
            guard seen.insert(key).inserted else { return nil }
            return Self(id: key, latest: record)
        }
    }

    static func messages(_ records: [CarrierRecord], in key: Key) -> [CarrierRecord] {
        ordered(records.filter { Key($0) == key }).reversed()
    }

    private static func ordered(_ records: [CarrierRecord]) -> [CarrierRecord] {
        records.sorted {
            if $0.receivedAt == $1.receivedAt { return $0.id.uuidString > $1.id.uuidString }
            return $0.receivedAt > $1.receivedAt
        }
    }
}
