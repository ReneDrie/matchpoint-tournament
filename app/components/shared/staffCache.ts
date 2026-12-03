import { CACHE_PREFIX } from "./usePolledResource";
import type { StaffUser } from "./types";

/**
 * What the staff app keeps on the device for event-day offline use: the last matches and
 * schedule (names, player numbers, courts and times) and who was logged in (id, name, role;
 * never the email address or security token). Everything is removed on logout, when the
 * session turns out to be gone, and when someone else logs in on the same device.
 */

const IDENTITY_KEY = "matchpoint:staff-user";
const STAFF_PREFIX = `${CACHE_PREFIX}staff:`;

export type CachedStaffUser = Pick<StaffUser, "id" | "name" | "role">;

/** Cache key for one staff feed, separate per user and edition. */
export function staffFeedKey(userId: number, tournamentId: number, feed: "matches" | "schedule") {
  return `staff:${userId}:${tournamentId}:${feed}`;
}

/** Removes every cached staff feed and the remembered identity. */
export function clearStaffCache() {
  try {
    const keys: string[] = [];
    for (let index = 0; index < window.localStorage.length; index++) {
      const key = window.localStorage.key(index);
      if (key && (key.startsWith(STAFF_PREFIX) || key === IDENTITY_KEY)) keys.push(key);
    }
    for (const key of keys) window.localStorage.removeItem(key);
  } catch {
    // Storage unavailable: nothing was stored either.
  }
}

/** Remembers who is logged in; a different user first clears the previous user's data. */
export function rememberStaffUser(user: StaffUser) {
  const previous = cachedStaffUser();
  if (previous && previous.id !== user.id) clearStaffCache();
  try {
    const identity: CachedStaffUser = { id: user.id, name: user.name, role: user.role };
    window.localStorage.setItem(IDENTITY_KEY, JSON.stringify(identity));
  } catch {
    // Without storage the app simply has no offline mode.
  }
}

export function cachedStaffUser(): CachedStaffUser | null {
  try {
    const raw = window.localStorage.getItem(IDENTITY_KEY);
    if (!raw) return null;
    const value = JSON.parse(raw) as CachedStaffUser;
    return typeof value.id === "number" && (value.role === "administrator" || value.role === "host") ? value : null;
  } catch {
    return null;
  }
}

/**
 * A user restored from the device while the server cannot be reached. It has no security
 * token, so nothing can be changed until the session is confirmed online again.
 */
export function offlineStaffUser(cached: CachedStaffUser): StaffUser {
  return { ...cached, email: "", csrf_token: "" };
}

/** Whether this user can change data now (false for a user restored offline). */
export function sessionConfirmed(user: StaffUser) {
  return user.csrf_token !== "";
}
