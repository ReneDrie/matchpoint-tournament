"use client";

import { useEffect, useState } from "react";
import type { FormEvent } from "react";
import { API_URL } from "../shared/config";
import type { StaffAccount, StaffInvitation, StaffUser } from "../shared/types";

export function useStaffAccounts(user: StaffUser) {
  const [accounts, setAccounts] = useState<StaffAccount[]>([]);
  const [invitations, setInvitations] = useState<StaffInvitation[]>([]);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [role, setRole] = useState<"host" | "administrator">("host");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  async function load() {
    const response = await fetch(`${API_URL}/api/admin/staff`, { credentials: "include" });
    if (response.ok) {
      const result = await response.json();
      setAccounts(result.users);
      setInvitations(result.invitations);
    }
  }
  useEffect(() => {
    void fetch(`${API_URL}/api/admin/staff`, { credentials: "include" }).then(async (response) => {
      if (response.ok) {
        const result = await response.json();
        setAccounts(result.users);
        setInvitations(result.invitations);
      }
    });
  }, []);
  async function invite(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    setNotice("");
    const response = await fetch(`${API_URL}/api/auth/invitations`, {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": user.csrf_token },
      body: JSON.stringify({ name, email, role }),
    });
    const result = await response.json();
    if (!response.ok) {
      setError(result.error ?? "Uitnodigen is niet gelukt.");
      setBusy(false);
      return;
    }
    setName("");
    setEmail("");
    setRole("host");
    setNotice(
      result.email_status === "sent"
        ? "De uitnodiging is verstuurd."
        : result.accept_url
          ? `Uitnodiging klaargezet. Lokale testlink: ${result.accept_url}`
          : "De uitnodiging staat klaar voor verzending.",
    );
    setBusy(false);
    await load();
  }
  async function mutate(path: string, method: "PATCH" | "DELETE", body: object | null, fallback: string) {
    setError("");
    setNotice("");
    const response = await fetch(`${API_URL}${path}`, {
      method,
      credentials: "include",
      headers: { "Content-Type": "application/json", "X-CSRF-Token": user.csrf_token },
      body: body === null ? undefined : JSON.stringify(body),
    });
    const result = await response.json();
    if (!response.ok) {
      setError(result.error ?? fallback);
      return false;
    }
    await load();
    return true;
  }
  async function toggle(account: StaffAccount) {
    const activate = !account.is_active;
    if (!activate && !window.confirm(`${account.name} deactiveren? Alle sessies worden direct beëindigd.`)) return;
    if (
      await mutate(
        `/api/admin/staff/${account.id}`,
        "PATCH",
        { is_active: activate },
        "Account wijzigen is niet gelukt.",
      )
    ) {
      setNotice(activate ? `${account.name} is weer actief.` : `${account.name} is gedeactiveerd.`);
    }
  }
  async function revokeSessions(account: StaffAccount) {
    if (!window.confirm(`${account.name} op alle apparaten uitloggen? Het account blijft actief.`)) return;
    if (await mutate(`/api/admin/staff/${account.id}/sessions`, "DELETE", null, "Uitloggen is niet gelukt.")) {
      setNotice(`${account.name} is op alle apparaten uitgelogd.`);
    }
  }
  async function revokeInvitation(invitation: StaffInvitation) {
    if (!window.confirm(`De uitnodiging voor ${invitation.email} intrekken? De link werkt daarna niet meer.`)) return;
    if (await mutate(`/api/admin/staff/invitations/${invitation.id}`, "DELETE", null, "Intrekken is niet gelukt.")) {
      setNotice(`De uitnodiging voor ${invitation.email} is ingetrokken.`);
    }
  }
  return {
    accounts,
    invitations,
    name,
    setName,
    email,
    setEmail,
    role,
    setRole,
    busy,
    error,
    notice,
    invite,
    toggle,
    revokeSessions,
    revokeInvitation,
  };
}
