import SwiftUI

struct PairingView: View {
    var lineLabel: String? = nil
    var lineID: String? = nil
    let onPaired: () -> Void

    @State private var pairCode = ""
    @State private var mode = SMSMode.interactive
    @State private var consent = false
    @State private var tunnelConsent = false
    @State private var isLoading = false
    @State private var errorMessage: String?

    private var code: String { pairCode.trimmingCharacters(in: .whitespacesAndNewlines) }

    private var hasLine: Bool {
        guard #available(iOS 26.0, *) else { return false }
        return lineID?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false
            && lineLabel?.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty == false
    }

    private var canPair: Bool {
        !isLoading && !code.isEmpty && (mode == .interactive || (hasLine && consent))
    }

    var body: some View {
        NavigationStack {
            Form {
                Section("Pair with \(RelayEdition.name)") {
                    SecureField("Pairing code", text: $pairCode)
                        .textInputAutocapitalization(.characters)
                        .autocorrectionDisabled()
                        .textContentType(.oneTimeCode)
                        .submitLabel(.done)
                        .onSubmit { if mode == .interactive { pairDevice() } }
                    Text("Use the iPhone pairing code from SMS Relay on \(RelayEdition.host).")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                }
                Section("SMS mode") {
                    #if SIMRELAY_APPROVAL_ONLY
                    Label("Approval required", systemImage: "message")
                    Text("Review and send each text in Messages. Incoming texts stay on this iPhone.")
                    #else
                    Picker("SMS mode", selection: $mode) {
                        Text("Approval").tag(SMSMode.interactive)
                        Text("Carrier pilot").tag(SMSMode.carrier)
                    }
                    .pickerStyle(.segmented)
                    if mode == .interactive {
                        Text("Approve each text in Messages. Incoming texts stay on this iPhone.")
                    } else if hasLine, let lineLabel {
                        LabeledContent("Selected SIM", value: lineLabel)
                        Text("Use a dedicated business iPhone. Check the line and test number in \(RelayEdition.name) before pairing.")
                        Toggle("Allow \(RelayEdition.name) CRM to send SMS on this SIM without phone approval and share replies from the one configured test number with the CRM team.", isOn: $consent)
                    } else {
                        Text("Carrier pilot requires iOS 26 and an active SIM. Select SIMRelay as the default carrier messaging app and select a business SIM.")
                    }
                    #endif
                }
                Section("WhatsApp Web") {
                    Toggle("Allow \(RelayEdition.name) to route WhatsApp Web traffic through this iPhone", isOn: $tunnelConsent)
                    Text("This uses Wi-Fi or mobile data while \(RelayEdition.appName) is open and for up to 45 seconds when switching apps. Data charges may apply. Unpair to withdraw permission.")
                        .font(.footnote)
                        .foregroundStyle(.secondary)
                }
                Section {
                    Button(action: pairDevice) {
                        if isLoading {
                            ProgressView("Pairing…")
                        } else {
                            Text("Pair this iPhone")
                        }
                    }
                    .disabled(!canPair)
                    if let errorMessage {
                        Text(errorMessage).foregroundStyle(.red)
                    }
                }
            }
            .disabled(isLoading)
            .scrollDismissesKeyboard(.interactively)
            .navigationTitle(RelayEdition.appName)
            .onChange(of: mode) { resetConsent() }
            .onChange(of: lineID) { resetConsent() }
            .onChange(of: lineLabel) { resetConsent() }
            .onChange(of: pairCode) { resetConsent() }
        }
    }

    private func resetConsent() {
        consent = false
        tunnelConsent = false
        errorMessage = nil
    }

    private func pairDevice() {
        guard canPair else { return }
        let selectedMode = mode
        let selectedLine = mode == .carrier ? lineID : nil
        let selectedCode = code
        let identity = tunnelConsent ? TunnelIdentity() : nil
        isLoading = true
        errorMessage = nil
        Task {
            defer { isLoading = false }
            do {
                let response = try await APIService.shared.pair(
                    baseURL: Persistence.origin,
                    pairCode: selectedCode,
                    label: UIDevice.current.name,
                    mode: selectedMode,
                    tunnelIdentity: identity
                )
                guard code == selectedCode, mode == selectedMode, tunnelConsent == (identity != nil),
                      mode == .interactive || (hasLine && lineID == selectedLine && consent)
                else { throw APIError.invalidResponse }
                try Persistence.shared.save(response, lineID: selectedLine, tunnelIdentity: identity)
                onPaired()
            } catch APIError.unauthorized {
                errorMessage = "The code is invalid or expired. Use a new code from \(RelayEdition.name)."
            } catch APIError.serverError(403) {
                errorMessage = "Check that SMS Relay is enabled in \(RelayEdition.name). Match the SMS mode and WhatsApp Web setting to the pairing code."
            } catch APIError.invalidResponse {
                errorMessage = "\(RelayEdition.name) did not confirm this pairing. Check SMS Relay and use a new code."
            } catch {
                errorMessage = error.localizedDescription
            }
        }
    }
}
