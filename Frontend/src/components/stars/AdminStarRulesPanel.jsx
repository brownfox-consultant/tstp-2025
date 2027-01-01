"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  Button,
  Input,
  InputNumber,
  Modal,
  Select,
  Skeleton,
  Switch,
  Tag,
  Tooltip,
  message,
} from "antd";
import {
  DeleteOutlined,
  ExclamationCircleOutlined,
  InfoCircleOutlined,
  PlusOutlined,
  ReloadOutlined,
  SaveOutlined,
} from "@ant-design/icons";
import dayjs from "dayjs";
import {
  getStarRules,
  resetStarRules,
  updateStarRules,
} from "@/app/services/starsService";

const PRACTICE_MODE_LABELS = {
  UNANSWERED: "Unanswered",
  INCORRECT: "Reattempt",
  BOTH: "Answered + unanswered",
};

const FULL_LENGTH_CATEGORIES = [
  { key: "BOTH_SUBJECTS", label: "Both Subjects", maxScore: 1600 },
  { key: "SINGLE_SUBJECT", label: "Single Subject", maxScore: 800 },
  {
    key: "SINGLE_SUBJECT_SINGLE_SECTION",
    label: "Single Subject + Single Section",
    maxScore: 400,
  },
];

function validateCategoryRanges(catMeta, list) {
  const errors = [];
  const warnings = [];
  const prefix = catMeta.label;
  if (!list || !list.length) {
    errors.push(`${prefix}: At least one Full Length score range is required.`);
    return { errors, warnings };
  }
  const sorted = [...list].sort((a, b) => Number(a.min_score) - Number(b.min_score));
  if (Number(sorted[0].min_score) !== 0) {
    errors.push(`${prefix}: The first Full Length score range must start at 0.`);
  }
  sorted.forEach((r, i) => {
    const minV = Number(r.min_score);
    const maxV = Number(r.max_score);
    const starsV = Number(r.stars);
    if (Number.isNaN(minV) || Number.isNaN(maxV) || Number.isNaN(starsV)) {
      errors.push(`${prefix} row ${i + 1}: all fields must be numbers.`);
      return;
    }
    if (minV < 0 || maxV < 0 || starsV < 0) {
      errors.push(`${prefix} row ${i + 1}: values cannot be negative.`);
    }
    if (minV > maxV) {
      errors.push(`${prefix} row ${i + 1}: min score (${minV}) cannot exceed max score (${maxV}).`);
    }
    if (maxV > catMeta.maxScore) {
      errors.push(`${prefix} row ${i + 1}: max score (${maxV}) cannot exceed ${catMeta.maxScore}.`);
    }
    if (i > 0) {
      const prev = sorted[i - 1];
      const expectedMin = Number(prev.max_score) + 1;
      if (minV < expectedMin) {
        errors.push(`${prefix}: Overlap between ${prev.min_score}-${prev.max_score} and ${minV}-${maxV}.`);
      } else if (minV > expectedMin) {
        errors.push(`${prefix}: Gap between ${prev.min_score}-${prev.max_score} and ${minV}-${maxV}.`);
      }
      if (starsV < Number(prev.stars)) {
        warnings.push(
          `${prefix}: Stars decrease from ${prev.stars} (${prev.min_score}-${prev.max_score}) to ${starsV} (${minV}-${maxV}).`
        );
      }
    }
  });
  return { errors, warnings };
}

function mapRangeRows(rows, prefixKey) {
  return (rows || []).map((r, idx) => ({
    _key: `${prefixKey}-${idx}-${Date.now()}`,
    min_score: r.min_score,
    max_score: r.max_score,
    stars: r.stars,
  }));
}

