"use client";

import { useEffect, useMemo, useState } from "react";
import type { FormEvent } from "react";
import { API_URL } from "../shared/config";
import type { EmailCampaign, EmailMessage, Player, StaffUser } from "../shared/types";

type RecipientFilter = "confirmed" | "all" | "checked_in";

export function useCommunications({
  user,
  tournamentId,
  players,
}: {
  user: StaffUser;
  tournamentId: number;
  players: Player[];
}) {
  const [filter, setFilter] = useState<RecipientFilter>("confirmed");
  const [selected, setSelected] = useState<number[]>([]);
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [messages, setMessages] = useState<EmailMessage[]>([]);
  const [campaigns, setCampaigns] = useState<EmailCampaign[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const eligible = useMemo(
    () =>
      players.filter((player) => {
        if (filter === "all") return ["confirmed", "payment_pending"].includes(player.registration_status);
        if (filter === "checked_in") return Boolean(player.checked_in_at);
        return player.registration_status === "confirmed";
      }),
    [players, filter],
  );
  const recipients = selected.length ? eligible.filter((player) => selected.includes(player.id)) : eligible;

  const fetchLog = (): Promise<{ messages: EmailMessage[]; campaigns?: EmailCampaign[] } | null> =>
    fetch(`${API_URL}/api/admin/emails?tournament_id=${tournamentId}`, { credentials: "include" }).then((response) =>
      response.ok ? response.json() : null,
    );
  const apply = (result: { messages: EmailMessage[]; campaigns?: EmailCampaign[] } | null) => {
    if (!result) return;
    setMessages(result.messages);
    setCampaigns(result.campaigns ?? []);
  };

  async function load() {
    apply(await fetchLog());
  }

  const sending = campaigns.some((campaign) => campaign.queued > 0);

  useEffect(() => {
    void fetchLog().then(apply);
    // fetchLog and apply only depend on tournamentId.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tournamentId]);

  // While a broadcast is being sent, follow its progress.
  useEffect(() => {
    if (!sending) return;
    const timer = window.setInterval(() => void fetchLog().then(apply), 15_000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sending, tournamentId]);

  function changeFilter(value: string) {
    setFilter(value as RecipientFilter);
    setSelected([]);
  }

  function toggle(id: number) {
    setSelected((current) => (current.includes(id) ? current.filter((value) => value !== id) : [...current, id]));
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    // Exactly the previewed recipients are sent; the server confirms how many remain eligible.
    const payload = {
      tournament_id: tournamentId,
      subject,
      body,
      filter,
      player_ids: recipients.map((player) => player.id),
    };
    const post = (extra: object) =>
      fetch(`${API_URL}/api/admin/emails/broadcast`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": user.csrf_token },
        body: JSON.stringify({ ...payload, ...extra }),
      });
    try {
      const previewResponse = await post({ preview: true });
      const preview = await previewResponse.json();
      if (!previewResponse.ok) throw new Error(preview.error ?? "Verzenden is niet gelukt.");
      const count = Number(preview.recipients);
      const skipped = recipients.length - count;
      const question = `E-mail versturen naar ${count} deelnemer${count === 1 ? "" : "s"}?${
        skipped > 0
          ? ` ${skipped} geselecteerde deelnemer${skipped === 1 ? " is" : "s zijn"} niet meer actief en ${skipped === 1 ? "krijgt" : "krijgen"} niets.`
          : ""
      }`;
      if (!window.confirm(question)) return;
      const response = await post({});
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "Verzenden is niet gelukt.");
      setNotice(
        `${result.recipients} e-mail${result.recipients === 1 ? " staat" : "s staan"} in de wachtrij en ${
          result.recipients === 1 ? "wordt" : "worden"
        } binnen enkele minuten verstuurd.`,
      );
      setSubject("");
      setBody("");
      setSelected([]);
      await load();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Verzenden is niet gelukt.");
    } finally {
      setBusy(false);
    }
  }

  return {
    filter,
    changeFilter,
    eligible,
    selected,
    toggle,
    recipients,
    subject,
    setSubject,
    body,
    setBody,
    messages,
    campaigns,
    busy,
    error,
    notice,
    submit,
  };
}
