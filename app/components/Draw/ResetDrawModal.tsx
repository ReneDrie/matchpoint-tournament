"use client";

import { useModalDismiss } from "../Modal/Modal.hooks";

export function ResetDrawModal({
  tournamentName,
  resultsCount,
  confirmation,
  setConfirmation,
  busy,
  close,
  reset,
}: {
  tournamentName: string;
  resultsCount: number;
  confirmation: string;
  setConfirmation: (value: string) => void;
  busy: boolean;
  close: () => void;
  reset: () => void;
}) {
  useModalDismiss(close);
  const matches = confirmation.trim() === tournamentName.trim();
  return (
    <div
      className="modal-backdrop"
      role="presentation"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) close();
      }}
    >
      <form
        className="modal-card reset-draw-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="reset-draw-title"
        onSubmit={(event) => {
          event.preventDefault();
          if (matches) reset();
        }}
      >
        <div className="modal-header">
          <div>
            <p>LOTING RESETTEN</p>
            <h2 id="reset-draw-title">Alle wedstrijden verwijderen?</h2>
          </div>
          <button type="button" className="modal-close" onClick={close} aria-label="Sluiten">
            ×
          </button>
        </div>
        <p className="winner-warning">
          {resultsCount === 0
            ? "Er zijn nog geen uitslagen ingevoerd."
            : `${resultsCount} ingevoerde ${resultsCount === 1 ? "uitslag gaat" : "uitslagen gaan"} definitief verloren.`}{" "}
          Alle wedstrijden, banen, tijden en automatische pauzes worden verwijderd. De indeling blijft als concept
          staan. Afgemelde spelers verliezen hun positie.
        </p>
        <label className="reset-draw-confirm">
          <span>
            Typ <strong>{tournamentName}</strong> om te bevestigen
          </span>
          <input autoFocus value={confirmation} onChange={(event) => setConfirmation(event.target.value)} />
        </label>
        <div className="modal-actions">
          <button type="button" className="secondary" onClick={close}>
            Annuleren
          </button>
          <button type="submit" className="primary danger" disabled={!matches || busy}>
            {busy ? "Resetten…" : "Loting resetten"}
          </button>
        </div>
      </form>
    </div>
  );
}
