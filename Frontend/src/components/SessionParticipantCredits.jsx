"use client";

import React from "react";
import dayjs from "dayjs";

/**
 * Displays credit consumption and session-scoped credit history (extra charges / refunds)
 * for a single participant inside Tutoring Session Details.
 */
export default function SessionParticipantCredits({
  participant,
  fallbackCharged = 0,
  compact = false,
}) {
  if (!participant) return null;

  const initialCharged =
    participant.initial_credits_charged ??
    participant.credits_charged ??
    fallbackCharged;
  const extraUsed = Number(participant.extra_credits_used || 0);
  const refunded = Number(participant.credits_refunded || 0);
  const netCharged =
    participant.net_credits_charged ??
    Math.max(0, Number(initialCharged || 0) + extraUsed - refunded);
  const history = Array.isArray(participant.session_credit_history)
    ? participant.session_credit_history
    : [];

  const showActivityBox = history.length > 0;

  return (
    <div className={compact ? "space-y-1.5 mt-2" : "space-y-2 pt-1"}>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-600">
        <span>
          {compact ? "Charged:" : "Credits charged:"}{" "}
          <strong className="text-gray-900">{initialCharged}</strong> credits
        </span>

        {extraUsed > 0 && (
          <span className="text-amber-700 font-medium">
            Extra used: <strong>+{extraUsed}</strong> credits
          </span>
        )}

        {refunded > 0 && (
          <span className="text-emerald-700 font-medium">
            Refunded: <strong>+{refunded}</strong> credits
          </span>
        )}

        {(extraUsed > 0 || refunded > 0) && (
          <span className="text-gray-800 font-semibold">
            Net charged: <strong>{netCharged}</strong> credits
          </span>
        )}
      </div>

      {showActivityBox && (
        <div className="rounded-lg border border-gray-200/80 bg-white px-3 py-2 space-y-1">
          <div className="text-[11px] font-semibold text-gray-500">
            Session Credit Activity
          </div>
          <div className="divide-y divide-gray-100">
            {history.map((item) => {
              const amt = Number(item.amount || 0);
              const isRefund = amt > 0;
              return (
                <div
                  key={item.id}
                  className="py-1 first:pt-0 last:pb-0 flex items-center justify-between gap-3 text-[11px]"
                >
                  <div className="min-w-0 text-gray-600 truncate">
                    {item.created_at && (
                      <span className="text-gray-400 mr-1.5">
                        {dayjs(item.created_at).format("DD MMM, hh:mm A")} ·
                      </span>
                    )}
                    <span className="text-gray-700">
                      {item.reason || item.entry_type_display || item.entry_type}
                    </span>
                  </div>
                  <span
                    className={`font-semibold whitespace-nowrap ${
                      isRefund ? "text-emerald-700" : "text-rose-700"
                    }`}
                  >
                    {isRefund ? `+${amt}` : amt} credits
                  </span>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
