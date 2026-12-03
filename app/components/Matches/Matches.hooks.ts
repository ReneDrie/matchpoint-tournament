"use client";

import { useEffect, useMemo, useState } from "react";
import { API_URL } from "../shared/config";
import type { CorrectionImpact, MatchesData, StaffUser, TournamentMatch } from "../shared/types";
import { sessionConfirmed, staffFeedKey } from "../shared/staffCache";
import { useDisplayServiceWorker } from "../shared/useDisplayServiceWorker";
import { usePolledResource } from "../shared/usePolledResource";

/** A save without an answer within this time counts as not confirmed. */
const SAVE_TIMEOUT_MS = 15_000;

export const OFFLINE_MESSAGE = "Je bent offline. Uitslagen kun je invoeren zodra de verbinding terug is.";
export const UNCONFIRMED_MESSAGE =
  "De uitslag is niet bevestigd: de verbinding viel weg. Zodra er weer verbinding is, wordt deze wedstrijd opnieuw gecontroleerd.";

/** A save that got no answer: a network error or a timeout, not a refusal by the server. */
function isConnectionFailure(cause: unknown) {
  return (
    cause instanceof TypeError ||
    (cause instanceof DOMException && (cause.name === "TimeoutError" || cause.name === "AbortError"))
  );
}

export function roundLabel(round: number, roundCount: number) {
  if (round === roundCount) return "Finale";
  if (round === roundCount - 1) return "Halve finale";
  if (round === roundCount - 2) return "Kwartfinale";
  return `Ronde ${round}`;
}

export type MatchAction = "winner" | "walkover" | "clear";

/**
 * What the user is about to change. `match` is a snapshot taken when the dialog opened: its
 * winner is sent as the expected state, so a result changed elsewhere in the meantime is refused.
 */
export type PendingResult = { match: TournamentMatch; action: MatchAction; winnerId: number | null };

const EMPTY: MatchesData = { matches: [], round_count: 0, results_open: true };

