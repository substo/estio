import Combine
import Foundation
#if SIMRELAY_APPROVAL_ONLY
// The Personal Team target has no carrier entitlement or carrier framework.
@MainActor
final class CarrierStore: ObservableObject {
    let ready = false
    let lineID: String? = nil
    let lineLabel: String? = nil
    let messages: [CarrierRecord] = []
    let statusText = "This build requires approval in Messages."

    func start() {}
    func refresh() {}
    func send(to: String, body: String, id: UInt32, expectedLine: String) async throws {
        throw APIError.unauthorized
    }
}
#else
import TelephonyMessagingKit
import UIKit
import UniformTypeIdentifiers

@MainActor
final class CarrierStore: ObservableObject {
    @Published private(set) var messages: [CarrierRecord] = []
    @Published private(set) var lineID: String?
    @Published private(set) var lineLabel: String?
    @Published private(set) var ready = false
    @Published private(set) var statusText = "Checking carrier access…"

    private var history = CarrierHistory()
    private var listeners: [String: Task<Void, Never>] = [:]
    private var failures = Set<String>()
    private var contentWarning = false

    init() {}

    deinit {
        for task in listeners.values { task.cancel() }
    }

    func start() { refresh() }

    func refresh() {
        if #available(iOS 26.0, *), TelephonyMessagingSession.shared.isConfiguredForCarrierMessaging {
            listen(TelephonyMessagingSession.shared)
        } else {
            for task in listeners.values { task.cancel() }
            listeners.removeAll()
            failures.removeAll()
        }
        if !history.available {
            history.recover()
            messages = history.records
        }
        updateStatus()
    }

    private func updateStatus() {
        ready = false
        lineID = nil
        lineLabel = nil
        guard history.available else {
            statusText = "Local history is incomplete. Unlock the phone, check storage and refresh. Keep the app open."
            return
        }
        guard #available(iOS 26.0, *) else {
            statusText = "Carrier messaging requires iOS 26 or later."
            return
        }
        let session = TelephonyMessagingSession.shared
        guard session.isConfiguredForCarrierMessaging else {
            statusText = "Select Estio as the default carrier messaging app in Settings."
            return
        }
        do {
            let line = try Self.singleLine(session)
            lineID = try Self.identifier(line.id)
            let label = line.label.isEmpty ? "Mobile line" : line.label
            lineLabel = label
            ready = session.smsService.isViable(for: line.id) && listeners["SMS"] != nil
            statusText = ready ? "SMS ready on \(label)." : "SMS unavailable on \(label)."
        } catch {
            statusText = "Use exactly one active SIM. Check Cellular settings and refresh."
        }
        if !failures.isEmpty {
            statusText += " Refresh to retry \(failures.sorted().joined(separator: ", "))."
        }
        if contentWarning {
            statusText += " Some incoming content could not be saved."
        }
    }

    enum SendError: LocalizedError {
        case unavailable, invalid, duplicate, storage, uncertain

        nonisolated var errorDescription: String? {
            switch self {
            case .unavailable: "Check the active SIM and carrier access. Keep Estio open."
            case .invalid: "Enter one phone number and a message."
            case .duplicate: "This SMS ID is already in the inbox. Check its status before sending again."
            case .storage: "Could not save this SMS. Check storage and refresh."
            case .uncertain: "Outcome unknown. Check with the recipient before sending again."
            }
        }
    }

    func send(to: String, body: String, id: UInt32, expectedLine: String) async throws {
        guard #available(iOS 26.0, *), ready, let expected = lineID, expected == expectedLine else { throw SendError.unavailable }
        let number = to.trimmingCharacters(in: .whitespacesAndNewlines)
        let digits = number.hasPrefix("+") ? number.dropFirst() : number[...]
        guard (1...15).contains(digits.count), digits.utf8.allSatisfy({ (48...57).contains($0) }),
              !body.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else { throw SendError.invalid }
        guard !history.used(id) else { throw SendError.duplicate }

        let session = TelephonyMessagingSession.shared
        let line = try validatedLine(session, expected: expected)
        let message = SMSMessage(cellularServiceID: line.id, handle: SMSHandle(phoneNumber: number),
                                 messageID: SMSMessageID(rawValue: id), content: SMSContent(body: body))
        var record = CarrierRecord(id: UUID(), lineID: expected, sender: number, body: body,
                                   receivedAt: Date(), kind: .sms, carrierID: String(id), state: .unknown)
        // Reserve the ID before submission. A crash or lost response must never cause a retry.
        do {
            try history.save(.init(record: record))
        } catch {
            throw SendError.storage
        }
        messages = history.records
        do {
            _ = try validatedLine(session, expected: expected)
            try await session.smsService.sendMessage(message)
            record.state = .submitted
            try history.save(.init(record: record))
            messages = history.records
        } catch {
            refresh()
            throw SendError.uncertain
        }
    }

    @available(iOS 26.0, *)
    private func validatedLine(_ session: TelephonyMessagingSession, expected: String) throws -> CellularServiceState {
        guard !Task.isCancelled, UIApplication.shared.applicationState == .active,
              session.isConfiguredForCarrierMessaging, let line = try? Self.singleLine(session),
              (try? Self.identifier(line.id)) == expected, session.smsService.isViable(for: line.id) else {
            refresh()
            throw SendError.unavailable
        }
        return line
    }

    @available(iOS 26.0, *)
    private static func singleLine(_ session: TelephonyMessagingSession) throws -> CellularServiceState {
        let lines = try session.cellularServices
        guard lines.count == 1, let line = lines.first else { throw SendError.unavailable }
        return line
    }

    @available(iOS 26.0, *)
    private static func identifier(_ id: CellularServiceID) throws -> String {
        let encoder = JSONEncoder()
        encoder.outputFormatting = [.sortedKeys]
        return try encoder.encode(id).base64EncodedString()
    }
}

