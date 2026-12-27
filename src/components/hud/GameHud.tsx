"use client";

import "./hud.css";

import { useCallback, useEffect, useMemo, useState } from "react";
import Image from "next/image";
import { useAuth } from "@/lib/auth/AuthContext";
import { useStudio } from "@/lib/store";
import { openTeamTask, stopTeamTask, useTeam } from "@/lib/agentTeam/client";
import { agentOfSeat } from "@/lib/agentTeam/townSeats";
import { isFinished } from "@/lib/agentTeam/types";
import { useToast } from "@/lib/toast/ToastContext";
import { isVisibleChatMessage } from "@/lib/constants";
import { MAIN_SESSION_KEY } from "@/lib/reducer";
import { useBgm } from "@/lib/useBgm";
import { gameEvents } from "@/lib/events";
import { fetchWithDesktopAuth } from "@/lib/security/desktopAuthClient";
import { loadOnboardingDone, loadGatewayConfig, saveOnboardingDone } from "@/lib/persistence";
import type { HudDockItem, HudPanelId } from "./HudDock";
import TopBar from "./TopBar";
import BottomBar from "./BottomBar";
import ConnectionPanel from "./ConnectionPanel";
import ChatPanel from "./ChatPanel";
import TaskPanel from "./TaskPanel";
import WorkerPanel from "./WorkerPanel";
import SeatManagerModal from "./SeatManagerModal";
import MusicControls from "./MusicControls";
import OnboardingOverlay from "./OnboardingOverlay";

