"use client";

import React, { useState, useEffect } from "react";
import { useSearchParams } from "next/navigation";
import {
  Card,
  Tabs,
  Typography,
  Select,
  Spin,
  Alert,
  Space,
  Empty,
} from "antd";
import {
  ClockCircleOutlined,
  CalendarOutlined,
  UserOutlined,
  SearchOutlined,
  WarningOutlined,
  ScheduleOutlined,
} from "@ant-design/icons";
import WeeklyScheduleEditor from "@/components/availability/WeeklyScheduleEditor";
import LeavesManager from "@/components/availability/LeavesManager";
import HolidaysManager from "@/components/availability/HolidaysManager";
import FindInstructors from "@/components/availability/FindInstructors";
import SessionConflicts from "@/components/availability/SessionConflicts";
import { getFacultyList } from "@/app/services/availabilityService";

const { Title, Text } = Typography;

export default function AdminAvailabilityPage() {
  const searchParams = useSearchParams();
  const [mounted, setMounted] = useState(false);
  const tabParam = searchParams.get("tab");
  const initialTab =
    tabParam === "faculty" || tabParam === "schedules"
      ? "schedules"
      : tabParam === "leaves"
      ? "leaves"
      : tabParam === "conflicts"
      ? "conflicts"
      : tabParam === "holidays"
      ? "holidays"
      : "find";
  const [activeTab, setActiveTab] = useState(initialTab);

  // Faculty list state
  const [facultyList, setFacultyList] = useState([]);
  const [loadingFaculty, setLoadingFaculty] = useState(true);
  const [selectedFacultyId, setSelectedFacultyId] = useState(null);

  useEffect(() => {
    setMounted(true);
  }, []);

  useEffect(() => {
    const p = searchParams.get("tab");
    if (p === "faculty" || p === "schedules") {
      setActiveTab("schedules");
    } else if (p === "leaves") {
      setActiveTab("leaves");
    } else if (p === "holidays") {
      setActiveTab("holidays");
    } else if (p === "conflicts") {
      setActiveTab("conflicts");
    } else if (p === "find") {
      setActiveTab("find");
    }
  }, [searchParams]);

  useEffect(() => {
    if (!mounted) return;

    const fetchFaculty = async () => {
      setLoadingFaculty(true);
      try {
        const res = await getFacultyList();
        const data = res.data || [];
        setFacultyList(data);
        if (data.length > 0) {
          setSelectedFacultyId(data[0].id);
        }
      } catch (err) {
        console.error("Failed to load faculty list:", err);
      } finally {
        setLoadingFaculty(false);
      }
    };

    fetchFaculty();
  }, [mounted]);

  if (!mounted) {
    return null;
  }

  const selectedFaculty = facultyList.find((f) => f.id === selectedFacultyId);

  const tabItems = [
    {
      key: "find",
      label: (
        <span>
          <SearchOutlined style={{ marginRight: 6 }} />
          Find Faculty
        </span>
      ),
      children: (
        <div style={{ marginTop: 12 }}>
          <FindInstructors />
        </div>
      ),
    },
    {
      key: "schedules",
      label: (
        <span>
          <ClockCircleOutlined style={{ marginRight: 6 }} />
          Faculty Availability
        </span>
      ),
      children: (
        <div style={{ marginTop: 12 }}>
          {/* Faculty Selector Card */}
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
                  Select Faculty:
                </Text>
              </div>

              {loadingFaculty ? (
                <Spin size="small" />
              ) : (
                <Select
                  showSearch
                  placeholder="Select a faculty member"
                  optionFilterProp="children"
                  value={selectedFacultyId}
                  onChange={(val) => setSelectedFacultyId(val)}
                  style={{ minWidth: 280, maxWidth: 400 }}
                  filterOption={(input, option) =>
                    (option?.label ?? "").toLowerCase().includes(input.toLowerCase())
                  }
                  options={facultyList.map((f) => ({
                    value: f.id,
                    label: `${f.name} (${f.email})`,
                  }))}
                />
              )}

              {selectedFaculty && (
                <Text type="secondary" style={{ fontSize: 13 }}>
                  Managing schedule for <strong>{selectedFaculty.name}</strong>
                </Text>
              )}
            </div>
          </Card>

          {/* Schedule for Selected Faculty */}
          {loadingFaculty ? (
            <div style={{ textAlign: "center", padding: "60px 0" }}>
              <Spin size="large" tip="Loading faculty data..." />
            </div>
          ) : selectedFacultyId ? (
            <div>
              <WeeklyScheduleEditor
                key={`editor-${selectedFacultyId}`}
                facultyId={selectedFacultyId}
                facultyName={selectedFaculty ? selectedFaculty.name : ""}
              />
            </div>
          ) : (
            <Card style={{ borderRadius: 8, textAlign: "center", padding: 40 }}>
              <Empty description="No faculty members found or none selected." />
            </Card>
          )}
        </div>
      ),
    },
    {
      key: "leaves",
      label: (
        <span>
          <ScheduleOutlined style={{ marginRight: 6 }} />
          Faculty Leaves
        </span>
      ),
      children: (
        <div style={{ marginTop: 12 }}>
          {/* Faculty Selector Card */}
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
                  Select Faculty:
                </Text>
              </div>

              {loadingFaculty ? (
                <Spin size="small" />
              ) : (
                <Select
                  showSearch
                  placeholder="Select a faculty member"
                  optionFilterProp="children"
                  value={selectedFacultyId}
                  onChange={(val) => setSelectedFacultyId(val)}
                  style={{ minWidth: 280, maxWidth: 400 }}
                  filterOption={(input, option) =>
                    (option?.label ?? "").toLowerCase().includes(input.toLowerCase())
                  }
                  options={facultyList.map((f) => ({
                    value: f.id,
                    label: `${f.name} (${f.email})`,
                  }))}
                />
              )}

              {selectedFaculty && (
                <Text type="secondary" style={{ fontSize: 13 }}>
                  Managing leaves for <strong>{selectedFaculty.name}</strong>
                </Text>
              )}
            </div>
          </Card>

          {/* Leaves for Selected Faculty */}
          {loadingFaculty ? (
            <div style={{ textAlign: "center", padding: "60px 0" }}>
              <Spin size="large" tip="Loading faculty data..." />
            </div>
          ) : selectedFacultyId ? (
            <Card
              title={
                <span style={{ fontSize: 16, fontWeight: 600 }}>
                  Leaves & Time Off - {selectedFaculty?.name}
                </span>
              }
              style={{
                borderRadius: 8,
                boxShadow: "0 1px 3px rgba(0,0,0,0.05)",
              }}
            >
              <LeavesManager
                key={`leaves-tab-${selectedFacultyId}`}
                facultyId={selectedFacultyId}
                canManage={true}
                canEditDelete={false}
              />
            </Card>
          ) : (
            <Card style={{ borderRadius: 8, textAlign: "center", padding: 40 }}>
              <Empty description="No faculty members found or none selected." />
            </Card>
          )}
        </div>
      ),
    },
    {
      key: "holidays",
      label: (
        <span>
          <CalendarOutlined style={{ marginRight: 6 }} />
          Holidays
        </span>
      ),
      children: (
        <div style={{ marginTop: 12 }}>
          <HolidaysManager />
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
          <SessionConflicts role="admin" />
        </div>
      ),
    },
  ];

  return (
    <div style={{ padding: "8px 12px 32px 12px" }}>
      <div style={{ marginBottom: 20 }}>
        <Title level={2} style={{ margin: 0, fontWeight: 700, fontSize: 26 }}>
          Faculty Availability & Scheduling
        </Title>
        <Text type="secondary">
          Configure working hours, view faculty availability, manage holidays, and detect session conflicts.
        </Text>
      </div>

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
    </div>
  );
}
