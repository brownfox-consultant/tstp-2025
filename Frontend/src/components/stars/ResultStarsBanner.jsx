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
    getStarAwardStatus(
      testSubmissionId
        ? { test_submission_id: testSubmissionId }
        : { practice_test_id: practiceTestId }
    )
      .then((res) => {
        if (!cancelled && res?.data?.awarded && res?.data?.stars_earned > 0) {
          setAward(res.data);
        }
      })
      .catch(() => {
        // Non-blocking: silently ignore any failure on result screen
      });

    return () => {
      cancelled = true;
    };
  }, [canAccessSessionModules, isStudentRoute, testSubmissionId, practiceTestId]);

  if (!canAccessSessionModules || !isStudentRoute || !award) {
    return null;
  }

  return (
    <div
      role="status"
      aria-live="polite"
      className="mb-4 rounded-xl border border-amber-300 bg-gradient-to-r from-amber-50 to-orange-50 px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2 shadow-sm"
    >
      <div className="flex items-center gap-2.5">
        <span className="w-8 h-8 rounded-full bg-amber-100 flex items-center justify-center flex-shrink-0">
          <StarFilled style={{ color: "#F59E0B", fontSize: 16 }} aria-hidden="true" />
        </span>
        <div>
          <div className="text-sm font-bold text-gray-900">
            You earned +{award.stars_earned} star{award.stars_earned === 1 ? "" : "s"}!
          </div>
          {award.rule_label ? (
            <div className="text-xs text-gray-800">{award.rule_label}</div>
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
