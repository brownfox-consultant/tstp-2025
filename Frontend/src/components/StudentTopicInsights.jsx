"use client";

import React, { useCallback, useEffect, useState } from "react";
import { Alert, Button, Empty, Progress, Select, Skeleton } from "antd";
import {
  ArrowDownOutlined,
  CheckCircleOutlined,
  ReloadOutlined,
  WarningOutlined,
} from "@ant-design/icons";
import dayjs from "dayjs";
import { getDashboardTopicInsights } from "@/app/services/authService";

const TEST_TYPE_FILTERS = [
  { key: "ALL", label: "Overall Tests" },
  { key: "FULL_LENGTH", label: "Full Length" },
  { key: "PRACTICE", label: "Practice" },
];

const ANALYSIS_TABS = [
  { key: "trends", label: "Declining & Improving" },
  { key: "test_wise", label: "Test-by-Test Analysis" },
];

const accuracyStrokeColor = (acc) => {
  if (acc < 40) return "#dc2626";
  if (acc < 60) return "#d97706";
  if (acc >= 85) return "#059669";
  return "#2563eb";
};

const accuracyTextClass = (acc) => {
  if (acc < 40) return "text-red-600";
  if (acc < 60) return "text-amber-700";
  if (acc >= 85) return "text-emerald-700";
  return "text-gray-900";
};

const formatOptionalPct = (val) =>
  val === null || val === undefined ? "—" : `${Number(val).toFixed(0)}%`;

const describePattern = (pattern, avgTime) => {
  if (pattern === "Rushed answers") {
    return `Rushed attempts (avg ${avgTime}s per question) — slow down to read each question carefully.`;
  }
  if (pattern === "Time drain") {
    return `High time spent (avg ${avgTime}s per question) — review core shortcuts before timed practice.`;
  }
  return `Concept gap (avg ${avgTime}s per question) — revisit topic rules and solve missed questions again.`;
};

/**
 * Clean, structured Topic & Test Performance Analysis section on the Student Dashboard.
 * Sits directly above Areas of Improvement with matching heading typography,
 * visual progress indicators, clear explanations, and 1-click practice launch.
 */
