"use client";

import React, { useState, useEffect } from "react";
import {
  Card,
  Tabs,
  Typography,
  Select,
  Spin,
  Empty,
} from "antd";
import {
  ClockCircleOutlined,
  CalendarOutlined,
  UserOutlined,
} from "@ant-design/icons";
import StudentWeeklyScheduleEditor from "@/components/availability/StudentWeeklyScheduleEditor";
import StudentLeavesManager from "@/components/availability/StudentLeavesManager";
import { getStudentList } from "@/app/services/availabilityService";

const { Title, Text } = Typography;

export default function AdminStudentAvailabilityPage() {
  const [mounted, setMounted] = useState(false);
  const [activeTab, setActiveTab] = useState("hours");

  // Student list state
  const [studentList, setStudentList] = useState([]);
  const [loadingStudents, setLoadingStudents] = useState(true);
  const [selectedStudentId, setSelectedStudentId] = useState(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    if (!mounted) return;

    const fetchStudents = async () => {
      setLoadingStudents(true);
      try {
        const res = await getStudentList();
        const data = res.data || [];
        setStudentList(data);
        if (data.length > 0) {
          setSelectedStudentId(data[0].id);
        }
      } catch (err) {
        console.error("Failed to load students:", err);
      } finally {
        setLoadingStudents(false);
      }
    };

    fetchStudents();
  }, [mounted]);

  if (!mounted) {
    return null;
  }

  const selectedStudent = studentList.find((s) => s.id === selectedStudentId);

  const tabItems = [
    {
      key: "hours",
      label: (
        <span>
          <ClockCircleOutlined className="mr-1.5" />
          Student Availability
        </span>
      ),
      children: (
        <div>
          {selectedStudentId ? (
            <StudentWeeklyScheduleEditor
              key={`student-schedule-${selectedStudentId}`}
              studentId={selectedStudentId}
              studentName={selectedStudent ? (selectedStudent.name || selectedStudent.email) : ""}
              canEdit={true}
            />
          ) : (
            <Card className="rounded-lg text-center p-10">
              <Empty description="No student selected or available." />
            </Card>
          )}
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
          {selectedStudentId ? (
            <StudentLeavesManager
              key={`student-leaves-${selectedStudentId}`}
              studentId={selectedStudentId}
              studentName={selectedStudent ? (selectedStudent.name || selectedStudent.email) : ""}
              canManage={true}
              canEditDelete={false}
            />
          ) : (
            <Card className="rounded-lg text-center p-10">
              <Empty description="No student selected or available." />
            </Card>
          )}
        </div>
      ),
    },
  ];

  return (
    <div >
      <div className="mb-3">
        <Title level={2} className="!m-0 !font-bold !text-[26px]">
          Student Availability
        </Title>
        <Text type="secondary">
          Configure working hours, view student availability schedules, and manage leaves.
        </Text>
      </div>

      {/* Student Selector Card - Exactly matching Select Faculty UI */}
      <Card className="!mb-0 rounded-lg shadow-[0_1px_3px_rgba(0,0,0,0.05)]">
        <div className="flex items-center flex-wrap gap-4">
          <div className="flex items-center gap-2">
            <UserOutlined className="text-[18px] text-[#1890ff]" />
            <Text strong className="text-sm">
              Select Student:
            </Text>
          </div>

          {loadingStudents ? (
            <Spin size="small" />
          ) : (
            <Select
              showSearch
              placeholder="Select a student"
              optionFilterProp="children"
              value={selectedStudentId}
              onChange={(val) => setSelectedStudentId(val)}
              className="min-w-[280px] max-w-[400px]"
              filterOption={(input, option) =>
                (option?.label ?? "").toLowerCase().includes(input.toLowerCase())
              }
              options={studentList.map((s) => ({
                value: s.id,
                label: `${s.name || "Student"} (${s.email})`,
              }))}
            />
          )}

          {selectedStudent && (
            <Text type="secondary" className="text-[13px]">
              Managing schedule for <strong>{selectedStudent.name || selectedStudent.email}</strong>
            </Text>
          )}
        </div>
      </Card>

      {/* Availability / Leaves Tabs */}
      {loadingStudents ? (
        <div className="text-center py-[60px]">
          <Spin size="large" tip="Loading student data..." />
        </div>
      ) : (
        <Tabs
          activeKey={activeTab}
          onChange={setActiveTab}
          items={tabItems}
          size="medium"
        />
      )}
    </div>
  );
}

