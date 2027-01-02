/** Canonical destinations shared by Settings, Studio, CRM and the Mac companion. */
export const DEVICE_ROUTES = {
  overview: "/settings/devices",
  computer: "/settings/devices/computer",
  mobile: "/settings/devices/mobile",
} as const;

export const MOBILE_TUNNEL_HREF = `${DEVICE_ROUTES.mobile}#sto-secure-delivery`;