export default function GameHud() {
  const { state } = useStudio();
  const { user } = useAuth();
  const bgm = useBgm();
  const team = useTeam();
  const toast = useToast();

  // Changes when an agent begins or ends something, so the characters react at once.
  const teamWork = team.runs
    .filter((run) => !isFinished(run.status))
    .map((run) => [run.taskId, ...Object.values(run.agents).map((agent) => agent.status)].join())
    .join("|");

  // Recover only runs with an expired persisted heartbeat; the server claims each run atomically.
  useEffect(() => {
    void fetchWithDesktopAuth("/api/agents/recovery", { method: "POST", cache: "no-store" }).catch(
      () => undefined,
    );
  }, [user?.id]);

  // Poll persisted SUSI runs so Agent Town reflects real multi-agent activity,
  // rather than inventing idle/working states locally.
  useEffect(() => {
    const controller = new AbortController();
    let loading = false;

    const refreshRuntime = async () => {
      if (loading) return;
      loading = true;
      try {
        const response = await fetchWithDesktopAuth("/api/agents/runtime", {
          method: "GET",
          cache: "no-store",
          signal: controller.signal,
        });
        if (!response.ok) {
          if (response.status !== 401) {
            console.warn(`[GameHud] Agent runtime poll returned HTTP ${response.status}`);
          }
          return;
        }
        const payload = await response.json();
        const stopped = controller.signal.aborted;
        if (!stopped && payload?.success === true && Array.isArray(payload.agents)) {
          gameEvents.emit("susi-runtime-updated", payload.agents, payload.handoff ?? null);
        }
      } catch (error) {
        if (!(error instanceof Error && error.name === "AbortError")) {
          console.warn("[GameHud] Agent runtime poll failed:", error);
        }
      } finally {
        loading = false;
      }
    };

    void refreshRuntime();
    const interval = window.setInterval(() => void refreshRuntime(), teamWork ? 2000 : 4000);
    return () => {
      window.clearInterval(interval);
      controller.abort();
    };
  }, [user?.id, teamWork]);

  /** Shows the task of a character, or lets the user give it one. */
  const openSeat = useCallback(
    (seatId: string) => {
      const taskId = state.seats.find((seat) => seat.seatId === seatId)?.taskId;
      if (taskId) openTeamTask(taskId);
      else gameEvents.emit("open-terminal", seatId);
    },
    [state.seats],
  );
  useEffect(() => gameEvents.on("seat-clicked", openSeat), [openSeat]);

  const { error: showError } = toast;
  useEffect(
    () =>
      gameEvents.on("stop-team-task", (taskId) => {
        stopTeamTask(taskId).catch((error: unknown) =>
          showError(
            "The task could not be stopped",
            error instanceof Error ? error.message : undefined,
          ),
        );
      }),
    [showError],
  );

  /** SUSI takes tasks for the whole team. */
  const giveTask = useCallback(() => {
    const susi = state.seats.find((seat) => agentOfSeat(seat) === "SUSI");
    gameEvents.emit("open-terminal", susi?.seatId);
  }, [state.seats]);

  const [openPanel, setOpenPanel] = useState<HudPanelId | null>(null);
  const [seatManagerOpen, setSeatManagerOpen] = useState(false);
  const [showOnboarding, setShowOnboarding] = useState(
    () => !loadOnboardingDone() && !loadGatewayConfig(),
  );

  // Auto-dismiss onboarding when connection panel opens
  useEffect(() => {
    if (showOnboarding && openPanel === "connection") {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- reacting to panel open
      setShowOnboarding(false);
      saveOnboardingDone();
    }
  }, [showOnboarding, openPanel]);

  // Auto-open connection panel on auth/connection failures
  useEffect(() => {
    if (
      state.connection === "auth_failed" ||
      state.connection === "unreachable" ||
      state.connection === "rate_limited"
    ) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- reacting to connection state
      setOpenPanel("connection");
    } else if (state.connection === "connected") {
      setOpenPanel((prev) => (prev === "connection" ? null : prev));
    }
  }, [state.connection]);

  const activeSessionKey = state.activeSessionKey ?? MAIN_SESSION_KEY;
  const visibleTasks = useMemo(
    () => state.tasks.filter((task) => task.sessionKey === activeSessionKey),
    [activeSessionKey, state.tasks],
  );
  const visibleMessages = useMemo(
    () =>
      state.chatMessages.filter(
        (message) => message.sessionKey === activeSessionKey && isVisibleChatMessage(message),
      ),
    [activeSessionKey, state.chatMessages],
  );

  // Top-right toolbar items (everything except chat)
  const toolItems: HudDockItem[] = useMemo(
    () => [
      {
        id: "music",
        label: "Music",
        icon: "/ui/icons/icon-music.png",
        iconActive: "/ui/icons/icon-music-active.png",
      },
      {
        id: "tasks",
        label: "Tasks",
        icon: "/ui/icons/icon-tasks.png",
        iconActive: "/ui/icons/icon-tasks-active.png",
      },
      {
        id: "workers",
        label: "Employees",
        icon: "/ui/icons/icon-workers.png",
        iconActive: "/ui/icons/icon-workers-active.png",
      },
    ],
    [],
  );

  const togglePanel = useCallback((id: HudPanelId) => {
    if (id === "workers") {
      setSeatManagerOpen((prev) => !prev);
      return;
    }
    setOpenPanel((current) => (current === id ? null : id));
  }, []);

  const musicIconOverrides = useMemo(
    () => (bgm.volume <= 0 ? { music: "/ui/icons/icon-music-muted.png" as string } : undefined),
    [bgm.volume],
  );

  const topRightPanelOpen = openPanel && openPanel !== "chat";

  return (
    <div className="hud-overlay">
      {/* Top area: logo | agent pills | tool buttons */}
      <TopBar
        seats={state.seats}
        toolItems={toolItems}
        openPanel={openPanel}
        onToggle={togglePanel}
        iconOverrides={musicIconOverrides}
        onSeatClick={openSeat}
      />

      {/* Top-right flyout panels */}
      {topRightPanelOpen && (
        <div className="hud-topright-flyout">
          {openPanel === "music" ? <MusicControls bgm={bgm} /> : null}
          {openPanel === "connection" ? <ConnectionPanel /> : null}
          {openPanel === "tasks" ? (
            <TaskPanel tasks={visibleTasks} runs={team.runs} onNewTask={giveTask} />
          ) : null}
          {openPanel === "workers" ? (
            <WorkerPanel seats={state.seats} onOpenManager={() => setSeatManagerOpen(true)} />
          ) : null}
        </div>
      )}

      {/* Bottom area: status pills (left) + chat dock (right) */}
      <div className="layout-bottom">
        <BottomBar
          connection={state.connection}
          sessionMetrics={state.sessionMetrics}
          seats={state.seats}
          team={team}
        />

        {/* Spacer pushes chat to right */}
        <div style={{ flex: "1 1 auto" }} />

        {/* Chat dock */}
        <div className="hud-chat-dock">
          {openPanel === "chat" && (
            <div className="hud-chat-dock__panel">
              <ChatPanel
                messages={visibleMessages}
                tasks={visibleTasks}
                isConnected={state.connection === "connected"}
                sessions={state.sessions}
                activeSessionKey={state.activeSessionKey}
              />
            </div>
          )}
          <div className="hud-chat-dock__row">
            <button
              type="button"
              className="hud-chat-dock__btn hud-chat-dock__btn--task"
              onClick={giveTask}
              title="Give the agents a task"
            >
              <Image
                src="/ui/icons/icon-tasks-active.png"
                alt=""
                width={28}
                height={28}
                style={{ imageRendering: "pixelated" }}
                unoptimized
              />
              <span className="hud-chat-dock__label">Give a task</span>
            </button>
            <button
              type="button"
              className={`hud-chat-dock__btn ${openPanel === "chat" ? "hud-chat-dock__btn--active" : ""}`}
              onClick={() => togglePanel("chat")}
              title="Chat"
            >
              <img
                src={
                  openPanel === "chat"
                    ? "/ui/icons/icon-chat-active.png"
                    : "/ui/icons/icon-chat.png"
                }
                alt="Chat"
                width={28}
                height={28}
                style={{ imageRendering: "pixelated" }}
              />
              <span className="hud-chat-dock__label">Chat</span>
            </button>
          </div>
        </div>
      </div>

      {/* Modals */}
      <SeatManagerModal
        open={seatManagerOpen}
        onClose={() => setSeatManagerOpen(false)}
        seats={state.seats}
      />

      {showOnboarding && <OnboardingOverlay onDone={() => setShowOnboarding(false)} />}
    </div>
  );
}
