"use client";

import { useModalDismiss } from "../Modal/Modal.hooks";
import type { CorrectionImpact } from "../shared/types";
import type { PendingResult } from "./Matches.hooks";
import { roundLabel } from "./Matches.hooks";

export function MatchWinnerModal({
  pending,
  impact,
  impactLoading,
  roundCount,
  busy,
  close,
  confirm,
  setWalkoverWinner,
}: {
  pending: PendingResult;
  impact: CorrectionImpact[];
  impactLoading: boolean;
  roundCount: number;
  busy: boolean;
  close: () => void;
  confirm: () => void;
  setWalkoverWinner: (winnerId: number) => void;
}) {
  useModalDismiss(close);
  const { match, action, winnerId } = pending;
  const nameOf = (id: number | null) =>
    id === match.player_one_id ? match.player_one_name : id === match.player_two_id ? match.player_two_name : null;
  const winnerName = nameOf(winnerId);
  const correcting = action !== "clear" && match.winner_id !== null && match.winner_id !== winnerId;
  const label =
    action === "clear"
      ? "UITSLAG WISSEN"
      : action === "walkover"
        ? "WALKOVER"
        : correcting
          ? "UITSLAG CORRIGEREN"
          : "WINNAAR BEVESTIGEN";
  const title =
    action === "clear"
      ? `Uitslag van ${roundLabel(match.round_number, roundCount).toLowerCase()} · W${match.bracket_position} wissen?`
      : action === "walkover" && !winnerName
        ? "Wie gaat door zonder te spelen?"
        : action === "walkover"
          ? `${winnerName} gaat door via walkover?`
          : `${winnerName} wint de wedstrijd?`;
  const clearedResults = impact.filter((entry) => entry.clears_result);
  const ready = action === "clear" || winnerId !== null;
  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <div
        className="modal-card match-confirm-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="winner-confirm-title"
      >
        <div className="modal-header">
          <div>
            <p>{label}</p>
            <h2 id="winner-confirm-title">{title}</h2>
          </div>
          <button type="button" className="modal-close" onClick={close} aria-label="Sluiten">
            ×
          </button>
        </div>
        {action === "walkover" ? (
          <div className="walkover-choices">
            {[match.player_one_id, match.player_two_id].map((id) => (
              <button
                type="button"
                key={id}
                className={winnerId === id ? "active" : ""}
                onClick={() => id !== null && setWalkoverWinner(id)}
              >
                {nameOf(id)} gaat door
              </button>
            ))}
          </div>
        ) : action === "winner" ? (
          <div className="winner-confirm-player">
            <span>✓</span>
            <div>
              <strong>{winnerName}</strong>
              <small>
                Wedstrijd {match.bracket_position} · ronde {match.round_number}
              </small>
            </div>
          </div>
        ) : null}
        {(correcting || action === "clear") && (
          <div className="winner-warning">
            {impactLoading ? (
              "Gevolgen voor latere rondes worden bekeken…"
            ) : impact.length === 0 ? (
              action === "clear" ? (
                `De winnaar ${match.winner_name ?? ""} wordt weer uit deze wedstrijd gehaald.`
              ) : (
                "Er zijn geen latere uitslagen die hiervan afhangen."
              )
            ) : (
              <>
                {clearedResults.length > 0
                  ? `${clearedResults.length} latere ${clearedResults.length === 1 ? "uitslag wordt" : "uitslagen worden"} gewist:`
                  : "De speler wordt weer uit de volgende wedstrijd gehaald:"}
                <ul className="match-impact">
                  {impact.map((entry) => (
                    <li key={entry.id}>
                      {roundLabel(entry.round_number, roundCount)} · W{entry.bracket_position}
                      {entry.clears_result ? " — uitslag gewist" : " — plek wordt leeg"}
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        )}
        <div className="modal-actions">
          <button type="button" className="secondary" onClick={close}>
            Annuleren
          </button>
          <button
            type="button"
            className={`primary ${action === "clear" || clearedResults.length > 0 ? "danger" : ""}`}
            onClick={confirm}
            disabled={busy || !ready || impactLoading}
          >
            {busy
              ? "Opslaan…"
              : action === "clear"
                ? "Uitslag wissen"
                : action === "walkover"
                  ? "Walkover vastleggen"
                  : correcting
                    ? "Uitslag corrigeren"
                    : "Winnaar bevestigen"}
          </button>
        </div>
      </div>
    </div>
  );
}
