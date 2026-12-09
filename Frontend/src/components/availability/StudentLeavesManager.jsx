"use client";

import React, { useState, useEffect } from "react";
import {
  Table,
  Button,
  Modal,
  Radio,
  DatePicker,
  TimePicker,
  Input,
  Popconfirm,
  message,
  Typography,
  Space,
} from "antd";
import { PlusOutlined, DeleteOutlined, SearchOutlined } from "@ant-design/icons";
import dayjs from "dayjs";
import {
  getStudentLeaves,
  createStudentLeave,
  deleteStudentLeave,
} from "@/app/services/availabilityService";

const { Text } = Typography;
const { RangePicker } = DatePicker;

export default function StudentLeavesManager({
  studentId = null,
  canManage = true,
}) {
  const [loading, setLoading] = useState(true);
  const [leaves, setLeaves] = useState([]);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);

  // Modal State
  const [modalOpen, setModalOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [leaveType, setLeaveType] = useState("full"); // "full" | "partial"
  const [dateRange, setDateRange] = useState(null);
  const [partialDate, setPartialDate] = useState(dayjs().add(1, "day"));
  const [partialStartTime, setPartialStartTime] = useState(dayjs().hour(9).minute(0));
  const [partialEndTime, setPartialEndTime] = useState(dayjs().hour(17).minute(0));
  const [reason, setReason] = useState("");

  const fetchLeaves = async (targetPage = page) => {
    setLoading(true);
    try {
      const res = await getStudentLeaves(studentId, null, null, targetPage, 10);
      const data = res.data;
      setLeaves(data.results || []);
      setTotal(data.count || 0);
      setPage(targetPage);
    } catch (err) {
      console.error("Failed to fetch leaves:", err);
      message.error("Failed to load leaves.");
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchLeaves(1);
  }, [studentId]);

  const handleOpenModal = () => {
    setLeaveType("full");
    setDateRange([dayjs().add(1, "day"), dayjs().add(1, "day")]);
    setPartialDate(dayjs().add(1, "day"));
    setPartialStartTime(dayjs().hour(9).minute(0));
    setPartialEndTime(dayjs().hour(17).minute(0));
    setReason("");
    setModalOpen(true);
  };

  const handleCreateLeave = async () => {
    let start_at = null;
    let end_at = null;
    const all_day = leaveType === "full";

    if (all_day) {
      if (!dateRange || !dateRange[0] || !dateRange[1]) {
        message.error("Please select a date range.");
        return;
      }
      start_at = dateRange[0].startOf("day").toISOString();
      end_at = dateRange[1].endOf("day").toISOString();
    } else {
      if (!partialDate) {
        message.error("Please select a date.");
        return;
      }
      if (!partialStartTime || !partialEndTime) {
        message.error("Please select start and end time.");
        return;
      }
      if (
        partialEndTime.isBefore(partialStartTime) ||
        partialEndTime.isSame(partialStartTime)
      ) {
        message.error("End time must be after start time.");
        return;
      }

      const s = partialDate
        .hour(partialStartTime.hour())
        .minute(partialStartTime.minute())
        .second(0);
      const e = partialDate
        .hour(partialEndTime.hour())
        .minute(partialEndTime.minute())
        .second(0);

      start_at = s.toISOString();
      end_at = e.toISOString();
    }

    setSubmitting(true);
    try {
      const payload = {
        start_at,
        end_at,
        all_day,
        reason: reason.trim(),
      };
      if (studentId) {
        payload.student_id = studentId;
      }

      await createStudentLeave(payload);
      message.success("Student leave added successfully.");
      setModalOpen(false);
      fetchLeaves(1);
    } catch (err) {
      console.error("Create leave error:", err);
      const detail = err?.response?.data?.detail || "Failed to add leave.";
      message.error(typeof detail === "string" ? detail : JSON.stringify(detail));
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (leaveId) => {
    try {
      await deleteStudentLeave(leaveId);
      message.success("Leave deleted successfully.");
      fetchLeaves(page);
    } catch (err) {
      console.error("Delete leave error:", err);
      const detail = err?.response?.data?.detail || "Failed to delete leave.";
      message.error(typeof detail === "string" ? detail : JSON.stringify(detail));
    }
  };

  const columns = [
    {
      title: "Dates",
      key: "dates",
      render: (_, record) => {
        const s = dayjs(record.start_at);
        const e = dayjs(record.end_at);
        const isSameDay = s.format("YYYY-MM-DD") === e.format("YYYY-MM-DD");

        if (record.all_day) {
          if (isSameDay) {
            return (
              <div>
                <Text strong>{s.format("D MMM YYYY")}</Text>
                <div>
                  <span className="text-[11px] font-semibold text-amber-700 bg-amber-50 border border-amber-200/60 px-2 py-0.5 rounded-full inline-block mt-1">
                    Full Day
                  </span>
                </div>
              </div>
            );
          }
          return (
            <div>
              <Text strong>
                {s.format("D MMM YYYY")} – {e.format("D MMM YYYY")}
              </Text>
              <div>
                <span className="text-[11px] font-semibold text-amber-700 bg-amber-50 border border-amber-200/60 px-2 py-0.5 rounded-full inline-block mt-1">
                  Full Day
                </span>
              </div>
            </div>
          );
        }

        return (
          <div>
            <Text strong>{s.format("D MMM YYYY")}</Text>
            <div>
              <span className="text-[11px] font-semibold text-blue-700 bg-blue-50 border border-blue-200/60 px-2 py-0.5 rounded-full inline-block mt-1">
                {s.format("h:mm A")} – {e.format("h:mm A")}
              </span>
            </div>
          </div>
        );
      },
    },
    {
      title: "Reason",
      dataIndex: "reason",
      key: "reason",
      render: (val) => (
        <span className="text-gray-700 text-xs sm:text-sm">
          {val || <span className="text-gray-400 italic">No reason provided</span>}
        </span>
      ),
    },
    {
      title: "Action",
      key: "action",
      width: 80,
      align: "center",
      render: (_, record) => {
        if (!canManage) return null;
        return (
          <Popconfirm
            title="Delete Leave"
            description="Are you sure you want to delete this leave?"
            onConfirm={() => handleDelete(record.id)}
            okText="Yes"
            cancelText="No"
            okButtonProps={{ danger: true }}
          >
            <Button
              type="text"
              danger
              icon={<DeleteOutlined style={{ fontSize: 16 }} />}
              size="small"
            />
          </Popconfirm>
        );
      },
    },
  ];

  const displayedLeaves = search.trim()
    ? leaves.filter(
        (l) =>
          (l.reason || "").toLowerCase().includes(search.toLowerCase()) ||
          dayjs(l.start_at).format("D MMM YYYY").toLowerCase().includes(search.toLowerCase())
      )
    : leaves;

  return (
    <div style={{ maxWidth: 900 }}>
      <div
        style={{
          display: "flex",
          justifyContent: "space-between",
          alignItems: "center",
          flexWrap: "wrap",
          gap: 12,
          marginBottom: 16,
        }}
      >
        <Input
          placeholder="Search leaves by reason or date..."
          prefix={<SearchOutlined className="text-gray-400" />}
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          allowClear
          style={{ width: 280, borderRadius: 8 }}
        />

        {canManage && (
          <Button
            type="primary"
            icon={<PlusOutlined />}
            onClick={handleOpenModal}
            style={{
              background: "#f59403",
              borderColor: "#f59403",
              borderRadius: 6,
              fontWeight: 500,
            }}
          >
            Add leave
          </Button>
        )}
      </div>

      <Table
        dataSource={displayedLeaves}
        columns={columns}
        rowKey="id"
        loading={loading}
        rowClassName={(record, index) => (index % 2 === 0 ? "bg-even-color" : "bg-odd-color")}
        pagination={{
          current: page,
          pageSize: 10,
          total: total,
          onChange: (p) => fetchLeaves(p),
          showSizeChanger: false,
          position: ["bottomRight"],
          showTotal: (totalCount, range) => {
            let inputValue = "";
            const maxPages = Math.ceil(totalCount / 10) || 1;

            const handleGoToPage = () => {
              const p = Number(inputValue);
              if (p >= 1 && p <= maxPages) {
                fetchLeaves(p);
              }
            };

            return (
              <div className="flex items-center gap-2 text-xs">
                <span>
                  Showing {range[0]}–{range[1]} of {totalCount}
                </span>
                <span>| Go to page:</span>
                <Input
                  type="number"
                  min={1}
                  max={maxPages}
                  size="small"
                  style={{ width: 65 }}
                  onChange={(e) => (inputValue = e.target.value)}
                  onPressEnter={handleGoToPage}
                />
                <Button
                  type="primary"
                  size="small"
                  onClick={handleGoToPage}
                  className="bg-[#F59403] hover:bg-[#e08500] border-none text-white text-xs px-2"
                >
                  Go
                </Button>
              </div>
            );
          },
        }}
        bordered={false}
        style={{
          background: "#fff",
          borderRadius: 8,
          border: "1px solid #f0f0f0",
        }}
      />

      {/* Add Leave Modal */}
      <Modal
        title="Add Leave"
        open={modalOpen}
        onCancel={() => setModalOpen(false)}
        onOk={handleCreateLeave}
        confirmLoading={submitting}
        okText="Add Leave"
        okButtonProps={{
          style: {
            background: "#f59403",
            borderColor: "#f59403",
            borderRadius: 6,
          },
        }}
        cancelButtonProps={{ style: { borderRadius: 6 } }}
        destroyOnClose
        centered
        width={480}
      >
        <div style={{ padding: "12px 0" }}>
          {/* Leave Type Radio */}
          <div style={{ marginBottom: 16 }}>
            <Text strong style={{ display: "block", marginBottom: 8 }}>
              Leave Type
            </Text>
            <Radio.Group
              value={leaveType}
              onChange={(e) => setLeaveType(e.target.value)}
              buttonStyle="solid"
            >
              <Radio.Button value="full">Full Day</Radio.Button>
              <Radio.Button value="partial">Partial Day</Radio.Button>
            </Radio.Group>
          </div>

          {/* Date Picker depending on Type */}
          {leaveType === "full" ? (
            <div style={{ marginBottom: 16 }}>
              <Text strong style={{ display: "block", marginBottom: 8 }}>
                Date Range
              </Text>
              <RangePicker
                value={dateRange}
                onChange={(val) => setDateRange(val)}
                style={{ width: "100%", borderRadius: 6 }}
                format="D MMM YYYY"
              />
            </div>
          ) : (
            <div style={{ marginBottom: 16 }}>
              <div style={{ marginBottom: 12 }}>
                <Text strong style={{ display: "block", marginBottom: 8 }}>
                  Date
                </Text>
                <DatePicker
                  value={partialDate}
                  onChange={(val) => setPartialDate(val)}
                  style={{ width: "100%", borderRadius: 6 }}
                  format="D MMM YYYY"
                />
              </div>
              <div style={{ display: "flex", gap: 12 }}>
                <div style={{ flex: 1 }}>
                  <Text strong style={{ display: "block", marginBottom: 8 }}>
                    Start Time
                  </Text>
                  <TimePicker
                    value={partialStartTime}
                    onChange={(val) => setPartialStartTime(val)}
                    format="h:mm a"
                    minuteStep={15}
                    use12Hours
                    style={{ width: "100%", borderRadius: 6 }}
                  />
                </div>
                <div style={{ flex: 1 }}>
                  <Text strong style={{ display: "block", marginBottom: 8 }}>
                    End Time
                  </Text>
                  <TimePicker
                    value={partialEndTime}
                    onChange={(val) => setPartialEndTime(val)}
                    format="h:mm a"
                    minuteStep={15}
                    use12Hours
                    style={{ width: "100%", borderRadius: 6 }}
                  />
                </div>
              </div>
            </div>
          )}

          {/* Reason */}
          <div>
            <Text strong style={{ display: "block", marginBottom: 8 }}>
              Reason <span style={{ color: "#8c8c8c", fontWeight: "normal" }}>(Optional)</span>
            </Text>
            <Input.TextArea
              rows={3}
              placeholder="e.g. Vacation, Medical appointment, Exams..."
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              style={{ borderRadius: 6 }}
            />
          </div>
        </div>
      </Modal>
    </div>
  );
}
