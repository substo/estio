import CryptoKit
import Combine
import Foundation
import UIKit

@MainActor
final class RelayController: ObservableObject {
    @Published private(set) var paired = Persistence.shared.isPaired
    @Published private(set) var running = false
    @Published private(set) var busy = false
    @Published private(set) var approval: Job?
    @Published private(set) var notice: String?
    @Published private(set) var lastSync: Date?
    @Published private(set) var outcome: String?
    @Published var composer: Job?

    let tunnel = WhatsAppTunnel()
    private let account = Persistence.shared
    private let api = APIService.shared
    private var generation = UUID()
    private var active = false
    private var file: URL {
        get throws {
            // Legacy interactive installs have no recorded ID. Never reuse a
            // pending approval across credentials.
            if let device = account.deviceID { return try RelayJournal.file(for: device) }
            guard let token = account.deviceToken else { throw APIError.missingCredentials }
            return try RelayJournal.file(for: SHA256.hash(data: Data(token.utf8)).map { String(format: "%02x", $0) }.joined())
        }
    }

    func connected() {
        paired = account.isPaired
        tunnel.setPairing(paired && account.tunnelEnabled ? account.deviceID : nil)
        notice = nil
        lastSync = nil
        outcome = nil
        running = paired && !account.isCarrier
    }

    func setActive(_ value: Bool) {
        active = value
        tunnel.setActive(value)
        if !value { generation = UUID() }
    }

    func toggle() {
        generation = UUID()
        running.toggle()
        notice = nil
    }

    private func disconnect() {
        tunnel.setPairing(nil)
        generation = UUID()
        running = false
        let previous = try? file
        approval = nil
        composer = nil
        outcome = nil
        paired = false
        lastSync = nil
        if let previous { try? FileManager.default.removeItem(at: previous) }
        notice = account.clear() ? nil : "Unlock this phone to remove its saved pairing."
    }

    func unpair() async {
        guard !busy, composer == nil else { return }
        busy = true
        defer { busy = false }
        running = false
        do {
            tunnel.setPaused(true)
            try await api.unpair()
            disconnect()
        } catch APIError.unauthorized { disconnect() }
        catch { notice = "Could not revoke access. Retry Unpair when connected or remove this device in \(RelayEdition.name)." }
    }

    func decide(_ job: Job, send: Bool) async {
        guard !busy, !account.isCarrier, approval?.id == job.id, active else { return }
        busy = true
        defer { busy = false }
        do {
            let url = try file
            var state = try RelayJournal.load(url)
            guard state.approval?.id == job.id else { return }
            if send { try await api.validateApproval(job) }
            guard active else { return }
            try state.reserve(job, file: url)
            approval = nil
            if send { composer = job }
            else {
                try state.finish("cancelled", file: url)
                try await reportReceipt(&state, file: url)
            }
        } catch APIError.unauthorized { disconnect() }
        catch { notice = "Cannot verify approval. Check the pairing or cancel this message." }
    }

    func composed(_ job: Job, result: String) {
        defer { composer = nil }
        do {
            let url = try file
            var state = try RelayJournal.load(url)
            guard state.receipt?.jobID == job.id, !account.isCarrier else { return }
            try state.finish(result, file: url)
            busy = true
            Task {
                defer { busy = false }
                do { try await reportReceipt(&state, file: url) }
                catch APIError.unauthorized { disconnect() }
                catch { notice = "Result saved. Reopen \(RelayEdition.appName) to retry syncing." }
            }
        } catch { notice = "Could not record the result. Check Messages before trying again." }
    }

    // Only reconcile a durable result. Never claim a job or send SMS in the background.
    private func reportReceipt(_ journal: inout RelayJournal, file url: URL) async throws {
        guard let receipt = journal.receipt else { return }
        if receipt.result == "unknown" && receipt.attemptID == nil {
            outcome = "Approval interrupted. Check Messages before sending again."
            journal.receipt = nil
            try journal.save(url)
            return
        }
        let upload = Task { @MainActor in
            try await api.reportResult(jobId: receipt.jobID, result: receipt.result, attemptID: receipt.attemptID)
        }
        let time = UIApplication.shared.beginBackgroundTask(withName: "Finish SMS receipt") {
            upload.cancel()
        }
        defer {
            if time != .invalid { UIApplication.shared.endBackgroundTask(time) }
        }
        do {
            try await upload.value
            outcome = receipt.result == "unknown" ? "Outcome unknown. Check with the recipient." :
                (receipt.result == "sent" ? "SMS submitted" : "Message " + receipt.result)
        } catch APIError.serverError(404) {
            journal.unmatched = (journal.unmatched ?? []) + [receipt]
            outcome = "\(RelayEdition.name) no longer has this job. Check the original SMS on this phone."
        }
        journal.receipt = nil
        try journal.save(url)
    }

