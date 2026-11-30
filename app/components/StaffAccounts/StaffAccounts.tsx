"use client";

import type { StaffUser } from "../shared/types";
import { useStaffAccounts } from "./StaffAccounts.hooks";

export function StaffAccounts({ user }: { user: StaffUser }) {
  const staff = useStaffAccounts(user);
  return (
    <div className="staff-settings">
      <section className="panel settings-section">
        <div className="settings-section-title">
          <span>06</span>
          <div>
            <h3>Accounts</h3>
            <p>
              Administrators beheren alles. Hosts kunnen spelers bekijken en inchecken en wedstrijduitslagen invoeren of
              corrigeren.
            </p>
          </div>
        </div>
        {staff.error && <p className="settings-message error">{staff.error}</p>}
        {staff.notice && <p className="settings-message success">{staff.notice}</p>}
        <div className="staff-list">
          {staff.accounts.length === 0 ? (
            <div className="empty-state">Nog geen accounts.</div>
          ) : (
            staff.accounts.map((account) => {
              const self = account.id === user.id;
              return (
                <article key={account.id}>
                  <div>
                    <strong>
                      {account.name}
                      {self && " (jij)"}
                    </strong>
                    <span>
                      {account.email} · {account.role === "administrator" ? "Administrator" : "Host"}
                    </span>
                    <small>
                      {account.last_login_at
                        ? `Laatst ingelogd: ${new Date(account.last_login_at.replace(" ", "T")).toLocaleString("nl-NL")}`
                        : "Nog niet ingelogd"}
                      {account.active_sessions > 0 &&
                        ` · ${account.active_sessions} ${account.active_sessions === 1 ? "actieve sessie" : "actieve sessies"}`}
                    </small>
                  </div>
                  <span className={`status ${account.is_active ? "paid" : "pending"}`}>
                    {account.is_active ? "Actief" : "Inactief"}
                  </span>
                  {!self && (
                    <div className="row-actions">
                      {account.is_active && account.active_sessions > 0 ? (
                        <button className="secondary" onClick={() => staff.revokeSessions(account)}>
                          Uitloggen
                        </button>
                      ) : null}
                      <button className="secondary" onClick={() => staff.toggle(account)}>
                        {account.is_active ? "Deactiveren" : "Activeren"}
                      </button>
                    </div>
                  )}
                </article>
              );
            })
          )}
        </div>
      </section>
      <section className="panel settings-section">
        <div className="settings-section-title">
          <span>＋</span>
          <div>
            <h3>Account uitnodigen</h3>
            <p>De persoonlijke activatielink is 24 uur geldig.</p>
          </div>
        </div>
        <form className="staff-invite-form" onSubmit={staff.invite}>
          <label>
            Naam
            <input required value={staff.name} onChange={(event) => staff.setName(event.target.value)} />
          </label>
          <label>
            E-mailadres
            <input required type="email" value={staff.email} onChange={(event) => staff.setEmail(event.target.value)} />
          </label>
          <label>
            Rol
            <select
              value={staff.role}
              onChange={(event) => staff.setRole(event.target.value === "administrator" ? "administrator" : "host")}
            >
              <option value="host">Host</option>
              <option value="administrator">Administrator</option>
            </select>
          </label>
          <button className="primary" disabled={staff.busy}>
            {staff.busy ? "Uitnodigen…" : "Uitnodiging versturen"}
          </button>
        </form>
        {staff.invitations.length > 0 && (
          <div className="pending-invitations">
            <strong>Openstaande uitnodigingen</strong>
            {staff.invitations.map((invitation) => (
              <span key={invitation.id}>
                <span>
                  {invitation.name} · {invitation.email} ·{" "}
                  {invitation.role === "administrator" ? "Administrator" : "Host"} · geldig tot{" "}
                  {new Date(invitation.expires_at.replace(" ", "T")).toLocaleString("nl-NL")}
                </span>
                <button type="button" className="secondary" onClick={() => staff.revokeInvitation(invitation)}>
                  Intrekken
                </button>
              </span>
            ))}
          </div>
        )}
      </section>
    </div>
  );
}
