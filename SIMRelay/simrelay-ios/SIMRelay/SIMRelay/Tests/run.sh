#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
tmp=$(mktemp -d "${TMPDIR:-/tmp}/simrelay-tests.XXXXXXXX")
trap 'rm -rf "$tmp"' EXIT
node Tests/ApprovalTargets.cjs
compile_test() {
    xcrun swiftc -parse-as-library -default-isolation MainActor -module-cache-path "$tmp/modules" "$@"
}
compile_test SIMRelay/Carrier/CarrierHistory.swift Tests/CarrierThreadTests.swift -o "$tmp/threads"
"$tmp/threads"
compile_test SIMRelay/Carrier/CarrierHistory.swift SIMRelay/Models/Models.swift \
    SIMRelay/Services/RelayJournal.swift Tests/RelayJournalTests.swift -o "$tmp/recovery"
"$tmp/recovery"
services=(SIMRelay/Models/Models.swift SIMRelay/Services/{APIService,Persistence,TunnelIdentity}.swift)
compile_test "${services[@]}" Tests/TunnelIdentityTests.swift -o "$tmp/identity"
"$tmp/identity"
for edition in Estio Substo; do
    flags=(-D SIMRELAY_APPROVAL_ONLY)
    if [[ $edition == Substo ]]; then flags+=(-D SIMRELAY_SUBSTO); fi
    compile_test "${flags[@]}" "${services[@]}" SIMRelay/Carrier/{CarrierStore,CarrierHistory}.swift \
        Tests/ApprovalOnlyTests.swift -o "$tmp/approval"
    "$tmp/approval"
    compile_test "${flags[@]}" "${services[@]}" Tests/TunnelIdentityTests.swift -o "$tmp/approvalidentity"
    "$tmp/approvalidentity"
done
compile_test SIMRelay/Tunnel/WhatsAppStreams*.swift Tests/WhatsAppStreamsTests.swift -o "$tmp/streams"
"$tmp/streams"
compile_test "${services[@]}" SIMRelay/Tunnel/*.swift Tests/TunnelLifecycleTests.swift -o "$tmp/lifecycle"
node Tests/tunnel-loopback.cjs "$tmp/lifecycle"
xcrun swiftc -typecheck -parse-as-library -sdk "$(xcrun --sdk iphoneos --show-sdk-path)" \
    -target arm64-apple-ios17.0 -default-isolation MainActor -module-name SIMRelay \
    -module-cache-path "$tmp/modules" SIMRelay/*.swift SIMRelay/*/*.swift
plutil -lint SIMRelay.entitlements SIMRelay.xcodeproj/project.pbxproj
