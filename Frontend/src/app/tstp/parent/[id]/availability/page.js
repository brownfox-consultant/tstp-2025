"use client";

import React, { useEffect, useState } from "react";
import { Tabs, Typography } from "antd";
import { CalendarOutlined, ClockCircleOutlined } from "@ant-design/icons";
import StudentWeeklyScheduleEditor from "@/components/availability/StudentWeeklyScheduleEditor";
import StudentLeavesManager from "@/components/availability/StudentLeavesManager";

const { Title } = Typography;

export default function ParentStudentAvailabilityPage() {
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
          <ClockCircleOutlined className="mr-1.5" />
          Student Availability
        </span>
      ),
      children: (
        <div>
          <StudentWeeklyScheduleEditor canEdit={false} />
        </div>
      ),
    },
    {
      key: "leaves",
      label: (
        <span>
          <CalendarOutlined className="mr-1.5" />
          Leaves
        </span>
      ),
      children: (
        <div>
          <StudentLeavesManager canManage={false} />
        </div>
      ),
    },
  ];

  return (
    <div>
      <div>
        <Title level={2} className="!mb-1 !font-bold !text-[26px]">
          Student Availability
        </Title>
      </div>

      <Tabs
        activeKey={activeTab}
        onChange={setActiveTab}
        items={tabItems}
        size="large"
        className="[&_.ant-tabs-tab]:!py-1.5"
        tabBarStyle={{
          marginBottom: 18,
          borderBottom: "1px solid #f0f0f0",
        }}
      />
    </div>
  );
}
