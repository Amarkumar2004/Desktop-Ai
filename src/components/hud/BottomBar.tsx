"use client";

import { Sparkles, Users } from "lucide-react";
import { currentWork } from "@/components/team/look";
import { openTeamTask, type TeamState } from "@/lib/agentTeam/client";
import { isFinished } from "@/lib/agentTeam/types";
import { STATUS_LABELS, formatModelLabel } from "@/lib/constants";
import type { ConnectionStatus, SessionMetrics, SeatState } from "@/types/game";
import ContextMeter from "./ContextMeter";

interface BottomBarProps {
  connection: ConnectionStatus;
  sessionMetrics: SessionMetrics;
  seats: SeatState[];
  team: TeamState;
}

/** The agent team works without the gateway, so its state is what matters then. */
function teamStatus({ ready, locked, problem, runs }: TeamState) {
  if (locked) return { text: "Sign in to use the team", dot: "red" };
  if (problem) return { text: "Team not reachable", dot: "red" };
  if (!ready) return { text: "Connecting", dot: "yellow" };
  const open = runs.filter((run) => !isFinished(run.status));
  if (!open.length) return { text: "Team ready", dot: "green" };
  const [run] = open;
  const now = currentWork(run);
  const more = open.length > 1 ? ` (+${open.length - 1} more)` : "";
  const text = `${run.progress}% ${now ? `${now.agent}: ${now.activity}` : run.title}${more}`;
  return { text, dot: "yellow", taskId: run.taskId };
}

export default function BottomBar({ connection, sessionMetrics, seats, team }: BottomBarProps) {
  const gateway = connection === "connected" || connection === "connecting";
  const teamNow = teamStatus(team);
  const totalSeats = seats.length;
  const assignedSeats = seats.filter((s) => s.assigned).length;
  const workingCount = seats.filter(
    (s) => s.assigned && ["running", "returning", "working", "reviewing"].includes(s.status),
  ).length;

  return (
    <div className="layout-bottombar">
      {gateway ? (
        <>
          <div className="hud-pill hud-pill--connection">
            <span
              className={`pixel-dot pixel-dot--${connection === "connected" ? "green" : "yellow"}`}
            />
            <span>{STATUS_LABELS[connection]}</span>
          </div>
          <div className="hud-pill hud-pill--model">
            <Sparkles size={10} />
            <span style={{ overflow: "hidden", textOverflow: "ellipsis" }}>
              {formatModelLabel(sessionMetrics.model)}
            </span>
          </div>
          <ContextMeter
            usedTokens={sessionMetrics.usedTokens}
            maxTokens={sessionMetrics.maxContextTokens}
            fresh={sessionMetrics.fresh}
            inline
          />
        </>
      ) : teamNow.taskId ? (
        <button
          type="button"
          className="hud-pill hud-pill--team"
          title={teamNow.text}
          onClick={() => openTeamTask(teamNow.taskId)}
        >
          <span className={`pixel-dot pixel-dot--${teamNow.dot}`} />
          <span>{teamNow.text}</span>
        </button>
      ) : (
        <div className="hud-pill hud-pill--team">
          <span className={`pixel-dot pixel-dot--${teamNow.dot}`} />
          <span>{teamNow.text}</span>
        </div>
      )}
      <div className="hud-pill hud-pill--metric">
        <Users size={10} />
        <span>
          {assignedSeats}/{totalSeats} seat
        </span>
      </div>
      <div className="hud-pill hud-pill--metric">
        <Sparkles size={10} />
        <span>
          {workingCount}/{assignedSeats} busy
        </span>
      </div>
    </div>
  );
}
