"use client";

import React, { useState, useEffect } from "react";
import { useSearchParams } from "next/navigation";
import { Tabs, Typography } from "antd";
import {
  ClockCircleOutlined,
  CalendarOutlined,
  WarningOutlined,
} from "@ant-design/icons";
import WeeklyScheduleEditor from "@/components/availability/WeeklyScheduleEditor";
import LeavesManager from "@/components/availability/LeavesManager";
import SessionConflicts from "@/components/availability/SessionConflicts";

const { Title } = Typography;

export default function FacultyAvailabilityPage() {
  const searchParams = useSearchParams();
  const [mounted, setMounted] = useState(false);
  const tabParam = searchParams.get("tab");
  const initialTab =
    tabParam === "leaves"
      ? "leaves"
      : tabParam === "conflicts"
      ? "conflicts"
      : "availability";
  const [activeTab, setActiveTab] = useState(initialTab);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    const p = searchParams.get("tab");
    if (p === "leaves") {
      setActiveTab("leaves");
    } else if (p === "conflicts") {
      setActiveTab("conflicts");
    } else if (p === "availability") {
      setActiveTab("availability");
    }
  }, [searchParams]);

  if (!mounted) {
    return null;
  }

  const tabItems = [
    {
      key: "availability",
      label: (
        <span>
          <ClockCircleOutlined style={{ marginRight: 6 }} />
          My Availability
        </span>
      ),
      children: (
        <div style={{ marginTop: 12 }}>
          <WeeklyScheduleEditor />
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
          <LeavesManager />
        </div>
      ),
    },
    {
      key: "conflicts",
      label: (
        <span>
          <WarningOutlined style={{ marginRight: 6 }} />
          Session Conflicts
        </span>
      ),
      children: (
        <div style={{ marginTop: 12 }}>
          <SessionConflicts role="faculty" />
        </div>
      ),
    },
  ];

  return (
    <div style={{ padding: "8px 12px 32px 12px" }}>
      <div style={{ marginBottom: 20 }}>
        <Title level={2} style={{ margin: 0, fontWeight: 700, fontSize: 26 }}>
          My Availability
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
