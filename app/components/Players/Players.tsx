"use client";

import type { ListedPlayer, Sponsor, StaffUser } from "../shared/types";
import { ManualPlayerModal } from "./ManualPlayerModal";
import { PlayerTable } from "./PlayerTable";
import { usePlayers } from "./Players.hooks";
import { WaitlistTable } from "./WaitlistTable";

export function Players({
  user,
  rows,
  sponsors,
  capacity,
  loading,
  reload,
}: {
  user: StaffUser;
  rows: ListedPlayer[];
  sponsors: Sponsor[];
  capacity: number;
  loading: boolean;
  reload: () => Promise<void>;
}) {
  const controller = usePlayers({ user, rows, reload });
  return (
    <>
      {user.role === "administrator" && (
        <div className="settings-tabs crm-tabs" role="tablist" aria-label="Deelnemersbeheer">
          <button
            type="button"
            role="tab"
            aria-selected={controller.activeTab === "players"}
            className={controller.activeTab === "players" ? "active" : ""}
            onClick={() => controller.selectTab("players")}
          >
            <strong>Deelnemers</strong>
            <span>Inschrijvingen en betalingen</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={controller.activeTab === "waitlist"}
            className={controller.activeTab === "waitlist" ? "active" : ""}
            onClick={() => controller.selectTab("waitlist")}
          >
            <strong>Wachtlijst</strong>
            <span>{controller.waitlist.filter((entry) => entry.status === "waiting").length} wachtend</span>
          </button>
        </div>
      )}
      {controller.error && <p className="inline-error">{controller.error}</p>}
      {controller.notice && <p className="settings-message success waitlist-notice">{controller.notice}</p>}
      {controller.activeTab === "players" ? (
        <section className="panel full">
          <div className="toolbar">
            <div className="search">
              ⌕{" "}
              <input
                value={controller.search}
                onChange={(event) => controller.setSearch(event.target.value)}
                placeholder={
                  user.role === "administrator"
                    ? "Zoek op naam, e-mail of bondsnummer"
                    : "Zoek op naam of telefoonnummer"
                }
              />
            </div>
            <select value={controller.status} onChange={(event) => controller.setStatus(event.target.value)}>
              <option value="all">Alle betaalstatussen</option>
              <option value="confirmed">Betaald</option>
              <option value="payment_pending">Betaling open</option>
              <option value="cancelled">Geannuleerd</option>
              <option value="refunded">Terugbetaald</option>
              <option value="refund_required">Terugbetaling nodig</option>
              <option value="expired">Verlopen</option>
            </select>
            {user.role === "administrator" && (
              <>
                <button className="secondary" onClick={() => controller.exportPlayers("csv")}>
                  ⇩ Exporteer CSV
                </button>
                <button className="secondary" onClick={() => controller.exportPlayers("xlsx")}>
                  ⇩ Exporteer Excel
                </button>
              </>
            )}
          </div>
          <div className="table-heading">
            <div>
              <p>
                {rows.length} VAN {capacity} PLEKKEN
              </p>
              <h2>Alle deelnemers</h2>
            </div>
            {user.role === "administrator" && (
              <button className="primary" onClick={() => controller.setManualOpen(true)}>
                ＋ Handmatig toevoegen
              </button>
            )}
          </div>
          {loading ? (
            <div className="empty-state">Deelnemers laden…</div>
          ) : (
            <PlayerTable
              rows={controller.filtered}
              onCheckIn={controller.checkIn}
              onEdit={user.role === "administrator" ? controller.edit : undefined}
            />
          )}
          <div className="pagination">
            <span>{controller.filtered.length} deelnemers zichtbaar</span>
          </div>
        </section>
      ) : (
        <section className="panel full">
          <div className="table-heading">
            <div>
              <p>INTERESSE BIJ EEN VOL TOERNOOI</p>
              <h2>Wachtlijst</h2>
            </div>
          </div>
          <WaitlistTable
            entries={controller.waitlist}
            loading={controller.waitlistLoading}
            invite={controller.invite}
            remove={controller.removeWaitlistEntry}
          />
        </section>
      )}
      {controller.manualOpen && (
        <ManualPlayerModal
          user={user}
          sponsors={sponsors}
          close={() => controller.setManualOpen(false)}
          saved={controller.playerSaved}
        />
      )}
      {controller.editingPlayer && (
        <ManualPlayerModal
          user={user}
          sponsors={sponsors}
          player={controller.editingPlayer}
          close={() => controller.setEditingPlayer(null)}
          saved={controller.playerSaved}
        />
      )}
    </>
  );
}
