"use client";

import React from "react";
import StaffStarsView from "@/components/stars/StaffStarsView";

export default function AdminLeaderboardPage() {
  return <StaffStarsView isAdmin={true} />;
}
