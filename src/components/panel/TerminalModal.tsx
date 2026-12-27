"use client";

import { useState, useEffect, useRef, useCallback, type CSSProperties } from "react";
import CharacterPortrait from "@/components/hud/CharacterPortrait";
import { startTeamTask, useTeam } from "@/lib/agentTeam/client";
import { AGENT_COLOUR, agentOfSeat } from "@/lib/agentTeam/townSeats";
import { TEAM_AGENTS, isFinished, type TeamAgentId } from "@/lib/agentTeam/types";
import { useStudio } from "@/lib/store";
import { gameEvents } from "@/lib/events";

const AGENTS: TeamAgentId[] = ["SUSI", "SPY", "EURO", "LEX"];

/** What happens to a task that is given to this agent. */
const HINTS: Record<TeamAgentId, string> = {
  SUSI: "The whole team works on it: research, analysis, development and testing.",
  SPY: "SPY looks it up on different websites and writes the answer.",
  EURO: "EURO compares different ways and recommends the best one.",
  LEX: "LEX develops it at once, without research before it.",
};

/** The gateway gives the task to a worker that does not belong to the agent team. */
type Receiver = TeamAgentId | "gateway";

export default function TerminalModal() {
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState("");
  const [targetSeatId, setTargetSeatId] = useState<string | undefined>(undefined);
  const [receiver, setReceiver] = useState<Receiver>("SUSI");
  const [sending, setSending] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const { state, assignTask, prepareSessionForSeat } = useStudio();
  const team = useTeam();
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const seats = state.seats;

  const isConnected = state.connection === "connected";
  const targetSeat = seats.find((seat) => seat.seatId === targetSeatId);
  const gatewayWorker = targetSeat && !agentOfSeat(targetSeat) ? targetSeat.label : "A worker";
  const canSend = receiver !== "gateway" || isConnected;

  const close = useCallback(() => {
    setOpen(false);
    setTargetSeatId(undefined);
    setProblem(null);
    gameEvents.emit("terminal-closed");
  }, []);

  useEffect(() => {
    const handleOpen = async (seatId?: string) => {
      const seat = seats.find((candidate) => candidate.seatId === seatId);
      const agent = seat ? agentOfSeat(seat) : null;
      if (seatId && !agent) {
        await prepareSessionForSeat(seatId);
      }
      setReceiver(agent ?? (seatId || isConnected ? "gateway" : "SUSI"));
      setTargetSeatId(seatId);
      setOpen(true);
    };
    const unsubOpen = gameEvents.on("open-terminal", (seatId) => {
      void handleOpen(seatId);
    });
    const unsubQueue = gameEvents.on("open-terminal-queue", (seatId) => {
      void handleOpen(seatId);
    });
    return () => {
      unsubOpen();
      unsubQueue();
    };
  }, [prepareSessionForSeat, seats, isConnected]);

  // Focus input when opened
  useEffect(() => {
    if (open) {
      setTimeout(() => inputRef.current?.focus(), 50);
    }
  }, [open]);

  // ESC to close
  useEffect(() => {
    if (!open) return;
    const handler = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        close();
      }
    };
    document.addEventListener("keydown", handler, true);
    return () => document.removeEventListener("keydown", handler, true);
  }, [open, close]);

  const handleSubmit = async () => {
    const trimmed = input.trim();
    if (!trimmed || !canSend || sending) return;
    if (receiver === "gateway") {
      assignTask(trimmed, targetSeatId);
    } else {
      setSending(true);
      setProblem(null);
      try {
        await startTeamTask({ prompt: trimmed, agent: receiver });
      } catch (error) {
        setProblem(error instanceof Error ? error.message : "The task could not be started.");
        return;
      } finally {
        setSending(false);
      }
    }
    setInput("");
    close();
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    // Stop game from receiving keys while terminal is open
    e.stopPropagation();
    if (e.key === "Escape") {
      e.preventDefault();
      close();
      return;
    }
    // Enter also confirms a word while typing in Hindi and other scripts.
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void handleSubmit();
    }
  };

  if (!open) return null;

  const busyWith =
    receiver === "gateway"
      ? undefined
      : team.runs.find((run) => !isFinished(run.status) && run.agents[receiver]?.status === "working");

  return (
    <div
      className="absolute inset-0 flex items-center justify-center"
      style={{ zIndex: 50, background: "rgba(0,0,0,0.6)", pointerEvents: "auto" }}
      onClick={(e) => {
        if (e.target === e.currentTarget) close();
      }}
    >
      <div className="pixel-panel task-window" role="dialog" aria-modal="true" aria-label="New task">
        {/* Header */}
        <div className="task-window__top">
          <div>{">"} New task</div>
          <button
            type="button"
            className="pixel-button"
            style={{ fontSize: "8px", padding: "2px 8px" }}
            onClick={close}
          >
            ESC
          </button>
        </div>

        {/* Who gets the task */}
        <div className="task-window__agents" role="radiogroup" aria-label="Who gets the task">
          {AGENTS.map((agent) => {
            const seat = seats.find((candidate) => agentOfSeat(candidate) === agent);
            return (
              <button
                key={agent}
                type="button"
                role="radio"
                aria-checked={receiver === agent}
                className="task-window__agent"
                style={{ "--agent-colour": AGENT_COLOUR[agent] } as CSSProperties}
                onClick={() => {
                  setReceiver(agent);
                  inputRef.current?.focus();
                }}
              >
                <span className="task-window__portrait">
                  <CharacterPortrait spritePath={seat?.spritePath} name={agent} />
                </span>
                {agent}
                <small>{agent === "SUSI" ? "Whole team" : TEAM_AGENTS[agent].role}</small>
              </button>
            );
          })}
        </div>
        {(isConnected || receiver === "gateway") && (
          <button
            type="button"
            className={`pixel-button ${receiver === "gateway" ? "pixel-button--primary" : ""}`}
            style={{ fontSize: "8px", padding: "3px 8px", marginBottom: "8px" }}
            onClick={() => setReceiver("gateway")}
          >
            {gatewayWorker} (gateway)
          </button>
        )}
        {receiver !== "gateway" && (
          <div className="task-window__hint">
            {HINTS[receiver]}
            {busyWith && ` ${receiver} is busy with "${busyWith.title}" and begins after it.`}
          </div>
        )}
        {!canSend && (
          <div className="task-window__problem">
            The gateway is not connected. Pick one of the four agents.
          </div>
        )}
        {problem && (
          <div className="task-window__problem" role="alert">
            {problem}
          </div>
        )}

        {/* Input */}
        <textarea
          ref={inputRef}
          className="pixel-input"
          placeholder="What should be done? Any language is fine."
          aria-label="Task"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={handleKeyDown}
          style={{ minHeight: "72px" }}
        />
        <button
          type="button"
          className="pixel-button pixel-button--primary w-full"
          style={{ marginTop: "8px" }}
          onClick={() => void handleSubmit()}
          disabled={!canSend || sending || !input.trim()}
        >
          {sending ? "Starting..." : "Start"}
        </button>
      </div>
    </div>
  );
}
