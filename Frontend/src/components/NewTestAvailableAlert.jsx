"use client";

import React from "react";
import dayjs from "dayjs";
import { ArrowRightOutlined, FileTextOutlined } from "@ant-design/icons";

/**
 * Displays an on-page notification banner above Practice Test Reminder
 * whenever the student has unstarted, non-expired Full-Length tests assigned,
 * including a direct link to start the test.
 */
export default function NewTestAvailableAlert({ availableTests = [], onStartTest }) {
  if (!Array.isArray(availableTests) || availableTests.length === 0) {
    return null;
  }

  const newest = availableTests[0];
  const testTitle = newest?.test_name || newest?.name || "Full-Length Test";
  const assignedLabel = newest?.assigned_date
    ? dayjs(newest.assigned_date).format("MMM D, YYYY")
    : null;
  const count = availableTests.length;

  return (
    <div
      role="alert"
      className="rounded-2xl border border-gray-200 bg-white p-4 md:px-6 md:py-4 shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-4"
    >
      <style>{`
        @keyframes alertBadgeBlink {
          0%, 49% {
            background-color: #dc2626;
            color: #ffffff;
            border-color: #dc2626;
          }
          50%, 100% {
            background-color: #fef2f2;
            color: #b91c1c;
            border-color: #ef4444;
          }
        }
        .alert-badge-blink {
          animation: alertBadgeBlink 1.4s steps(1, end) infinite;
        }
      `}</style>
      <div className="flex items-start sm:items-center gap-3.5 min-w-0">
        <div
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-slate-100 text-slate-700"
          aria-hidden="true"
        >
          <FileTextOutlined style={{ fontSize: 18 }} />
        </div>

        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-bold text-gray-900">
              {count > 1 ? `${count} New Full Length Tests Available` : "New Full Length Test Available"}
            </span>
            <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-bold border border-red-500 alert-badge-blink">
              {count > 1 ? `${count} Assigned` : "Full Length Test Ready"}
            </span>
          </div>

          <p className="mt-1 mb-0 text-xs sm:text-sm text-gray-700 leading-5">
            {count > 1 ? (
              <>
                <strong className="text-gray-900">&ldquo;{testTitle}&rdquo;</strong> and{" "}
                {count - 1} more Full Length {count - 1 === 1 ? "test is" : "tests are"} ready to attempt.
              </>
            ) : (
              <>
                <strong className="text-gray-900">&ldquo;{testTitle}&rdquo;</strong> Full Length Test has been assigned
                and is ready to attempt{assignedLabel ? ` (Assigned ${assignedLabel})` : ""}.
              </>
            )}
          </p>
        </div>
      </div>

      {onStartTest ? (
        <button
          type="button"
          onClick={onStartTest}
          className="inline-flex items-center justify-center gap-2 shrink-0 rounded-xl bg-[#0071BC] hover:bg-[#005a96] text-white text-xs sm:text-sm font-semibold px-4 py-2.5 border-0 shadow-sm transition cursor-pointer whitespace-nowrap"
        >
          <span>Start Full Length Test</span>
          <ArrowRightOutlined style={{ fontSize: 12 }} aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}
