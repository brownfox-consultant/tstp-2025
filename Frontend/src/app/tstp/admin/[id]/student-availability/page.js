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
          <ClockCircleOutlined style={{ marginRight: 6 }} />
          Student Availability
        </span>
      ),
      children: (
        <div style={{ marginTop: 12 }}>
          {selectedStudentId ? (
            <StudentWeeklyScheduleEditor
              key={`student-schedule-${selectedStudentId}`}
              studentId={selectedStudentId}
              studentName={selectedStudent ? (selectedStudent.name || selectedStudent.email) : ""}
              canEdit={true}
            />
          ) : (
            <Card style={{ borderRadius: 8, textAlign: "center", padding: 40 }}>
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
          <CalendarOutlined style={{ marginRight: 6 }} />
          Leaves
        </span>
      ),
      children: (
        <div style={{ marginTop: 12 }}>
          {selectedStudentId ? (
            <StudentLeavesManager
              key={`student-leaves-${selectedStudentId}`}
              studentId={selectedStudentId}
              studentName={selectedStudent ? (selectedStudent.name || selectedStudent.email) : ""}
              canManage={true}
              canEditDelete={false}
            />
          ) : (
            <Card style={{ borderRadius: 8, textAlign: "center", padding: 40 }}>
              <Empty description="No student selected or available." />
            </Card>
          )}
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
        <Text type="secondary">
          Configure working hours, view student availability schedules, and manage leaves.
        </Text>
      </div>

      {/* Student Selector Card - Exactly matching Select Faculty UI */}
      <Card
        style={{
          marginBottom: 20,
          borderRadius: 8,
          boxShadow: "0 1px 3px rgba(0,0,0,0.05)",
        }}
        bodyStyle={{ padding: "16px 20px" }}
      >
        <div
          style={{
            display: "flex",
            alignItems: "center",
            flexWrap: "wrap",
            gap: 16,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
            <UserOutlined style={{ fontSize: 18, color: "#1890ff" }} />
            <Text strong style={{ fontSize: 14 }}>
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
              style={{ minWidth: 280, maxWidth: 400 }}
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
            <Text type="secondary" style={{ fontSize: 13 }}>
              Managing schedule for <strong>{selectedStudent.name || selectedStudent.email}</strong>
            </Text>
          )}
        </div>
      </Card>

      {/* Availability / Leaves Tabs */}
      {loadingStudents ? (
        <div style={{ textAlign: "center", padding: "60px 0" }}>
          <Spin size="large" tip="Loading student data..." />
        </div>
      ) : (
        <Tabs
          activeKey={activeTab}
          onChange={setActiveTab}
          items={tabItems}
          size="large"
          tabBarStyle={{
            marginBottom: 16,
            borderBottom: "1px solid #f0f0f0",
          }}
        />
      )}
    </div>
  );
}

