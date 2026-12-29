"use client";

import { useEffect } from "react";
import { useTeam } from "@/lib/agentTeam/client";
import { isFinished } from "@/lib/agentTeam/types";
import { useAuth } from "@/lib/auth/AuthContext";
import { gameEvents } from "@/lib/events";
import { createLogger } from "@/lib/logger";
import { fetchWithDesktopAuth } from "@/lib/security/desktopAuthClient";

const log = createLogger("TownRuntime");
const ACTIVE_MS = 2_000;
const QUIET_MS = 4_000;

/** Tells the characters on the map what the agents of the team really do. */
export function useTownRuntime() {
  const { user } = useAuth();
  const { runs } = useTeam();

  // Changes when an agent begins or ends something, so the characters react at once.
  const teamWork = runs
    .filter((run) => !isFinished(run.status))
    .map((run) => [run.taskId, ...Object.values(run.agents).map((agent) => agent.status)].join())
    .join("|");

  // Ends the runs that nobody works on any more. The server takes each of them only once.
  useEffect(() => {
    void fetchWithDesktopAuth("/api/agents/recovery", { method: "POST", cache: "no-store" }).catch(() => undefined);
  }, [user?.id]);

  useEffect(() => {
    const controller = new AbortController();
    let loading = false;

    const refresh = async () => {
      if (loading) return;
      loading = true;
      try {
        const response = await fetchWithDesktopAuth("/api/agents/runtime", {
          cache: "no-store",
          signal: controller.signal,
        });
        if (!response.ok) {
          if (response.status !== 401) log.warn(`the state of the agents came with HTTP ${response.status}`);
          return;
        }
        const facts = await response.json();
        if (controller.signal.aborted || facts?.success !== true || !Array.isArray(facts.agents)) return;
        gameEvents.emit("susi-runtime-updated", facts.agents, facts.handoff ?? null);
      } catch (error) {
        if (!controller.signal.aborted) log.warn("the state of the agents could not be read:", error);
      } finally {
        loading = false;
      }
    };

    void refresh();
    const timer = window.setInterval(() => void refresh(), teamWork ? ACTIVE_MS : QUIET_MS);
    return () => {
      window.clearInterval(timer);
      controller.abort();
    };
  }, [user?.id, teamWork]);
}
