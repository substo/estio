"use client";
const user = { id: "clerk" };
const session = {
  id: "private-session",
  status: "active",
  actor: null,
  user,
  expireAt: new Date(Date.now() + 3600_000),
};
const client = {
  user,
  session,
  loaded: true,
  status: "ready",
  isSignedIn: true,
  on() {},
  off() {},
  addListener(listener: (resources: { user: typeof user; session: typeof session }) => void) {
    listener({ user, session });
    return () => {};
  },
};
export const useAuth = () => ({
  isLoaded: true,
  isSignedIn: true,
  userId: user.id,
  sessionId: session.id,
  actor: null,
});
export const useClerk = () => client;
