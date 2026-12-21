"use client";

import React from "react";
import dayjs from "dayjs";
import { ClockCircleOutlined, ArrowRightOutlined } from "@ant-design/icons";

/**
 * Displays a dashboard alert banner above Areas of Improvement when a student
 * has gone more than 7 days without attempting a Practice Test.
 */
export default function PracticeInactivityAlert({ status, onStartPractice }) {
  if (!status || !status.show_alert || !status.duration_label) {
    return null;
  }

  const days = Number(status.inactive_days || 0);
  const hasAttempted = Boolean(status.has_attempted);
  const lastDateLabel = status.last_attempt_at
    ? dayjs(status.last_attempt_at).format("MMM D, YYYY")
    : null;

  // Match severity palette cleanly without loud contrast issues
  const isMonthPlus = days >= 28;
  const isMidRange = days >= 14 && days < 28;

  const containerStyle = isMonthPlus
    ? "border-red-200 bg-gradient-to-r from-red-50/90 via-white to-orange-50/50"
    : isMidRange
    ? "border-orange-200 bg-gradient-to-r from-orange-50/90 via-white to-amber-50/50"
    : "border-amber-200 bg-gradient-to-r from-amber-50/90 via-white to-yellow-50/40";

  const iconStyle = isMonthPlus
    ? "bg-red-100 text-red-600"
    : isMidRange
    ? "bg-orange-100 text-orange-600"
    : "bg-amber-100 text-amber-700";

  const badgeStyle = isMonthPlus
    ? "bg-red-100 text-red-800 border-red-200"
    : isMidRange
    ? "bg-orange-100 text-orange-900 border-orange-200"
    : "bg-amber-100 text-amber-900 border-amber-200";

  return (
    <div
      role="alert"
      className={`rounded-2xl border p-4 md:px-6 md:py-4 shadow-[0_2px_12px_rgba(15,23,42,0.04)] flex flex-col sm:flex-row sm:items-center justify-between gap-4 ${containerStyle}`}
    >
      <div className="flex items-start sm:items-center gap-3.5 min-w-0">
        <div
          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${iconStyle}`}
          aria-hidden="true"
        >
          <ClockCircleOutlined style={{ fontSize: 18 }} />
        </div>

        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-bold text-gray-900">
              Practice Test Reminder
            </span>
            <span
              className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold border ${badgeStyle}`}
            >
              {status.duration_label}
            </span>
          </div>

          <p className="mt-1 mb-0 text-xs sm:text-sm text-gray-700 leading-5">
            {hasAttempted ? (
              <>
                It has been{" "}
                <strong className="text-gray-900">{days} days</strong> since your
                last Practice Test
                {lastDateLabel ? ` (${lastDateLabel})` : ""}. Regular practice
                keeps your accuracy sharp.
              </>
            ) : (
              <>
                You haven&apos;t attempted any Practice Test yet (
                <strong className="text-gray-900">{days} days</strong> active).
                Start a quick practice session to build momentum.
              </>
            )}
          </p>
        </div>
      </div>

      {onStartPractice ? (
        <button
          type="button"
          onClick={onStartPractice}
          className="inline-flex items-center justify-center gap-2 shrink-0 rounded-xl bg-[#f59403] hover:bg-[#d97706] text-white text-xs sm:text-sm font-semibold px-4 py-2.5 border-0 shadow-sm transition cursor-pointer whitespace-nowrap"
        >
          <span>Start Practice Test</span>
          <ArrowRightOutlined style={{ fontSize: 12 }} aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}
