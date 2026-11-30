"use client";

import { useEffect, useRef, useState } from "react";
import { API_URL } from "../shared/config";

type PaymentResult = {
  status: string;
  registration_status: string;
  player_name: string;
  tournament_name: string;
  amount: string;
};

const FIRST_DELAY_MS = 3_000;
const MAX_DELAY_MS = 30_000;
const OPEN_STATUSES = ["creating", "open", "pending", "authorized"];

/**
 * Polls the stored payment status with a growing interval (3 s up to 30 s), pauses while the tab is
 * hidden and stops once the payment is decided. The API asks Mollie at most once per 30 seconds.
 */
export function usePaymentConfirmation(token: string) {
  const [payment, setPayment] = useState<PaymentResult | null>(null);
  const [error, setError] = useState(token ? "" : "De betaallink ontbreekt.");
  const [checking, setChecking] = useState(false);
  const checkNow = useRef<() => void>(() => undefined);

  useEffect(() => {
    if (!token) return;
    let active = true;
    let settled = false;
    let delay = FIRST_DELAY_MS;
    let timer: ReturnType<typeof setTimeout> | undefined;

    const load = async () => {
      clearTimeout(timer);
      setChecking(true);
      try {
        const response = await fetch(`${API_URL}/api/payments/status?token=${encodeURIComponent(token)}`);
        const result = await response.json();
        if (!active) return;
        if (!response.ok) {
          settled = true;
          setError(result.error ?? "De betaalstatus kon niet worden opgehaald.");
          return;
        }
        setError("");
        setPayment(result.payment);
        settled = !OPEN_STATUSES.includes(result.payment.status);
      } catch {
        // Network hiccup: keep the last status and try again on the next tick.
      } finally {
        if (active) setChecking(false);
      }
      if (active && !settled && document.visibilityState === "visible") {
        timer = setTimeout(load, delay);
        delay = Math.min(MAX_DELAY_MS, Math.round(delay * 1.5));
      }
    };
    const restart = () => {
      if (settled) return;
      delay = FIRST_DELAY_MS;
      void load();
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") restart();
      else clearTimeout(timer);
    };

    checkNow.current = restart;
    void load();
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      active = false;
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [token]);

  return { payment, error, checking, refresh: () => checkNow.current() };
}
