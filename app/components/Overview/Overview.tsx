import { roundLabel } from "../Matches/Matches.hooks";
import { API_URL } from "../shared/config";
import type { ListedPlayer, Navigate, OverviewData, TournamentConfig } from "../shared/types";
import { usePolledResource } from "../shared/usePolledResource";

/** Stored times are UTC; show them in local time. */
function localTime(value: string) {
  return new Date(`${value.replace(" ", "T")}Z`).toLocaleTimeString("nl-NL", { hour: "2-digit", minute: "2-digit" });
}

function Stat({
  value,
  label,
  note,
  badge,
  accent,
}: {
  value: string;
  label: string;
  note: string;
  badge: string;
  accent?: boolean;
}) {
  return (
    <div className={`stat-card ${accent ? "accent" : ""}`}>
      <div className="stat-top">
        <span className="stat-icon">{accent ? "↗" : "•"}</span>
        <span className="trend">{badge}</span>
      </div>
      <strong>{value}</strong>
      <p>{label}</p>
      <small>{note}</small>
    </div>
  );
}

export function Overview({
  setView,
  players,
  tournament,
}: {
  setView: Navigate;
  players: ListedPlayer[];
  tournament: TournamentConfig | null;
}) {
  const confirmed = players.filter((player) => player.registration_status === "confirmed").length;
  const capacity = tournament?.capacity ?? 32;
  const roundCount = Math.log2(capacity);
  const occupancy = Math.round((confirmed / capacity) * 100);
  const publicSpots = tournament?.public_spots_available ?? Math.max(0, capacity - confirmed);
  const reservedSponsorSpots = tournament?.sponsor_reserved_spots ?? 0;
  const start = tournament ? new Date(tournament.starts_at.replace(" ", "T")) : new Date("2027-06-26T11:00:00");
  const deadline = tournament
    ? new Date(tournament.registration_deadline_at.replace(" ", "T")).toLocaleDateString("nl-NL", {
        day: "numeric",
        month: "long",
        year: "numeric",
      })
    : "26 juni 2027";
  const overview = usePolledResource<OverviewData>(
    `${API_URL}/api/admin/overview?tournament_id=${tournament?.id ?? 1}`,
    {
      credentials: "include",
      errorMessage: "Het overzicht kon niet worden geladen.",
    },
  );
  const matches = overview.data?.matches;
  const played = matches?.completed ?? 0;
  const total = matches && matches.total > 0 ? matches.total : capacity - 1;
  const rounds = matches && matches.round_count > 0 ? matches.round_count : roundCount;
  const currentRound =
    matches?.current_round ?? (matches && matches.total > 0 && played === matches.total ? rounds : 1);
  const firstRoundMatches = capacity / 2;
  return (
    <>
      <section className="stats">
        <Stat
          value={String(confirmed)}
          label="Betaalde deelnemers"
          note={`${reservedSponsorSpots} sponsorplek${reservedSponsorSpots === 1 ? "" : "ken"} nog gereserveerd`}
          badge={`Nog ${publicSpots} publieke plekken`}
          accent
        />
        <Stat
          value={`${occupancy}%`}
          label="Bezetting"
          note={`Inschrijven sluit ${deadline}`}
          badge={tournament?.registration_available ? "Inschrijving open" : "Inschrijving gesloten"}
        />
        <Stat
          value={String(tournament?.active_courts ?? 2)}
          label="Actieve banen"
          note="Beheerbaar via instellingen"
          badge="Beschikbaar"
        />
        <Stat
          value={String(firstRoundMatches)}
          label="Wedstrijden ronde 1"
          note={`Toernooi start om ${start.toLocaleTimeString("nl-NL", { hour: "2-digit", minute: "2-digit" })} uur`}
          badge="Nog te plannen"
        />
      </section>
      <section className="overview-grid">
        <div className="panel upcoming">
          <div className="panel-title">
            <div>
              <p>LIVE OPERATIE</p>
              <h2>Eerstvolgende wedstrijden</h2>
            </div>
            <button onClick={() => setView("matches")}>Alle wedstrijden →</button>
          </div>
          {overview.data && overview.data.upcoming.length > 0 ? (
            <ol className="overview-upcoming">
              {overview.data.upcoming.map((match) => (
                <li key={match.id}>
                  <time>{localTime(match.scheduled_at)}</time>
                  <span>
                    <strong>
                      {match.player_one_name ?? "Nog onbekend"} – {match.player_two_name ?? "nog onbekend"}
                    </strong>
                    <br />
                    <small>
                      {roundLabel(match.round_number, rounds)} · W{match.bracket_position}
                    </small>
                  </span>
                  <small>{match.court_name ?? "Baan volgt"}</small>
                </li>
              ))}
            </ol>
          ) : (
            <div className="empty-state">
              <strong>Nog geen wedstrijden gepland</strong>
              <span>Wedstrijden verschijnen hier zodra de loting is gepubliceerd en de planning is gemaakt.</span>
            </div>
          )}
        </div>
        <div className="panel progress">
          <div className="panel-title">
            <div>
              <p>TOERNOOI VOORTGANG</p>
              <h2>{rounds} rondes naar de winnaar</h2>
            </div>
          </div>
          <div className="rounds">
            {Array.from({ length: rounds }, (_, index) => (
              <span
                key={index}
                className={index + 1 < currentRound ? "done" : index + 1 === currentRound ? "current" : ""}
              />
            ))}
          </div>
          <div className="round-labels">
            <strong>{roundLabel(currentRound, rounds)}</strong>
            <span>Finale</span>
          </div>
          <div className="progress-big">
            <strong>{played}</strong>
            <span>
              van {total}
              <br />
              wedstrijden gespeeld
            </span>
          </div>
          <button className="secondary" onClick={() => setView("matches")}>
            Open wedstrijdbeheer
          </button>
        </div>
      </section>
      <section className="panel player-panel">
        <div className="panel-title">
          <div>
            <p>LAATSTE INSCHRIJVINGEN</p>
            <h2>Nieuwe deelnemers</h2>
          </div>
          <button onClick={() => setView("players")}>Alle deelnemers →</button>
        </div>
        {overview.data && overview.data.latest_registrations.length > 0 ? (
          <ol className="overview-latest">
            {overview.data.latest_registrations.map((player) => (
              <li key={player.id}>
                <span>
                  <strong>{player.name}</strong>
                  {player.player_number ? <small> · #{player.player_number}</small> : null}
                </span>
                <small>
                  {player.registration_status === "confirmed" ? "Betaald" : "Betaling open"} ·{" "}
                  {new Date(`${player.created_at.replace(" ", "T")}Z`).toLocaleString("nl-NL", {
                    day: "numeric",
                    month: "short",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </small>
              </li>
            ))}
          </ol>
        ) : (
          <div className="empty-state">
            <strong>Nog geen deelnemers</strong>
            <span>Nieuwe inschrijvingen verschijnen hier automatisch.</span>
          </div>
        )}
      </section>
    </>
  );
}
