"use client";

import { useEffect, useMemo, useState } from "react";
import { API_URL } from "../shared/config";
import type { CorrectionImpact, MatchesData, StaffUser, TournamentMatch } from "../shared/types";
import { usePolledResource } from "../shared/usePolledResource";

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
  // Results entered on another device appear within 10 seconds (shared poller: sequential,
  // slower while hidden, backoff after errors). A failed refresh keeps the last known state.
  const feed = usePolledResource<MatchesData>(`${API_URL}/api/admin/matches?tournament_id=${tournamentId}`, {
    credentials: "include",
    errorMessage: "Wedstrijden konden niet worden geladen.",
  });
  const data = feed.data ?? EMPTY;
  const [chosenRound, setRound] = useState(1);
  const round = data.round_count && chosenRound > data.round_count ? data.round_count : chosenRound;
  const [selected, setSelected] = useState<PendingResult | null>(null);
  const [impact, setImpact] = useState<CorrectionImpact[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [submitError, setSubmitError] = useState("");
  // Background refresh errors are only shown while nothing has loaded yet.
  const error = submitError || (feed.data === null ? feed.error : "");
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
  };
}
