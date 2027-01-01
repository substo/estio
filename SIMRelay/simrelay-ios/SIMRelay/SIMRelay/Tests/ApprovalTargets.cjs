// The Swift fixtures supply flags directly. Check that the actual Xcode targets agree.
const assert = require('node:assert/strict')
const { execFileSync } = require('node:child_process')

const project = JSON.parse(execFileSync('plutil', [
  '-convert', 'json', '-o', '-', 'SIMRelay.xcodeproj/project.pbxproj'
]))
const { objects } = project
const targets = objects[project.rootObject].targets.map(id => objects[id])

for (const [targetName, displayName, bundleID] of [
  ['SIMRelayApproval', 'Estio', 'co.estio.simrelay.approval'],
  ['Substo', 'Substo', 'com.substo.simrelay.approval'],
  ['SIMRelay', null, 'co.estio.simrelay']
]) {
  const target = targets.find(t => t.name === targetName)
  assert.ok(target, targetName)
  const configs = objects[target.buildConfigurationList].buildConfigurations.map(id => objects[id])
  assert.deepEqual(configs.map(c => c.name).sort(), ['Debug', 'Release'])
  for (const { buildSettings: settings } of configs) {
    const flags = (settings.SWIFT_ACTIVE_COMPILATION_CONDITIONS || '').split(/\s+/)
    assert.equal(settings.PRODUCT_BUNDLE_IDENTIFIER, bundleID)
    assert.equal(flags.includes('SIMRELAY_SUBSTO'), targetName === 'Substo')
    assert.equal(flags.includes('SIMRELAY_APPROVAL_ONLY'), displayName !== null)
    if (displayName) {
      assert.equal(settings.INFOPLIST_KEY_CFBundleDisplayName, displayName)
      assert.equal(settings.CODE_SIGN_ENTITLEMENTS, undefined)
      assert.equal(settings.EXCLUDED_SOURCE_FILE_NAMES, 'CarrierInboxView.swift')
    } else {
      assert.equal(settings.INFOPLIST_KEY_CFBundleDisplayName, 'Estio')
      assert.equal(settings.CODE_SIGN_ENTITLEMENTS, 'SIMRelay.entitlements')
    }
  }
}
console.log('PASS: Debug and Release identities, approval flags and carrier entitlement isolation')
