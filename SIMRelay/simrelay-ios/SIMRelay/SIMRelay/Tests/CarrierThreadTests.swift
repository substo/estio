import Foundation

@main
struct CarrierThreadTests {
    static func main() throws {
        func message(_ peer: String, _ seconds: Double, line: String = "office",
                     kind: CarrierRecord.Kind = .sms, state: CarrierRecord.State = .received) -> CarrierRecord {
            CarrierRecord(id: UUID(), lineID: line, sender: peer, body: "Synthetic",
                          receivedAt: Date(timeIntervalSince1970: seconds), kind: kind,
                          carrierID: UUID().uuidString, state: state)
        }

        let sent = message("+15550100000", 10, state: .submitted)
        let reply = message(sent.sender, 20)
        let unknown = message(sent.sender, 21, state: .unknown)
        let personal = message(sent.sender, 30, line: "private")
        let sameSuffix = message("+16550100000", 3)
        let preview = message(sent.sender, 31, kind: .mms)
        let group = message(sent.sender, 32, kind: .rcs)
        let original = [unknown, personal, group, reply, preview, sameSuffix, sent]
        let records = try JSONDecoder().decode([CarrierRecord].self, from: JSONEncoder().encode(original))
        let inbox = CarrierThread.inbox(records)
        precondition(inbox.map(\.latest) == [group, preview, personal, unknown, sameSuffix])
        let key = CarrierThread.Key(sent)
        precondition(CarrierThread.messages(records, in: key) == [sent, reply, unknown])
        precondition(key.canReply(on: "office"))
        precondition(!key.canReply(on: "private") && !key.canReply(on: nil))
        for blocked in [preview, group, message("BANK", 0), message("", 0), message("++123", 0)] {
            precondition(!CarrierThread.Key(blocked).canReply(on: "office"))
        }
        let tied = [sent, message(sent.sender, 10)]
        precondition(CarrierThread.messages(tied, in: key) == CarrierThread.messages(tied.reversed(), in: key))
        precondition(CarrierThread.inbox([]).isEmpty)
        print("PASS: conversations, delayed events, uncertain sends, line changes and read-only previews")
    }
}
