"use client";

import { Button } from "antd";
import { exitImpersonation, validateSession } from "@/app/services/authService";
import { useGlobalContext } from "@/context/store";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState } from "react";

export default function ImpersonationBanner() {
  const router = useRouter();
  const pathname = usePathname();
  const {
    setRole,
    setUserId,
    setUserName,
    // TEMP [BACKDOOR_SESSION_GATE 2026-12-09] - Sync access flags on exit impersonation
    setCanAccessSessionModules,
    setSessionAccessResolved,
  } = useGlobalContext();
  const [impersonated, setImpersonated] = useState(false);

  useEffect(() => {
    if (typeof window !== "undefined" && localStorage.getItem("backdoor_login") === "true") {
      setImpersonated(false);
      return;
    }

    validateSession()
      .then((res) => {
        if (typeof window !== "undefined" && localStorage.getItem("backdoor_login") === "true") {
          setImpersonated(false);
          return;
        }
        setImpersonated(res.data.impersonated === true);
      })
      .catch(() => {
        setImpersonated(false);
      });
  }, [pathname]);

  if (!impersonated) {
    return null;
  }

  const handleExit = () => {
    exitImpersonation().then((res) => {
      const {
        role,
        role_name,
        id,
        csrf_token,
        name,
        can_access_session_modules,
      } = res.data;

      localStorage.clear();

      setRole(role);
      setUserId(id);
      setUserName(name);
      // TEMP [BACKDOOR_SESSION_GATE 2026-12-09] START - Sync access flags when returning to Backdoor Admin
      const allowed = Boolean(can_access_session_modules);
      setCanAccessSessionModules(allowed);
      setSessionAccessResolved(true);

      localStorage.setItem("id", id);
      localStorage.setItem("name", name);
      localStorage.setItem("role_name", role_name);
      localStorage.setItem("csrfToken", csrf_token);
      localStorage.setItem("can_access_session_modules", String(allowed));
      // TEMP [BACKDOOR_SESSION_GATE 2026-12-09] END
      setImpersonated(false);

      router.push(`/tstp/${role_name}/${id}/dashboard`);
    });
  };


  return (
    <div className="bg-red-600 text-white px-4 py-2 flex justify-between items-center">
      <span>⚠ You are impersonating another user</span>
      <Button danger size="small" onClick={handleExit}>
        Exit
      </Button>
    </div>
  );
}