    private func allowed(_ store: CarrierStore, _ session: UUID) -> Bool {
        active && running && generation == session && !Task.isCancelled &&
        UIApplication.shared.applicationState == .active &&
        store.ready && store.lineID != nil && store.lineID == account.lineID
    }

    func tick(_ store: CarrierStore) async {
        guard paired, active, !busy, composer == nil else { return }
        busy = true
        defer { busy = false }
        let session = generation
        do {
            let url = try file
            var state = try RelayJournal.load(url)
            try await reportReceipt(&state, file: url)
            guard running, active, session == generation else { return }
            if account.isCarrier {
                store.refresh()
                guard allowed(store, session), let peer = account.carrierPeer,
                      let line = account.carrierLine, let lineID = account.lineID else {
                    notice = "Check the paired SIM and default carrier app. " + store.statusText
                    running = false
                    return
                }
                // Upload every waiting reply before claiming more work. A later
                // reply can withdraw consent even when an earlier one did not.
                while let reply = state.pendingReply(in: store.messages, peer: peer, lineID: lineID) {
                    guard allowed(store, session) else { return }
                    do {
                        try await api.inbound(eventID: reply.id, from: peer, to: line, body: reply.body, receivedAt: reply.receivedAt)
                        outcome = "Reply synced"
                    } catch APIError.serverError(422) {
                        outcome = "Reply kept on this iPhone. \(RelayEdition.name) could not match it safely."
                    }
                    state.uploaded.insert(reply.id)
                    try state.save(url)
                }
                guard allowed(store, session) else { return }
            } else if let waiting = state.approval {
                do {
                    try await api.validateApproval(waiting)
                    approval = waiting
                    notice = nil
                    lastSync = Date()
                } catch APIError.serverError(409) {
                    state.approval = nil
                    try state.save(url)
                    approval = nil
                    outcome = "Approval expired. Check the message in \(RelayEdition.name)."
                }
                return
            }
            let jobs = try await api.fetchJobs()
            lastSync = Date()
            notice = nil
            guard let job = jobs.first else { return }
            if !account.isCarrier {
                state.approval = job
                try state.save(url)
                approval = job
                return
            }
            guard !state.dispatched.contains(job.id) else { throw RelayJournal.Failure.stale }
            try state.reserve(job, file: url)
            guard allowed(store, session), let peer = account.carrierPeer, let lineID = account.lineID,
                  state.pendingReply(in: store.messages, peer: peer, lineID: lineID) == nil else {
                try state.finish("cancelled", file: url)
                return
            }
            try await api.confirm(job: job)
            store.refresh()
            guard allowed(store, session), state.pendingReply(in: store.messages, peer: peer, lineID: lineID) == nil,
                  let expiry = job.expiresAtMS,
                  expiry > Int64(Date().timeIntervalSince1970 * 1000) else {
                try state.finish("cancelled", file: url)
                return
            }
            let submittedAt = Date()
            do {
                try await store.send(to: job.to, body: job.body, id: UInt32.random(in: 1...UInt32.max), expectedLine: lineID)
                try state.finish("sent", file: url, submittedAt: submittedAt)
            } catch {
                // An interrupted send cannot safely be retried.
                outcome = "Outcome unknown. Check with the recipient."
            }
            try await reportReceipt(&state, file: url)
        } catch APIError.unauthorized {
            disconnect()
        } catch APIError.serverError(let code) where code == 403 || code == 409 {
            running = false
            notice = "\(RelayEdition.name) stopped this request. Check the pairing and message status."
        } catch is CancellationError {
            return
        } catch {
            notice = "Sync interrupted. Check the connection and storage. No SMS will be retried automatically."
        }
    }
}