export function useMatches(tournamentId: number, user: StaffUser) {
  // Keeps this page loadable without network (public/display-sw.js).
  useDisplayServiceWorker();
  // Results entered on another device appear within 10 seconds (shared poller: sequential,
  // slower while hidden, backoff after errors). A failed refresh keeps the last known state.
  // The last state is kept on this device (per user and edition) and shown read-only offline.
  const feed = usePolledResource<MatchesData>(`${API_URL}/api/admin/matches?tournament_id=${tournamentId}`, {
    credentials: "include",
    cacheKey: staffFeedKey(user.id, tournamentId, "matches"),
    errorMessage: "Wedstrijden konden niet worden geladen.",
  });
  const data = feed.data ?? EMPTY;
  const [chosenRound, setRound] = useState(1);
  const round = data.round_count && chosenRound > data.round_count ? data.round_count : chosenRound;
  const [selected, setSelected] = useState<PendingResult | null>(null);
  const [impact, setImpact] = useState<CorrectionImpact[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [submitError, setSubmitError] = useState("");
  const [notice, setNotice] = useState("");
  // Matches whose save got no answer, with the time it failed. A match stays locked until a
  // refresh that was sent after that moment shows the server's actual state.
  const [failedSaves, setFailedSaves] = useState<Record<number, number>>({});
  const online = feed.status === "live" && !feed.fromCache;
  const writable = online && sessionConfirmed(user);
  const isUnconfirmed = (matchId: number) => {
    const failedAt = failedSaves[matchId];
    return failedAt !== undefined && !(online && feed.requestedAt !== null && feed.requestedAt > failedAt);
  };
  // Background refresh errors are only shown while nothing has loaded yet.
  const loadError = feed.data === null ? feed.error : "";
  const unconfirmedIds = Object.keys(failedSaves).map(Number).filter(isUnconfirmed);
  // Messages disappear once they are no longer true.
  const error = (submitError === UNCONFIRMED_MESSAGE && unconfirmedIds.length === 0 ? "" : submitError) || loadError;
  const visibleNotice =
    (notice === OFFLINE_MESSAGE && writable) || (notice === UNCONFIRMED_MESSAGE && unconfirmedIds.length === 0)
      ? ""
      : notice;
  const loading = feed.status === "loading" && feed.data === null;

  // Show which later results a correction or clear removes, before the user confirms.
  const needsImpact =
    selected !== null &&
    selected.match.winner_id !== null &&
    (selected.action === "clear" || (selected.winnerId !== null && selected.winnerId !== selected.match.winner_id));
  const impactMatchId = needsImpact ? selected.match.id : null;
  useEffect(() => {
    if (impactMatchId === null) return;
    let active = true;
    fetch(`${API_URL}/api/admin/matches/${impactMatchId}/correction-impact`, { credentials: "include" })
      .then((response) => response.json())
      .then((result) => {
        if (active) setImpact(Array.isArray(result.impact) ? result.impact : []);
      })
      .catch(() => {
        if (active) setImpact([]);
      });
    return () => {
      active = false;
      setImpact(null);
    };
  }, [impactMatchId]);

  const visible = useMemo(() => data.matches.filter((match) => match.round_number === round), [data.matches, round]);
  const completed = data.matches.filter((match) => match.status === "complete").length;

  function open(match: TournamentMatch, action: MatchAction, winnerId: number | null = null) {
    if (!data.results_open || !match.player_one_id || !match.player_two_id) return;
    if (match.player_one_is_bye || match.player_two_is_bye) return;
    // Nothing is queued offline: a tap only explains why it does nothing.
    if (!writable) {
      setNotice(OFFLINE_MESSAGE);
      return;
    }
    if (isUnconfirmed(match.id)) {
      setNotice(UNCONFIRMED_MESSAGE);
      return;
    }
    setNotice("");
    setSubmitError("");
    setSelected({ match: { ...match }, action, winnerId });
  }

  async function submit() {
    if (!selected) return;
    if (selected.action !== "clear" && !selected.winnerId) return;
    setBusy(true);
    setSubmitError("");
    const path = selected.action === "clear" ? "clear" : "winner";
    const body =
      selected.action === "clear"
        ? { expected_winner_id: selected.match.winner_id }
        : {
            winner_id: selected.winnerId,
            expected_winner_id: selected.match.winner_id,
            result_type: selected.action === "walkover" ? "walkover" : "played",
          };
    try {
      const response = await fetch(`${API_URL}/api/admin/matches/${selected.match.id}/${path}`, {
        method: "POST",
        credentials: "include",
        signal: AbortSignal.timeout(SAVE_TIMEOUT_MS),
        headers: { "Content-Type": "application/json", "X-CSRF-Token": user.csrf_token },
        body: JSON.stringify(body),
      });
      const result = await response.json();
      // A refused change comes with the current state: show it, so the user can decide again.
      if (Array.isArray(result.matches)) feed.replace(result);
      if (!response.ok) {
        setSelected(null);
        throw new Error(result.error ?? "De uitslag kon niet worden opgeslagen.");
      }
      setSelected(null);
    } catch (cause) {
      if (isConnectionFailure(cause)) {
        // Saved or not is unknown: lock the match and check it again with the next refresh.
        const matchId = selected.match.id;
        setFailedSaves((current) => ({ ...current, [matchId]: Date.now() }));
        setSelected(null);
        setSubmitError(UNCONFIRMED_MESSAGE);
        feed.refresh();
        return;
      }
      setSubmitError(cause instanceof Error ? cause.message : "De uitslag kon niet worden opgeslagen.");
    } finally {
      setBusy(false);
    }
  }

  return {
    data,
    round,
    setRound,
    visible,
    selected,
    impact: needsImpact ? (impact ?? []) : [],
    impactLoading: needsImpact && impact === null,
    loading,
    busy,
    error,
    completed,
    choose: (match: TournamentMatch, winnerId: number | null) => open(match, "winner", winnerId),
    walkover: (match: TournamentMatch) => open(match, "walkover"),
    clear: (match: TournamentMatch) => open(match, "clear"),
    setWalkoverWinner: (winnerId: number) => setSelected((current) => (current ? { ...current, winnerId } : current)),
    submit,
    closeConfirm: () => setSelected(null),
    reload: feed.refresh,
    status: feed.status,
    fromCache: feed.fromCache,
    receivedAt: feed.receivedAt,
    writable,
    notice: visibleNotice,
    isUnconfirmed,
  };
}
