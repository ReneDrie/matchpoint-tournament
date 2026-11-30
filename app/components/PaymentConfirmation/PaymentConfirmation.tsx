"use client";

import { Brand } from "../Brand/Brand";
import { usePaymentConfirmation } from "./PaymentConfirmation.hooks";

export function PaymentConfirmation({ token }: { token: string }) {
  const { payment, error, checking, refresh } = usePaymentConfirmation(token);
  const confirmed = payment?.registration_status === "confirmed";
  const refundRequired = payment?.registration_status === "refund_required";
  const failed = payment && ["failed", "canceled", "expired"].includes(payment.status);
  return (
    <div className="payment-confirmation-page">
      <Brand />
      <section className="registration-card payment-confirmation-card">
        {error ? (
          <>
            <p className="kicker">BETALING</p>
            <h1>Status niet beschikbaar</h1>
            <p className="form-error">{error}</p>
          </>
        ) : !payment ? (
          <>
            <p className="kicker">BETALING CONTROLEREN</p>
            <h1>Even geduld…</h1>
            <p className="muted">We controleren de betaalstatus bij Mollie.</p>
          </>
        ) : confirmed ? (
          <>
            <span className="confirmation-icon">✓</span>
            <p className="kicker">INSCHRIJVING BEVESTIGD</p>
            <h1>Je bent erbij, {payment.player_name}!</h1>
            <p className="muted">
              Je betaling van {payment.amount} is ontvangen. We hebben een bevestiging gestuurd naar je e-mailadres.
            </p>
          </>
        ) : refundRequired ? (
          <>
            <p className="kicker">BETALING ONTVANGEN</p>
            <h1>Het toernooi is inmiddels vol</h1>
            <p className="muted">
              Je betaling kwam binnen nadat je gereserveerde plek was verlopen, en alle plekken zijn nu bezet. De
              organisatie betaalt je inschrijfgeld terug en neemt contact met je op.
            </p>
          </>
        ) : failed ? (
          <>
            <p className="kicker">BETALING NIET VOLTOOID</p>
            <h1>De betaling is niet gelukt</h1>
            <p className="muted">
              Je inschrijving is nog niet bevestigd. Start de inschrijving opnieuw om nogmaals te proberen.
            </p>
            <a className="primary confirmation-link" href="../">
              Terug naar inschrijven
            </a>
          </>
        ) : (
          <>
            <p className="kicker">BETALING WORDT VERWERKT</p>
            <h1>We wachten op Mollie</h1>
            <p className="muted">Deze pagina vernieuwt de status automatisch. Je hoeft niets te doen.</p>
            <button type="button" className="secondary confirmation-link" onClick={refresh} disabled={checking}>
              {checking ? "Status controleren…" : "Status nu controleren"}
            </button>
          </>
        )}
      </section>
    </div>
  );
}
