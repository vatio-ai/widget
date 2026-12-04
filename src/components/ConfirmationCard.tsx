import { useEffect, useState } from "react";
import type { ChatConfirmation } from "../lib/sdk";
import type { Copy } from "../lib/copy";

// Whether the card still takes a tap: waiting, and not past its time.
export function confirmationOpen(confirmation: ChatConfirmation, now: number = Date.now()): boolean {
  if (confirmation.status !== "pending") return false;
  return !confirmation.expires_at || Date.parse(confirmation.expires_at) > now;
}

// What the agent is about to do for the visitor, waiting for their own tap.
// Nothing happens until Confirm: the agent cannot press it, and a "yes" typed
// in the chat does not count. Once answered it stays, saying what came of it.
export function ConfirmationCard({ confirmation, answering, copy, onAnswer }: {
  confirmation: ChatConfirmation;
  answering?: "confirm" | "cancel";
  copy: Copy;
  onAnswer: (answer: "confirm" | "cancel") => void;
}) {
  const open = confirmationOpen(confirmation);
  // Redrawn when it lapses, so the buttons go without a reload.
  const [, lapsed] = useState(0);
  useEffect(() => {
    if (!open || !confirmation.expires_at) return;
    const wait = Date.parse(confirmation.expires_at) - Date.now();
    if (wait > 2 ** 31 - 1) return;
    const timer = setTimeout(() => lapsed((n) => n + 1), Math.max(0, wait) + 50);
    return () => clearTimeout(timer);
  }, [open, confirmation.expires_at]);

  const status = answering === "confirm" ? "confirming" : answering === "cancel" ? "cancelled" : confirmation.status;
  const line = statusLine(confirmation, status, copy);

  return (
    <section className={"confirm-card " + (open && !answering ? "open" : "closed")} data-status={status}>
      <p className="confirm-text">{confirmation.text}</p>
      {open && !answering ? (
        <div className="confirm-actions">
          <button type="button" className="confirm-yes" onClick={() => onAnswer("confirm")}>{copy.confirm}</button>
          <button type="button" className="confirm-no" onClick={() => onAnswer("cancel")}>{copy.cancel}</button>
        </div>
      ) : line ? (
        <p className="confirm-status" role="status">{line}</p>
      ) : null}
    </section>
  );
}

function statusLine(confirmation: ChatConfirmation, status: string, copy: Copy): string {
  switch (status) {
    case "pending": return confirmationOpen(confirmation) ? "" : copy.confirmExpired;
    case "confirming": return copy.confirming;
    case "confirmed": return confirmation.message || copy.confirmed;
    case "failed": return copy.confirmFailed;
    case "cancelled": return copy.confirmCancelled;
    case "expired": return copy.confirmExpired;
    default: return "";
  }
}
