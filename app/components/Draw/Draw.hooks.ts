"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { API_URL } from "../shared/config";
import type { DrawData, DrawPlayer, DrawSlot, StaffUser } from "../shared/types";

const POSITIONS_PER_BLOCK = 32;

export function useDraw({ tournamentId, user }: { tournamentId: number; user: StaffUser }) {
  const [data, setData] = useState<DrawData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState(false);
  const [message, setMessage] = useState("");
  const [playerSearch, setPlayerSearch] = useState("");
  const [pickerSearch, setPickerSearch] = useState("");
  const [activePosition, setActivePosition] = useState<number | null>(null);
  const [block, setBlock] = useState(0);
  const [resetOpen, setResetOpen] = useState(false);
  const [resetConfirm, setResetConfirm] = useState("");
  const saveQueue = useRef<Promise<void>>(Promise.resolve());
  const pendingSaves = useRef(0);
  // The last state the server confirmed. Optimistic edits revert to this when a save fails, and
  // every save is based on its version so two editors cannot silently overwrite each other.
  const serverState = useRef<DrawData | null>(null);
  // Bumped when a save fails: saves queued before that were built on the reverted state.
  const generation = useRef(0);
  const batchFailed = useRef(false);

  function acceptServerState(result: DrawData) {
    serverState.current = result;
    setData(result);
  }

  useEffect(() => {
    let active = true;
    fetch(`${API_URL}/api/admin/tournaments/${tournamentId}/draw`, { credentials: "include" })
      .then(async (response) => ({ response, result: await response.json() }))
      .then(({ response, result }) => {
        if (!active) return;
        if (!response.ok) setError(result.error ?? "De loting kon niet worden geladen.");
        else acceptServerState(result);
        setLoading(false);
      })
      .catch(() => {
        if (active) {
          setError("De loting kon niet worden geladen.");
          setLoading(false);
        }
      });
    return () => {
      active = false;
    };
  }, [tournamentId]);

  const assignedIds = useMemo(
    () => new Set(data?.slots.filter((slot) => slot.player_id).map((slot) => slot.player_id as number) ?? []),
    [data?.slots],
  );
  const assignedCount = data?.slots.filter((slot) => slot.player_id !== null).length ?? 0;
  const byeCount = data?.slots.filter((slot) => slot.is_bye).length ?? 0;
  const emptyCount = data ? data.slots.length - assignedCount - byeCount : 0;
  const blocks = data ? Math.ceil(data.slots.length / POSITIONS_PER_BLOCK) : 1;
  const visibleSlots = data?.slots.slice(block * POSITIONS_PER_BLOCK, (block + 1) * POSITIONS_PER_BLOCK) ?? [];
  const published = data?.draw.status === "published";
  const activeSlot =
    activePosition === null ? null : (data?.slots.find((slot) => slot.position === activePosition) ?? null);
  const availablePlayers = data?.players.filter((player) => !assignedIds.has(player.id)) ?? [];
  const filteredPlayers = availablePlayers.filter((player) =>
    `${player.name} ${player.email} ${player.sponsor_name ?? ""}`.toLowerCase().includes(playerSearch.toLowerCase()),
  );

  function persist(nextSlots: DrawSlot[]) {
    if (pendingSaves.current === 0) batchFailed.current = false;
    pendingSaves.current += 1;
    setSaving(true);
    setSaved(false);
    setError("");
    setMessage("");
    const queuedIn = generation.current;
    const request = async () => {
      if (queuedIn !== generation.current) return;
      const response = await fetch(`${API_URL}/api/admin/tournaments/${tournamentId}/draw`, {
        method: "PUT",
        credentials: "include",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": user.csrf_token },
        body: JSON.stringify({
          // Read at send time: an earlier queued save may have advanced the version.
          version: serverState.current?.draw.version ?? 0,
          slots: nextSlots.map((slot) => ({ position: slot.position, player_id: slot.player_id, is_bye: slot.is_bye })),
        }),
      });
      const result = await response.json();
      if (!response.ok) {
        batchFailed.current = true;
        generation.current += 1;
        // A conflict or a published draw comes with the current server state: show that.
        if (result.slots && result.draw) acceptServerState(result);
        else if (serverState.current) setData(serverState.current);
        throw new Error(result.error ?? "De conceptloting kon niet worden opgeslagen.");
      }
      serverState.current = result;
      // Keep later optimistic edits on screen while their saves are still queued.
      setData((current) =>
        current && pendingSaves.current > 1 ? { ...current, draw: result.draw, players: result.players } : result,
      );
    };
    const queued = saveQueue.current
      .then(request)
      .catch((cause) => {
        setError(cause instanceof Error ? cause.message : "De conceptloting kon niet worden opgeslagen.");
        if (serverState.current) setData(serverState.current);
      })
      .finally(() => {
        pendingSaves.current -= 1;
        if (pendingSaves.current === 0) {
          setSaving(false);
          setSaved(!batchFailed.current);
        }
      });
    saveQueue.current = queued;
    return queued;
  }

  function refuseWhenPublished() {
    if (!published) return false;
    setError(
      "De loting is gepubliceerd en kan niet meer worden gewijzigd. Gebruik “Loting resetten” om opnieuw te beginnen.",
    );
    return true;
  }

  function updateSlot(position: number, assignment: { player?: DrawPlayer; isBye?: boolean }) {
    if (!data || refuseWhenPublished()) return;
    const nextSlots = data.slots.map((slot) =>
      slot.position === position
        ? {
            ...slot,
            player_id: assignment.player?.id ?? null,
            player: assignment.player ?? null,
            is_bye: Boolean(assignment.isBye),
          }
        : slot,
    );
    setData((current) => (current ? { ...current, slots: nextSlots } : current));
    setActivePosition(null);
    setPickerSearch("");
    void persist(nextSlots);
  }

  function assignFirstEmpty(player: DrawPlayer) {
    if (!data || refuseWhenPublished()) return;
    const empty = data.slots.find((slot) => slot.player_id === null && !slot.is_bye);
    if (!empty) return setError("Er zijn geen lege posities meer.");
    setBlock(Math.floor((empty.position - 1) / POSITIONS_PER_BLOCK));
    updateSlot(empty.position, { player });
  }

  function openSlot(position: number) {
    if (refuseWhenPublished()) return;
    setActivePosition(position);
    setPickerSearch("");
  }

  function fillEmptyWithByes() {
    if (!data || emptyCount === 0 || refuseWhenPublished()) return;
    if (!window.confirm(`Wil je de resterende ${emptyCount} posities als bye invullen?`)) return;
    const nextSlots = data.slots.map((slot) =>
      slot.player_id === null && !slot.is_bye ? { ...slot, is_bye: true } : slot,
    );
    setData((current) => (current ? { ...current, slots: nextSlots } : current));
    void persist(nextSlots);
  }

  function clearDraw() {
    if (!data || (assignedCount === 0 && byeCount === 0) || refuseWhenPublished()) return;
    if (!window.confirm("Weet je zeker dat je de volledige loting wilt leegmaken?")) return;
    const nextSlots = data.slots.map((slot) => ({ ...slot, player_id: null, player: null, is_bye: false }));
    setData((current) => (current ? { ...current, slots: nextSlots } : current));
    setBlock(0);
    void persist(nextSlots);
  }

  async function publish() {
    if (!data || emptyCount > 0 || published) return;
    if (!window.confirm(`Loting publiceren en ${data.slots.length / 2} wedstrijden voor ronde 1 aanmaken?`)) return;
    await saveQueue.current;
    setSaving(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(`${API_URL}/api/admin/tournaments/${tournamentId}/draw/publish`, {
        method: "POST",
        credentials: "include",
        headers: { "X-CSRF-Token": user.csrf_token },
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "Publiceren is niet gelukt.");
      acceptServerState(result);
      setMessage(`De loting is gepubliceerd. Ronde 1 bevat ${result.matches_created} wedstrijden.`);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Publiceren is niet gelukt.");
    } finally {
      setSaving(false);
    }
  }

  function openReset() {
    setResetConfirm("");
    setResetOpen(true);
  }

  async function reset() {
    if (!data || resetConfirm.trim() !== data.draw.tournament_name.trim()) return;
    setSaving(true);
    setError("");
    setMessage("");
    try {
      const response = await fetch(`${API_URL}/api/admin/tournaments/${tournamentId}/draw/reset`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": user.csrf_token },
        body: JSON.stringify({ confirm: resetConfirm }),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.error ?? "Resetten is niet gelukt.");
      acceptServerState(result);
      setResetOpen(false);
      const freed: number[] = result.freed_positions ?? [];
      setMessage(
        `De loting staat weer op concept. ${result.results_lost} uitslag(en) en alle wedstrijden zijn verwijderd.${
          freed.length ? ` Positie ${freed.join(", ")} is vrijgemaakt omdat die speler(s) zijn afgemeld.` : ""
        }`,
      );
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Resetten is niet gelukt.");
    } finally {
      setSaving(false);
    }
  }

  return {
    data,
    published,
    resetOpen,
    resetConfirm,
    setResetConfirm,
    openReset,
    closeReset: () => setResetOpen(false),
    reset,
    loading,
    error,
    saving,
    saved,
    message,
    playerSearch,
    setPlayerSearch,
    pickerSearch,
    setPickerSearch,
    activeSlot,
    assignedIds,
    assignedCount,
    byeCount,
    emptyCount,
    blocks,
    block,
    setBlock,
    visibleSlots,
    filteredPlayers,
    openSlot,
    updateSlot,
    assignFirstEmpty,
    fillEmptyWithByes,
    clearDraw,
    publish,
    closePicker: () => setActivePosition(null),
  };
}
