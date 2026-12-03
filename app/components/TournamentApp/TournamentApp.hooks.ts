"use client";

import { useCallback, useEffect, useState } from "react";
import { API_URL } from "../shared/config";
import { routeHref, viewFromPath, viewRoutes } from "../shared/routing";
import {
  cachedStaffUser,
  clearStaffCache,
  offlineStaffUser,
  rememberStaffUser,
  sessionConfirmed,
} from "../shared/staffCache";
import { REQUEST_TIMEOUT_MS } from "../shared/usePolledResource";
import type { ListedPlayer, Navigate, Sponsor, SponsorTier, StaffUser, TournamentConfig, View } from "../shared/types";

export function useTournamentApp(initialView: View) {
  const [view, setView] = useState<View>(initialView);
  const [tournament, setTournament] = useState<TournamentConfig | null>(null);
  const [user, setUserState] = useState<StaffUser | null>(null);
  const [authLoading, setAuthLoading] = useState(true);
  const [playerRows, setPlayerRows] = useState<ListedPlayer[]>([]);
  const [sponsors, setSponsors] = useState<Sponsor[]>([]);
  const [sponsorTiers, setSponsorTiers] = useState<SponsorTier[]>([]);
  const [playersLoading, setPlayersLoading] = useState(true);

  async function loadPublicTournament() {
    const response = await fetch(`${API_URL}/api/public/tournament`);
    if (response.ok) {
      setTournament((await response.json()).tournament);
      return;
    }
    if (user?.role === "administrator") {
      const adminResponse = await fetch(`${API_URL}/api/admin/tournaments/${tournament?.id ?? 1}`, {
        credentials: "include",
      });
      if (adminResponse.ok) {
        const settings = (await adminResponse.json()).tournament;
        setTournament((current) => ({
          ...settings,
          confirmed_players: current?.confirmed_players ?? 0,
          active_courts: current?.active_courts ?? 0,
          registration_available: false,
          registration_full: current?.registration_full ?? false,
        }));
      }
    }
  }

  const navigate: Navigate = (nextView, event) => {
    if (event && (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)) return;
    event?.preventDefault();
    const href = routeHref(viewRoutes[nextView]);
    if (window.location.pathname !== href) window.history.pushState({}, "", href);
    setView(nextView);
    window.scrollTo({ top: 0, behavior: "auto" });
  };

  async function loadPlayers() {
    if (!user) return;
    setPlayersLoading(true);
    const response = await fetch(`${API_URL}/api/admin/players`, { credentials: "include" });
    if (response.ok) setPlayerRows((await response.json()).players);
    setPlayersLoading(false);
  }

  async function loadSponsors() {
    if (!user || user.role !== "administrator") return;
    const response = await fetch(`${API_URL}/api/admin/sponsors`, { credentials: "include" });
    if (response.ok) {
      const result = await response.json();
      setSponsors(result.sponsors);
      setSponsorTiers(result.tiers);
    }
  }

  async function reloadCrm() {
    await Promise.all([loadPlayers(), loadSponsors()]);
  }

  const setUser = useCallback((next: StaffUser | null) => {
    if (next && sessionConfirmed(next)) rememberStaffUser(next);
    setUserState(next);
  }, []);

  /**
   * Asks the server who is logged in. Without a connection the user remembered on this device
   * is restored read-only (no security token), so the event-day screens can show their cached
   * data; an answer from the server always wins, and a rejected session clears the device.
   */
  const checkSession = useCallback(async () => {
    try {
      // A swallowed request must not keep the app on its loading screen: give up and go offline.
      const response = await fetch(`${API_URL}/api/auth/me`, {
        credentials: "include",
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      if (response.ok) {
        setUser((await response.json()).user);
        return;
      }
      if (response.status === 401 || response.status === 403) {
        clearStaffCache();
        setUserState(null);
        return;
      }
      throw new Error(`HTTP ${response.status}`);
    } catch {
      const cached = cachedStaffUser();
      setUserState((current) => current ?? (cached ? offlineStaffUser(cached) : null));
    }
  }, [setUser]);

  useEffect(() => {
    fetch(`${API_URL}/api/public/tournament`)
      .then(async (response) => {
        if (response.ok) setTournament((await response.json()).tournament);
      })
      .catch(() => undefined);
    void Promise.resolve()
      .then(checkSession)
      .finally(() => setAuthLoading(false));
  }, [checkSession]);

  // A user restored offline is confirmed with the server as soon as the connection is back.
  const offlineSession = user !== null && !sessionConfirmed(user);
  useEffect(() => {
    if (!offlineSession) return;
    const retry = () => void checkSession();
    window.addEventListener("online", retry);
    const timer = window.setInterval(retry, 15_000);
    return () => {
      window.removeEventListener("online", retry);
      window.clearInterval(timer);
    };
  }, [offlineSession, checkSession]);

  useEffect(() => {
    const handlePopState = () => setView(viewFromPath(window.location.pathname));
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, []);

  useEffect(() => {
    if (!user) return;
    fetch(`${API_URL}/api/admin/players`, { credentials: "include" })
      .then(async (response) => {
        if (response.ok) setPlayerRows((await response.json()).players);
      })
      .catch(() => undefined)
      .finally(() => setPlayersLoading(false));
    if (user.role === "administrator")
      fetch(`${API_URL}/api/admin/sponsors`, { credentials: "include" })
        .then(async (response) => {
          if (response.ok) {
            const result = await response.json();
            setSponsors(result.sponsors);
            setSponsorTiers(result.tiers);
          }
        })
        .catch(() => undefined);
  }, [user]);

  async function logout() {
    // The device is cleared first: logging out must leave no player data behind, also offline.
    clearStaffCache();
    if (user && sessionConfirmed(user))
      await fetch(`${API_URL}/api/auth/logout`, {
        method: "POST",
        credentials: "include",
        headers: { "X-CSRF-Token": user.csrf_token },
      }).catch(() => undefined);
    setUserState(null);
    setPlayerRows([]);
    setSponsors([]);
    setSponsorTiers([]);
  }

  return {
    view,
    tournament,
    user,
    setUser,
    authLoading,
    playerRows,
    sponsors,
    sponsorTiers,
    playersLoading,
    navigate,
    loadPublicTournament,
    loadPlayers,
    loadSponsors,
    reloadCrm,
    logout,
  };
}
