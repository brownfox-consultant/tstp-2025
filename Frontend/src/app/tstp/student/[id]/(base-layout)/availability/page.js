"use client";

import React, { useState, useEffect } from "react";
import { Tabs, Typography } from "antd";
import { ClockCircleOutlined, CalendarOutlined } from "@ant-design/icons";
import StudentWeeklyScheduleEditor from "@/components/availability/StudentWeeklyScheduleEditor";
import StudentLeavesManager from "@/components/availability/StudentLeavesManager";

const { Title } = Typography;

export default function StudentAvailabilityPage() {
  const [mounted, setMounted] = useState(false);
  const [activeTab, setActiveTab] = useState("availability");

  useEffect(() => {
    setMounted(true);
  }, []);

  if (!mounted) {
    return null;
  }

  const tabItems = [
    {
      key: "availability",
      label: (
        <span>
          <ClockCircleOutlined style={{ marginRight: 6 }} />
          Student Availability
        </span>
      ),
      children: (
        <div style={{ marginTop: 12 }}>
          <StudentWeeklyScheduleEditor />
        </div>
      ),
    },
    {
      key: "leaves",
      label: (
        <span>
          <CalendarOutlined style={{ marginRight: 6 }} />
          Leaves
        </span>
      ),
      children: (
        <div style={{ marginTop: 12 }}>
          <StudentLeavesManager />
        </div>
      ),
    },
  ];

  return (
    <div style={{ padding: "8px 12px 32px 12px" }}>
      <div style={{ marginBottom: 20 }}>
        <Title level={2} style={{ margin: 0, fontWeight: 700, fontSize: 26 }}>
          Student Availability
        </Title>
      </div>

      <Tabs
        activeKey={activeTab}
        onChange={setActiveTab}
        items={tabItems}
        size="large"
        tabBarStyle={{
          marginBottom: 20,
          borderBottom: "1px solid #f0f0f0",
        }}
      />
    </div>
  );
}