export default function StudentTopicInsights({ studentId }) {
  const [courseFilter, setCourseFilter] = useState("DEFAULT");
  const [testTypeFilter, setTestTypeFilter] = useState("ALL");
  const [activeTab, setActiveTab] = useState("trends");

  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const loadInsights = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = { test_type: testTypeFilter };
      if (studentId) params.student_id = studentId;
      if (courseFilter !== "ALL") params.course_id = courseFilter;

      const res = await getDashboardTopicInsights(params);
      setData(res?.data || null);
    } catch (err) {
      setError(
        err?.response?.data?.detail || "Unable to load topic performance insights."
      );
    } finally {
      setLoading(false);
    }
  }, [studentId, courseFilter, testTypeFilter]);

  useEffect(() => {
    loadInsights();
  }, [loadInsights]);

  const summary = data?.summary || {};
  const courses = data?.courses || [];
  const effectiveCourseValue =
    courseFilter === "DEFAULT"
      ? data?.course_id
        ? String(data.course_id)
        : courses[0]
        ? String(courses[0].id)
        : undefined
      : courseFilter;
  const targetScore = data?.target_score_analysis || null;
  const decliningTopics = data?.declining_topics || [];
  const improvingTopics = data?.improving_topics || [];
  const subjectSummary = data?.test_performance_analysis?.subject_summary || [];
  const lowestSubject = data?.test_performance_analysis?.lowest_subject || null;
  const recentTests = data?.test_performance_analysis?.recent_tests || [];
  const latestTestsAnalyzed = summary.latest_tests_analyzed ?? 0;

  const formatBreakdownRows = (breakdown) => {
    const subjRows = breakdown?.subjects || [];
    const overall = breakdown?.overall || { count: 0, average: null };
    return { subjRows, overall };
  };

  const summaryCards = [
    {
      key: "mastered",
      title: "Mastered Topics",
      value: summary.mastered_topics_count ?? 0,
      detail: "70%+ accuracy across latest 5 tests",
      accentBar: "bg-emerald-500",
      valueColor: "text-emerald-700",
      icon: <CheckCircleOutlined className="text-emerald-600 text-base" />,
      tab: null,
      breakdown: formatBreakdownRows(summary.mastered_breakdown),
    },
    {
      key: "weak",
      title: "Weak Topics",
      value: summary.weak_topics_count ?? 0,
      detail: "Below 70% accuracy across latest 5 tests",
      accentBar: "bg-red-500",
      valueColor: "text-red-600",
      icon: <WarningOutlined className="text-red-500 text-base" />,
      tab: null,
      breakdown: formatBreakdownRows(summary.weak_breakdown),
    },
    {
      key: "declining",
      title: "Declining Topics",
      value: summary.declining_topics_count ?? 0,
      detail:
        latestTestsAnalyzed > 0
          ? `${summary.improving_topics_count ?? 0} improving across latest ${latestTestsAnalyzed} ${latestTestsAnalyzed === 1 ? "test" : "tests"}`
          : "Continuously decreasing across latest 5 tests",
      accentBar: "bg-amber-500",
      valueColor: "text-amber-700",
      icon: <ArrowDownOutlined className="text-amber-600 text-base" />,
      tab: "trends",
      breakdown: null,
    },
  ];

  const renderBreakdown = (breakdown, valueColorClass) => {
    if (!breakdown) return null;
    const { subjRows, overall } = breakdown;
    return (
      <div className="mt-3 pt-2.5 border-t border-gray-100 space-y-1.5 text-xs">
        {subjRows.map((row) => (
          <div key={row.subject_name} className="flex items-center justify-between gap-2">
            <span className="text-gray-600 font-medium">{row.subject_name}</span>
            <span className="tabular-nums text-gray-800 font-semibold">
              {row.count} {row.count === 1 ? "topic" : "topics"}
              <span className="text-gray-400 font-normal mx-1">·</span>
              <span className={row.count > 0 ? valueColorClass : "text-gray-400"}>
                {row.average !== null && row.average !== undefined ? `${row.average}% avg` : "—"}
              </span>
            </span>
          </div>
        ))}
        <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-dashed border-gray-200">
          <span className="text-gray-900 font-bold">Overall</span>
          <span className="tabular-nums text-gray-900 font-bold">
            {overall.count ?? 0} {(overall.count ?? 0) === 1 ? "topic" : "topics"}
            <span className="text-gray-400 font-normal mx-1">·</span>
            <span className={(overall.count ?? 0) > 0 ? valueColorClass : "text-gray-400"}>
              {overall.average !== null && overall.average !== undefined ? `${overall.average}% avg` : "—"}
            </span>
          </span>
        </div>
      </div>
    );
  };

  return (
    <section
      aria-label="Topic and test performance analysis"
      className="rounded-2xl border border-gray-100 bg-white p-5 shadow-sm md:p-6"
    >
      {/* Header matching Areas of Improvement typography */}
      <div className="mb-5 flex flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div>
          <h2 className="text-2xl font-bold tracking-tight text-gray-900 m-0">
            Topic &amp; Test Performance Analysis
          </h2>
          <p className="mt-1.5 max-w-2xl text-sm leading-6 text-gray-500 m-0">
            Track mastered, weak, declining, and improving topics based on your latest 5 tests.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-3 shrink-0">
          {courses.length > 0 ? (
            <Select
              value={effectiveCourseValue}
              onChange={setCourseFilter}
              style={{ minWidth: 195 }}
              options={courses.map((c) => ({ value: String(c.id), label: c.name }))}
            />
          ) : null}

          <div
            role="tablist"
            aria-label="Filter by test type"
            className="inline-flex rounded-xl border border-gray-200 bg-gray-50 p-1"
          >
            {TEST_TYPE_FILTERS.map((item) => {
              const selected = testTypeFilter === item.key;
              return (
                <button
                  key={item.key}
                  type="button"
                  onClick={() => setTestTypeFilter(item.key)}
                  className={`px-3 py-1.5 text-xs font-semibold rounded-lg border-0 cursor-pointer transition ${
                    selected
                      ? "bg-[#f59403] text-white shadow-xs"
                      : "bg-transparent text-gray-700 hover:text-gray-900"
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Next Target Score Strip ABOVE KPI Cards (Full-Length scale: Overall & Full Length tabs only) */}
      {!loading && !error && testTypeFilter !== "PRACTICE" && targetScore ? (
        (() => {
          const isBelow1000 = Number(targetScore.latest_score || 0) < 1000;
          const scoreColorClass = isBelow1000 ? "text-red-600" : "text-emerald-700";
          const accentBorderClass = isBelow1000 ? "border-l-red-500" : "border-l-emerald-600";
          return (
            <div className={`mb-6 rounded-xl border border-gray-200 border-l-4 ${accentBorderClass} bg-white shadow-xs`}>
              <div className="flex flex-col md:flex-row md:items-center divide-y md:divide-y-0 md:divide-x divide-gray-200">
                {/* Target Score & Latest */}
                <div className="flex-1 px-5 py-4">
                  <div className="text-lg font-semibold text-gray-900">
                    Suggested Next Score Target ·{" "}
                    <span className="text-gray-900">{targetScore.course_name}</span>
                  </div>

                  <div className="mt-1.5 flex flex-wrap items-baseline gap-x-3 gap-y-1">
                    <span className="text-lg sm:text-xl font-semibold text-gray-800">
                      Aim your{" "}
                      <span className={`text-3xl font-extrabold tabular-nums ${scoreColorClass}`}>
                        {targetScore.suggested_target.toLocaleString()}
                      </span>
                    </span>
                    {targetScore.points_to_target > 0 ? (
                      <span className="text-sm font-semibold text-[#d97706] tabular-nums">
                        (+{targetScore.points_to_target} pts to target)
                      </span>
                    ) : (
                      <span className="text-sm font-semibold text-emerald-700">
                        Top score tier reached
                      </span>
                    )}
                  </div>

                  <div className="mt-1.5 text-md text-gray-900 tabular-nums">
                    Latest{" "}
                    <strong className={`text-base font-bold ${scoreColorClass}`}>
                      {targetScore.latest_score.toLocaleString()}
                    </strong>
                  </div>
                </div>

                {/* Recent Scores Sequence */}
                <div className="md:w-80 lg:w-96 shrink-0 px-5 py-4 flex flex-col justify-center">
                  <div className="text-md font-semibold text-gray-900 mb-1">
                    Recent Test Scores
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 text-sm font-bold text-gray-900 tabular-nums">
                    {targetScore.tests.map((st, idx) => (
                      <React.Fragment key={st.submission_id}>
                        <span className={st.score < 1000 ? "text-red-600" : "text-emerald-700"}>
                          {st.score.toLocaleString()}
                        </span>
                        {idx < targetScore.tests.length - 1 ? (
                          <span className="text-gray-400 font-normal">→</span>
                        ) : null}
                      </React.Fragment>
                    ))}
                  </div>
                  <div className="mt-1 text-md text-gray-900">
                    Oldest to latest · Based on last {targetScore.tests_analyzed}{" "}
                    {targetScore.tests_analyzed === 1 ? "test" : "tests"}
                  </div>
                </div>
              </div>
            </div>
          );
        })()
      ) : null}

      {/* 3 Structured Summary KPI Cards: 1. Mastered Topics, 2. Weak Topics, 3. Declining Topics */}
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 mb-6">
        {summaryCards.map((card) => {
          const cardContent = (
            <div className="flex flex-col justify-between h-full">
              <div>
                <div className={`absolute inset-x-0 top-0 h-1 ${card.accentBar}`} />
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-semibold text-gray-800">{card.title}</span>
                  {card.icon}
                </div>
                <div className={`mt-2 text-2xl font-bold tabular-nums ${card.valueColor}`}>
                  {loading ? "—" : card.value}
                </div>
                <div className="mt-1 text-xs text-gray-500">{card.detail}</div>
              </div>
              {!loading && card.breakdown ? renderBreakdown(card.breakdown, card.valueColor) : null}
            </div>
          );

          if (!card.tab) {
            return (
              <div
                key={card.key}
                className="relative overflow-hidden rounded-xl border border-gray-200 text-left p-4 bg-white"
              >
                {cardContent}
              </div>
            );
          }

          const isCurrentTab = activeTab === card.tab;
          return (
            <button
              key={card.key}
              type="button"
              onClick={() => setActiveTab(card.tab)}
              className={`relative overflow-hidden rounded-xl border text-left p-4 transition cursor-pointer bg-white ${
                isCurrentTab
                  ? "border-gray-300 shadow-sm"
                  : "border-gray-200 hover:border-gray-300"
              }`}
            >
              {cardContent}
            </button>
          );
        })}
      </div>

      {/* Section Tabs */}
      <div
        role="tablist"
        aria-label="Analysis views"
        className="flex flex-wrap gap-2 border-b border-gray-200 mb-5"
      >
        {ANALYSIS_TABS.map((tab) => {
          const active = activeTab === tab.key;
          return (
            <button
              key={tab.key}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => setActiveTab(tab.key)}
              className={`px-4 py-2.5 text-sm bg-transparent border-0 border-b-2 cursor-pointer transition ${
                active
                  ? "border-[#f59403] text-gray-900 font-semibold"
                  : "border-transparent text-gray-600 hover:text-gray-900 font-medium"
              }`}
            >
              {tab.label}
            </button>
          );
        })}
      </div>

      {/* Content */}
      {loading ? (
        <Skeleton active paragraph={{ rows: 5 }} />
      ) : error ? (
        <Alert
          type="error"
          showIcon
          message={error}
          action={
            <Button size="small" icon={<ReloadOutlined />} onClick={loadInsights}>
              Retry
            </Button>
          }
        />
      ) : (summary.total_questions_analyzed ?? 0) === 0 ? (
        <Empty
          image={Empty.PRESENTED_IMAGE_SIMPLE}
          description={
            <span className="text-sm text-gray-600">
              Complete a Full-Length or Practice test to view topic performance across your latest 5 tests.
            </span>
          }
        />
      ) : activeTab === "trends" ? (
        <div className="space-y-6">
          {/* Declining Topics */}
          <div>
            <div className="mb-3">
              <h3 className="text-base font-bold text-gray-900 m-0">
                Topics Where Performance Is Declining
              </h3>
              <p className="text-xs text-gray-500 m-0 mt-0.5">
                Topics where recent test accuracy average dropped below earlier tests (latest 5 tests).
              </p>
            </div>

            {decliningTopics.length === 0 ? (
              <div className="rounded-xl border border-gray-200 bg-gray-50 px-4 py-5 text-sm text-gray-700">
                No declining topics found across your latest 5 tests.
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {decliningTopics.map((d) => (
                  <div
                    key={`${d.course_subject_id}-${d.topic_id}`}
                    className="rounded-xl border border-gray-200 bg-white p-4 space-y-3"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="text-xs font-medium text-gray-500">
                          {d.subject_name}
                        </div>
                        <div className="text-sm font-bold text-gray-900 mt-0.5">{d.topic_name}</div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="text-base font-bold text-red-600 tabular-nums">
                          {d.delta}% drop
                        </div>
                        <div className="text-xs text-gray-600 tabular-nums">
                          {d.baseline_accuracy}% earlier → {d.recent_accuracy}% recent
                        </div>
                      </div>
                    </div>

                    {/* Chronological per-test progression */}
                    <div className="rounded-lg border border-gray-100 bg-gray-50/70 px-3 py-2.5">
                      <div className="text-[11px] font-semibold text-gray-500 mb-1.5">
                        Test-by-test progression (oldest → latest)
                      </div>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-xs tabular-nums">
                        {(d.test_progression || []).map((tp, idx) => (
                          <React.Fragment key={tp.attempt_key}>
                            <div className="flex items-baseline gap-1">
                              <span className="text-gray-500">Test {idx + 1}:</span>
                              <span
                                className={`font-bold ${
                                  idx === d.test_progression.length - 1
                                    ? "text-red-600"
                                    : "text-gray-900"
                                }`}
                              >
                                {tp.accuracy}%
                              </span>
                            </div>
                            {idx < d.test_progression.length - 1 ? (
                              <span className="text-gray-400">→</span>
                            ) : null}
                          </React.Fragment>
                        ))}
                      </div>
                    </div>

                    <div className="rounded-lg bg-gray-50 border border-gray-100 px-3 py-2 text-xs text-gray-700 leading-relaxed">
                      <span className="font-semibold text-gray-900">Action: </span>
                      {d.how_to_improve}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Improving Topics */}
          <div className="pt-2 border-t border-gray-200">
            <div className="mb-3">
              <h3 className="text-base font-bold text-gray-900 m-0">
                Topics Improving in Strength
              </h3>
              <p className="text-xs text-gray-500 m-0 mt-0.5">
                Topics where recent test accuracy average rose above earlier tests (latest 5 tests).
              </p>
            </div>

            {improvingTopics.length === 0 ? (
              <div className="rounded-xl border border-gray-200 bg-gray-50 px-4 py-5 text-sm text-gray-700">
                No improving topics found across your latest 5 tests yet.
              </div>
            ) : (
              <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                {improvingTopics.map((item) => (
                  <div
                    key={`${item.course_subject_id}-${item.topic_id}`}
                    className="rounded-xl border border-gray-200 bg-white p-4 space-y-3"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="text-xs font-medium text-gray-500">
                          {item.subject_name}
                        </div>
                        <div className="text-sm font-bold text-gray-900 mt-0.5">{item.topic_name}</div>
                      </div>
                      <div className="text-right shrink-0">
                        <div className="text-base font-bold text-emerald-700 tabular-nums">
                          +{item.delta}% gain
                        </div>
                        <div className="text-xs text-gray-600 tabular-nums">
                          {item.baseline_accuracy}% earlier → {item.recent_accuracy}% recent
                        </div>
                      </div>
                    </div>

                    {/* Chronological per-test progression */}
                    <div className="rounded-lg border border-gray-100 bg-gray-50/70 px-3 py-2.5">
                      <div className="text-[11px] font-semibold text-gray-500 mb-1.5">
                        Test-by-test progression (oldest → latest)
                      </div>
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-1.5 text-xs tabular-nums">
                        {(item.test_progression || []).map((tp, idx) => (
                          <React.Fragment key={tp.attempt_key}>
                            <div className="flex items-baseline gap-1">
                              <span className="text-gray-500">Test {idx + 1}:</span>
                              <span
                                className={`font-bold ${
                                  idx === item.test_progression.length - 1
                                    ? "text-emerald-700"
                                    : "text-gray-900"
                                }`}
                              >
                                {tp.accuracy}%
                              </span>
                            </div>
                            {idx < item.test_progression.length - 1 ? (
                              <span className="text-gray-400">→</span>
                            ) : null}
                          </React.Fragment>
                        ))}
                      </div>
                    </div>

                    <div className="rounded-lg bg-gray-50 border border-gray-100 px-3 py-2 text-xs text-gray-700 leading-relaxed">
                      <span className="font-semibold text-gray-900">Action: </span>
                      {item.how_to_improve}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      ) : (
        <div className="space-y-6">
          {/* Subject Summary & How to Improve */}
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
              <div>
                <h3 className="text-base font-bold text-gray-900 m-0">
                  Subject-Wise Performance &amp; Improvement Strategy
                </h3>
                <p className="text-xs text-gray-500 m-0 mt-0.5">
                  Compare Full-Length vs. Practice accuracy per subject and see lowest-scoring topics.
                </p>
              </div>
              {lowestSubject ? (
                <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-1.5 text-xs text-gray-800">
                  Weakest Subject:{" "}
                  <strong className="text-gray-900">
                    {lowestSubject.subject_name} ({lowestSubject.accuracy}%)
                  </strong>
                </div>
              ) : null}
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {subjectSummary.map((s) => (
                <div
                  key={s.subject_name}
                  className="rounded-xl border border-gray-200 bg-white p-4 space-y-3"
                >
                  <div className="flex items-center justify-between gap-3">
                    <div>
                      <div className="text-base font-bold text-gray-900">{s.subject_name}</div>
                      <div className="text-xs text-gray-500 tabular-nums">
                        {s.correct}/{s.attempted} questions correct · Avg {s.avg_time}s/q
                      </div>
                    </div>
                    <div className={`text-xl font-bold tabular-nums ${accuracyTextClass(s.accuracy)}`}>
                      {s.accuracy}%
                    </div>
                  </div>

                  <Progress
                    percent={Math.round(s.accuracy)}
                    showInfo={false}
                    strokeColor={accuracyStrokeColor(s.accuracy)}
                    trailColor="#f3f4f6"
                    size="small"
                  />

                  <div className="grid grid-cols-2 gap-3 rounded-lg bg-gray-50 border border-gray-100 p-2.5 text-xs">
                    <div>
                      <div className="text-gray-500">Full-Length Accuracy</div>
                      <div className="font-bold text-gray-900 tabular-nums mt-0.5">
                        {formatOptionalPct(s.full_length_accuracy)}
                      </div>
                    </div>
                    <div>
                      <div className="text-gray-500">Practice Accuracy</div>
                      <div className="font-bold text-gray-900 tabular-nums mt-0.5">
                        {formatOptionalPct(s.practice_accuracy)}
                      </div>
                    </div>
                  </div>

                  <div className="text-xs text-gray-700">
                    <span className="font-semibold text-gray-900">Weak topics: </span>
                    {s.weakest_topics?.length
                      ? s.weakest_topics
                          .map((wt) => `${wt.topic_name} (${wt.accuracy}%)`)
                          .join(", ")
                      : "None below 70%"}
                  </div>

                  <div className="rounded-lg bg-gray-50 border border-gray-100 px-3 py-2 text-xs text-gray-700 leading-relaxed">
                    <span className="font-semibold text-gray-900">How to improve: </span>
                    {s.how_to_improve}
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Test-by-Test Low Topic Analysis */}
          <div className="pt-2 border-t border-gray-200">
            <div className="mb-3">
              <h3 className="text-base font-bold text-gray-900 m-0">
                Recent Test-by-Test Topic Breakdown
              </h3>
              <p className="text-xs text-gray-500 m-0 mt-0.5">
                Shows which specific topics lowered your score in each recent completed test and how to recover.
              </p>
            </div>

            <div className="space-y-3">
              {recentTests.map((t) => (
                <div
                  key={t.attempt_key}
                  className="rounded-xl border border-gray-200 bg-white p-4 space-y-2.5"
                >
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <div className="text-sm font-bold text-gray-900">{t.test_name}</div>
                      <div className="text-xs text-gray-500 mt-0.5">
                        {t.source === "FULL_LENGTH" ? "Full-Length Test" : "Practice Test"} ·{" "}
                        {t.attempted_at ? dayjs(t.attempted_at).format("MMM D, YYYY") : "—"} · Avg{" "}
                        {t.avg_time}s/q
                      </div>
                    </div>
                    <div className="text-right">
                      <div className={`text-lg font-bold tabular-nums ${accuracyTextClass(t.accuracy)}`}>
                        {t.accuracy}%
                      </div>
                      <div className="text-xs text-gray-500 tabular-nums">
                        {t.correct}/{t.attempted} correct
                      </div>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-xs pt-1">
                    <div className="rounded-lg bg-gray-50 border border-gray-100 px-3 py-2 text-gray-700">
                      <span className="font-semibold text-gray-900">Low-scoring topics: </span>
                      {t.low_topics?.length
                        ? t.low_topics
                            .map((lt) => `${lt.subject_name}: ${lt.topic_name} (${lt.accuracy}%)`)
                            .join(" · ")
                        : "All topics scored 70%+ in this test."}
                    </div>
                    <div className="rounded-lg bg-gray-50 border border-gray-100 px-3 py-2 text-gray-700">
                      <span className="font-semibold text-gray-900">How to improve: </span>
                      {t.how_to_improve}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
