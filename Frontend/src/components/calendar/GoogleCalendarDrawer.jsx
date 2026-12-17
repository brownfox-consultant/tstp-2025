"use client";

import React, { useState } from "react";
import {
  Drawer,
  Button,
  Switch,
  Alert,
  Popconfirm,
  Spin,
  Tag,
  Tooltip,
  message,
} from "antd";
import {
  CheckCircleOutlined,
  WarningOutlined,
  SyncOutlined,
  DisconnectOutlined,
  BellOutlined,
  CalendarOutlined,
  InfoCircleOutlined,
  SafetyCertificateOutlined,
  VideoCameraOutlined,
  MailOutlined,
} from "@ant-design/icons";
import dayjs from "dayjs";
import relativeTime from "dayjs/plugin/relativeTime";
import {
  getCalendarConnectUrl,
  disconnectCalendar,
  updateCalendarSettings,
  triggerCalendarSyncNow,
} from "@/app/services/calendarSyncService";

dayjs.extend(relativeTime);

export const GoogleGIcon = ({ size = 18 }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" fill="none" xmlns="http://www.w3.org/2000/svg">
    <path
      d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
      fill="#4285F4"
    />
    <path
      d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
      fill="#34A853"
    />
    <path
      d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
      fill="#FBBC05"
    />
    <path
      d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"
      fill="#EA4335"
    />
  </svg>
);

