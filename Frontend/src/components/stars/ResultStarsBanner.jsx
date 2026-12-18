"use client";

import React, { useEffect, useState } from "react";
import Link from "next/link";
import { useParams, usePathname } from "next/navigation";
import { StarFilled } from "@ant-design/icons";
import { getStarAwardStatus } from "@/app/services/starsService";
// TEMP [BACKDOOR_SESSION_GATE 2026-12-09] - Respect backdoor session gate on result banner
import { useGlobalContext } from "@/context/store";

export default function ResultStarsBanner({ testSubmissionId, practiceTestId }) {
  const params = useParams();
  const pathname = usePathname();
  const { canAccessSessionModules } = useGlobalContext();
  const [award, setAward] = useState(null);

  const isStudentRoute = pathname?.includes("/tstp/student/");
  const studentId = params?.id;

  useEffect(() => {
    if (!canAccessSessionModules) return;
    if (!isStudentRoute) return;
    if (!testSubmissionId && !practiceTestId) return;

    let cancelled = false;
    let retryTimer = null;
    let attempts = 0;
    const maxAttempts = 4;

    const fetchStatus = () => {
      attempts += 1;
      getStarAwardStatus(
        testSubmissionId
          ? { test_submission_id: testSubmissionId }
          : { practice_test_id: practiceTestId }
      )
        .then((res) => {
          if (cancelled) return;
          if (res?.data?.awarded && res?.data?.stars_earned > 0) {
            setAward(res.data);
          } else if (attempts < maxAttempts) {
            retryTimer = setTimeout(fetchStatus, 1500);
          }
        })
        .catch(() => {
          // Non-blocking: silently ignore any failure on result screen
        });
    };

    fetchStatus();

    return () => {
      cancelled = true;
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [canAccessSessionModules, isStudentRoute, testSubmissionId, practiceTestId]);

  if (!canAccessSessionModules || !isStudentRoute || !award) {
    return null;
  }

  const breakdownItems = Array.isArray(award.breakdown)
    ? award.breakdown.filter((item) => item && item.stars > 0)
    : [];

  return (
    <div
      role="status"
      aria-live="polite"
      className="mb-4 rounded-xl border border-amber-300 bg-gradient-to-r from-amber-50 to-orange-50 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 shadow-sm"
    >
      <div className="flex items-start gap-2.5">
        <span className="w-8 h-8 rounded-full bg-amber-100 flex items-center justify-center flex-shrink-0 mt-0.5">
          <StarFilled style={{ color: "#F59E0B", fontSize: 16 }} aria-hidden="true" />
        </span>
        <div>
          <div className="text-sm font-bold text-gray-900">
            You earned +{award.stars_earned} star{award.stars_earned === 1 ? "" : "s"}!
          </div>
          {breakdownItems.length > 0 ? (
            <ul className="mt-1 mb-0 pl-4 list-disc space-y-0.5 text-xs text-gray-800">
              {breakdownItems.map((item, idx) => (
                <li key={`${item.component || "item"}-${idx}`}>
                  <span>{item.label}: </span>
                  <strong className="text-gray-900 tabular-nums">
                    +{item.stars} star{item.stars === 1 ? "" : "s"}
                  </strong>
                </li>
              ))}
            </ul>
          ) : award.rule_label ? (
            <div className="text-xs text-gray-800 mt-0.5">{award.rule_label}</div>
          ) : null}
        </div>
      </div>
      {studentId ? (
        <Link
          href={`/tstp/student/${studentId}/leaderboard`}
          className="text-xs font-semibold text-amber-800 hover:underline whitespace-nowrap"
        >
          View leaderboard gamification →
        </Link>
      ) : null}
    </div>
  );
}