export default function AdminStarRulesPanel() {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [resettingTarget, setResettingTarget] = useState(null);
  const [customizedBySection, setCustomizedBySection] = useState({
    full_length_by_category: {
      BOTH_SUBJECTS: false,
      SINGLE_SUBJECT: false,
      SINGLE_SUBJECT_SINGLE_SECTION: false,
    },
    practice: false,
    any: false,
  });
  const [error, setError] = useState(null);

  const [maxStars, setMaxStars] = useState(5000);
  const [fullLengthCompletionBonus, setFullLengthCompletionBonus] = useState(100);
  const [practiceMinQuestions, setPracticeMinQuestions] = useState(10);
  const [excludedCourseIds, setExcludedCourseIds] = useState([]);
  const [allCourses, setAllCourses] = useState([]);
  const [activeFlCategory, setActiveFlCategory] = useState("BOTH_SUBJECTS");
  const [rangesByCategory, setRangesByCategory] = useState({
    BOTH_SUBJECTS: [],
    SINGLE_SUBJECT: [],
    SINGLE_SUBJECT_SINGLE_SECTION: [],
  });
  const [practiceRules, setPracticeRules] = useState([]);
  const [unconfiguredModes, setUnconfiguredModes] = useState([]);
  const [updatedByName, setUpdatedByName] = useState(null);
  const [updatedAt, setUpdatedAt] = useState(null);
  const flAlertRef = useRef(null);
  const prevAlertSignatureRef = useRef("");

  const hydrateRanges = (d) => {
    const byCat = d.full_length_ranges_by_category || {};
    setRangesByCategory({
      BOTH_SUBJECTS: mapRangeRows(byCat.BOTH_SUBJECTS ?? d.full_length_ranges ?? [], "BOTH"),
      SINGLE_SUBJECT: mapRangeRows(byCat.SINGLE_SUBJECT ?? [], "SINGLE"),
      SINGLE_SUBJECT_SINGLE_SECTION: mapRangeRows(
        byCat.SINGLE_SUBJECT_SINGLE_SECTION ?? [],
        "SINGLE_SEC"
      ),
    });
  };

  const loadRules = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await getStarRules();
      const d = res.data || {};
      setMaxStars(d.max_stars ?? 5000);
      setFullLengthCompletionBonus(d.full_length_completion_bonus ?? 100);
      setPracticeMinQuestions(d.practice_min_questions ?? 10);
      setExcludedCourseIds(d.excluded_course_ids || []);
      setAllCourses(d.all_courses || []);
      hydrateRanges(d);
      setPracticeRules(d.practice_rules || []);
      setUnconfiguredModes(d.unconfigured_practice_modes || []);
      setCustomizedBySection(
        d.customized_by_section || {
          full_length_by_category: {
            BOTH_SUBJECTS: false,
            SINGLE_SUBJECT: false,
            SINGLE_SUBJECT_SINGLE_SECTION: false,
          },
          practice: false,
          any: Boolean(d.is_customized),
        }
      );
      setUpdatedByName(d.updated_by_name || null);
      setUpdatedAt(d.updated_at || null);
    } catch (err) {
      setError(err?.response?.data?.detail || "Unable to load star rules.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    loadRules();
  }, []);

  const validation = useMemo(() => {
    const errors = [];
    const warnings = [];
    const errorsByCategory = {};

    if (!Number.isInteger(Number(maxStars)) || Number(maxStars) < 1) {
      errors.push("Max stars must be at least 1.");
    }
    if (Number(practiceMinQuestions) < 0) {
      errors.push("Practice minimum questions cannot be negative.");
    }

    FULL_LENGTH_CATEGORIES.forEach((catMeta) => {
      const res = validateCategoryRanges(catMeta, rangesByCategory[catMeta.key] || []);
      errorsByCategory[catMeta.key] = res.errors;
      errors.push(...res.errors);
      warnings.push(...res.warnings);
    });

    return { errors, warnings, errorsByCategory };
  }, [maxStars, practiceMinQuestions, rangesByCategory]);

  const flAlertSignature = `${validation.errors.join("|")}::${validation.warnings.join("|")}`;
  useEffect(() => {
    if (!loading && (validation.errors.length > 0 || validation.warnings.length > 0)) {
      if (prevAlertSignatureRef.current !== flAlertSignature) {
        flAlertRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      }
    }
    prevAlertSignatureRef.current = flAlertSignature;
  }, [loading, flAlertSignature, validation.errors.length, validation.warnings.length]);

  const activeCategoryMeta =
    FULL_LENGTH_CATEGORIES.find((c) => c.key === activeFlCategory) || FULL_LENGTH_CATEGORIES[0];
  const activeRanges = rangesByCategory[activeFlCategory] || [];

  const handleRangeChange = (index, field, value) => {
    setRangesByCategory((prev) => ({
      ...prev,
      [activeFlCategory]: (prev[activeFlCategory] || []).map((item, idx) =>
        idx === index ? { ...item, [field]: value } : item
      ),
    }));
  };

  const handleApplyProportionalFromBoth = () => {
    const base = [...(rangesByCategory.BOTH_SUBJECTS || [])].sort(
      (a, b) => Number(a.min_score) - Number(b.min_score)
    );
    if (!base.length) return;
    const ratio = activeCategoryMeta.maxScore / 1600;
    const scaled = [];
    base.forEach((r, idx) => {
      const minScore = idx === 0 ? 0 : scaled[idx - 1].max_score + 1;
      const rawMax = Math.round(Number(r.max_score) * ratio);
      const maxScore = Math.min(activeCategoryMeta.maxScore, Math.max(minScore, rawMax));
      const starsVal = Math.max(0, Math.round(Number(r.stars) * ratio));
      scaled.push({
        _key: `${activeFlCategory}-prop-${idx}-${Date.now()}`,
        min_score: minScore,
        max_score: idx === base.length - 1 ? activeCategoryMeta.maxScore : maxScore,
        stars: starsVal,
      });
    });
    setRangesByCategory((prev) => ({
      ...prev,
      [activeFlCategory]: scaled,
    }));
    message.success(`Applied proportional ranges for ${activeCategoryMeta.label} (${activeCategoryMeta.maxScore}).`);
  };

  const handlePracticeChange = (index, field, value) => {
    setPracticeRules((prev) =>
      prev.map((item, idx) => (idx === index ? { ...item, [field]: value } : item))
    );
  };

  const handleSaveConfirmed = async () => {
    setSaving(true);
    try {
      const serializeList = (arr) =>
        (arr || []).map((r) => ({
          min_score: Number(r.min_score),
          max_score: Number(r.max_score),
          stars: Number(r.stars),
        }));

      const payload = {
        settings: {
          max_stars: Number(maxStars),
          practice_min_questions: Number(practiceMinQuestions),
          excluded_course_ids: excludedCourseIds,
        },
        full_length_ranges: serializeList(rangesByCategory.BOTH_SUBJECTS),
        full_length_ranges_by_category: {
          BOTH_SUBJECTS: serializeList(rangesByCategory.BOTH_SUBJECTS),
          SINGLE_SUBJECT: serializeList(rangesByCategory.SINGLE_SUBJECT),
          SINGLE_SUBJECT_SINGLE_SECTION: serializeList(
            rangesByCategory.SINGLE_SUBJECT_SINGLE_SECTION
          ),
        },
        practice_rules: practiceRules.map((pr) => ({
          mode_key: pr.mode_key,
          label: pr.label,
          award_type: pr.award_type,
          bonus_stars: Number(pr.bonus_stars || 0),
          stars: Number(pr.stars),
          is_active: Boolean(pr.is_active),
        })),
      };
      const res = await updateStarRules(payload);
      const d = res.data || {};
      setUpdatedByName(d.updated_by_name || null);
      setUpdatedAt(d.updated_at || null);
      hydrateRanges(d);
      setPracticeRules(d.practice_rules || []);
      setCustomizedBySection(
        d.customized_by_section || {
          full_length_by_category: {
            BOTH_SUBJECTS: false,
            SINGLE_SUBJECT: false,
            SINGLE_SUBJECT_SINGLE_SECTION: false,
          },
          practice: false,
          any: Boolean(d.is_customized),
        }
      );
      message.success("Star rules updated for future tests.");
      if (d.warnings?.length) {
        message.warning(d.warnings[0]);
      }
    } catch (err) {
      message.error(err?.response?.data?.detail || "Failed to update star rules.");
    } finally {
      setSaving(false);
    }
  };

  const handleResetConfirmed = async (scope, category = null) => {
    const targetKey = scope === "full_length" ? `full_length:${category}` : scope;
    setResettingTarget(targetKey);
    try {
      const payload = scope === "full_length" ? { scope, category } : { scope };
      const res = await resetStarRules(payload);
      const d = res.data || {};
      if (scope === "practice" || scope === "all") {
        setPracticeMinQuestions(d.practice_min_questions ?? 5);
        setPracticeRules(d.practice_rules || []);
      }
      if (scope === "full_length" || scope === "all") {
        hydrateRanges(d);
      }
      setCustomizedBySection(
        d.customized_by_section || {
          full_length_by_category: {
            BOTH_SUBJECTS: false,
            SINGLE_SUBJECT: false,
            SINGLE_SUBJECT_SINGLE_SECTION: false,
          },
          practice: false,
          any: Boolean(d.is_customized),
        }
      );
      setUpdatedByName(d.updated_by_name || null);
      setUpdatedAt(d.updated_at || null);
      const label =
        scope === "practice"
          ? "Practice test rules"
          : `${FULL_LENGTH_CATEGORIES.find((c) => c.key === category)?.label || "Full length"} ranges`;
      message.success(`${label} reset to original system defaults.`);
    } catch (err) {
      message.error(err?.response?.data?.detail || "Failed to reset star rules.");
    } finally {
      setResettingTarget(null);
    }
  };

  const handleResetCategoryClick = () => {
    const catKey = activeFlCategory;
    const catLabel = activeCategoryMeta.label;
    Modal.confirm({
      title: `Reset ${catLabel} to default?`,
      icon: <ExclamationCircleOutlined style={{ color: "#f59403" }} />,
      content: `This will restore only ${catLabel} score ranges back to the original system defaults. Other tabs and Practice test rules will not be changed.`,
      okText: "Reset to default",
      okButtonProps: { danger: true },
      cancelText: "Cancel",
      onOk: () => handleResetConfirmed("full_length", catKey),
    });
  };

  const handleResetPracticeClick = () => {
    Modal.confirm({
      title: "Reset Practice test rules to default?",
      icon: <ExclamationCircleOutlined style={{ color: "#f59403" }} />,
      content:
        "This will restore only Practice test rules and minimum questions back to the original system defaults. Full length score ranges will not be changed.",
      okText: "Reset to default",
      okButtonProps: { danger: true },
      cancelText: "Cancel",
      onOk: () => handleResetConfirmed("practice"),
    });
  };

  const handleSaveClick = () => {
    if (validation.errors.length > 0) {
      flAlertRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
      message.error(validation.errors[0]);
      return;
    }
    Modal.confirm({
      title: "Save star rules?",
      icon: <ExclamationCircleOutlined style={{ color: "#f59403" }} />,
      content:
        "Changes apply to future tests only. Existing student balances and ledger entries will not be recalculated.",
      okText: "Save rules",
      cancelText: "Cancel",
      okButtonProps: {
        style: { backgroundColor: "#f59403", borderColor: "#f59403" },
      },
      onOk: handleSaveConfirmed,
    });
  };

  if (loading) {
    return <Skeleton active paragraph={{ rows: 8 }} />;
  }

  if (error) {
    return <Alert type="error" showIcon message={error} />;
  }

  return (
    <div className="space-y-5">
      <div className="inline-flex flex-wrap items-center gap-2 bg-amber-50/70 border border-amber-200 rounded-lg px-3 py-1.5 text-xs text-gray-800">
        <Tooltip
          overlayStyle={{ maxWidth: 300 }}
          title="Every awarded entry stores a snapshot of the rule in effect at that time. Existing student balances and ledger entries are never recalculated."
        >
          <span className="inline-flex items-center gap-1.5 font-semibold text-gray-900 cursor-default">
            <InfoCircleOutlined className="text-sm text-gray-500" aria-label="Rule snapshot info" />
            <span>Changes apply to future tests only.</span>
          </span>
        </Tooltip>
        {updatedAt ? (
          <span className="text-gray-600">
            Last updated {dayjs(updatedAt).format("MMM D, YYYY h:mm A")}
            {updatedByName ? ` by ${updatedByName}` : ""}.
          </span>
        ) : null}
      </div>

      {unconfiguredModes.length > 0 ? (
        <Alert
          type="warning"
          showIcon
          className="!w-fit !max-w-2xl !py-1.5 !px-3 !rounded-lg text-xs"
          message={
            <span className="text-xs">
              <strong className="mr-1">Unconfigured practice modes detected:</strong>
              Modes seen in tests without a rule: {unconfiguredModes.join(", ")}. Unknown modes award 0 stars until configured.
            </span>
          }
        />
      ) : null}

      {/* Global Settings */}
      <div className="bg-white rounded-xl border border-gray-200 p-4 md:p-5 shadow-sm space-y-4">
        <h3 className="text-base font-semibold text-gray-900 m-0">General settings</h3>
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          <div>
            <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-gray-800 mb-1">
              <span>Reward redemption threshold</span>
              <Tooltip
                overlayStyle={{ maxWidth: 280 }}
                title="Stars required per reward redemption (default 5,000). Students continue earning stars past this threshold, and each redemption immediately deducts this amount."
              >
                <InfoCircleOutlined
                  className="text-sm text-gray-500 cursor-default"
                  aria-label="Reward redemption threshold info"
                />
              </Tooltip>
            </label>
            <InputNumber
              min={1}
              max={1000000}
              value={maxStars}
              onChange={(v) => setMaxStars(v ?? 1)}
              className="w-full"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-gray-800 mb-1">
              Excluded courses
            </label>
            <div className="flex items-center rounded-md border border-gray-300 bg-white pr-2.5 focus-within:border-[#f59403] transition-colors">
              <Select
                mode="multiple"
                allowClear
                bordered={false}
                placeholder="All courses earn stars (select to exclude)"
                value={excludedCourseIds}
                onChange={setExcludedCourseIds}
                className="flex-1 min-w-0"
                options={allCourses.map((c) => ({ label: c.name, value: c.id }))}
              />
              <Tooltip
                placement="topRight"
                overlayStyle={{ maxWidth: 280 }}
                title="Selected courses will be excluded from earning stars (students in selected courses earn 0 stars). Leave empty so all courses earn stars."
              >
                <InfoCircleOutlined
                  className="text-sm text-gray-500 cursor-default flex-shrink-0 ml-1"
                  aria-label="Course exclusion info"
                />
              </Tooltip>
            </div>
          </div>
        </div>
      </div>

      {/* Full Length Score Ranges (3 Categories) */}
      <div className="bg-white rounded-xl border border-gray-200 p-4 md:p-5 shadow-sm space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-gray-900 m-0 inline-flex items-center gap-1.5">
              <span>Full length score ranges</span>
              <Tooltip
                overlayStyle={{ maxWidth: 310 }}
                title={`In addition to score-tier stars, students earn +${fullLengthCompletionBonus} completion bonus stars once per completed Full Length Test across all categories (excluding mid-exam exits).`}
              >
                <InfoCircleOutlined
                  className="text-sm text-gray-500 cursor-default"
                  aria-label="Full length completion bonus info"
                />
              </Tooltip>
            </h3>
            <p className="text-xs text-gray-700 mt-0.5 mb-0">
              Each category range must start at 0, stay contiguous with no gaps or overlaps, and stay within its maximum score.
            </p>
            <p className="text-xs font-medium text-amber-900 mt-1 mb-0">
              Completion bonus: +{fullLengthCompletionBonus} stars awarded once per completed Full Length Test (all categories, excluding mid-exam exits).
            </p>
          </div>
        </div>

        {/* Category Selector Tabs */}
        <div className="flex flex-wrap items-center gap-2">
          {FULL_LENGTH_CATEGORIES.map((cat) => {
            const isSelected = activeFlCategory === cat.key;
            const hasErr = (validation.errorsByCategory?.[cat.key] || []).length > 0;
            return (
              <button
                key={cat.key}
                type="button"
                onClick={() => setActiveFlCategory(cat.key)}
                className={`px-3 py-1.5 rounded-lg text-xs font-medium border transition cursor-pointer flex items-center gap-2 ${
                  isSelected
                    ? "bg-[#f59403] border-[#f59403] text-white font-semibold shadow-2xs"
                    : hasErr
                      ? "bg-red-50 border-red-300 text-red-700 hover:bg-red-100"
                      : "bg-gray-50 border-gray-200 text-gray-800 hover:bg-gray-100"
                }`}
              >
                <span>{cat.label}</span>
                <Tag
                  className={`m-0 text-[11px] font-semibold border-0 ${
                    isSelected ? "bg-white/20 text-white" : "bg-white text-gray-700"
                  }`}
                >
                  Max {cat.maxScore}
                </Tag>
              </button>
            );
          })}
        </div>

        {/* Tab-Wise Info & Actions Bar */}
        <div className="text-xs text-gray-700 bg-gray-50 border border-gray-200 rounded-lg px-3.5 py-2.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-col sm:flex-row sm:items-center gap-1 sm:gap-2">
            <span>
              Configuring: <strong>{activeCategoryMeta.label}</strong> (Max score:{" "}
              <strong>{activeCategoryMeta.maxScore}</strong>)
            </span>
            <span className="hidden sm:inline text-gray-300">|</span>
            {activeFlCategory === "BOTH_SUBJECTS" ? (
              <span className="text-gray-600">
                Courses under 1600 are automatically normalized to 1600.
              </span>
            ) : activeFlCategory === "SINGLE_SUBJECT_SINGLE_SECTION" ? (
              <span className="text-gray-600">
                Single-section scores are normalized onto the 400 scale.
              </span>
            ) : (
              <span className="text-gray-600">
                Evaluated directly on the 800-point scale.
              </span>
            )}
          </div>

          <div className="flex items-center gap-2 flex-wrap shrink-0">
            {activeFlCategory !== "BOTH_SUBJECTS" && (
              <div className="inline-flex items-center gap-1.5">
                <Button size="small" onClick={handleApplyProportionalFromBoth}>
                  Sync {activeCategoryMeta.label} proportionally ({activeCategoryMeta.maxScore})
                </Button>
                <Tooltip
                  overlayStyle={{ maxWidth: 290 }}
                  title={`Scales Both Subjects (1600) ranges and stars by ${activeCategoryMeta.maxScore === 800 ? "half (0.5x)" : "quarter (0.25x)"} into ${activeCategoryMeta.label} only.`}
                >
                  <InfoCircleOutlined
                    className="text-sm text-gray-500 cursor-default"
                    aria-label="Sync proportionally info"
                  />
                </Tooltip>
              </div>
            )}
            <Tooltip
              title={
                activeRanges.length > 0 &&
                Number(activeRanges[activeRanges.length - 1].max_score) >= activeCategoryMeta.maxScore
                  ? `Maximum score (${activeCategoryMeta.maxScore}) reached. Lower the last row's Max score to add another tier.`
                  : `Add a new score range inside ${activeCategoryMeta.label}`
              }
            >
              <Button
                size="small"
                icon={<PlusOutlined />}
                disabled={
                  activeRanges.length > 0 &&
                  Number(activeRanges[activeRanges.length - 1].max_score) >= activeCategoryMeta.maxScore
                }
                onClick={() => {
                  const last = activeRanges[activeRanges.length - 1];
                  const nextMin = last ? Number(last.max_score) + 1 : 0;
                  const nextMax = Math.min(
                    activeCategoryMeta.maxScore,
                    nextMin + Math.max(25, Math.round(100 * (activeCategoryMeta.maxScore / 1600)))
                  );
                  setRangesByCategory((prev) => ({
                    ...prev,
                    [activeFlCategory]: [
                      ...(prev[activeFlCategory] || []),
                      {
                        _key: `${activeFlCategory}-${(prev[activeFlCategory] || []).length}-${Date.now()}`,
                        min_score: nextMin,
                        max_score: Math.max(nextMin, nextMax),
                        stars: last ? Number(last.stars) : 0,
                      },
                    ],
                  }));
                }}
              >
                Add range
              </Button>
            </Tooltip>
            {customizedBySection.full_length_by_category?.[activeFlCategory] ? (
              <Button
                size="small"
                danger
                icon={<ReloadOutlined />}
                loading={resettingTarget === `full_length:${activeFlCategory}`}
                onClick={handleResetCategoryClick}
              >
                Reset to default
              </Button>
            ) : null}
          </div>
        </div>

        <div ref={flAlertRef} className="space-y-2">
          {validation.errors.length > 0 ? (
            <Alert
              type="error"
              showIcon
              className="!w-fit !max-w-xl !py-1.5 !px-3 !rounded-lg text-xs"
              message={
                <span className="text-xs">
                  <strong className="mr-1">Validation error:</strong>
                  {validation.errors.join(" ")}
                </span>
              }
            />
          ) : null}
          {validation.warnings.length > 0 ? (
            <Alert
              type="warning"
              showIcon
              className="!w-fit !max-w-xl !py-1.5 !px-3 !rounded-lg text-xs"
              message={
                <span className="text-xs">
                  <strong className="mr-1">Warning:</strong>
                  {validation.warnings.join(" ")}
                </span>
              }
            />
          ) : null}
        </div>

        <div className="overflow-x-auto">
          <table className="w-full text-sm border-collapse">
            <thead>
              <tr className="border-b border-gray-200 text-left text-xs font-semibold text-gray-800">
                <th className="py-2 pr-3">Min score</th>
                <th className="py-2 pr-3">Max score</th>
                <th className="py-2 pr-3">Stars</th>
                <th className="py-2 text-right">Action</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {activeRanges.map((r, idx) => (
                <tr key={r._key || idx}>
                  <td className="py-2 pr-3">
                    <InputNumber
                      min={0}
                      max={activeCategoryMeta.maxScore}
                      value={r.min_score}
                      onChange={(v) => handleRangeChange(idx, "min_score", v ?? 0)}
                    />
                  </td>
                  <td className="py-2 pr-3">
                    <InputNumber
                      min={0}
                      max={activeCategoryMeta.maxScore}
                      value={r.max_score}
                      onChange={(v) => handleRangeChange(idx, "max_score", v ?? 0)}
                    />
                  </td>
                  <td className="py-2 pr-3">
                    <InputNumber
                      min={0}
                      max={10000}
                      value={r.stars}
                      onChange={(v) => handleRangeChange(idx, "stars", v ?? 0)}
                    />
                  </td>
                  <td className="py-2 text-right">
                    <Button
                      danger
                      type="text"
                      icon={<DeleteOutlined />}
                      disabled={activeRanges.length <= 1}
                      onClick={() =>
                        setRangesByCategory((prev) => ({
                          ...prev,
                          [activeFlCategory]: (prev[activeFlCategory] || []).filter(
                            (_, rIdx) => rIdx !== idx
                          ),
                        }))
                      }
                      aria-label={`Remove range row ${idx + 1}`}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Practice Rules */}
      <div className="bg-white rounded-xl border border-gray-200 p-4 md:p-5 shadow-sm space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex flex-col gap-1">
            <h3 className="text-base font-semibold text-gray-900 m-0">Practice test rules</h3>
            <p className="text-xs text-gray-700 m-0">
              Students must start with at least {practiceMinQuestions} questions and attempt at least{" "}
              {practiceMinQuestions} questions to earn practice stars.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-3 shrink-0">
            <div className="flex items-center gap-2">
              <label className="inline-flex items-center gap-1.5 text-xs font-semibold text-gray-800 whitespace-nowrap">
                <span>Min questions (started &amp; attempted)</span>
                <Tooltip
                  placement="topRight"
                  overlayStyle={{ maxWidth: 290 }}
                  title="Applies only to self-customised practice tests. Students must start with at least this many questions and attempt (not skip) at least this many before finishing to earn any practice stars."
                >
                  <InfoCircleOutlined
                    className="text-sm text-gray-500 cursor-default"
                    aria-label="Practice min questions info"
                  />
                </Tooltip>
              </label>
              <InputNumber
                min={0}
                max={500}
                value={practiceMinQuestions}
                onChange={(v) => setPracticeMinQuestions(v ?? 0)}
                className="w-24"
              />
            </div>
            {customizedBySection.practice ? (
              <Button
                size="small"
                danger
                icon={<ReloadOutlined />}
                loading={resettingTarget === "practice"}
                onClick={handleResetPracticeClick}
              >
                Reset to default
              </Button>
            ) : null}
          </div>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full min-w-[780px] table-fixed text-sm border-collapse">
            <thead>
              <tr className="border-b border-gray-200 text-left text-xs font-semibold text-gray-800">
                <th className="py-2 pr-4 w-[18%]">Mode</th>
                <th className="py-2 pr-4 w-[28%]">Display label</th>
                <th className="py-2 pr-4 w-[25%]">Award type</th>
                <th className="py-2 pr-4 w-[11%]">Bonus stars</th>
                <th className="py-2 pr-4 w-[11%]">Per correct Q</th>
                <th className="py-2 w-[7%]">Active</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {practiceRules.map((pr, idx) => (
                <tr key={pr.mode_key}>
                  <td className="py-2 pr-4 text-xs text-gray-900">
                    <Tag className="m-0 font-medium text-gray-900">
                      {PRACTICE_MODE_LABELS[pr.mode_key] || pr.mode_key}
                    </Tag>
                  </td>
                  <td className="py-2 pr-4">
                    <Input
                      value={pr.label}
                      onChange={(e) => handlePracticeChange(idx, "label", e.target.value)}
                      maxLength={80}
                      className="w-full"
                    />
                  </td>
                  <td className="py-2 pr-4">
                    <Select
                      value={pr.award_type}
                      onChange={(v) => handlePracticeChange(idx, "award_type", v)}
                      className="w-full"
                      options={[
                        { label: "Bonus + per correct answer", value: "BONUS_PER_CORRECT" },
                        { label: "Flat per completed test", value: "FLAT" },
                        { label: "Per first-time correct Q", value: "PER_CORRECT" },
                      ]}
                    />
                  </td>
                  <td className="py-2 pr-4">
                    <InputNumber
                      min={0}
                      max={1000}
                      disabled={pr.award_type !== "BONUS_PER_CORRECT"}
                      value={pr.bonus_stars ?? 0}
                      onChange={(v) => handlePracticeChange(idx, "bonus_stars", v ?? 0)}
                      className="w-full"
                    />
                  </td>
                  <td className="py-2 pr-4">
                    <InputNumber
                      min={0}
                      max={1000}
                      value={pr.stars}
                      onChange={(v) => handlePracticeChange(idx, "stars", v ?? 0)}
                      className="w-full"
                    />
                  </td>
                  <td className="py-2">
                    <Switch
                      checked={Boolean(pr.is_active)}
                      onChange={(checked) => handlePracticeChange(idx, "is_active", checked)}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-end gap-3">
        <Button
          type="primary"
          size="large"
          icon={<SaveOutlined />}
          loading={saving}
          disabled={validation.errors.length > 0}
          onClick={handleSaveClick}
        >
          Save star rules
        </Button>
      </div>
    </div>
  );
}
