"use client";

import React, { useEffect, useState } from "react";
import {
  ArrowDownOutlined,
  ArrowRightOutlined,
  ArrowUpOutlined,
  FireFilled,
  StarFilled,
  TrophyOutlined,
} from "@ant-design/icons";
import { useRouter } from "next/navigation";
import LeaderboardRankBadge from "@/components/stars/LeaderboardRankBadge";
import {
  getMyStarEntries,
  getMyStars,
  getTopScorerBoard,
} from "@/app/services/starsService";

/**
 * Dedicated Leaderboard & Rewards section on the Student Dashboard,
 * placed directly after the Practice Test Reminder.
 * Soft, step-flow UI presenting Your Next Goal, Current Leaderboard Rank,
 * and Your Progress Journey with exact 1:1 parity against Leaderboard endpoints.
 */
export default function DashboardLeaderboardGoal({ studentId }) {
  const router = useRouter();
  const [summary, setSummary] = useState(null);
  const [board, setBoard] = useState(null);
  const [entriesData, setEntriesData] = useState(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let active = true;
    Promise.all([
      getMyStars().catch(() => null),
      getTopScorerBoard({ period: "weekly" }).catch(() => null),
      getMyStarEntries({ source: "ALL", page: 1, page_size: 3 }).catch(() => null),
    ])
      .then(([summaryRes, boardRes, entriesRes]) => {
        if (!active) return;
        setSummary(summaryRes?.data || null);
        setBoard(boardRes?.data || null);
        setEntriesData(entriesRes?.data || null);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  if (loading || !summary) {
    return null;
  }

  // Your Next Goal counts (exact match with StudentStarsView)
  const earnedStars = Number(summary.balance ?? 0);
  const redeemGoal = Number(summary.max_stars ?? 5000);
  const starsNeeded = Number(
    summary.stars_to_go ?? Math.max(0, redeemGoal - earnedStars)
  );
  const progressPercent = Math.min(
    100,
    Math.max(0, Number(summary.progress_percent ?? 0))
  );
  const goalReached = Boolean(summary.redeem_enabled) || starsNeeded === 0;

  // Milestones & Achievements counts (exact match with StudentStarsView)
  const milestones = Array.isArray(summary.milestones) ? summary.milestones : [];
  const unlockedMilestones = milestones.filter((m) => m.unlocked).length;
  const totalAchievementEntries = Number(entriesData?.count ?? 0);
  const recentAchievements = Array.isArray(entriesData?.results)
    ? entriesData.results.slice(0, 3)
    : [];

  // Rank, Movement & Streak (exact match with TopScorerBoard)
  const myStanding = board?.my_standing || null;
  const currentRank = myStanding?.rank ?? null;
  const previousRank = myStanding?.previous_rank ?? null;
  const rankChange = myStanding?.rank_change ?? null;
  const rankDirection = myStanding?.rank_direction || "none";
  const weekStars = Number(myStanding?.stars ?? 0);
  const weekTestsCount = Number(myStanding?.tests_count ?? 0);
  const streakWeeks = Number(myStanding?.streak_weeks ?? 0);
  const periodLabel = board?.period_label || "This Week";

  const renderMovementLine = () => {
    if (rankDirection === "up" && rankChange > 0) {
      return (
        <span className="inline-flex items-center gap-1.5 text-sm font-medium text-emerald-700">
          <ArrowUpOutlined aria-hidden="true" />
          <span>
            Improved by {rankChange} {rankChange === 1 ? "rank" : "ranks"}
            {previousRank ? ` (from #${previousRank} last week)` : ""}
          </span>
        </span>
      );
    }
    if (rankDirection === "down") {
      return (
        <span className="inline-flex items-center gap-1.5 text-sm font-medium text-red-600">
          <ArrowDownOutlined aria-hidden="true" />
          <span>
            {rankChange
              ? `Dropped by ${Math.abs(rankChange)} ${
                  Math.abs(rankChange) === 1 ? "rank" : "ranks"
                }${previousRank ? ` (from #${previousRank} last week)` : ""}`
              : `Dropped from #${previousRank} last week`}
          </span>
        </span>
      );
    }
    if (rankDirection === "same" && currentRank) {
      return (
        <span className="text-sm font-medium text-slate-700">
          No change — held Rank #{currentRank} from last week
        </span>
      );
    }
    if (rankDirection === "new" && currentRank) {
      return (
        <span className="text-sm font-medium text-blue-700">
          New entry on this week&apos;s leaderboard
        </span>
      );
    }
    return (
      <span className="text-sm font-medium text-slate-600">
        Complete a test this week to get ranked
      </span>
    );
  };

  const movementShortText = (() => {
    if (rankDirection === "up" && rankChange > 0) {
      return `Up ${rankChange} (#${previousRank} → #${currentRank})`;
    }
    if (rankDirection === "down") {
      return previousRank && currentRank
        ? `Down ${Math.abs(rankChange)} (#${previousRank} → #${currentRank})`
        : previousRank
        ? `Dropped (was #${previousRank})`
        : "Dropped";
    }
    if (rankDirection === "same" && currentRank) {
      return `Steady at #${currentRank}`;
    }
    if (rankDirection === "new" && currentRank) {
      return `New at #${currentRank}`;
    }
    return "No movement yet";
  })();

  return (
    <section
      aria-label="Leaderboard overview and progress journey"
      className="rounded-2xl border border-gray-100 bg-white p-5 shadow-sm md:p-6 space-y-5"
    >
      {/* Section Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-start sm:items-center gap-3.5">
          <div>
            <h2 className="text-2xl font-bold tracking-tight text-gray-900">
              Your Next Goal &amp; Progress Journey
            </h2>
            <p className="text-sm text-slate-500 m-0 mt-0.5">
              Live leaderboard summary — star target, current rank, streak, and test achievements.
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => router.push(`/tstp/student/${studentId}/leaderboard`)}
          className="inline-flex items-center justify-center gap-2 shrink-0 px-4 py-2 rounded-xl border border-amber-200 bg-white/90 hover:bg-amber-50 text-amber-900 text-xs sm:text-sm font-medium cursor-pointer transition shadow-[0_1px_4px_rgba(15,23,42,0.04)]"
        >
          <span>{goalReached ? "Redeem in leaderboard" : "View leaderboard"}</span>
          <ArrowRightOutlined style={{ fontSize: 12 }} aria-hidden="true" />
        </button>
      </div>

      {/* 1. Process-Style 3-Step Star Goal Flow (Stars Earned -> Total Redeem Goal -> Stars Needed) */}
      <div className="space-y-3.5">
        <div className="flex flex-col md:flex-row items-stretch md:items-center gap-3">
          {/* Step 1: Stars Earned */}
          <div className="flex-1 rounded-2xl border border-slate-200/75 bg-white/95 p-5 shadow-[0_2px_12px_rgba(15,23,42,0.03)]">
            <div className="text-sm font-medium text-slate-600">
              Stars earned
            </div>
            <div className="mt-2.5 flex items-baseline gap-2">
              <StarFilled style={{ color: "#F59E0B", fontSize: 24 }} aria-hidden="true" />
              <span className="text-3xl md:text-4xl font-bold text-slate-900 tabular-nums leading-none">
                {earnedStars.toLocaleString()}
              </span>
              <span className="text-sm font-medium text-slate-500">stars</span>
            </div>
            <div className="mt-2 text-xs text-slate-500">
              Your current redeemable balance
            </div>
          </div>

          {/* Connector 1 */}
          <div className="flex items-center justify-center shrink-0" aria-hidden="true">
            <span className="w-9 h-9 rounded-full bg-amber-50 border border-amber-200/80 text-amber-700 flex items-center justify-center">
              <span className="hidden md:inline-flex">
                <ArrowRightOutlined className="text-xs" />
              </span>
              <span className="inline-flex md:hidden">
                <ArrowDownOutlined className="text-xs" />
              </span>
            </span>
          </div>

          {/* Step 2: Stars Needed to Redeem */}
          <div className="flex-1 rounded-2xl border border-orange-200/70 bg-orange-50/35 p-5 shadow-[0_2px_12px_rgba(15,23,42,0.03)]">
            <div className="text-sm font-medium text-slate-600">
              {goalReached ? "Goal status" : "Stars needed to redeem"}
            </div>
            {goalReached ? (
              <>
                <div className="mt-2.5 text-2xl md:text-3xl font-bold text-emerald-700 leading-tight">
                  Ready to redeem
                </div>
                <div className="mt-2 text-xs text-emerald-700 font-medium">
                  You have reached the {redeemGoal.toLocaleString()} star target
                </div>
              </>
            ) : (
              <>
                <div className="mt-2.5 flex items-baseline gap-2">
                  <span className="text-3xl md:text-4xl font-bold text-orange-600 tabular-nums leading-none">
                    {starsNeeded.toLocaleString()}
                  </span>
                  <span className="text-sm font-medium text-slate-500">more stars</span>
                </div>
                <div className="mt-2 text-xs text-slate-500">
                  Remaining points to reach your goal
                </div>
              </>
            )}
          </div>

          {/* Connector 2 */}
          <div className="flex items-center justify-center shrink-0" aria-hidden="true">
            <span className="w-9 h-9 rounded-full bg-amber-50 border border-amber-200/80 text-amber-700 flex items-center justify-center">
              <span className="hidden md:inline-flex">
                <ArrowRightOutlined className="text-xs" />
              </span>
              <span className="inline-flex md:hidden">
                <ArrowDownOutlined className="text-xs" />
              </span>
            </span>
          </div>

          {/* Step 3: Total Redeem Goal */}
          <div className="flex-1 rounded-2xl border border-amber-200/70 bg-amber-50/35 p-5 shadow-[0_2px_12px_rgba(15,23,42,0.03)]">
            <div className="text-sm font-medium text-slate-600">
              Total redeem goal
            </div>
            <div className="mt-2.5 flex items-baseline gap-2">
              <span className="text-3xl md:text-4xl font-bold text-amber-700 tabular-nums leading-none">
                {redeemGoal.toLocaleString()}
              </span>
              <span className="text-sm font-medium text-slate-500">stars</span>
            </div>
            <div className="mt-2 text-xs text-slate-500">
              Target required to unlock rewards
            </div>
          </div>
        </div>

        {/* Soft Full-Width Progress Strip */}
        <div className="rounded-2xl border border-amber-200/60 bg-white/90 px-5 py-3.5 shadow-[0_1px_6px_rgba(15,23,42,0.02)]">
          <div className="flex items-center justify-between gap-2 text-xs sm:text-sm font-medium text-slate-700 mb-2">
            <span>
              {goalReached
                ? `Goal completed (${earnedStars.toLocaleString()} / ${redeemGoal.toLocaleString()} stars)`
                : `Progress to redeem goal (${earnedStars.toLocaleString()} / ${redeemGoal.toLocaleString()} stars)`}
            </span>
            <span className="text-amber-700 font-semibold tabular-nums">{progressPercent}%</span>
          </div>
          <div
            role="progressbar"
            aria-label="Progress toward star redemption goal"
            aria-valuemin={0}
            aria-valuemax={redeemGoal}
            aria-valuenow={earnedStars}
            className="h-2.5 w-full rounded-full bg-amber-100/80 overflow-hidden"
          >
            <div
              className="h-full rounded-full bg-gradient-to-r from-[#FBBF24] via-[#F59403] to-[#F97316] transition-all duration-500"
              style={{ width: `${progressPercent}%` }}
            />
          </div>
        </div>
      </div>

      {/* 2. Card-Free Rank Spotlight & Connected Journey Timeline */}
      <div className="border-t border-gray-100 pt-5 grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Open Rank Medallion & Movement (no nested card) */}
        <div className="lg:col-span-5 flex flex-col gap-4">
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-semibold text-slate-800">
              Current leaderboard rank
            </span>
            <span className="text-xs font-medium text-slate-500">
              {periodLabel}
            </span>
          </div>

          <div className="flex items-center gap-4">
            <div className="shrink-0 flex items-center justify-center">
              <LeaderboardRankBadge rank={currentRank} size={74} />
            </div>

            <div className="min-w-0">
              <div className="text-2xl font-semibold text-slate-900 tabular-nums leading-tight">
                {currentRank ? `Rank #${currentRank}` : "Unranked"}
              </div>
              <div className="mt-1 text-xs sm:text-sm text-slate-600 tabular-nums">
                <span className="font-semibold text-slate-800">
                  {weekStars.toLocaleString()}
                </span>{" "}
                stars ·{" "}
                <span className="font-semibold text-slate-800">{weekTestsCount}</span>{" "}
                {weekTestsCount === 1 ? "test" : "tests"} this week
              </div>
            </div>
          </div>

          <div className="border-l-2 border-amber-400 pl-3.5 py-0.5">
            <div className="text-xs font-medium text-slate-500 mb-0.5">
              Rank indicator
            </div>
            {renderMovementLine()}
          </div>
        </div>

        {/* Right: Connected Horizontal Progress Journey Track (no nested cards) */}
        <div className="lg:col-span-7 lg:border-l lg:border-gray-100 lg:pl-7 space-y-5">
          <div className="text-sm font-semibold text-slate-800">
            Your progress journey
          </div>

          {/* 3 Connected Timeline Checkpoints */}
          <div className="relative grid grid-cols-1 sm:grid-cols-3 gap-5">
            {/* Subtle connecting rail on desktop */}
            <div
              className="hidden sm:block absolute top-4 left-6 right-16 h-0.5 bg-amber-100"
              aria-hidden="true"
            />

            {/* Checkpoint 1: Active Streak */}
            <div className="relative flex sm:flex-col items-center sm:items-start gap-3 sm:gap-2">
              <div
                className={`relative z-10 w-8 h-8 rounded-full flex items-center justify-center border ${
                  streakWeeks > 0
                    ? "bg-orange-50 border-orange-200"
                    : "bg-slate-50 border-slate-200"
                }`}
                aria-hidden="true"
              >
                <FireFilled
                  style={{
                    color: streakWeeks > 0 ? "#EA580C" : "#9CA3AF",
                    fontSize: 14,
                  }}
                />
              </div>
              <div>
                <div className="text-xs font-medium text-slate-500">Active streak</div>
                <div className="text-base font-semibold text-slate-900 tabular-nums">
                  {streakWeeks} {streakWeeks === 1 ? "week" : "weeks"}
                </div>
              </div>
            </div>

            {/* Checkpoint 2: Achievements */}
            <div className="relative flex sm:flex-col items-center sm:items-start gap-3 sm:gap-2">
              <div
                className="relative z-10 w-8 h-8 rounded-full flex items-center justify-center bg-amber-50 border border-amber-200"
                aria-hidden="true"
              >
                <TrophyOutlined style={{ color: "#D97706", fontSize: 14 }} />
              </div>
              <div>
                <div className="text-xs font-medium text-slate-500">Achievements</div>
                <div className="text-base font-semibold text-slate-900 tabular-nums">
                  {totalAchievementEntries} {totalAchievementEntries === 1 ? "test" : "tests"}
                </div>
                {milestones.length > 0 ? (
                  <div className="text-[11px] text-slate-500">
                    {unlockedMilestones}/{milestones.length} milestones unlocked
                  </div>
                ) : null}
              </div>
            </div>

            {/* Checkpoint 3: Leaderboard Movement */}
            <div className="relative flex sm:flex-col items-center sm:items-start gap-3 sm:gap-2">
              <div
                className={`relative z-10 w-8 h-8 rounded-full flex items-center justify-center border ${
                  rankDirection === "up"
                    ? "bg-emerald-50 border-emerald-200 text-emerald-700"
                    : rankDirection === "down"
                    ? "bg-red-50 border-red-200 text-red-600"
                    : "bg-blue-50 border-blue-200 text-blue-700"
                }`}
                aria-hidden="true"
              >
                {rankDirection === "up" ? (
                  <ArrowUpOutlined style={{ fontSize: 13 }} />
                ) : rankDirection === "down" ? (
                  <ArrowDownOutlined style={{ fontSize: 13 }} />
                ) : (
                  <ArrowRightOutlined style={{ fontSize: 13 }} />
                )}
              </div>
              <div>
                <div className="text-xs font-medium text-slate-500">Movement</div>
                <div
                  className={`text-sm font-semibold leading-snug ${
                    rankDirection === "up"
                      ? "text-emerald-700"
                      : rankDirection === "down"
                      ? "text-red-600"
                      : "text-slate-800"
                  }`}
                >
                  {movementShortText}
                </div>
              </div>
            </div>
          </div>

          {/* Open Recent Achievements List (no cards) */}
          <div className="border-t border-gray-100 pt-3">
            <div className="text-xs font-medium text-slate-500 mb-2">
              Recent star achievements
            </div>
            {recentAchievements.length === 0 ? (
              <div className="text-xs text-slate-500">
                No test star achievements earned yet.
              </div>
            ) : (
              <div className="divide-y divide-gray-100">
                {recentAchievements.map((item) => (
                  <div
                    key={item.id}
                    className="py-1.5 flex items-center justify-between gap-3 text-xs sm:text-sm"
                  >
                    <span className="inline-flex items-center gap-2 min-w-0">
                      <StarFilled style={{ color: "#F59E0B", fontSize: 12 }} aria-hidden="true" />
                      <span className="truncate font-medium text-slate-700" title={item.test_name}>
                        {item.test_name}
                      </span>
                    </span>
                    <span className="shrink-0 font-semibold text-amber-700 tabular-nums">
                      {item.stars > 0 ? `+${item.stars}` : item.stars} stars
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </section>
  );
}
