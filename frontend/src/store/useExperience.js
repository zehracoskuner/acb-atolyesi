import { useEffect, useState } from "react";

import { API_BASE } from "../lib/apiBase";
import { useSession } from "../lib/session";

export default function useExperience() {
  const { user, status } = useSession();
  const accountId = user?._id;
  const [level, setLevel] = useState("no-experience");
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!accountId) { setLevel("no-experience"); setLoading(status === "checking"); return; }
    const controller = new AbortController();
    setLoading(true);

    (async () => {
      try {
        const res = await fetch(`${API_BASE}/experience/${accountId}`, { credentials: "include", signal: controller.signal });
        if (!res.ok) throw new Error("not ok");
        const data = await res.json(); // { level: 'no-experience' | ... }
        if (!controller.signal.aborted) setLevel(data?.level || "no-experience");
      } catch {
        if (!controller.signal.aborted) setLevel("no-experience");
      } finally {
        if (!controller.signal.aborted) setLoading(false);
      }
    })();
    return () => controller.abort();
  }, [accountId, status]);

  return { level, loading };
}
