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
import { getLeaves, createLeave, deleteLeave } from "@/app/services/availabilityService";

const { Text } = Typography;
const { RangePicker } = DatePicker;

export default function LeavesManager({ facultyId = null, canManage = true }) {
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
      const res = await getLeaves(facultyId, null, null, targetPage, 10);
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
  }, [facultyId]);

  const handleOpenModal = () => {
    setLeaveType("full");
    setDateRange([dayjs().add(1, "day"), dayjs().add(1, "day")]);
    setPartialDate(dayjs().add(1, "day"));
    setPartialStartTime(dayjs().hour(9).minute(0));
    setPartialEndTime(dayjs().hour(17).minute(0));
    setReason("");
    setModalOpen(true);
  };

  const handleCloseModal = () => {
    setModalOpen(false);
  };

  const handleSubmit = async () => {
    let startAt, endAt, isAllDay;

    if (leaveType === "full") {
      if (!dateRange || !dateRange[0] || !dateRange[1]) {
        message.error("Please select a valid date range.");
        return;
      }
      isAllDay = true;
      startAt = dateRange[0].startOf("day").toISOString();
      endAt = dateRange[1].endOf("day").toISOString();
    } else {
      if (!partialDate || !partialStartTime || !partialEndTime) {
        message.error("Please select date and times.");
        return;
      }
      if (!partialEndTime.isAfter(partialStartTime)) {
        message.error("End time must be after start time.");
        return;
      }
      isAllDay = false;
      const baseDate = partialDate.format("YYYY-MM-DD");
      startAt = dayjs(`${baseDate} ${partialStartTime.format("HH:mm:ss")}`).toISOString();
      endAt = dayjs(`${baseDate} ${partialEndTime.format("HH:mm:ss")}`).toISOString();
    }

    setSubmitting(true);
    try {
      const payload = {
        start_at: startAt,
        end_at: endAt,
        all_day: isAllDay,
        reason: reason.trim(),
      };
      if (facultyId) payload.faculty_id = facultyId;

      const res = await createLeave(payload);
      const count = res?.data?.cancelled_sessions_count || 0;
      if (count > 0) {
        message.success(
          `Leave added. ${count} conflicting session${count > 1 ? "s were" : " was"} automatically cancelled and students were refunded.`
        );
      } else {
        message.success("Leave added successfully.");
      }
      setModalOpen(false);
      fetchLeaves(1);
    } catch (err) {
      console.error("Add leave error:", err);
      const detail = err?.response?.data?.detail || "Failed to add leave.";
      message.error(typeof detail === "string" ? detail : JSON.stringify(detail));
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (leaveId) => {
    try {
      await deleteLeave(leaveId);
      message.success("Leave removed successfully.");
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
          // Subtract 1 day for inclusive display because backend end_at is exclusive midnight
          const displayEnd = end.subtract(1, "second");
          if (start.format("YYYY-MM-DD") === displayEnd.format("YYYY-MM-DD")) {
            return <span>{start.format("D MMM YYYY")}</span>;
          }
          return (
            <span>
              {start.format("D MMM YYYY")} - {displayEnd.format("D MMM YYYY")}
            </span>
          );
        } else {
          return (
            <span>
              {start.format("D MMM YYYY, HH:mm")} - {end.format("HH:mm")}
            </span>
          );
        }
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
        const days = Math.round(end.diff(start, "hour") / 24);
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
        onCancel={handleCloseModal}
        onOk={handleSubmit}
        confirmLoading={submitting}
        okText="Add Leave"
        okButtonProps={{ style: { background: "#f59403", borderColor: "#f59403" } }}
        destroyOnClose
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 16, paddingTop: 10 }}>
          <div>
            <Text strong style={{ display: "block", marginBottom: 6 }}>
              Leave Type
            </Text>
            <Radio.Group
              value={leaveType}
              onChange={(e) => setLeaveType(e.target.value)}
              buttonStyle="solid"
            >
              <Radio.Button value="full">Full day(s)</Radio.Button>
              <Radio.Button value="partial">Partial</Radio.Button>
            </Radio.Group>
          </div>

          {leaveType === "full" ? (
            <div>
              <Text strong style={{ display: "block", marginBottom: 6 }}>
                Dates
              </Text>
              <RangePicker
                value={dateRange}
                onChange={(dates) => setDateRange(dates)}
                disabledDate={(current) => current && current.isBefore(dayjs().startOf("day"))}
                style={{ width: "100%" }}
              />
            </div>
          ) : (
            <div style={{ display: "flex", flexDirection: "column", gap: 12 }}>
              <div>
                <Text strong style={{ display: "block", marginBottom: 6 }}>
                  Date
                </Text>
                <DatePicker
                  value={partialDate}
                  onChange={(d) => setPartialDate(d)}
                  disabledDate={(current) => current && current.isBefore(dayjs().startOf("day"))}
                  style={{ width: "100%" }}
                />
              </div>
              <div style={{ display: "flex", gap: 12 }}>
                <div style={{ flex: 1 }}>
                  <Text strong style={{ display: "block", marginBottom: 6 }}>
                    Start Time
                  </Text>
                  <TimePicker
                    value={partialStartTime}
                    onChange={(t) => setPartialStartTime(t)}
                    format="HH:mm"
                    minuteStep={15}
                    style={{ width: "100%" }}
                  />
                </div>
                <div style={{ flex: 1 }}>
                  <Text strong style={{ display: "block", marginBottom: 6 }}>
                    End Time
                  </Text>
                  <TimePicker
                    value={partialEndTime}
                    onChange={(t) => setPartialEndTime(t)}
                    format="HH:mm"
                    minuteStep={15}
                    style={{ width: "100%" }}
                  />
                </div>
              </div>
            </div>
          )}

          <div>
            <Text strong style={{ display: "block", marginBottom: 6 }}>
              Reason (Optional)
            </Text>
            <Input
              placeholder="e.g. Personal emergency, Medical, Vacation"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={250}
            />
          </div>
        </div>
      </Modal>
    </div>
  );
}
