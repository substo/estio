declare global {
  interface Window {
    revalidate(pending: boolean): void;
    revoke(): void;
  }
}

const controller = new AbortController();
const changes = new EventTarget();
let pending = false;
window.revalidate = value => { pending = value; changes.dispatchEvent(new Event("change")); };
window.revoke = () => controller.abort();
export const host = {
  current: () => ({ account: "clerk", session: "private-session", location: "private-location" }),
  signal: controller.signal, revalidation: { changes, pending: () => pending },
};
