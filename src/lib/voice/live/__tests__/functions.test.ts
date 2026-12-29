import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { TeamRunSummary } from '@/lib/agentTeam/types';
import { LiveFunctions, type LiveHost } from '../functions';

const { team, execute, fetchWithDesktopAuth } = vi.hoisted(() => ({
  team: {
    currentTeam: vi.fn(), followTeam: vi.fn(), readTeamRun: vi.fn(),
    changeProject: vi.fn(), chooseDesign: vi.fn(), stopTeamTask: vi.fn(),
  },
  execute: vi.fn(),
  fetchWithDesktopAuth: vi.fn(),
}));
vi.mock('@/lib/agentTeam/client', () => team);
vi.mock('@/lib/security/desktopAuthClient', () => ({ fetchWithDesktopAuth }));
vi.mock('../../ToolExecutor', () => ({ ToolExecutor: class { execute = execute; } }));

function run(patch: Partial<TeamRunSummary> = {}): TeamRunSummary {
  return {
    taskId: 't1', title: 'Calculator', assignedAgent: 'SUSI', status: 'running', progress: 40, deliverable: 'web_tool',
    fileVersion: 0, verdict: null, error: null, phases: [{ id: 'build', agent: 'LEX', status: 'working', progress: 30 }],
    agents: { LEX: { activity: 'Writing the page' } }, createdAt: '2026-12-28T00:00:00Z', updatedAt: '2026-12-28T00:01:00Z',
    ...patch,
  } as TeamRunSummary;
}

function setUp(runs: TeamRunSummary[] = [], host: LiveHost = {}) {
  const state = { runs, ready: true, locked: false, problem: null };
  team.currentTeam.mockImplementation(() => state);
  let changed = () => {};
  team.followTeam.mockImplementation((listener: () => void) => { changed = listener; return () => { changed = () => {}; }; });
  team.readTeamRun.mockResolvedValue({ answer: null, options: [{ id: 'a', name: 'Sunny' }, { id: 'b', name: 'Night' }] });
  const tell = vi.fn();
  return { functions: new LiveFunctions(host, tell), tell, state, change: () => changed() };
}

