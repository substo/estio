import Foundation

@main
struct RelayJournalTests {
    static func main() throws {
        let directory = FileManager.default.temporaryDirectory.appending(path: UUID().uuidString)
        try FileManager.default.createDirectory(at: directory, withIntermediateDirectories: false)
        defer { try? FileManager.default.removeItem(at: directory) }
        let file = directory.appending(path: "journal.json")
        let peer = "+15555550102"
        let job = Job(id: "test", to: peer, body: "Test", conversationId: "c", messageId: "m",
                      attemptID: "one", expiresAtMS: 10000)
        var state = try RelayJournal.load(file)
        try state.reserve(job, file: file)
        var recovered = try RelayJournal.load(file)
        precondition(recovered.receipt?.result == "unknown")
        do {
            try recovered.reserve(job, file: file)
            fatalError("Replayed ambiguous attempt")
        } catch RelayJournal.Failure.stale {}
        let submitted = Date(timeIntervalSince1970: 100)
        try state.finish("sent", file: file, submittedAt: submitted)
        recovered = try RelayJournal.load(file)
        precondition(recovered.receipt?.result == "sent")
        recovered.receipt = nil
        try recovered.save(file)
        recovered = try RelayJournal.load(file)
        do {
            try recovered.reserve(job, file: file)
            fatalError("Replayed acknowledged attempt")
        } catch RelayJournal.Failure.stale {}
        func reply(_ text: String, _ seconds: Double = 5) -> CarrierRecord {
            CarrierRecord(id: UUID(), lineID: "business", sender: peer, body: text,
                          receivedAt: submitted.addingTimeInterval(seconds), kind: .sms,
                          carrierID: UUID().uuidString, state: .received)
        }
        let first = reply("OK")
        let second = reply("STOP", 6)
        let messages = [second, first]
        precondition(recovered.pendingReply(in: messages, peer: peer, lineID: "business") == first)
        recovered.uploaded.insert(first.id)
        try recovered.save(file)
        recovered = try RelayJournal.load(file)
        precondition(recovered.pendingReply(in: messages, peer: peer, lineID: "business") == second)
        precondition(recovered.pendingReply(in: messages, peer: peer, lineID: "personal") == nil)
        precondition(recovered.pendingReply(in: messages, peer: "+15555550103", lineID: "business") == nil)
        for excluded in [reply("OTP"), reply("Passcode"), reply("123 456"), reply("Κωδικός"), reply("before", -1), reply("late", 604801)] {
            precondition(!recovered.eligible(excluded, peer: peer, lineID: "business"))
        }
        try Data([0]).write(to: file)
        do {
            _ = try RelayJournal.load(file)
            fatalError("Replaced damaged journal")
        } catch is DecodingError {}
        print("PASS: crash recovery, lost ACK, replay, pending STOP, privacy, expiry, corrupt journal")
    }
}
