"use client";

import { useEffect } from "react";
import { useParams, useRouter } from "next/navigation";

export default function FacultyStarsRedirectPage() {
  const { id } = useParams();
  const router = useRouter();
  useEffect(() => {
    if (id) router.replace(`/tstp/faculty/${id}/leaderboard`);
  }, [id, router]);
  return null;
}
