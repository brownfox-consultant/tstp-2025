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
import { PlusOutlined, DeleteOutlined, EditOutlined, SearchOutlined } from "@ant-design/icons";
import dayjs from "dayjs";
import {
  getStudentLeaves,
  createStudentLeave,
  updateStudentLeave,
  deleteStudentLeave,
} from "@/app/services/availabilityService";

const { Text } = Typography;
const { RangePicker } = DatePicker;

export default function StudentLeavesManager({
  studentId = null,
  canManage = true,
  canEditDelete = true,
}) {
  const [loading, setLoading] = useState(true);
  const [leaves, setLeaves] = useState([]);
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const [total, setTotal] = useState(0);

  // Modal State
  const [modalOpen, setModalOpen] = useState(false);
  const [editingLeave, setEditingLeave] = useState(null);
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
    setEditingLeave(null);
    setLeaveType("full");
    setDateRange([dayjs().add(1, "day"), dayjs().add(1, "day")]);
    setPartialDate(dayjs().add(1, "day"));
    setPartialStartTime(dayjs().hour(9).minute(0).second(0));
    setPartialEndTime(dayjs().hour(17).minute(0).second(0));
    setReason("");
    setModalOpen(true);
  };

  const handleOpenEditModal = (record) => {
    const start = dayjs(record.start_at);
    const end = dayjs(record.end_at);
    setEditingLeave(record);
    if (record.all_day) {
      const displayEnd =
        end.hour() === 0 && end.minute() === 0 && end.second() === 0
          ? end.subtract(1, "second")
          : end;
      setLeaveType("full");
      setDateRange([start.startOf("day"), displayEnd.startOf("day")]);
      setPartialDate(start.startOf("day"));
      setPartialStartTime(dayjs().hour(9).minute(0).second(0));
      setPartialEndTime(dayjs().hour(17).minute(0).second(0));
    } else {
      setLeaveType("partial");
      setPartialDate(start);
      setPartialStartTime(start);
      setPartialEndTime(end);
      setDateRange([start.startOf("day"), end.startOf("day")]);
    }
    setReason(record.reason || "");
    setModalOpen(true);
  };

  const handleCloseModal = () => {
    setModalOpen(false);
    setEditingLeave(null);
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

      const s = partialDate
        .hour(partialStartTime.hour())
        .minute(partialStartTime.minute())
        .second(0)
        .millisecond(0);
      const e = partialDate
        .hour(partialEndTime.hour())
        .minute(partialEndTime.minute())
        .second(0)
        .millisecond(0);

      if (!e.isAfter(s)) {
        message.error("End time must be after start time.");
        return;
      }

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

      if (editingLeave) {
        await updateStudentLeave(editingLeave.id, payload);
        message.success("Student leave updated successfully.");
        setModalOpen(false);
        setEditingLeave(null);
        fetchLeaves(page);
      } else {
        if (studentId) {
          payload.student_id = studentId;
        }
        await createStudentLeave(payload);
        message.success("Student leave added successfully.");
        setModalOpen(false);
        fetchLeaves(1);
      }
    } catch (err) {
      console.error("Save leave error:", err);
      const detail = err?.response?.data?.detail || `Failed to ${editingLeave ? "update" : "add"} leave.`;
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
      dataIndex: "dates",
      key: "dates",
      sorter: (a, b) => dayjs(a.start_at).unix() - dayjs(b.start_at).unix(),
      render: (_, record) => {
        const start = dayjs(record.start_at);
        const end = dayjs(record.end_at);

        if (record.all_day) {
          const displayEnd =
            end.hour() === 0 && end.minute() === 0 && end.second() === 0
              ? end.subtract(1, "second")
              : end;
          if (start.format("YYYY-MM-DD") === displayEnd.format("YYYY-MM-DD")) {
            return <span>{start.format("D MMM YYYY")}</span>;
          }
          return (
            <span>
              {start.format("D MMM YYYY")} - {displayEnd.format("D MMM YYYY")}
            </span>
          );
        }
        return <span>{start.format("D MMM YYYY")}</span>;
      },
    },
    {
      title: "Time",
      key: "time",
      render: (_, record) => {
        if (record.all_day) {
          return <span className="text-gray-400">—</span>;
        }
        const start = dayjs(record.start_at);
        const end = dayjs(record.end_at);
        return (
          <span className="text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200/60 px-2.5 py-0.5 rounded-full inline-block">
            {start.format("h:mm A")} – {end.format("h:mm A")}
          </span>
        );
      },
    },
    {
      title: "Number of days",
      dataIndex: "duration",
      key: "duration",
      sorter: (a, b) => dayjs(a.end_at).diff(dayjs(a.start_at)) - dayjs(b.end_at).diff(dayjs(b.start_at)),
      render: (_, record) => {
        if (!record.all_day) {
          return <span>Partial</span>;
        }
        const start = dayjs(record.start_at);
        const end = dayjs(record.end_at);
        const displayEnd =
          end.hour() === 0 && end.minute() === 0 && end.second() === 0
            ? end.subtract(1, "second")
            : end;
        const days = Math.max(1, displayEnd.startOf("day").diff(start.startOf("day"), "day") + 1);
        return <span>{days} day(s)</span>;
      },
    },
    {
      title: "Reason",
      dataIndex: "reason",
      key: "reason",
      sorter: (a, b) => (a.reason || "").localeCompare(b.reason || ""),
      render: (text) => <span>{text || "—"}</span>,
    },
    ...(canManage && canEditDelete
      ? [
          {
            title: "Action",
            key: "action",
            width: 110,
            align: "center",
            render: (_, record) => {
              const isBeforeLeaveDate = dayjs(record.start_at)
                .startOf("day")
                .isAfter(dayjs().startOf("day"));
              if (!isBeforeLeaveDate) {
                return <span className="text-gray-300">—</span>;
              }
              return (
                <Space size={4}>
                  <Button
                    type="text"
                    icon={<EditOutlined style={{ fontSize: 15, color: "#1677ff" }} />}
                    size="small"
                    title="Edit leave"
                    onClick={() => handleOpenEditModal(record)}
                  />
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
                      icon={<DeleteOutlined style={{ fontSize: 15 }} />}
                      size="small"
                      title="Delete leave"
                    />
                  </Popconfirm>
                </Space>
              );
            },
          },
        ]
      : []),
  ];

  const displayedLeaves = search.trim()
    ? leaves.filter(
        (l) =>
          (l.reason || "").toLowerCase().includes(search.toLowerCase()) ||
          dayjs(l.start_at).format("D MMM YYYY").toLowerCase().includes(search.toLowerCase())
      )
    : leaves;

  return (
    <div className="w-full">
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

      {/* Add / Edit Leave Modal */}
      <Modal
        title={editingLeave ? "Edit Leave" : "Add Leave"}
        open={modalOpen}
        onCancel={handleCloseModal}
        onOk={handleCreateLeave}
        confirmLoading={submitting}
        okText={editingLeave ? "Update Leave" : "Add Leave"}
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
                disabledDate={(current) => current && current.isBefore(dayjs().startOf("day"))}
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
                  disabledDate={(current) => current && current.isBefore(dayjs().startOf("day"))}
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
              Reason
            </Text>
            <Input.TextArea
              rows={3}
              placeholder="e.g. Vacation, Medical appointment, Exams..."
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={250}
              style={{ borderRadius: 6 }}
            />
          </div>
        </div>
      </Modal>
    </div>
  );
}
