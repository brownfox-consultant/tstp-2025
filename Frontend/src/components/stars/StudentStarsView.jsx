"use client";

import React, { useCallback, useEffect, useMemo, useState } from "react";
import {
  Alert,
  Button,
  Empty,
  Modal,
  Pagination,
  Skeleton,
  Tag,
  Tooltip,
} from "antd";
import {
  CheckCircleFilled,
  GiftOutlined,
  InfoCircleOutlined,
  LockOutlined,
  ReloadOutlined,
  StarFilled,
  TrophyOutlined,
} from "@ant-design/icons";
import dayjs from "dayjs";

const SOURCE_TABS = [
  { key: "ALL", label: "All" },
  { key: "FULL_LENGTH", label: "Full length" },
  { key: "PRACTICE", label: "Practice" },
];

export default function StudentStarsView({
  summaryData,
  fetchEntriesFn,
  loading = false,
  error = null,
  onRetry,
  title = "Leaderboard Gamification",
  subtitle = "Earn stars by completing full length and practice tests.",
  extraHeaderActions = null,
}) {
  const [mounted, setMounted] = useState(false);
  const [prefersReducedMotion, setPrefersReducedMotion] = useState(false);
  const [displayBalance, setDisplayBalance] = useState(0);
  const [redeemModalOpen, setRedeemModalOpen] = useState(false);

  const [activeTab, setActiveTab] = useState("ALL");
  const [howToFlCategory, setHowToFlCategory] = useState("BOTH_SUBJECTS");
  const [entries, setEntries] = useState([]);
  const [entriesLoading, setEntriesLoading] = useState(false);
  const [entriesError, setEntriesError] = useState(null);
  const [page, setPage] = useState(1);
  const [pageSize] = useState(10);
  const [totalEntries, setTotalEntries] = useState(0);

  useEffect(() => {
    setMounted(true);
    if (typeof window !== "undefined" && window.matchMedia) {
      const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
      setPrefersReducedMotion(mq.matches);
      const listener = (e) => setPrefersReducedMotion(e.matches);
      mq.addEventListener?.("change", listener);
      return () => mq.removeEventListener?.("change", listener);
    }
  }, []);

  const targetBalance = summaryData?.balance ?? 0;

  useEffect(() => {
    if (!mounted) return;
    if (prefersReducedMotion || targetBalance === 0) {
      setDisplayBalance(targetBalance);
      return;
    }

    let frameId = null;
    const startVal = 0;
    const duration = 650;
    const startTime = performance.now();

    const step = (now) => {
      const progress = Math.min(1, (now - startTime) / duration);
      const eased = 1 - Math.pow(1 - progress, 3);
      setDisplayBalance(Math.round(startVal + (targetBalance - startVal) * eased));
      if (progress < 1) {
        frameId = requestAnimationFrame(step);
      }
    };

    frameId = requestAnimationFrame(step);
    return () => {
      if (frameId) cancelAnimationFrame(frameId);
    };
  }, [mounted, prefersReducedMotion, targetBalance]);

  const loadEntries = useCallback(
    async (tabKey = activeTab, pageNum = page) => {
      if (!fetchEntriesFn) return;
      setEntriesLoading(true);
      setEntriesError(null);
      try {
        const res = await fetchEntriesFn({
          source_type: tabKey === "ALL" ? undefined : tabKey,
          page: pageNum,
          page_size: pageSize,
        });
        const data = res?.data || {};
        setEntries(data.results || []);
        setTotalEntries(data.count || 0);
      } catch (err) {
        setEntriesError(
          err?.response?.data?.detail || "Unable to load star history right now."
        );
      } finally {
        setEntriesLoading(false);
      }
    },
    [fetchEntriesFn, activeTab, page, pageSize]
  );

  useEffect(() => {
    if (summaryData?.student_id) {
      loadEntries(activeTab, page);
    }
  }, [summaryData?.student_id, summaryData?.balance, activeTab, page, loadEntries]);

  const maxStars = summaryData?.max_stars ?? 5000;
  const progressPercent = summaryData?.progress_percent ?? 0;
  const starsToGo = summaryData?.stars_to_go ?? Math.max(0, maxStars - targetBalance);
  const redeemEnabled = targetBalance >= maxStars;
  const milestones = summaryData?.milestones || [];
  const nextMilestone = milestones.find((m) => !m.unlocked) || null;
  const totals = summaryData?.totals_by_source || {};
  const rulesSummary = summaryData?.rules_summary || {};

  const ringRadius = 46;
  const ringCircumference = 2 * Math.PI * ringRadius;
  const ringOffset =
    ringCircumference - (Math.min(100, Math.max(0, progressPercent)) / 100) * ringCircumference;

  const recentAchievements = useMemo(() => entries.slice(0, 3), [entries]);

  if (loading && !summaryData) {
    return (
      <div className="space-y-4">
        <Skeleton active paragraph={{ rows: 4 }} />
        <Skeleton active paragraph={{ rows: 6 }} />
      </div>
    );
  }

  if (error) {
    return (
      <Alert
        type="error"
        showIcon
        message="Unable to load stars"
        description={error}
        action={
          onRetry ? (
            <Button size="small" icon={<ReloadOutlined />} onClick={onRetry}>
              Retry
            </Button>
          ) : null
        }
      />
    );
  }

  if (!summaryData) {
    return null;
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
        <div>
          <h1 className="text-xl md:text-2xl font-bold text-gray-900 m-0 flex items-center gap-2">
            <StarFilled style={{ color: "#F59E0B" }} aria-hidden="true" />
            <span>{title}</span>
          </h1>
          {subtitle ? (
            <p className="text-sm text-gray-700 mt-1 mb-0">{subtitle}</p>
          ) : null}
        </div>
        {extraHeaderActions ? (
          <div className="flex items-center gap-2 flex-wrap">{extraHeaderActions}</div>
        ) : null}
      </div>

      {/* Hero Card */}
      <div
        className={`relative overflow-hidden rounded-2xl border border-amber-200 bg-gradient-to-br from-amber-50 via-white to-orange-50/70 p-5 md:p-6 shadow-sm ${
          !prefersReducedMotion && redeemEnabled ? "ring-2 ring-amber-300/70" : ""
        }`}
      >
        <div className="relative flex flex-col lg:flex-row lg:items-center gap-6">
          <div className="flex-1 min-w-0 flex flex-col sm:flex-row sm:items-center gap-5">
            {/* Progress Ring */}
            <div className="relative flex-shrink-0 w-28 h-28 flex items-center justify-center self-start sm:self-center">
              <svg
                className="w-28 h-28 -rotate-90"
                viewBox="0 0 112 112"
                aria-hidden="true"
              >
                <circle
                  cx="56"
                  cy="56"
                  r={ringRadius}
                  fill="none"
                  stroke="#FDE68A"
                  strokeWidth="10"
                />
                <circle
                  cx="56"
                  cy="56"
                  r={ringRadius}
                  fill="none"
                  stroke="#F59E0B"
                  strokeWidth="10"
                  strokeLinecap="round"
                  strokeDasharray={ringCircumference}
                  strokeDashoffset={ringOffset}
                  style={{
                    transition: prefersReducedMotion ? "none" : "stroke-dashoffset 0.7s ease",
                  }}
                />
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center">
                <StarFilled
                  style={{ color: "#F59E0B", fontSize: 22 }}
                  aria-hidden="true"
                />
                <span className="text-xs font-bold text-amber-900 mt-0.5">
                  {progressPercent}%
                </span>
              </div>
            </div>

            {/* Balance & Structured Progress */}
            <div className="flex-1 min-w-0 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-semibold text-amber-900 mb-0.5">
                    Star balance
                  </div>
                  <div className="flex items-baseline gap-2 flex-wrap">
                    <span className="text-3xl md:text-4xl font-extrabold text-gray-900 tabular-nums leading-none">
                      {(mounted ? displayBalance : targetBalance).toLocaleString()}
                    </span>
                    <span className="text-sm font-medium text-gray-700">
                      / {maxStars.toLocaleString()} stars
                    </span>
                  </div>
                </div>

                {redeemEnabled ? (
                  <span className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-semibold bg-amber-100 text-amber-950 border border-amber-300 shadow-xs">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                      <circle cx="12" cy="9" r="6" fill="#F59E0B" stroke="#B45309" strokeWidth="1.5" />
                      <path d="M9 14.5L7.5 21L12 18.5L16.5 21L15 14.5" fill="#F59403" stroke="#B45309" strokeWidth="1.3" strokeLinejoin="round" />
                      <path d="M12 6.5L12.8 8.2L14.6 8.4L13.3 9.7L13.6 11.5L12 10.6L10.4 11.5L10.7 9.7L9.4 8.4L11.2 8.2L12 6.5Z" fill="#FFFBEB" />
                    </svg>
                    <span>Goal reached!</span>
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full text-xs font-semibold bg-white/95 text-gray-900 border border-amber-200 shadow-xs">
                    <svg width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden="true">
                      <circle cx="12" cy="9" r="6" fill="#FDE68A" stroke="#D97706" strokeWidth="1.5" />
                      <path d="M9 14.5L7.5 21L12 18.5L16.5 21L15 14.5" fill="#F59E0B" stroke="#B45309" strokeWidth="1.3" strokeLinejoin="round" />
                      <path d="M12 6.5L12.8 8.2L14.6 8.4L13.3 9.7L13.6 11.5L12 10.6L10.4 11.5L10.7 9.7L9.4 8.4L11.2 8.2L12 6.5Z" fill="#D97706" />
                    </svg>
                    <span>
                      {nextMilestone
                        ? `Next award: ${nextMilestone.target.toLocaleString()} stars`
                        : "Star awards active"}
                    </span>
                  </span>
                )}
              </div>

              {/* Accessible Full-Width Progress Line */}
              <div className="w-full">
                <div
                  role="progressbar"
                  aria-label="Progress toward maximum stars"
                  aria-valuemin={0}
                  aria-valuemax={maxStars}
                  aria-valuenow={targetBalance}
                  className="h-3 w-full rounded-full bg-amber-100/90 border border-amber-200/80 overflow-hidden shadow-inner"
                >
                  <div
                    className="h-full rounded-full bg-gradient-to-r from-[#F59E0B] via-[#F59403] to-[#EA580C]"
                    style={{
                      width: `${Math.min(100, progressPercent)}%`,
                      transition: prefersReducedMotion ? "none" : "width 0.7s ease",
                    }}
                  />
                </div>
                <div className="flex items-center justify-between gap-2 text-xs text-gray-800 mt-1.5 font-medium">
                  <span>
                    {redeemEnabled
                      ? "All milestone awards unlocked"
                      : `${starsToGo.toLocaleString()} stars to go`}
                  </span>
                  <span className="font-semibold text-amber-900 tabular-nums">
                    {progressPercent}%
                  </span>
                </div>
              </div>

              {/* Structured Source Breakdown Badges */}
              <div className="flex flex-wrap items-center gap-2.5 pt-0.5">
                <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-medium bg-blue-50/90 text-blue-950 border border-blue-200 shadow-xs">
                  <span className="w-2 h-2 rounded-full bg-blue-500" aria-hidden="true" />
                  <span>Full length:</span>
                  <strong className="tabular-nums font-bold">
                    {(totals.FULL_LENGTH || 0).toLocaleString()}
                  </strong>
                </div>
                <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-medium bg-emerald-50/90 text-emerald-950 border border-emerald-200 shadow-xs">
                  <span className="w-2 h-2 rounded-full bg-emerald-500" aria-hidden="true" />
                  <span>Practice:</span>
                  <strong className="tabular-nums font-bold">
                    {(totals.PRACTICE || 0).toLocaleString()}
                  </strong>
                </div>
                {(totals.MANUAL || 0) !== 0 ? (
                  <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg text-xs font-medium bg-purple-50/90 text-purple-950 border border-purple-200 shadow-xs">
                    <span className="w-2 h-2 rounded-full bg-purple-500" aria-hidden="true" />
                    <span>Adjustments:</span>
                    <strong className="tabular-nums font-bold">
                      {totals.MANUAL > 0 ? `+${totals.MANUAL}` : totals.MANUAL}
                    </strong>
                  </div>
                ) : null}
              </div>
            </div>
          </div>

          {/* Redeem Placeholder CTA */}
          <div className="lg:border-l lg:border-amber-200/80 lg:pl-6 flex flex-col items-center justify-center flex-shrink-0">
            <div className="w-full sm:w-auto min-w-[215px] rounded-xl bg-white/85 border border-amber-200/90 px-5 py-3.5 shadow-xs flex flex-col items-center gap-2.5">
              <div
                className="w-11 h-11 rounded-full bg-gradient-to-br from-amber-100 via-amber-50 to-orange-100 border border-amber-300 shadow-xs flex items-center justify-center"
                aria-hidden="true"
              >
                <svg width="26" height="26" viewBox="0 0 24 24" fill="none">
                  <circle cx="12" cy="9.5" r="6" fill="#F59E0B" stroke="#B45309" strokeWidth="1.4" />
                  <path
                    d="M9 14.8L7.5 21.5L12 19L16.5 21.5L15 14.8"
                    fill="#F59403"
                    stroke="#B45309"
                    strokeWidth="1.3"
                    strokeLinejoin="round"
                  />
                  <path
                    d="M12 6.8L12.8 8.5L14.6 8.7L13.3 10L13.6 11.8L12 10.9L10.4 11.8L10.7 10L9.4 8.7L11.2 8.5L12 6.8Z"
                    fill="#FFFBEB"
                  />
                </svg>
              </div>
              <Tooltip
                title={
                  redeemEnabled
                    ? "Click to preview reward redemption"
                    : `Unlocks at ${maxStars.toLocaleString()} stars`
                }
              >
                <span className="inline-block w-full sm:w-auto">
                  <button
                    type="button"
                    disabled={!redeemEnabled}
                    aria-disabled={!redeemEnabled}
                    onClick={() => {
                      if (redeemEnabled) {
                        setRedeemModalOpen(true);
                      }
                    }}
                    className={
                      redeemEnabled
                        ? "w-full inline-flex items-center justify-center gap-2.5 px-5 py-2 rounded-xl bg-gradient-to-r from-[#F59403] via-[#F59E0B] to-[#EA580C] text-white text-sm font-bold border-none shadow-md shadow-amber-500/30 ring-2 ring-amber-300/70 hover:shadow-lg hover:shadow-amber-500/40 hover:-translate-y-0.5 active:translate-y-0 transition-all duration-200 cursor-pointer"
                        : "w-full inline-flex items-center justify-center gap-2.5 px-4 py-2 rounded-xl bg-gradient-to-r from-amber-50 via-white to-orange-50 text-amber-950/90 text-sm font-semibold border border-amber-300/90 shadow-sm cursor-not-allowed"
                    }
                  >
                    <span
                      className={`w-6 h-6 rounded-full flex items-center justify-center ${
                        redeemEnabled ? "bg-white/20" : "bg-amber-100 border border-amber-200"
                      }`}
                    >
                      <GiftOutlined
                        style={{ color: redeemEnabled ? "#FFFFFF" : "#B45309", fontSize: 13 }}
                        aria-hidden="true"
                      />
                    </span>
                    <span>Redeem stars</span>
                    {!redeemEnabled ? (
                      <LockOutlined
                        style={{ color: "#92400E", fontSize: 12 }}
                        aria-hidden="true"
                      />
                    ) : null}
                  </button>
                </span>
              </Tooltip>
              <span className="text-xs font-medium text-gray-800 text-center">
                {redeemEnabled
                  ? "Unlocked at cap — preview available"
                  : `Unlocks at ${maxStars.toLocaleString()} stars`}
              </span>
            </div>
          </div>
        </div>
      </div>

      {/* Milestone Badges */}
      <div className="bg-white rounded-xl border border-gray-200 p-4 md:p-5 shadow-sm">
        <div className="flex items-center justify-between mb-3">
          <h2 className="text-base font-semibold text-gray-900 m-0 flex items-center gap-2">
            <TrophyOutlined style={{ color: "#F59E0B" }} aria-hidden="true" />
            <span>Milestones</span>
          </h2>
          <span className="text-xs text-gray-700 font-medium">
            {milestones.filter((m) => m.unlocked).length} of {milestones.length} unlocked
          </span>
        </div>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {milestones.map((m) => (
            <div
              key={m.target}
              className={`rounded-xl border p-3.5 flex flex-col justify-between gap-2 transition-colors ${
                m.unlocked
                  ? "border-amber-300 bg-amber-50/70"
                  : "border-gray-200 bg-gray-50/70"
              }`}
            >
              <div className="flex items-center justify-between">
                <span className="text-sm font-bold text-gray-900">
                  {m.target.toLocaleString()} stars
                </span>
                {m.unlocked ? (
                  <CheckCircleFilled
                    style={{ color: "#F59E0B", fontSize: 16 }}
                    aria-label="Unlocked"
                  />
                ) : (
                  <LockOutlined style={{ color: "#4B5563", fontSize: 14 }} aria-label="Locked" />
                )}
              </div>
              <div className="text-xs font-medium">
                {m.unlocked ? (
                  <span className="text-amber-900">Unlocked</span>
                ) : (
                  <span className="text-gray-700">
                    Locked • {m.remaining.toLocaleString()} more
                  </span>
                )}
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* Achievements + How to Earn */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left 2 cols: Recent + Test-wise history */}
        <div className="lg:col-span-2 space-y-5">
          {/* Recent Achievements strip */}
          {recentAchievements.length > 0 && activeTab === "ALL" && page === 1 ? (
            <div className="bg-white rounded-xl border border-gray-200 p-4 shadow-sm">
              <div className="text-sm font-semibold text-gray-900 mb-2.5">
                Recent achievements
              </div>
              <div className="flex flex-wrap gap-2">
                {recentAchievements.map((item) => (
                  <div
                    key={`recent-${item.id}`}
                    className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-gray-900"
                  >
                    <StarFilled style={{ color: "#F59E0B" }} aria-hidden="true" />
                    <span className="font-semibold">
                      {item.stars > 0 ? `+${item.stars}` : item.stars}
                    </span>
                    <span className="truncate max-w-[180px]">{item.test_name}</span>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          {/* Ledger List */}
          <div className="bg-white rounded-xl border border-gray-200 p-4 md:p-5 shadow-sm">
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 mb-4">
              <h2 className="text-base font-semibold text-gray-900 m-0">
                Test achievements & history
              </h2>
              <div className="inline-flex rounded-xl border border-gray-200 bg-gray-50 p-1 gap-1" role="tablist">
                {SOURCE_TABS.map((t) => {
                  const selected = activeTab === t.key;
                  return (
                    <button
                      key={t.key}
                      type="button"
                      role="tab"
                      aria-selected={selected}
                      onClick={() => {
                        setActiveTab(t.key);
                        setPage(1);
                      }}
                      className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition cursor-pointer border-none ${
                        selected
                          ? "bg-[#f59403] text-white shadow-sm"
                          : "bg-transparent text-gray-700 hover:text-gray-900"
                      }`}
                    >
                      {t.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {entriesError ? (
              <Alert type="error" showIcon message={entriesError} />
            ) : entriesLoading ? (
              <Skeleton active paragraph={{ rows: 4 }} />
            ) : entries.length === 0 ? (
              <Empty
                image={Empty.PRESENTED_IMAGE_SIMPLE}
                description={
                  <div className="text-gray-700 text-sm">
                    <div className="font-semibold text-gray-900">No star achievements yet</div>
                    <div className="mt-1">
                      Complete a full length test or a self-customised practice test (minimum{" "}
                      {rulesSummary.practice_min_questions ?? 10} questions) to start earning stars!
                    </div>
                  </div>
                }
              />
            ) : (
              <div className="space-y-3">
                {entries.map((entry) => {
                  const wasCapped =
                    entry.stars_before_cap != null &&
                    entry.stars > 0 &&
                    entry.stars_before_cap !== entry.stars;

                  return (
                    <div
                      key={entry.id}
                      className="rounded-xl border border-gray-200 p-3.5 hover:border-amber-200 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="space-y-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="font-semibold text-sm text-gray-900">
                            {entry.test_name}
                          </span>
                          <Tag
                            color={
                              entry.source_type === "FULL_LENGTH"
                                ? "blue"
                                : entry.source_type === "PRACTICE"
                                ? "green"
                                : "purple"
                            }
                            className="m-0"
                          >
                            {entry.source_type === "FULL_LENGTH"
                              ? "Full length"
                              : entry.source_type === "PRACTICE"
                              ? "Practice"
                              : "Adjustment"}
                          </Tag>
                        </div>

                        <div className="text-xs text-gray-700 flex flex-wrap items-center gap-x-3 gap-y-1">
                          <span>
                            {dayjs(entry.test_date || entry.created_at).format(
                              "MMM D, YYYY h:mm A"
                            )}
                          </span>
                          {entry.score !== null && entry.score !== undefined ? (
                            <span>
                              Score: <strong className="text-gray-900">{entry.score}</strong>
                            </span>
                          ) : null}
                          {entry.correct_count !== null &&
                          entry.correct_count !== undefined ? (
                            <span>
                              Correct answers:{" "}
                              <strong className="text-gray-900">{entry.correct_count}</strong>
                            </span>
                          ) : null}
                          <span className="text-gray-900 font-medium">
                            {entry.rule_label}
                          </span>
                        </div>

                        {entry.reason ? (
                          <div className="text-xs text-gray-700">
                            Note: {entry.reason}
                          </div>
                        ) : null}
                        {wasCapped ? (
                          <div className="text-xs text-amber-800 font-medium">
                            Tier/rule awarded {entry.stars_before_cap} stars — capped to{" "}
                            {entry.stars} due to {maxStars.toLocaleString()} star limit.
                          </div>
                        ) : null}
                      </div>

                      <div className="flex-shrink-0 flex items-center gap-1.5 self-start sm:self-center">
                        <span
                          className={`inline-flex items-center gap-1 px-3 py-1 rounded-full text-sm font-bold tabular-nums ${
                            entry.stars > 0
                              ? "bg-amber-50 text-amber-800 border border-amber-200"
                              : "bg-red-50 text-red-700 border border-red-200"
                          }`}
                        >
                          <StarFilled
                            style={{ color: entry.stars > 0 ? "#F59E0B" : "#DC2626" }}
                            aria-hidden="true"
                          />
                          {entry.stars > 0 ? `+${entry.stars}` : entry.stars}
                        </span>
                      </div>
                    </div>
                  );
                })}

                {totalEntries > pageSize ? (
                  <div className="flex justify-end pt-2">
                    <Pagination
                      current={page}
                      pageSize={pageSize}
                      total={totalEntries}
                      showSizeChanger={false}
                      onChange={(p) => setPage(p)}
                    />
                  </div>
                ) : null}
              </div>
            )}
          </div>
        </div>

        {/* Right 1 col: How to earn stars */}
        <div className="bg-white rounded-xl border border-gray-200 p-4 md:p-5 shadow-sm h-fit space-y-4">
          <h2 className="text-base font-semibold text-gray-900 m-0 flex items-center gap-2">
            <InfoCircleOutlined className="text-sm text-gray-500" aria-hidden="true" />
            <span>How to earn stars</span>
          </h2>

          {/* Full Length tiers */}
          <div>
            <div className="text-xs font-semibold text-gray-800 mb-1">
              Full length tests (latest score + completion bonus)
            </div>
            <div className="text-xs text-gray-700 mb-2">
              +{rulesSummary.full_length_completion_bonus ?? 100} completion bonus stars once per completed test (all categories).
            </div>
            <div className="flex flex-wrap gap-1.5 mb-2">
              {[
                { key: "BOTH_SUBJECTS", label: "Both (1600)" },
                { key: "SINGLE_SUBJECT", label: "Single (800)" },
                { key: "SINGLE_SUBJECT_SINGLE_SECTION", label: "1 Sec (400)" },
              ].map((cat) => {
                const isSel = howToFlCategory === cat.key;
                return (
                  <button
                    key={cat.key}
                    type="button"
                    onClick={() => setHowToFlCategory(cat.key)}
                    className={`px-2 py-1 rounded-md text-[11px] font-medium border transition cursor-pointer ${
                      isSel
                        ? "bg-[#f59403] border-[#f59403] text-white font-semibold"
                        : "bg-gray-50 border-gray-200 text-gray-700 hover:bg-gray-100"
                    }`}
                  >
                    {cat.label}
                  </button>
                );
              })}
            </div>
            <div className="divide-y divide-gray-200 border border-gray-200 rounded-lg overflow-hidden">
              {(
                rulesSummary.full_length_ranges_by_category?.[howToFlCategory] ||
                (howToFlCategory === "BOTH_SUBJECTS" ? rulesSummary.full_length_ranges : []) ||
                []
              ).map((r, idx) => (
                <div
                  key={`${howToFlCategory}-${r.min_score}-${r.max_score}-${idx}`}
                  className="flex items-center justify-between px-3 py-2 text-xs bg-white"
                >
                  <span className="font-medium text-gray-900">
                    {r.min_score} – {r.max_score}
                  </span>
                  <span className="font-bold text-amber-800 flex items-center gap-1">
                    <StarFilled style={{ color: "#F59E0B" }} aria-hidden="true" />
                    {r.stars}
                  </span>
                </div>
              ))}
            </div>
          </div>

          {/* Practice rules */}
          <div>
            <div className="text-xs font-semibold text-gray-800 mb-1">
              Self-customised practice tests
            </div>
            <div className="text-xs text-gray-800 mb-2">
              Minimum eligibility:{" "}
              <strong>{rulesSummary.practice_min_questions ?? 10} questions</strong> (started and attempted)
            </div>
            <div className="space-y-2">
              {(rulesSummary.practice_rules || []).map((pr) => {
                const bonusStars = pr.bonus_stars ?? 0;
                const perQStars = pr.stars ?? 0;
                const hasAward =
                  pr.is_active &&
                  (pr.award_type === "BONUS_PER_CORRECT"
                    ? bonusStars > 0 || perQStars > 0
                    : perQStars > 0);

                let ruleDesc = "No stars awarded";
                let badgeText = "0";
                if (hasAward) {
                  if (pr.award_type === "BONUS_PER_CORRECT") {
                    ruleDesc = `${bonusStars} bonus star${bonusStars === 1 ? "" : "s"} + ${perQStars} star${
                      perQStars === 1 ? "" : "s"
                    } per correct answer`;
                    badgeText = `+${bonusStars} + ${perQStars}/Q`;
                  } else if (pr.award_type === "PER_CORRECT") {
                    ruleDesc = `${perQStars} star${perQStars === 1 ? "" : "s"} per first-time correct answer`;
                    badgeText = `+${perQStars}/Q`;
                  } else {
                    ruleDesc = `${perQStars} flat star${perQStars === 1 ? "" : "s"}`;
                    badgeText = `+${perQStars}`;
                  }
                }

                return (
                  <div
                    key={pr.mode_key}
                    className="rounded-lg border border-gray-200 px-3 py-2.5 text-xs flex items-center justify-between gap-2 bg-white"
                  >
                    <div className="space-y-0.5">
                      <div className="font-semibold text-gray-900">{pr.label}</div>
                      <div className="text-gray-800">{ruleDesc}</div>
                    </div>
                    <Tag
                      color={hasAward ? "gold" : "default"}
                      className="m-0 font-semibold text-gray-900 flex-shrink-0"
                    >
                      {badgeText}
                    </Tag>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Redeem Placeholder Modal */}
      <Modal
        open={redeemModalOpen}
        onCancel={() => setRedeemModalOpen(false)}
        footer={[
          <Button key="ok" type="primary" onClick={() => setRedeemModalOpen(false)}>
            Got it
          </Button>,
        ]}
        title={
          <span className="flex items-center gap-2">
            <GiftOutlined style={{ color: "#F59E0B" }} />
            <span>Star redemption</span>
          </span>
        }
        centered
      >
        <p className="text-sm text-gray-800 mb-0">
          Redemption is coming soon. Your earned balance ({targetBalance.toLocaleString()} stars) is safely saved in your achievement ledger.
        </p>
      </Modal>
    </div>
  );
}
