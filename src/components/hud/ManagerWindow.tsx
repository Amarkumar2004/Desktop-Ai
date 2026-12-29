"use client";

import { useCallback, useEffect, useState } from "react";
import Link from "next/link";
import { X } from "lucide-react";
import Overlay from "@/components/modals/Overlay";
import { openTeamTask, startTeamTask, stopTeamTask, useTeam } from "@/lib/agentTeam/client";
import { agentOfSeat } from "@/lib/agentTeam/townSeats";
import { isFinished, TEAM_PHASES, type TeamRunSummary } from "@/lib/agentTeam/types";
import { gameEvents } from "@/lib/events";
import { useStudio } from "@/lib/store";
import { useToast } from "@/lib/toast/ToastContext";
import CharacterPortrait from "./CharacterPortrait";

/** More finished tasks than this are on the Tasks page. */
const LATEST = 3;

const messageOf = (error: unknown, otherwise: string) => (error instanceof Error ? error.message : otherwise);

/** Every task goes to the manager, whoever was clicked on the map. SUSI passes the work on. */
export default function ManagerWindow() {
  const [open, setOpen] = useState(false);
  const [clicked, setClicked] = useState<string>();
  /** Stays when the window is closed by mistake. */
  const [text, setText] = useState("");

  useEffect(
    () =>
      gameEvents.on("open-manager", (who) => {
        setClicked(who);
        setOpen(true);
      }),
    [],
  );
  const close = useCallback(() => {
    setOpen(false);
    gameEvents.emit("manager-closed");
  }, []);

  if (!open) return null;
  return (
    <Overlay label="Give the manager a task" onClose={close}>
      <Manager clicked={clicked} text={text} onText={setText} onClose={close} />
    </Overlay>
  );
}

function Manager({
  clicked,
  text,
  onText,
  onClose,
}: {
  clicked?: string;
  text: string;
  onText: (text: string) => void;
  onClose: () => void;
}) {
  const { state } = useStudio();
  const { runs, locked } = useTeam();
  const { success } = useToast();
  const [starting, setStarting] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const portrait = state.seats.find((seat) => agentOfSeat(seat) === "SUSI")?.spritePath;
  const running = runs.filter((run) => !isFinished(run.status));
  const finished = runs.filter((run) => run.status === "completed").slice(0, LATEST);

  const start = async () => {
    const prompt = text.trim();
    if (!prompt || starting || locked) return;
    setStarting(true);
    setProblem(null);
    try {
      await startTeamTask({ prompt });
      onText("");
      success("SUSI has your task", "The map and the Tasks page show who does which part.");
      onClose();
    } catch (error) {
      setProblem(messageOf(error, "The task could not be started. Try again."));
      setStarting(false);
    }
  };
  const stop = (taskId: string) => {
    setProblem(null);
    stopTeamTask(taskId).catch((error: unknown) => setProblem(messageOf(error, "The task could not be stopped.")));
  };
  const show = (taskId: string) => {
    onClose();
    openTeamTask(taskId);
  };

  return (
    <div className="manager">
      <header className="manager__top">
        <span className="manager__portrait">
          <CharacterPortrait spritePath={portrait} name="SUSI" />
        </span>
        <div>
          <h2>
            SUSI <small>Manager</small>
          </h2>
          <p>
            {clicked
              ? `All tasks come to me. ${clicked} gets the part that fits.`
              : "Tell me what you need. I give every part to the right people."}
          </p>
        </div>
        <button type="button" className="manager__close" aria-label="Close" onClick={onClose}>
          <X size={16} />
        </button>
      </header>

      <form
        className="manager__form"
        onSubmit={(event) => {
          event.preventDefault();
          void start();
        }}
      >
        <textarea
          autoFocus
          rows={4}
          maxLength={24_000}
          aria-label="Your task"
          value={text}
          disabled={locked}
          placeholder={"A website, some research, a comparison, a design ...\nAny language is fine."}
          onChange={(event) => onText(event.target.value)}
          onKeyDown={(event) => {
            // Enter also confirms a word while typing in Hindi and other scripts.
            if (event.key !== "Enter" || event.shiftKey || event.nativeEvent.isComposing) return;
            event.preventDefault();
            void start();
          }}
        />
        {problem && (
          <p className="manager__problem" role="alert">
            {problem}
          </p>
        )}
        {locked ? (
          <p className="manager__problem">
            <Link href="/login">Sign in</Link> to give the team a task.
          </p>
        ) : (
          <button type="submit" disabled={starting || !text.trim()}>
            {starting ? "Starting" : "Give the task"}
          </button>
        )}
      </form>

      {running.length > 0 && (
        <TaskList title="Now at work" runs={running} onOpen={show} onStop={stop} />
      )}
      {finished.length > 0 && <TaskList title="Finished" runs={finished} onOpen={show} />}
    </div>
  );
}

const STATE_OF: Record<string, string> = { done: "done", working: "now", failed: "failed" };

function TaskList({
  title,
  runs,
  onOpen,
  onStop,
}: {
  title: string;
  runs: TeamRunSummary[];
  onOpen: (taskId: string) => void;
  onStop?: (taskId: string) => void;
}) {
  return (
    <section className="manager__tasks">
      <h3>{title}</h3>
      <ul>
        {runs.map((run) => (
          <li key={run.taskId}>
            <div className="manager__task">
              <b>{run.title}</b>
              {onStop && <span>{run.status === "needs_choice" ? "Your choice" : `${run.progress}%`}</span>}
              <button type="button" aria-label={`Open: ${run.title}`} onClick={() => onOpen(run.taskId)}>
                Open
              </button>
              {onStop && (
                <button type="button" aria-label={`Stop: ${run.title}`} onClick={() => onStop(run.taskId)}>
                  Stop
                </button>
              )}
            </div>
            {onStop && (
              <>
                <div className="manager__bar">
                  <i style={{ width: `${run.progress}%` }} />
                </div>
                <ol className="manager__steps">
                  {run.phases.map((phase) => (
                    <li key={phase.id} data-state={STATE_OF[phase.status] ?? "open"}>
                      {TEAM_PHASES[phase.id].label}
                      {STATE_OF[phase.status] && <span className="sr-only">: {STATE_OF[phase.status]}</span>}
                    </li>
                  ))}
                </ol>
              </>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