@available(iOS 26.0, *)
private extension CarrierStore {
    // Listen on all routed lines even when dual SIM or lost viability blocks outbound SMS.
    func listen(_ session: TelephonyMessagingSession) {
        observe("SMS", { try session.smsService.incomingMessageNotifications }) { store, event in
            let sms = event.message
            store.receive(.sms, line: sms.cellularServiceID, id: String(sms.messageID.rawValue),
                          sender: sms.handle.phoneNumber, body: sms.content.body)
        }
        observe("MMS", { try session.mmsService.incomingMessageNotifications }) { store, event in
            if #available(iOS 26.1, *) {
                store.receiveMMS(event.message)
            } else {
                do {
                    let message = try await session.mmsService.receiveMessage(
                        using: event.cellularServiceID, messageID: event.messageID)
                    store.receiveMMS(message)
                } catch {
                    store.receive(.mms, line: event.cellularServiceID, id: String(event.messageID.rawValue),
                                  sender: "Unknown sender", body: "Could not retrieve this MMS.")
                }
            }
        }
        observe("RCS", { try session.rcsService.incomingMessageNotifications }) { store, event in
            store.receiveRCS(event.message, group: event.groupContext != nil)
        }
        observe("SIM updates", { session.cellularServiceStateUpdates }) { store, _ in store.refresh() }
        observe("SMS availability", { try session.smsService.viabilityNotifications }) { store, _ in store.refresh() }
    }

    func observe<S: AsyncSequence>(_ name: String, _ sequence: () throws -> S,
                                   handle: @escaping (CarrierStore, S.Element) async -> Void) {
        guard listeners[name] == nil else { return }
        do {
            let stream = try sequence()
            failures.remove(name)
            listeners[name] = Task { [weak self] in
                do {
                    for try await event in stream {
                        guard !Task.isCancelled, let self else { return }
                        await handle(self, event)
                    }
                } catch { /* Treat a failed stream like a closed one. */ }
                guard !Task.isCancelled, let self else { return }
                self.listeners[name] = nil
                self.failures.insert(name)
                self.updateStatus()
            }
        } catch {
            failures.insert(name)
        }
    }

    func receive(_ kind: CarrierRecord.Kind, line: CellularServiceID, id: String,
                 sender: String, body: String, payload: Data? = nil) {
        // Preserve the text locally even if the service ID cannot be encoded.
        // An empty ID can never match an authorized line.
        let key = (try? Self.identifier(line)) ?? ""
        if key.isEmpty { contentWarning = true }
        let record = CarrierRecord(id: UUID(), lineID: key, sender: sender, body: body,
                                   receivedAt: Date(), kind: kind, carrierID: id, state: .received)
        history.receive(.init(record: record, payload: payload))
        messages = history.records
        if !history.available || contentWarning { updateStatus() }
    }

    func receiveMMS(_ message: MMSMessage) {
        let content = message.content
        var lines = [content.subject].compactMap { $0 }
        for part in content.parts {
            if part.contentType?.conforms(to: .plainText) == true, let text = String(data: part.data, encoding: .utf8) {
                lines.append(text)
            } else {
                lines.append("MMS attachment • Preview unavailable")
            }
        }
        let payload = try? PropertyListEncoder().encode(message)
        if payload == nil { contentWarning = true }
        receive(.mms, line: message.cellularServiceID, id: String(message.messageID.rawValue),
                sender: content.from?.phoneNumber ?? "Unknown sender",
                body: lines.isEmpty ? "Empty MMS" : lines.joined(separator: "\n"), payload: payload)
    }

    func receiveRCS(_ message: RCSMessage, group: Bool) {
        let text: String
        switch message.content {
        case .composingIndicator, .dispositionNotification: return
        case .text(let content): text = content.body
        case .fileTransfer: text = "RCS attachment • File not downloaded"
        case .geolocationPush(let location): text = "Location • \(location.latitude), \(location.longitude)"
        case .businessCard, .businessCardCarousel: text = "RCS business card • Preview unavailable"
        @unknown default: text = "Unsupported RCS content"
        }
        let sender: String
        switch message.handle {
        case .uri(let uri): sender = (group ? "Group • " : "") + uri.rawValue
        case .group: sender = "RCS group"
        @unknown default: sender = "Unknown sender"
        }
        let payload = try? PropertyListEncoder().encode(message)
        if payload == nil { contentWarning = true }
        receive(.rcs, line: message.cellularServiceID, id: message.id.rawValue,
                sender: sender, body: text, payload: payload)
    }
}
#endif
