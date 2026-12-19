/**
 * Studio Trends phase 5: the device switches, read in one place. Every switch is off unless its value is exactly "1".
 *
 *   STUDIO_TRENDS_DEVICES_ENABLED=1                         device permissions exist at all (main switch)
 *   STUDIO_TRENDS_DEVICES_LOCATION_IDS=<id>,<id>            the Locations the main switch covers (an allowlist; empty = none)
 *   STUDIO_TRENDS_DEVICES_LOCAL_BROWSER_READ_ENABLED=1      local_browser_read
 *   STUDIO_TRENDS_DEVICES_DEVICE_RELAY_ENABLED=1            device_relay
 *   STUDIO_TRENDS_DEVICES_CLOUD_BROWSER_ENABLED=1           cloud_browser
 *   STUDIO_TRENDS_REMOTE_EXECUTION_VERIFIED=1               stays 0 until the DNS, subrequest and route-loss tests pass on real
 *                                                           devices; device_relay and cloud_browser leases refuse while it is not 1
 *
 * local_browser_share (Send to Trends) needs only the main switch. These sit on top of the Trends kill switch, the Location opt-in
 * and membership; they never replace them. The Trends opt-in helper parses the Location list.
 */
import { parseLocationIdList } from "../opt-in";
import { TRENDS_PLATFORMS, type TrendsPlatform } from "../contract";
import { DEVICE_OPERATIONS, deviceFailure, isRemoteOperation, type DeviceFailure, type DeviceOperation, type DeviceSwitches } from "./policy";

type Env = Record<string, string | undefined>;

export const DEVICE_SWITCH_NAMES = {
  devices: "STUDIO_TRENDS_DEVICES_ENABLED",
  locations: "STUDIO_TRENDS_DEVICES_LOCATION_IDS",
  local_browser_read: "STUDIO_TRENDS_DEVICES_LOCAL_BROWSER_READ_ENABLED",
  device_relay: "STUDIO_TRENDS_DEVICES_DEVICE_RELAY_ENABLED",
  cloud_browser: "STUDIO_TRENDS_DEVICES_CLOUD_BROWSER_ENABLED",
  remoteVerified: "STUDIO_TRENDS_REMOTE_EXECUTION_VERIFIED",
} as const;

const on = (value: string | undefined) => value === "1";

export function deviceSwitches(locationId: string, env: Env = process.env): DeviceSwitches {
  const devices = on(env[DEVICE_SWITCH_NAMES.devices]) && parseLocationIdList(env[DEVICE_SWITCH_NAMES.locations]).has(locationId);
  return {
    devices,
    operations: {
      local_browser_share: devices,
      local_browser_read: devices && on(env[DEVICE_SWITCH_NAMES.local_browser_read]),
      device_relay: devices && on(env[DEVICE_SWITCH_NAMES.device_relay]),
      cloud_browser: devices && on(env[DEVICE_SWITCH_NAMES.cloud_browser]),
    },
    remoteExecutionVerified: on(env[DEVICE_SWITCH_NAMES.remoteVerified]),
  };
}

/** Null when `operation` may be given, opened or renewed for this Location. The verification switch is checked at lease time, not here. */
export function operationDenial(operation: DeviceOperation, locationId: string, env: Env = process.env): DeviceFailure | null {
  const switches = deviceSwitches(locationId, env);
  if (!switches.devices) return deviceFailure("devices_disabled");
  if (!switches.operations[operation]) return deviceFailure("operation_disabled", { operation });
  return null;
}
/** What the SQL lease functions need: whether remote work is verified. Local operations ignore it. */
export const remoteVerified = (env: Env = process.env) => on(env[DEVICE_SWITCH_NAMES.remoteVerified]);

/** Separate approvals for owner control, isolation acceptance and each verified provider. */
export function interactiveBrowserPlatforms(locationId: string, env: Env = process.env): TrendsPlatform[] {
  const switches = deviceSwitches(locationId, env);
  if (!on(env.STUDIO_TRENDS_ENABLED) || !parseLocationIdList(env.STUDIO_TRENDS_LOCATION_IDS).has(locationId) ||
    !switches.remoteExecutionVerified || !switches.operations.cloud_browser || !switches.operations.device_relay ||
    !on(env.STUDIO_TRENDS_INTERACTIVE_BROWSER_ENABLED) || !on(env.STUDIO_TRENDS_INTERACTIVE_ISOLATION_VERIFIED)) return [];
  const approved = new Set(env.STUDIO_TRENDS_INTERACTIVE_BROWSER_PLATFORMS?.split(",").map(value => value.trim()));
  return TRENDS_PLATFORMS.filter(platform => approved.has(platform));
}

export const allDeviceOperationsOff = (locationId: string, env: Env = process.env) =>
  DEVICE_OPERATIONS.every(operation => !deviceSwitches(locationId, env).operations[operation]);
export { isRemoteOperation };
