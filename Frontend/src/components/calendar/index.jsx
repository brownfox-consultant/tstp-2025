"use client";

import React from "react";
import dynamic from "next/dynamic";
import { Skeleton } from "antd";

// Dynamic import with ssr: false ensures zero server-side hydration mismatches for FullCalendar
const CalendarComponent = dynamic(() => import("./CalendarComponent"), {
  ssr: false,
  loading: () => (
    <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-6 space-y-4">
      <div className="flex items-center justify-between pb-3 border-b border-gray-100">
        <Skeleton.Input active size="large" style={{ width: 180 }} />
        <Skeleton.Button active size="default" style={{ width: 120 }} />
      </div>
      <Skeleton active paragraph={{ rows: 14 }} />
    </div>
  ),
});

export default function TutoringCalendar(props) {
  return <CalendarComponent {...props} />;
}
