import Foundation

/// One authorized attempt at a time. A crash can lose an acknowledgement,
/// but must never turn an ambiguous carrier call into a second submission.
struct RelayJournal: Codable {
    struct Receipt: Codable {
        let jobID: String
        let attemptID: String?
        var result: String
    }

    var receipt: Receipt?
    var unmatched: [Receipt]?
    var approval: Job?
    var dispatched: Set<String> = []
    var uploaded: Set<UUID> = []
    var replyStart: Date?
    var lastSubmission: Date?

    enum Failure: Error { case stale, interrupted }

    static func file(for device: String) throws -> URL {
        guard device.wholeMatch(of: #/[a-zA-Z0-9_-]+/#) != nil else { throw Failure.stale }
        var dir = URL.applicationSupportDirectory.appending(path: "RelayJournal")
        try FileManager.default.createDirectory(at: dir, withIntermediateDirectories: true)
        var values = URLResourceValues()
        values.isExcludedFromBackup = true
        try dir.setResourceValues(values)
        return dir.appending(path: device + ".json")
    }

    static func load(_ file: URL) throws -> Self {
        do { return try JSONDecoder().decode(Self.self, from: Data(contentsOf: file)) }
        catch CocoaError.fileReadNoSuchFile { return Self() }
    }

    func save(_ file: URL) throws {
        let data = try JSONEncoder().encode(self)
        try data.write(to: file, options: [.atomic, .completeFileProtectionUntilFirstUserAuthentication])
    }

    mutating func reserve(_ job: Job, file: URL) throws {
        guard receipt == nil, !dispatched.contains(job.id) else { throw Failure.stale }
        approval = nil
        dispatched.insert(job.id)
        receipt = Receipt(jobID: job.id, attemptID: job.attemptID, result: "unknown")
        try save(file)
    }

    mutating func finish(_ result: String, file: URL, submittedAt: Date = Date()) throws {
        guard let receipt else { throw Failure.interrupted }
        self.receipt?.result = result
        if result == "sent", receipt.attemptID != nil {
            if replyStart == nil { replyStart = submittedAt }
            lastSubmission = submittedAt
        }
        try save(file)
    }

    func pendingReply(in messages: [CarrierRecord], peer: String, lineID: String) -> CarrierRecord? {
        messages.reversed().first { eligible($0, peer: peer, lineID: lineID) }
    }

    func eligible(_ message: CarrierRecord, peer: String, lineID: String) -> Bool {
        guard let start = replyStart, let last = lastSubmission, message.inbound, message.isSMS,
              message.sender == peer, message.lineID == lineID, message.receivedAt >= start,
              message.receivedAt <= last.addingTimeInterval(7 * 86400),
              !uploaded.contains(message.id), !message.body.isEmpty, message.body.utf16.count <= 4096
        else { return false }
        let text = message.body.precomposedStringWithCompatibilityMapping
        let sensitive = #"(?i)\b(otp|pin|passcode|password|verification|code|2fa|mfa|one[ -]?time)\b|κωδικ|do not share|don't share|\p{Nd}([ -]?\p{Nd}){3,}"#
        return text.range(of: sensitive, options: .regularExpression) == nil
    }
}
