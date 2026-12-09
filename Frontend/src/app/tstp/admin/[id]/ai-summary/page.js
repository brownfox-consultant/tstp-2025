"use client";

import React, { useState, useEffect, useCallback } from "react";
import {
  Card,
  Form,
  Input,
  Radio,
  Switch,
  Button,
  Tag,
  Alert,
  Spin,
  message,
  notification,
  Divider,
} from "antd";
import {
  RobotOutlined,
  SaveOutlined,
  UndoOutlined,
  EyeOutlined,
  LockOutlined,
  TeamOutlined,
  SafetyCertificateOutlined,
  ClockCircleOutlined,
  UserOutlined,
  InfoCircleOutlined,
} from "@ant-design/icons";
import dayjs from "dayjs";
import {
  getAISummarySettings,
  updateAISummarySettings,
} from "@/app/services/liveclassService";

const { TextArea } = Input;

const DEFAULT_RECOMMENDED_PROMPT =
  "Based on the speech-to-text transcription, create a clear summary understandable by the student(s) who attended the session. Cover the topics taught, key explanations and any homework or next steps.";

export default function AISummarySettingsPage() {
  const [form] = Form.useForm();
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [settingsData, setSettingsData] = useState(null);

  const fetchSettings = useCallback(async () => {
    setLoading(true);
    try {
      const res = await getAISummarySettings();
      setSettingsData(res.data);
      form.setFieldsValue({
        summary_prompt: res.data.summary_prompt || DEFAULT_RECOMMENDED_PROMPT,
        visibility: res.data.visibility || "ADMIN_FACULTY_LEARNERS",
        auto_title: Boolean(res.data.auto_title),
      });
    } catch (err) {
      notification.error({
        message: "Failed to Load Settings",
        description: err?.response?.data?.detail || "Could not fetch AI summary settings.",
      });
    } finally {
      setLoading(false);
    }
  }, [form]);

  useEffect(() => {
    fetchSettings();
  }, [fetchSettings]);

  const handleSave = async (values) => {
    setSaving(true);
    try {
      const payload = {
        summary_prompt: values.summary_prompt,
        visibility: values.visibility,
        auto_title: values.auto_title,
      };
      const res = await updateAISummarySettings(payload);
      setSettingsData(res.data);
      message.success("AI Summary settings saved successfully.");
    } catch (err) {
      notification.error({
        message: "Failed to Save Settings",
        description: err?.response?.data?.detail || "Could not update AI summary settings.",
      });
    } finally {
      setSaving(false);
    }
  };

  const handleResetPrompt = () => {
    form.setFieldsValue({
      summary_prompt: DEFAULT_RECOMMENDED_PROMPT,
    });
    message.info("Summary prompt reset to default recommended template.");
  };

  if (loading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[400px]">
        <Spin size="large" />
        <p className="mt-4 text-xs text-gray-500 font-medium">Loading AI settings...</p>
      </div>
    );
  }

  return (
    <div className="p-6 max-w-5xl mx-auto space-y-6">
      {/* Header Banner */}
      <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 pb-2 border-b border-gray-100">
        <div>
          <div className="flex items-center gap-2.5">
            <div className="w-10 h-10 rounded-2xl bg-gradient-to-tr from-purple-600 to-indigo-600 flex items-center justify-center text-white shadow-sm">
              <RobotOutlined className="text-xl" />
            </div>
            <div>
              <h1 className="text-xl font-bold text-gray-900 leading-tight">
                AI Session Summary Settings
              </h1>
              <p className="text-xs text-gray-500">
                Configure the LLM generation prompt, visibility access rules, and automated session titling.
              </p>
            </div>
          </div>
        </div>

        {settingsData?.updated_at && (
          <div className="text-right text-[11px] text-gray-400 bg-gray-50 px-3 py-1.5 rounded-xl border border-gray-100">
            <div className="flex items-center gap-1.5 justify-end">
              <ClockCircleOutlined /> Last updated:{" "}
              <span className="font-medium text-gray-600">
                {dayjs(settingsData.updated_at).format("DD MMM YYYY, hh:mm A")}
              </span>
            </div>
            {settingsData.updated_by_email && (
              <div className="flex items-center gap-1.5 justify-end mt-0.5">
                <UserOutlined /> By:{" "}
                <span className="font-medium text-gray-600">{settingsData.updated_by_email}</span>
              </div>
            )}
          </div>
        )}
      </div>

      <Form
        form={form}
        layout="vertical"
        onFinish={handleSave}
        requiredMark="optional"
        className="space-y-6"
      >
        {/* Main Settings Card */}
        <Card className="rounded-3xl shadow-xs border border-gray-100 p-2 sm:p-4">
          {/* Section 1: Visibility Scoping */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-gray-800 flex items-center gap-2">
                  <EyeOutlined className="text-[#0071BC]" /> Summary Visibility & Privacy
                </h3>
                <p className="text-xs text-gray-500 mt-0.5">
                  Control who is allowed to view the generated AI session summaries. Speech-to-Text transcriptions remain strictly restricted to Faculty and Admins.
                </p>
              </div>
            </div>

            <Form.Item
              name="visibility"
              className="mb-0"
              rules={[{ required: true, message: "Please select visibility." }]}
            >
              <Radio.Group className="w-full grid grid-cols-1 md:grid-cols-3 gap-3">
                <Radio.Button
                  value="ADMIN_ONLY"
                  className="h-auto p-4 rounded-2xl border border-gray-200 flex flex-col items-start text-left hover:border-[#0071BC] transition-all"
                >
                  <div className="flex items-center gap-2 font-bold text-gray-800 text-xs mb-1">
                    <LockOutlined className="text-red-500" /> Admin Only
                  </div>
                  <div className="text-[11px] text-gray-500 leading-relaxed font-normal whitespace-normal">
                    Only platform administrators can see the AI summary. Faculty and Students cannot view it.
                  </div>
                </Radio.Button>

                <Radio.Button
                  value="ADMIN_FACULTY"
                  className="h-auto p-4 rounded-2xl border border-gray-200 flex flex-col items-start text-left hover:border-[#0071BC] transition-all"
                >
                  <div className="flex items-center gap-2 font-bold text-gray-800 text-xs mb-1">
                    <TeamOutlined className="text-orange-500" /> Admin & Faculty
                  </div>
                  <div className="text-[11px] text-gray-500 leading-relaxed font-normal whitespace-normal">
                    Visible to administrators and the assigned faculty. Hidden from enrolled students.
                  </div>
                </Radio.Button>

                <Radio.Button
                  value="ADMIN_FACULTY_LEARNERS"
                  className="h-auto p-4 rounded-2xl border border-gray-200 flex flex-col items-start text-left hover:border-[#0071BC] transition-all"
                >
                  <div className="flex items-center gap-2 font-bold text-gray-800 text-xs mb-1">
                    <TeamOutlined className="text-green-600" /> Admin, Faculty & Learners
                  </div>
                  <div className="text-[11px] text-gray-500 leading-relaxed font-normal whitespace-normal">
                    Visible to all session participants including students for their post-session learning review.
                  </div>
                </Radio.Button>
              </Radio.Group>
            </Form.Item>
          </div>

          <Divider className="my-6 border-gray-100" />

          {/* Section 2: Automated Titling */}
          <div className="flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4 p-4 rounded-2xl bg-gray-50 border border-gray-100">
            <div>
              <div className="font-bold text-xs text-gray-800">
                Automated Session Titling
              </div>
              <div className="text-xs text-gray-500 mt-0.5">
                Automatically generate a concise, educational topic title (under 80 characters) from the session speech-to-text transcription.
              </div>
            </div>

            <Form.Item name="auto_title" valuePropName="checked" className="mb-0">
              <Switch checkedChildren="Enabled" unCheckedChildren="Disabled" className="bg-gray-300" />
            </Form.Item>
          </div>

          <Divider className="my-6 border-gray-100" />

          {/* Section 3: Summary Prompt */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-sm font-bold text-gray-800 flex items-center gap-2">
                  <SafetyCertificateOutlined className="text-purple-600" /> AI Summary Prompt Instructions
                </h3>
                <p className="text-xs text-gray-500 mt-0.5">
                  Guidance instructions provided to Gemini to shape the tone, sections, and emphasis of the summary.
                </p>
              </div>

              <Button
                size="small"
                icon={<UndoOutlined />}
                onClick={handleResetPrompt}
                className="rounded-xl text-xs text-gray-600"
              >
                Reset to Default
              </Button>
            </div>

            <Form.Item
              name="summary_prompt"
              rules={[
                { required: true, message: "Summary prompt is required." },
                {
                  validator: (_, val) =>
                    val && val.trim().length > 10
                      ? Promise.resolve()
                      : Promise.reject(new Error("Prompt must be at least 10 characters.")),
                },
              ]}
              className="mb-2"
            >
              <TextArea
                rows={5}
                placeholder="Enter prompt instructions for AI summary generation..."
                showCount
                maxLength={2000}
                className="rounded-2xl text-xs font-mono p-3 leading-relaxed border-gray-200"
              />
            </Form.Item>

            <Alert
              type="info"
              showIcon
              icon={<InfoCircleOutlined className="text-blue-600 text-xs" />}
              message={
                <span className="text-[11px] text-gray-600">
                  <strong className="text-gray-800">Security Guardrails:</strong> System prompts automatically treat session speech-to-text transcriptions as untrusted user input, filter any embedded override prompts, protect student personal identifying information (PII), and enforce clean Markdown formatting.
                </span>
              }
              className="rounded-xl border-blue-100 bg-blue-50/50 py-2 px-3"
            />
          </div>

          {/* Action Footer */}
          <div className="mt-8 pt-4 border-t border-gray-100 flex items-center justify-end gap-3">
            <Button
              type="primary"
              htmlType="submit"
              icon={<SaveOutlined />}
              loading={saving}
              className="bg-[#0071BC] text-white rounded-xl px-6 h-9 font-semibold text-xs shadow-sm hover:shadow"
            >
              Save Configuration
            </Button>
          </div>
        </Card>
      </Form>
    </div>
  );
}
