import { beforeEach, describe, expect, it } from "vitest";
import {
  cachedStaffUser,
  clearStaffCache,
  offlineStaffUser,
  rememberStaffUser,
  sessionConfirmed,
  staffFeedKey,
} from "./staffCache";
import type { StaffUser } from "./types";

const host: StaffUser = { id: 7, name: "Host Zeven", email: "host@example.nl", role: "host", csrf_token: "secret" };
const feed = (key: string) => `matchpoint:feed:${key}`;

describe("staffCache", () => {
  beforeEach(() => window.localStorage.clear());

  it("remembers who is logged in without the email address or security token", () => {
    rememberStaffUser(host);
    expect(cachedStaffUser()).toEqual({ id: 7, name: "Host Zeven", role: "host" });
    expect(JSON.stringify(window.localStorage)).not.toMatch(/secret|host@example/);
    const offline = offlineStaffUser(cachedStaffUser()!);
    expect(sessionConfirmed(offline)).toBe(false);
    expect(sessionConfirmed(host)).toBe(true);
  });

  it("clears staff feeds and the identity on logout, and leaves public feeds alone", () => {
    rememberStaffUser(host);
    window.localStorage.setItem(feed(staffFeedKey(7, 1, "matches")), "{}");
    window.localStorage.setItem(feed(staffFeedKey(7, 1, "schedule")), "{}");
    window.localStorage.setItem(feed("live"), "{}");
    clearStaffCache();
    expect(Object.keys(window.localStorage)).toEqual([feed("live")]);
    expect(cachedStaffUser()).toBeNull();
  });

  it("clears the previous user's data when someone else logs in on the same device", () => {
    rememberStaffUser(host);
    window.localStorage.setItem(feed(staffFeedKey(7, 1, "matches")), "{}");
    rememberStaffUser({ ...host, id: 8, name: "Andere Host" });
    expect(window.localStorage.getItem(feed(staffFeedKey(7, 1, "matches")))).toBeNull();
    expect(cachedStaffUser()?.id).toBe(8);
    // The same user again keeps their cache.
    window.localStorage.setItem(feed(staffFeedKey(8, 1, "matches")), "{}");
    rememberStaffUser({ ...host, id: 8, name: "Andere Host" });
    expect(window.localStorage.getItem(feed(staffFeedKey(8, 1, "matches")))).toBe("{}");
  });
});