export default function GoogleCalendarDrawer({
  open,
  onClose,
  syncStatus,
  onStatusRefresh,
}) {
  const [connecting, setConnecting] = useState(false);
  const [toggling, setToggling] = useState(false);
  const [syncingNow, setSyncingNow] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);

  const isConnected = Boolean(syncStatus?.connected && syncStatus?.status === "CONNECTED");
  const needsReconnect = Boolean(syncStatus?.status === "NEEDS_RECONNECT");

  // Handle Connect to Google
  const handleConnect = async () => {
    try {
      setConnecting(true);
      const currentUrl = typeof window !== "undefined" ? window.location.href.split("?")[0] : null;
      const res = await getCalendarConnectUrl(currentUrl);
      if (res?.data?.auth_url) {
        window.location.href = res.data.auth_url;
      } else {
        message.error("Unable to generate Google authorization URL.");
        setConnecting(false);
      }
    } catch (err) {
      console.error("Failed to get Google connect URL:", err);
      message.error(err?.response?.data?.detail || "Failed to initiate Google Calendar connection.");
      setConnecting(false);
    }
  };

  // Handle Toggle Sync Switch
  const handleToggleSync = async (checked) => {
    try {
      setToggling(true);
      await updateCalendarSettings({ sync_enabled: checked });
      message.success(checked ? "Calendar sync enabled." : "Calendar sync paused.");
      if (onStatusRefresh) await onStatusRefresh();
    } catch (err) {
      console.error("Failed to update sync settings:", err);
      message.error(err?.response?.data?.detail || "Failed to update sync setting.");
    } finally {
      setToggling(false);
    }
  };

  // Handle Sync Now
  const handleSyncNow = async () => {
    try {
      setSyncingNow(true);
      const res = await triggerCalendarSyncNow();
      message.success(res?.data?.detail || "Sync initiated in background.");
      if (onStatusRefresh) await onStatusRefresh();
    } catch (err) {
      console.error("Failed to trigger sync now:", err);
      message.error(err?.response?.data?.detail || "Failed to trigger sync.");
    } finally {
      setSyncingNow(false);
    }
  };

  // Handle Disconnect
  const handleDisconnect = async () => {
    try {
      setDisconnecting(true);
      await disconnectCalendar();
      message.success("Google Calendar disconnected.");
      if (onStatusRefresh) await onStatusRefresh();
      onClose();
    } catch (err) {
      console.error("Failed to disconnect Google Calendar:", err);
      message.error(err?.response?.data?.detail || "Failed to disconnect.");
    } finally {
      setDisconnecting(false);
    }
  };

  return (
    <Drawer
      title={
        <div className="flex items-center justify-between w-full pr-2">
          <div className="flex items-center gap-2">
            <CalendarOutlined className="text-[#0071BC] text-lg" />
            <span className="font-semibold text-gray-800 text-base">Google Calendar Sync</span>
          </div>
          {isConnected && (
            <Tag color="success" className="m-0 flex items-center gap-1 text-xs">
              <CheckCircleOutlined /> Connected
            </Tag>
          )}
          {needsReconnect && (
            <Tag color="warning" className="m-0 flex items-center gap-1 text-xs">
              <WarningOutlined /> Reconnect
            </Tag>
          )}
          {!isConnected && !needsReconnect && (
            <Tag className="m-0 text-xs text-gray-500">Not Connected</Tag>
          )}
        </div>
      }
      placement="right"
      width={420}
      onClose={onClose}
      open={open}
      bodyStyle={{ padding: "20px 24px" }}
    >
      {/* State 1: Needs Reconnect Banner */}
      {needsReconnect && (
        <Alert
          message="Reconnection Required"
          description="Your Google Calendar authorization expired or access was revoked. Please reconnect your account to resume syncing."
          type="warning"
          showIcon
          className="mb-5 rounded-lg text-xs"
          action={
            <Button
              size="small"
              type="default"
              icon={<GoogleGIcon size={15} />}
              onClick={handleConnect}
              loading={connecting}
              className="bg-white hover:bg-gray-50 text-gray-800 font-semibold text-xs mt-2 flex items-center gap-1.5 border border-amber-400 hover:border-amber-500 shadow-xs"
            >
              Reconnect with Google
            </Button>
          }
        />
      )}

      {/* State 2: Not Connected */}
      {!isConnected && !needsReconnect && (
        <div className="flex flex-col items-center text-center py-4">
          <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-blue-50 to-indigo-50 border border-blue-100 flex items-center justify-center mb-4 shadow-xs text-[#0071BC]">
            <CalendarOutlined style={{ fontSize: 26 }} />
          </div>
          <h3 className="text-base font-bold text-gray-900 mb-1.5">
            Sync Sessions with Google Calendar
          </h3>
          <p className="text-xs text-gray-500 leading-relaxed mb-5 max-w-xs">
            Keep your upcoming tutoring schedule synchronized directly with your personal calendar.
          </p>

          <div className="w-full text-left bg-gray-50/80 border border-gray-100 rounded-xl p-4 mb-6 text-xs text-gray-700 space-y-3">
            <div className="flex items-start gap-2.5">
              <SafetyCertificateOutlined className="text-emerald-600 text-sm mt-0.5 shrink-0" />
              <span>
                <strong className="font-semibold text-gray-800">Privacy Protected:</strong> One-way sync from TSTP only. Your personal calendar events are never accessed or stored.
              </span>
            </div>
            <div className="flex items-start gap-2.5">
              <BellOutlined className="text-blue-600 text-sm mt-0.5 shrink-0" />
              <span>
                <strong className="font-semibold text-gray-800">Timely Alerts:</strong> Receive a popup reminder 30 minutes before each session begins.
              </span>
            </div>
            {/* Zoom link commented out from Google Calendar event (do not remove code) */}
            {/* <div className="flex items-start gap-2.5">
              <VideoCameraOutlined className="text-indigo-600 text-sm mt-0.5 shrink-0" />
              <span>
                <strong className="font-semibold text-gray-800">Meeting Links:</strong> Zoom join links are attached directly to each calendar event.
              </span>
            </div> */}
            <div className="flex items-start gap-2.5">
              <SyncOutlined className="text-amber-600 text-sm mt-0.5 shrink-0" />
              <span>
                <strong className="font-semibold text-gray-800">Live Updates:</strong> Schedule changes and cancellations update automatically.
              </span>
            </div>
          </div>

          <Button
            type="default"
            size="large"
            icon={<GoogleGIcon size={20} />}
            loading={connecting}
            onClick={handleConnect}
            className="w-full h-11 flex items-center justify-center gap-2.5 bg-white hover:bg-gray-50 text-gray-700 hover:text-gray-900 font-semibold rounded-xl text-sm border border-gray-300 hover:border-gray-400 shadow-xs hover:shadow-sm transition"
          >
            Connect with Google
          </Button>
        </div>
      )}

      {/* State 3: Connected */}
      {isConnected && (
        <div className="space-y-5">
          {/* Account Card */}
          <div className="bg-blue-50/50 border border-blue-100 rounded-xl p-4 flex items-center justify-between">
            <div className="flex items-center gap-3">
              <div className="w-10 h-10 rounded-full bg-white border border-blue-200 flex items-center justify-center shadow-xs text-[#0071BC]">
                <MailOutlined className="text-base" />
              </div>
              <div className="text-left">
                <div className="text-xs text-gray-400 font-medium uppercase tracking-wide">
                  Connected Google Account
                </div>
                <div className="text-sm font-semibold text-gray-800 break-all">
                  {syncStatus?.google_email || "Google Account"}
                </div>
              </div>
            </div>
          </div>

          {/* Sync Switch Setting */}
          <div className="bg-white border border-gray-200 rounded-xl p-4 flex items-center justify-between shadow-xs">
            <div>
              <div className="text-sm font-semibold text-gray-800">
                Sync Sessions to Google Calendar
              </div>
              <div className="text-xs text-gray-500 mt-0.5">
                Keep upcoming tutoring sessions updated on your calendar
              </div>
            </div>
            <Switch
              checked={syncStatus?.sync_enabled ?? true}
              loading={toggling}
              onChange={handleToggleSync}
              className={syncStatus?.sync_enabled ? "!bg-[#0071BC]" : ""}
            />
          </div>

          {/* Reminder Info */}
          <div className="bg-gray-50 border border-gray-100 rounded-xl p-3.5 flex items-center gap-3 text-xs text-gray-600">
            <BellOutlined className="text-blue-600 text-base shrink-0" />
            <div>
              <span className="font-semibold text-gray-700">Session Alerts: </span>
              Popup notifications sent 30 minutes before each session.
            </div>
          </div>

          {/* Sync Status Details */}
          <div className="bg-gray-50 border border-gray-100 rounded-xl p-3.5 space-y-2 text-xs">
            <div className="flex items-center justify-between text-gray-600">
              <span className="text-gray-500">Last Synced:</span>
              <span className="font-medium text-gray-700">
                {syncStatus?.last_synced_at
                  ? dayjs(syncStatus.last_synced_at).fromNow()
                  : "Never"}
              </span>
            </div>

            {syncStatus?.last_error && (
              <div className="flex items-start gap-1.5 text-red-600 pt-1 border-t border-gray-200/60">
                <InfoCircleOutlined className="mt-0.5 text-sm text-gray-500 shrink-0" />
                <span className="break-all">{syncStatus.last_error}</span>
              </div>
            )}
          </div>

          {/* Actions: Sync Now & Disconnect */}
          <div className="pt-2 space-y-2.5">
            <Button
              type="default"
              icon={<SyncOutlined spin={syncingNow} />}
              loading={syncingNow}
              onClick={handleSyncNow}
              className="w-full h-10 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 border-gray-300 hover:border-[#0071BC] hover:text-[#0071BC]"
            >
              Sync Now
            </Button>

            <Popconfirm
              title="Disconnect Google Calendar"
              description="Are you sure you want to disconnect? All upcoming synced sessions will be removed from your Google Calendar."
              okText="Yes, Disconnect"
              cancelText="Cancel"
              okButtonProps={{ danger: true, loading: disconnecting }}
              onConfirm={handleDisconnect}
            >
              <Button
                type="text"
                danger
                icon={<DisconnectOutlined />}
                loading={disconnecting}
                className="w-full h-10 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 hover:!bg-red-50"
              >
                Disconnect Google Calendar
              </Button>
            </Popconfirm>
          </div>
        </div>
      )}
    </Drawer>
  );
}