describe('LiveFunctions', () => {
  beforeEach(() => vi.clearAllMocks());

  it('runs PC steps in one go and reports what really happened', async () => {
    const runPcSteps = vi.fn().mockResolvedValue({ done: true, message: 'Windows accepted the launch request for WhatsApp.' });
    const { functions } = setUp([], { runPcSteps });
    expect(await functions.run('use_pc', { steps: ['open app "WhatsApp"', 'close window "Notepad"', 'play "Kesariya" on YouTube'] }, 'व्हाट्सऐप खोलो'))
      .toBe('Done. Windows accepted the launch request for WhatsApp.');
    expect(runPcSteps).toHaveBeenCalledWith('व्हाट्सऐप खोलो', ['open app "WhatsApp"', 'close window "Notepad"', 'play "Kesariya" on YouTube'], expect.any(Function));
    runPcSteps.mockResolvedValue({ done: false, message: 'Blocked. PC Control is off in Desktop Setup.' });
    expect(await functions.run('use_pc', { steps: ['pause'] }, '')).toBe('Failed. Blocked. PC Control is off in Desktop Setup.');
  });

  it('does nothing at all when one of the steps does not exist', async () => {
    const runPcSteps = vi.fn();
    const { functions } = setUp([], { runPcSteps });
    expect(await functions.run('use_pc', { steps: ['open app "Notepad"', 'format the disk'] }, '')).toMatch(/^Nothing was done\. This step does not exist: format the disk/);
    expect(await functions.run('use_pc', {}, '')).toMatch(/^Nothing was done/);
    expect(await functions.run('use_pc', { steps: Array(13).fill('pause') }, '')).toMatch(/^Nothing was done/);
    expect(runPcSteps).not.toHaveBeenCalled();
  });

  it('asks for the click on the screen when a step has to be allowed', async () => {
    const { functions, tell } = setUp([], {
      runPcSteps: async (_said, _steps, onWaiting) => { onWaiting('Step 1/1 · click "Send" in "Mail"'); return { done: true, message: '' }; },
    });
    await functions.run('use_pc', { steps: ['click "Send" in "Mail"'] }, '');
    expect(tell).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('press Allow'), true);
  });

  it('gives a task to the named agent, and to the team when nobody is named', async () => {
    execute.mockResolvedValue({ success: true, message: 'LEX started the task "Calculator".', result: { taskId: 't1' } });
    const { functions } = setUp();
    expect(await functions.run('give_task', { agent: 'lex', task: 'कैलकुलेटर बनाओ' }, '')).toMatch(/^LEX started/);
    expect(execute).toHaveBeenLastCalledWith('CREATE_TASK', { title: 'कैलकुलेटर बनाओ', agent: 'LEX', priority: 'High' });
    await functions.run('give_task', { agent: 'somebody', task: 'Make a website' }, '');
    expect(execute).toHaveBeenLastCalledWith('CREATE_TASK', expect.objectContaining({ agent: 'SUSI' }));
    // One of the specialists, by name or by profession.
    await functions.run('give_task', { agent: 'SUSI', task: 'टैक्स समझाओ', specialist: 'Usha' }, '');
    expect(execute).toHaveBeenLastCalledWith('CREATE_TASK', expect.objectContaining({ specialist: 'tax-strategist' }));
    await functions.run('give_task', { agent: 'SUSI', task: 'Make a logo', specialist: 'a logo expert' }, '');
    expect(execute).toHaveBeenLastCalledWith('CREATE_TASK', expect.objectContaining({ specialist: 'brand-guardian' }));
    const calls = execute.mock.calls.length;
    expect(await functions.run('give_task', { agent: 'SUSI', task: 'Fly', specialist: 'astronaut' }, '')).toMatch(/^Nothing was started/);
    expect(execute).toHaveBeenCalledTimes(calls);
    execute.mockResolvedValue({ success: true, message: 'Task "x" was saved, but not started: No AI key.', result: { id: 'saved' } });
    expect(await functions.run('give_task', { agent: 'LEX', task: 'x' }, '')).toMatch(/^Failed\. .*not started/);
  });

  it('tells how far the work is and what came out of the last one', async () => {
    const { functions } = setUp([run(), run({ taskId: 't0', title: 'Phones', assignedAgent: 'SPY', status: 'completed', deliverable: 'answer' })]);
    team.readTeamRun.mockResolvedValue({ answer: 'The best one\nis the third.', options: [] });
    const answer = await functions.run('task_status', {}, '');
    expect(answer).toContain('"Calculator", given to the whole team: 40 percent done, LEX is at');
    expect(answer).toContain('(Writing the page)');
    expect(answer).toContain('Newest finished task: "Phones" is finished. Its result: The best one is the third.');
    expect(await setUp().functions.run('task_status', {}, '')).toBe('The agents have no task and have not finished any yet.');
  });

  it('changes a finished project at once and a running one right after it', async () => {
    const { functions, tell, state, change } = setUp([run({ fileVersion: 2, status: 'completed' })]);
    expect(await functions.run('change_project', { change: 'बटन बड़े करो' }, '')).toContain('LEX has begun');
    expect(team.changeProject).toHaveBeenCalledWith('t1', 'बटन बड़े करो');

    team.changeProject.mockClear();
    team.changeProject.mockResolvedValue({});
    state.runs = [run()];
    functions.start();
    expect(await functions.run('change_project', { change: 'Make it blue' }, '')).toContain('still at work');
    expect(await functions.run('change_project', { change: 'and round' }, '')).toContain('still at work');
    expect(team.changeProject).not.toHaveBeenCalled();
    state.runs = [run({ status: 'completed', fileVersion: 1, verdict: 'passed' })];
    change();
    expect(team.changeProject).toHaveBeenCalledExactlyOnceWith('t1', 'Make it blue\nand round');
    await vi.waitFor(() => expect(tell).toHaveBeenCalledWith(expect.stringContaining('now makes the change')));
  });

  it('keeps the promise of a change when the microphone is turned off meanwhile', async () => {
    const { functions, tell, state, change } = setUp([run()]);
    team.changeProject.mockResolvedValue({});
    functions.start();
    await functions.run('change_project', { change: 'Make it blue' }, '');
    functions.stop();
    state.runs = [run({ status: 'completed', fileVersion: 1, verdict: 'passed' })];
    change();
    expect(team.changeProject).toHaveBeenCalledExactlyOnceWith('t1', 'Make it blue');
    await Promise.resolve();
    expect(tell).not.toHaveBeenCalled();
    // Nothing is left to wait for, so nobody follows the team any more.
    state.runs = [run({ taskId: 't2', status: 'failed' })];
    change();
    expect(team.changeProject).toHaveBeenCalledOnce();
  });

  it('tells once that a task ended or waits for a design', async () => {
    const { functions, tell, state, change } = setUp([run()]);
    functions.start();
    change();
    expect(tell).not.toHaveBeenCalled();
    state.runs = [run({ status: 'needs_choice' })];
    change();
    await vi.waitFor(() => expect(tell).toHaveBeenCalledWith(expect.stringContaining('1 Sunny, 2 Night')));
    state.runs = [run({ status: 'completed', fileVersion: 1, verdict: 'issues' })];
    change();
    change();
    expect(tell).toHaveBeenCalledTimes(2);
    expect(tell).toHaveBeenLastCalledWith(expect.stringContaining('some tests still find problems'));
    functions.stop();
    state.runs = [run({ taskId: 't2', status: 'failed' })];
    change();
    expect(tell).toHaveBeenCalledTimes(2);
  });

  it('chooses a design by its number', async () => {
    const { functions } = setUp([run({ status: 'needs_choice' })]);
    expect(await functions.run('choose_design', { number: 5 }, '')).toContain('There are 2 designs');
    expect(await functions.run('choose_design', { number: 2 }, '')).toContain('"Night"');
    expect(team.chooseDesign).toHaveBeenCalledExactlyOnceWith('t1', 'b');
  });

  it('looks facts up and never invents one', async () => {
    const { functions } = setUp();
    fetchWithDesktopAuth.mockResolvedValue(Response.json({ found: true, facts: 'Delhi: 14 degrees', source: 'Open-Meteo' }));
    expect(await functions.run('look_up', { kind: 'weather', query: 'Delhi' }, '')).toBe('Delhi: 14 degrees\n(Source: Open-Meteo)');
    fetchWithDesktopAuth.mockResolvedValue(new Response('', { status: 502 }));
    expect(await functions.run('look_up', { kind: 'news', query: 'x' }, '')).toMatch(/^Failed/);
  });

  it('stops only what was meant', async () => {
    const stopPc = vi.fn();
    const { functions } = setUp([run()], { stopPc });
    await functions.run('stop', { what: 'pc' }, '');
    expect(stopPc).toHaveBeenCalledTimes(1);
    expect(team.stopTeamTask).not.toHaveBeenCalled();
    expect(await functions.run('stop', { what: 'task' }, '')).toContain('Stopped: "Calculator"');
    expect(team.stopTeamTask).toHaveBeenCalledExactlyOnceWith('t1');
    expect(await functions.run('rm -rf', {}, '')).toContain('This function does not exist.');
  });
});
