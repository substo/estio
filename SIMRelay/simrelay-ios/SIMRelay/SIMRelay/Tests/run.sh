#!/bin/bash
set -euo pipefail
cd "$(dirname "$0")/.."
tmp=$(mktemp -d "${TMPDIR:-/tmp}/simrelay-tests.XXXXXXXX")
trap 'rm -rf "$tmp"' EXIT
xcrun swiftc -parse-as-library -default-isolation MainActor -module-cache-path "$tmp/modules" \
    SIMRelay/Carrier/CarrierHistory.swift SIMRelay/Models/Models.swift \
    SIMRelay/Services/RelayJournal.swift Tests/RelayJournalTests.swift -o "$tmp/recovery"
"$tmp/recovery"
xcrun swiftc -parse-as-library -default-isolation MainActor -module-cache-path "$tmp/modules" \
    -D SIMRELAY_APPROVAL_ONLY SIMRelay/Carrier/{CarrierStore,CarrierHistory}.swift SIMRelay/Models/Models.swift \
    SIMRelay/Services/{APIService,Persistence}.swift Tests/ApprovalOnlyTests.swift -o "$tmp/approval"
"$tmp/approval"
xcrun swiftc -typecheck -parse-as-library -sdk "$(xcrun --sdk iphoneos --show-sdk-path)" \
    -target arm64-apple-ios17.0 -default-isolation MainActor -module-name SIMRelay \
    -module-cache-path "$tmp/modules" SIMRelay/*.swift SIMRelay/*/*.swift
plutil -lint SIMRelay.entitlements SIMRelay.xcodeproj/project.pbxproj
