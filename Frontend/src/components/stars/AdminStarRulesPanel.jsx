"use client";

import React, { useEffect, useMemo, useState } from "react";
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
  SaveOutlined,
} from "@ant-design/icons";
import dayjs from "dayjs";
import { getStarRules, updateStarRules } from "@/app/services/starsService";

const PRACTICE_MODE_LABELS = {
  UNANSWERED: "Unanswered",
  INCORRECT: "Reattempt",
  BOTH: "Answered + unanswered",
};

export default function AdminStarRulesPanel() {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  const [maxStars, setMaxStars] = useState(5000);
  const [practiceMinQuestions, setPracticeMinQuestions] = useState(10);
  const [excludedCourseIds, setExcludedCourseIds] = useState([]);
  const [allCourses, setAllCourses] = useState([]);
  const [ranges, setRanges] = useState([]);
  const [practiceRules, setPracticeRules] = useState([]);
  const [unconfiguredModes, setUnconfiguredModes] = useState([]);
  const [updatedByName, setUpdatedByName] = useState(null);
  const [updatedAt, setUpdatedAt] = useState(null);

  const loadRules = async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await getStarRules();
      const d = res.data || {};
      setMaxStars(d.max_stars ?? 5000);
      setPracticeMinQuestions(d.practice_min_questions ?? 10);
      setExcludedCourseIds(d.excluded_course_ids || []);
      setAllCourses(d.all_courses || []);
      setRanges(
        (d.full_length_ranges || []).map((r, idx) => ({
          _key: `${idx}-${Date.now()}`,
          min_score: r.min_score,
          max_score: r.max_score,
          stars: r.stars,
        }))
      );
      setPracticeRules(d.practice_rules || []);
      setUnconfiguredModes(d.unconfigured_practice_modes || []);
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
    if (!Number.isInteger(Number(maxStars)) || Number(maxStars) < 1) {
      errors.push("Max stars must be at least 1.");
    }
    if (Number(practiceMinQuestions) < 0) {
      errors.push("Practice minimum questions cannot be negative.");
    }
    if (!ranges.length) {
      errors.push("At least one Full Length score range is required.");
      return { errors, warnings };
    }

    const sorted = [...ranges].sort((a, b) => Number(a.min_score) - Number(b.min_score));
    if (Number(sorted[0].min_score) !== 0) {
      errors.push("The first Full Length score range must start at 0.");
    }
    sorted.forEach((r, i) => {
      const minV = Number(r.min_score);
      const maxV = Number(r.max_score);
      const starsV = Number(r.stars);
      if (Number.isNaN(minV) || Number.isNaN(maxV) || Number.isNaN(starsV)) {
        errors.push(`Row ${i + 1}: all fields must be numbers.`);
        return;
      }
      if (minV < 0 || maxV < 0 || starsV < 0) {
        errors.push(`Row ${i + 1}: values cannot be negative.`);
      }
      if (minV > maxV) {
        errors.push(`Row ${i + 1}: min score (${minV}) cannot exceed max score (${maxV}).`);
      }
      if (i > 0) {
        const prev = sorted[i - 1];
        const expectedMin = Number(prev.max_score) + 1;
        if (minV < expectedMin) {
          errors.push(`Overlap between ${prev.min_score}-${prev.max_score} and ${minV}-${maxV}.`);
        } else if (minV > expectedMin) {
          errors.push(`Gap between ${prev.min_score}-${prev.max_score} and ${minV}-${maxV}.`);
        }
        if (starsV < Number(prev.stars)) {
          warnings.push(
            `Stars decrease from ${prev.stars} (${prev.min_score}-${prev.max_score}) to ${starsV} (${minV}-${maxV}).`
          );
        }
      }
    });
    return { errors, warnings };
  }, [maxStars, practiceMinQuestions, ranges]);

  const handleRangeChange = (index, field, value) => {
    setRanges((prev) =>
      prev.map((item, idx) => (idx === index ? { ...item, [field]: value } : item))
    );
  };

  const handlePracticeChange = (index, field, value) => {
    setPracticeRules((prev) =>
      prev.map((item, idx) => (idx === index ? { ...item, [field]: value } : item))
    );
  };

  const handleSaveConfirmed = async () => {
    setSaving(true);
    try {
      const payload = {
        settings: {
          max_stars: Number(maxStars),
          practice_min_questions: Number(practiceMinQuestions),
          excluded_course_ids: excludedCourseIds,
        },
        full_length_ranges: ranges.map((r) => ({
          min_score: Number(r.min_score),
          max_score: Number(r.max_score),
          stars: Number(r.stars),
        })),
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
      setRanges(
        (d.full_length_ranges || []).map((r, idx) => ({
          _key: `${idx}-${Date.now()}`,
          min_score: r.min_score,
          max_score: r.max_score,
          stars: r.stars,
        }))
      );
      setPracticeRules(d.practice_rules || []);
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

  const handleSaveClick = () => {
    if (validation.errors.length > 0) {
      message.error(validation.errors[0]);
      return;
    }
    Modal.confirm({
      title: "Save star rules?",
      icon: <ExclamationCircleOutlined />,
      content:
        "Changes apply to future tests only. Existing student balances and ledger entries will not be recalculated.",
      okText: "Save rules",
      cancelText: "Cancel",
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
    <div className="space-y-6">
      <Alert
        type="info"
        showIcon
        message="Changes apply to future tests only."
        description={
          <span>
            Every awarded entry stores a snapshot of the rule in effect at that time.
            {updatedAt ? (
              <span className="ml-2 text-gray-700 font-medium">
                Last updated {dayjs(updatedAt).format("MMM D, YYYY h:mm A")}
                {updatedByName ? ` by ${updatedByName}` : ""}.
              </span>
            ) : null}
          </span>
        }
      />

      {unconfiguredModes.length > 0 ? (
        <Alert
          type="warning"
          showIcon
          message="Unconfigured practice modes detected"
          description={`Modes seen in tests without a rule: ${unconfiguredModes.join(", ")}. Unknown modes award 0 stars until configured.`}
        />
      ) : null}

      {/* Global Settings */}
      <div className="bg-white rounded-xl border border-gray-200 p-4 md:p-5 shadow-sm space-y-4">
        <h3 className="text-base font-semibold text-gray-900 m-0">General settings</h3>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div>
            <label className="block text-xs font-semibold text-gray-800 mb-1">
              Max star cap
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
              Min questions (started & attempted)
            </label>
            <InputNumber
              min={0}
              max={500}
              value={practiceMinQuestions}
              onChange={(v) => setPracticeMinQuestions(v ?? 0)}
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
                  style={{ color: "#f59403", fontSize: 15, cursor: "default" }}
                  className="flex-shrink-0 ml-1"
                  aria-label="Course exclusion info"
                />
              </Tooltip>
            </div>
          </div>
        </div>
      </div>

      {/* Full Length Score Ranges */}
      <div className="bg-white rounded-xl border border-gray-200 p-4 md:p-5 shadow-sm space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-gray-900 m-0">
              Full length score ranges
            </h3>
            <p className="text-xs text-gray-700 mt-0.5 mb-0">
              Ranges must start at 0 and be contiguous with no gaps or overlaps.
            </p>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            <Button
              icon={<PlusOutlined />}
              onClick={() => {
                const last = ranges[ranges.length - 1];
                const nextMin = last ? Number(last.max_score) + 1 : 0;
                setRanges((prev) => [
                  ...prev,
                  {
                    _key: `${prev.length}-${Date.now()}`,
                    min_score: nextMin,
                    max_score: nextMin + 100,
                    stars: last ? Number(last.stars) : 0,
                  },
                ]);
              }}
            >
              Add range
            </Button>
          </div>
        </div>

        {validation.errors.length > 0 ? (
          <Alert
            type="error"
            showIcon
            message="Validation error"
            description={validation.errors.join(" ")}
          />
        ) : null}
        {validation.warnings.length > 0 ? (
          <Alert
            type="warning"
            showIcon
            message="Warning"
            description={validation.warnings.join(" ")}
          />
        ) : null}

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
              {ranges.map((r, idx) => (
                <tr key={r._key || idx}>
                  <td className="py-2 pr-3">
                    <InputNumber
                      min={0}
                      max={10000}
                      value={r.min_score}
                      onChange={(v) => handleRangeChange(idx, "min_score", v ?? 0)}
                    />
                  </td>
                  <td className="py-2 pr-3">
                    <InputNumber
                      min={0}
                      max={10000}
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
                      disabled={ranges.length <= 1}
                      onClick={() =>
                        setRanges((prev) => prev.filter((_, rIdx) => rIdx !== idx))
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
        <div className="flex flex-col gap-1">
          <h3 className="text-base font-semibold text-gray-900 m-0">Practice test rules</h3>
          <p className="text-xs text-gray-700 m-0">
            Students must start with at least {practiceMinQuestions} questions and attempt at least{" "}
            {practiceMinQuestions} questions to earn practice stars.
          </p>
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

      <div className="flex justify-end">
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
