"use client";

import React, { useCallback, useEffect, useState } from "react";
import {
  getMyRedemptions,
  getMyStarEntries,
  getMyStars,
  getMyTopScorerWeeklyHistory,
} from "@/app/services/starsService";
import StudentStarsView from "@/components/stars/StudentStarsView";

export default function StudentLeaderboardPage() {
  const [summaryData, setSummaryData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const loadMyStars = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await getMyStars();
      setSummaryData(res?.data || null);
    } catch (err) {
      setError(err?.response?.data?.detail || "Unable to load your achievements.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadMyStars();
  }, [loadMyStars]);

  return (
    <StudentStarsView
      summaryData={summaryData}
      fetchEntriesFn={getMyStarEntries}
      fetchRedemptionsFn={getMyRedemptions}
      fetchLeaderboardHistoryFn={getMyTopScorerWeeklyHistory}
      canRequestRedeem={true}
      showTopScorerBoard={true}
      boardRole="student"
      onSummaryUpdated={setSummaryData}
      loading={loading}
      error={error}
      onRetry={loadMyStars}
      title="Leaderboard Gamification"
      subtitle="Complete Full Length and Practice tests to collect stars and unlock milestones."
    />
  );
}
