import path from "node:path";
import { grantOf, nextAccess, readAccess, saveAccess } from "./access.js";
import { foldActivity, watchActivity } from "./agents/activity.js";
import { analyzeContext, contextWindow } from "./agents/analysis.js";
import { buildHarnessCatalog, commandPresent, readOpencodeGroups } from "./agents/catalog.js";
import { probeHarnessModels } from "./agents/live-models.js";
import { cachePlanLogins } from "./agents/login.js";
import { openLoginSessions } from "./agents/login-request.js";
import { openMcp } from "./agents/mcp-config.js";
import { modeAllowsEdits, parsePermissionMode } from "./agents/permission-policy.js";
import { type AgentHarness, PROVIDER_KEY_ENV } from "./agents/providers.js";
import { shellWalkRefusal } from "./agents/readonly-shell.js";
import { commandForHarness } from "./agents/registry.js";
import { acpModeId, liveBypass } from "./agents/session.js";
import { addStarterAgent } from "./agents/starter.js";
import { AgentTree } from "./agents/tree/tree.js";
import { openPdfConversions } from "./artefacts/convert.js";
import { openArtefacts } from "./artefacts/store.js";
import { stageAttachments } from "./attachments.js";
import { openChanges } from "./changes.js";
import { contextTokens, DREAM_INTERVAL_MS, dueForDream, readDreams, runDream } from "./channel/dream.js";
import { saveAgentCreate, saveAgentEdit, saveAgentRemove } from "./channel/edit-agent.js";
import { Channel } from "./channel/engine.js";
import { appendChannel, loadChannel } from "./channel/log.js";
import { openAgentProposals } from "./channel/proposals.js";
import { rosterFromConfig } from "./channel/roster.js";
import { openChannelSessions } from "./channel/run.js";
import {
  deleteSyncedCopy,
  joinEnvironment,
  openChannelSync,
  SYNC_FILE,
  turnSyncOff,
  turnSyncOn,
} from "./channel/sync.js";
import { topologyFromConfig } from "./channel/topology.js";
import { saveChannelTopology } from "./channel/topology-file.js";
import { openTranscripts } from "./channel/transcripts.js";
import {
  ensureAgentWorktree,
  fetchAgentBranches,
  pruneAgentWorktrees,
  pushAgentBranch,
} from "./channel/worktrees.js";
import { openLinks } from "./context/links/links.js";
import { builtinProviders } from "./context/providers.js";
import { DEMO_RUN, demoAgents, isDemo, seedDemoTrace } from "./demo/seed.js";
import { startPythonEnv } from "./env/python.js";
import { openGraphs } from "./graph/clones.js";
import { agentGraphHandlers } from "./graph/rpc.js";
import { agentBlock, giveToAgent } from "./graph/service/handoff.js";
import { configDir, readSavedToken } from "./graph/service/token-store.js";
import { Http } from "./literature/http.js";
import { openLiterature } from "./literature/literature.js";
import { LITERATURE_GUIDANCE } from "./literature/mcp.js";
import { MAP_FILE, openMap } from "./map.js";
import { memoryHandlers } from "./memory/rpc.js";
import { loadMemory, readMemory } from "./memory/store.js";
import { appConfigDir, envKeys, fileKeys, isStoredSecretName, Keys } from "./models/keys.js";
import { fetchCatalog } from "./models/openrouter.js";
import { Spend } from "./models/spend.js";
import { mark, timed } from "./open-timing.js";
import { Orchestrator } from "./orchestrator.js";
import { parseCorePort } from "./port.js";
import { checkGraphReach, graphsFor, graphsOnTasks, normalizeGraphs } from "./profiles/graphs.js";
import { composedProfile, profileDir, readProfile, writeProfile } from "./profiles/store.js";
import { openProject } from "./project.js";
import {
  type AgentActivity,
  type AgentNode,
  type AgentProposal,
  type ChannelEvent,
  codeword,
  coreUrlFor,
  type DreamReason,
  graphLabel,
  PROTOCOL_VERSION,
  type RosterSnapshot,
  type RosterState,
  type SyncPlacement,
  type SyncStatus,
  type TasksState,
} from "./protocol.js";
import { DEFAULT_SERVER, normalizeServer } from "./remote/account.js";
import { controlPlane } from "./remote/api.js";
import { remoteContext, signedIn } from "./remote/commands.js";
import { nodeFetch } from "./remote/net.js";
import { ignoredPaths, openRepo, runGit, visibleFiles } from "./research/git.js";
import { RESEARCH_GUIDANCE, researchMcpServer } from "./research/mcp.js";
import { openResearch } from "./research/tree.js";
import { openReview } from "./review.js";
import { cloneRosterGraphs } from "./roster/graphs.js";
import { openRosterHistory } from "./roster/history.js";
import { liveRoster } from "./roster/live.js";
import { openRosterRemote } from "./roster/remote.js";
import { finishPendingApply } from "./roster/state.js";
import { ensureRules, RULES_FILE, readRules } from "./rules/rules.js";
import { openRuns } from "./runs.js";
import { networkGate, networkPolicy } from "./sandbox/network.js";
import { openSandbox, openSandboxOrSkip } from "./sandbox/sandbox.js";
import { type Handlers, startServer } from "./server.js";
import { shellHandlers } from "./shell-handlers.js";
import {
  copySkill,
  createSkill,
  importSkills,
  listLibrary,
  normalizeSkills,
  parseSkillRef,
  readSkill,
  removeSkill,
  skillRef,
} from "./skills/library.js";
import { skillProposalHandlers } from "./skills/rpc.js";
import { listSkills, syncSkills } from "./skills/skills.js";
import { captureStderr } from "./stderr-log.js";
import { steRulesFor } from "./ste/rules.js";
import { adoptNotes, readSummary, writeSummary } from "./summary/store.js";
import { checkEvidence, formatEvidence } from "./tasks/check.js";
import { Cost } from "./tasks/cost.js";
import { keepTasksAtHome } from "./tasks/home-only.js";
import { renderTaskContext } from "./tasks/refs.js";
import { renderArchive, renderOwnTasks, renderTask, renderTree } from "./tasks/render.js";
import { openTasks, TASKS_FILE } from "./tasks/store.js";
import { openTerminals } from "./terminal.js";
import { Trace } from "./trace.js";
import { widgetHandlers } from "./widgets/rpc.js";
import { openWidgets } from "./widgets/store.js";

// Hard cap on what a viewer can pull over the wire (a big PDF is fine, a disk image is not).
const MAX_FILE_BYTES = 25 * 1024 * 1024;

const logError = (error: unknown) => console.error(error instanceof Error ? error.message : error);

// Core entry: open the project folder given on the command line, then serve it to the UI.
// `LILAC_TRACE_OPEN=1` prints how long each startup phase takes.
mark("modules loaded");
// `--port` / `LILAC_CORE_PORT` let several cores share a machine (one per project, or a tunnel target).
// The server reads the same setting for the port it listens on.
const { port: corePort, rest: coreArgs } = parseCorePort();
const CORE_URL = coreUrlFor(corePort);
// The signed-in platform account, read fresh each time so a login or logout applies at once.
const account = async () => {
  const { credential, server, api } = await remoteContext([]);
  return credential ? { server, remote: api } : undefined;
};
// The native graph key (LILAC_API_TOKEN, else the one `lilac graph login` saved), apart from the app's login.
const graphKey = async () => {
  const dir = configDir(process.env);
  const server = normalizeServer(process.env.LILAC_SERVER || DEFAULT_SERVER);
  const token =
    process.env.LILAC_API_TOKEN?.trim() || (await readSavedToken(dir, server).catch(() => undefined))?.token;
  return token ? { server, remote: controlPlane({ server, token, fetch: nodeFetch }) } : undefined;
};
// Where a graph opens on the site. The API lives on `api.<site>`; a local dev server serves both from one origin.
const graphSite = async (name: string) => {
  const { server } = await remoteContext([]);
  const site = new URL(server);
  site.hostname = site.hostname.replace(/^api\./, "");
  return `${site.origin}/dashboard/graphs/${encodeURIComponent(graphLabel(name))}`;
};
// A team the launcher left, or an apply that stopped half way, is finished before the project is read.
// The graphs it names that this machine lacks are cloned from the account on the way.
const projectRoot = path.resolve(coreArgs[0] ?? process.cwd());
const cloneTeamGraphs = (snapshot: RosterSnapshot) =>
  cloneRosterGraphs(projectRoot, snapshot, { account, personalDir: path.join(appConfigDir(), "graphs") });
await finishPendingApply(projectRoot, { graphs: cloneTeamGraphs }).catch(logError);
const project = await timed("openProject", () => openProject(coreArgs[0] ?? process.cwd()));
// Demo mode swaps the project's agents for echo-backed ones, so nothing can spend money.
if (isDemo) project.config.agents = demoAgents;
const http = new Http();
// Kept under `.lilac/traces/` (git-excluded) so the history outlives a core restart. The demo seeds its own.
const trace = new Trace(isDemo ? undefined : path.join(project.root, ".lilac", "traces", "core.jsonl"));
// A turn still open in the loaded trace died with the previous core. Close it so it does not show as working.
for (const { agent } of foldActivity(trace.events))
  trace.record({ agent, kind: "error", message: "The core restarted; this turn was interrupted." });
// The agent tree follows the trace. The server (created below) pushes each change.
let publishActivity: (nodes: AgentNode[]) => void = () => {};
// The OS sandbox confines what agents run and what the user starts. Where it cannot run, the core starts
// without it and says why (`health.unsandboxed`), unless `LILAC_REQUIRE_SANDBOX=1` makes that fatal.
const policy = networkPolicy(isDemo ? { mode: "off" } : project.config.network);
// Project Python, when pyproject.toml declares one. A first install can take minutes, so it runs in the
// background; whatever starts an agent or a run waits on `ready` below. The demo needs no Python env
// (the example pulls in PyTorch), so it skips the install.
const python = isDemo ? undefined : startPythonEnv(project.root);
const sessionEnv = python?.variables ?? {};

// Tasks: a person writes them, agents report and propose, and a `$code` in a message pulls one into context.
// Opened before research, which switches branches under the forest file and needs the store to wait out each switch.
let emitTasks: (state: TasksState) => void = () => {};
const tasks = await openTasks(project.root, (state) => emitTasks(state));

// The coordinator's suggestions for new agents. A person confirms in the channel before one is created.
let emitProposals: (all: AgentProposal[]) => void = () => {};
const agentProposals = await openAgentProposals(project.root, (all) => emitProposals(all));

// These do not depend on each other, so they open together and the core listens after the slowest.
const [research, literature, repo, agentTree, openedChannel, { sandbox, unsandboxed }] = await Promise.all([
  // The forest file is tracked by git and rewritten by the core, so question branch switches must leave it be,
  // and no save may land in the middle of one.
  timed("openResearch", () =>
    openResearch(project.root, { carried: [TASKS_FILE], exclusive: (work) => tasks.exclusive(work) }),
  ),
  timed("openLiterature", () => openLiterature(project.root, http)),
  timed("openRepo", () => openRepo(project.root)),
  timed("AgentTree.open", () => AgentTree.open(project.root, trace, (nodes) => publishActivity(nodes))),
  timed("loadChannel", () => loadChannel(project.root)),
  policy.mode === "off"
    ? ({} as Awaited<ReturnType<typeof openSandboxOrSkip>>)
    : timed("openSandbox", () =>
        openSandboxOrSkip(
          () =>
            openSandbox({
              root: project.root,
              policy,
              coreUrl: CORE_URL,
              // A host outside the allowlist asks in the same pane as any other permission.
              ask: (host, port) => orchestrator.permissions.askNetwork(host, port),
            }),
          process.env.LILAC_REQUIRE_SANDBOX === "1",
        ),
      ).catch((error: unknown) => {
        logError(error);
        process.exit(1);
      }),
]);
if (unsandboxed) console.error(`lilac core: not sandboxed. ${unsandboxed}`);
// The file list now comes from git, which skips ignored trees instead of reading them.
project.useFileSource(
  () => visibleFiles(repo),
  () => ignoredPaths(repo),
);
const map = openMap(project, research);
const review = openReview(project);
const changes = openChanges(repo, project.root);
const artefacts = openArtefacts(project);
const widgets = openWidgets(project, (widget) => server.notify("widgets/changed", widget));
// Project PDFs converted to artefacts by the platform.
const pdfConversions = openPdfConversions(project, account);
// Graph clones. A signed-in account keeps the synced ones in step with the database.
const graphs = openGraphs(project, {
  personalDir: path.join(appConfigDir(), "graphs"),
  account,
  keyed: graphKey,
  onError: logError,
  http,
});
// Same trace the tree reads. This one is only who is working right now, for the live line.
let publishNow: (activities: AgentActivity[]) => void = () => {};
const activity = watchActivity(trace, (activities) => publishNow(activities));
// Keys come from the environment, then the app config dir. A Keychain store would be one more entry here.
// Provider keys use the table. An MCP token's name is the env var itself.
const keys = new Keys([
  envKeys((provider) => PROVIDER_KEY_ENV[provider] ?? (isStoredSecretName(provider) ? provider : undefined)),
  fileKeys(),
]);
const mcp = openMcp({ project, keys });
const spend = new Spend(project.root, keys, project.config.budget?.max_usd);
// The server is created just below. A question write tells the question view to reload.
let publishQuestion: (id: string) => void = () => {};
const budget = Number(process.env.LILAC_MAX_BUDGET_USD);
// Same lab cap the chat sessions get. Plan login has no provider, so the spend guard does not apply.
const channelBudget = budget > 0 ? { claudeCode: { options: { maxBudgetUsd: budget } } } : undefined;
// Linked sources (`[context] links`) are fetched by the core, so they meet the sandbox's network rules too.
const pageGate = networkGate(policy, (host, port) => orchestrator.permissions.askNetwork(host, port));
const links = openLinks({
  project,
  literature,
  http,
  gate: pageGate,
  onChange: () => void announceLinks(),
});

// Housekeeping that no first paint needs. Each logs its own failure; none stops the core.
// Drop agent checkouts already on HEAD. Dirty files, ignored files, and unmerged commits stay.
const pruned = timed("pruneAgentWorktrees", () => pruneAgentWorktrees(repo)).catch(logError);
// Shared rules and first-party skills are seeded on open, before any agent starts.
const seeded = timed("ensureRules + syncSkills", async () => {
  await ensureRules(project.root);
  await syncSkills(project.root);
});
seeded.catch(logError);
// Agents get the Python env on top of the sandbox's shell. Filled in place once the env is ready.
const agentEnv: Record<string, string> = { ...sandbox?.shellEnv };
// Everything that starts an agent or a run waits here, so each still gets its worktree, rules, and Python.
const ready = Promise.all([pruned, seeded, python?.ready]).then(() => {
  Object.assign(agentEnv, sessionEnv);
});
python?.ready.catch(logError);
// The user's shell wants the project Python too, but a failed install must not lock them out of it.
const terminalReady = python?.ready.catch(() => {});
// One probe result is shared by every agent launch for a short while.
const logins = cachePlanLogins();
// Agent-started sign-in (`request_login`). The CLI keeps the credential. This only runs it.
const loginSessions = openLoginSessions();
const orchestrator = new Orchestrator(
  project,
  trace,
  async (turn) => {
    const id = await research.commitTurn(turn);
    if (id) publishQuestion(id);
    // A turn can add a commit the file watcher does not see.
    await map.sync();
  },
  {
    // What an agent can be shown. `lilac.toml [context]` picks, orders, and budgets them.
    providers: builtinProviders({
      readRules: () => readRules(project.root),
      guidance: `${RESEARCH_GUIDANCE} ${LITERATURE_GUIDANCE}`,
      readMap: () => map.sync(),
      loadSkills: () => syncSkills(project.root),
      mapFile: path.join(project.root, MAP_FILE),
      readSummary: () => readSummary(project.root),
      readLinks: () => links.cached(),
    }),
    keys,
    spend,
    planLogins: logins.read,
    // User and project MCP servers, with secrets filled in. The research tools follow.
    configuredMcp: (agent) => mcp.acpServers(agent),
    // Tools go through the core, so git stays single-writer.
    mcpServers: () => [researchMcpServer(CORE_URL)],
    sessionMeta: channelBudget,
  },
  // Agents run their commands through the sandboxed shell.
  agentEnv,
);

// Background runs share the agents' Python, and the same sandbox. They are detached, so they survive this process.
const runs = openRuns(project.root, sessionEnv, (list) => server.notify("runs/updated", list), sandbox);

// The Terminal tab's shells: the user's own, so unsandboxed, but in the same Python env.
const terminals = openTerminals(
  project.root,
  sessionEnv,
  (id, data) => server.notify("terminal/output", { id, data }),
  (id, code) => server.notify("terminal/exit", { id, code }),
);
// Take the shells and any login CLI down with the core. Signals must exit for this hook to run.
process.once("exit", () => {
  terminals.closeAll();
  loginSessions.closeAll();
});
for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => process.exit());

// One saved transcript per channel turn, scrubbed like the trace. The demo writes nothing to disk.
const transcripts = isDemo
  ? undefined
  : openTranscripts(project.root, { redact: (value) => trace.redact(value) });
// The core's own stderr, and every harness's, in a rotated log. Same scrub as the trace.
if (!isDemo)
  captureStderr(path.join(project.root, ".lilac", "traces", "core.stderr.log"), (text) => trace.redact(text));
// A turn still open when the core exits is closed as stopped (or timeout, when a caller asked for that).
if (transcripts) process.once("exit", transcripts.closeAll);

// The channel is the mention path. `command/send` stays the single-agent chat.
let emitChannel: (event: ChannelEvent) => void = () => {};
const channelSessions = openChannelSessions({
  demo: isDemo,
  trace,
  env: agentEnv,
  keys,
  spend,
  planLogins: logins.read,
  agents: project.config.agents,
  readRules: () => readRules(project.root),
  sessionMeta: channelBudget,
  projectRoot: project.root,
  // Naming the member adds `ask_agent`, so channel agents can call each other as tools.
  mcpServers: async (agent) => [...(await mcp.acpServers(agent)), researchMcpServer(CORE_URL, agent)],
  // Same policy as the single-agent chat. The card is only what the policy still asks.
  onPermission: (agent, request) => orchestrator.permissions.decide(agent, request),
  modeFor: (agent) => orchestrator.permissions.modeFor(agent),
  levelFor: () => orchestrator.permissions.level,
  accessFor: () => grantOf(readAccess(project.config.access, project.root)),
  transcripts,
});

function harnessOf(agent: string): AgentHarness | undefined {
  return (
    rosterFromConfig(project.config).find((member) => member.name === agent)?.harness ??
    orchestrator.agents[agent]?.harness
  );
}

/** Drop live sessions so the next turn launches with the current extra folders. */
async function restartAgents() {
  const names = [
    ...new Set([
      ...rosterFromConfig(project.config).map((member) => member.name),
      ...Object.keys(orchestrator.agents),
    ]),
  ];
  await Promise.all(
    names.map(async (name) => {
      await orchestrator.restartSession(name);
      await channelSessions.drop(name);
    }),
  );
}

/**
 * Tell a live session about the mode and the access level.
 * Claude and Codex take it as `session/set_mode`. OpenCode has no mode, so a level
 * change restarts that process and the next turn launches with `permission` set.
 */
async function applyLiveAccess(agent: string | undefined, restartOpencode: boolean) {
  const names = agent
    ? [agent]
    : [
        ...new Set([
          ...rosterFromConfig(project.config).map((member) => member.name),
          ...Object.keys(orchestrator.agents),
        ]),
      ];
  await Promise.all(
    names.map(async (name) => {
      const harness = harnessOf(name);
      const modeId = acpModeId(
        harness,
        orchestrator.permissions.modeFor(name),
        orchestrator.permissions.level,
      );
      try {
        // A harness that does not offer the bypass still has its prompts auto-approved.
        if (modeId) {
          await Promise.all([
            orchestrator.setSessionMode(name, modeId),
            channelSessions.setMode(name, modeId),
          ]);
        }
        if (restartOpencode && harness === "opencode") {
          await Promise.all([orchestrator.restartSession(name), channelSessions.drop(name)]);
        }
      } catch {
        // The level is already saved. The next prompt is judged with it even if this process rejected the mode.
      }
    }),
  );
}

/** After a mode or level change: live sessions take it, and the composer shows it. */
async function publishAccess(agent: string | undefined, restartOpencode: boolean) {
  await applyLiveAccess(agent, restartOpencode);
  const access = {
    mode: orchestrator.permissions.modeFor(agent),
    level: orchestrator.permissions.level,
    ...(agent ? { agent } : {}),
  };
  server.notify("permissions/updated", access);
  return access;
}
// Research questions that predate the forest become question tasks, once each. A failure must not block opening.
await research
  .listQuestions()
  .then((questions) => tasks.importQuestions(questions))
  .catch(logError);
// Tasks count as active while an agent on them is running a turn.
const working = () => activity.list().map((entry) => entry.agent);
// What each Task and the project have used. Money is the OpenRouter key's spend, so a plan login adds none.
const cost = await Cost.open(project.root, {
  limitOf: (code) => tasks.get(code)?.limit,
  measure: async () => (await spend.read().catch(() => undefined))?.spentUsd,
});
const channel = new Channel({
  cost,
  taskContext: (codes) =>
    renderTaskContext(
      codes.flatMap((code) => tasks.get(code) ?? []),
      working(),
    ),
  ownTasks: async (member) => {
    const handed = graphsOnTasks(tasks.state().tasks, member);
    return renderOwnTasks(tasks.state().tasks, member, handed.length > 0 ? await graphs.list() : []);
  },
  beginTask: (code, participants) => {
    const task = tasks.get(code);
    if (!task || task.completedAt) throw new Error(`No open Task ${codeword(code)}`);
    if (!task.brief)
      throw new Error(
        `${codeword(task.code)} has no accepted brief. Write one and have a person accept it first.`,
      );
    const members = channel.roster().map((member) => member.name);
    for (const agent of participants) tasks.assign({ code: task.code, agent }, members).catch(logError);
    return task.code;
  },
  saveReview: (review) => tasks.writeReview(review),
  // The checker may not approve a report with a hard failure: a source or a quote that does not hold.
  blockApproval: async (code, checker) => {
    const failed = (await checkTaskReport(code, checker)).filter((line) => line.state === "fail");
    return failed.length > 0 ? formatEvidence(failed) : undefined;
  },
  roster: rosterFromConfig(project.config),
  trace,
  readSummary: () => readSummary(project.root),
  // The coordinator stays in the project checkout and merges worker branches from there.
  // A worker's checkout is made on its first turn, not when the project opens.
  cwd: async (member) => {
    await ready;
    return member.coordinator ? project.root : ensureAgentWorktree(repo, member.name);
  },
  run: (turn) => channelSessions.run(turn),
  emit: (event) => emitChannel(event),
  // A finished thread's agent processes are not kept.
  onThreadClosed: (thread) => void channelSessions.closeThread(thread),
  readRules: () => readRules(project.root),
  // The switch lives in the profile file but not in the composed text, so it does not restart the process.
  steRules: (member) => steRulesFor(project.root, member),
  readMemory: (agent) => loadMemory(project.root, agent),
  readThreadNotes: (agent, thread) => readMemory(project.root, agent, "thread", thread),
  // A bad file is an empty profile. The session logs the parse error when it relaunches.
  profileText: async (agent) => {
    try {
      return await composedProfile(project.root, agent);
    } catch {
      return "";
    }
  },
  files: {
    rules: path.join(project.root, RULES_FILE),
    profileDir: profileDir(project.root),
  },
  persist: (message) => appendChannel(project.root, message),
  // An agent placed on another machine is run there; this core only records its line.
  runsHere: (agent) => chatSync.runsHere(agent),
  // Branch travel: a placed agent pushes its branch after a turn; home fetches them before the lead's turn.
  turnHooks: {
    before: async (member) => {
      const placed = chatSync.placement();
      if (!member.coordinator || !placed || !chatSync.atHome()) return;
      await ready;
      const elsewhere = Object.entries(placed.placements).filter(([, machine]) => machine !== placed.machine);
      await fetchAgentBranches(
        repo,
        elsewhere.map(([agent]) => agent),
      );
    },
    after: async (member) => {
      if (member.coordinator || chatSync.atHome()) return;
      await pushAgentBranch(repo, member.name);
    },
  },
  opened: openedChannel,
  topology: topologyFromConfig(project.config),
});
// Chat sync: a folder that follows a platform project shares its lines with the project's other machines.
let publishSync: (status: SyncStatus) => void = () => {};
let publishPlacement: (placement: SyncPlacement | null) => void = () => {};
const chatSync = await openChannelSync({
  root: project.root,
  channel,
  account,
  onError: logError,
  onStatus: (status) => publishSync(status),
  onPlacement: (placement) => publishPlacement(placement),
});
// The file is the switch, so `lilac sync on` from a terminal reaches this core too.
project.onPathChange((relative) => relative === SYNC_FILE && void chatSync.reload().catch(logError));
const signedInOrThrow = async () => {
  const signedIn = await account();
  if (!signedIn) throw new Error("Sign in to sync this chat. Run `lilac login`, or use Settings.");
  return signedIn;
};

// Every team change is one line of history, whoever made it. The first read also catches hand edits made while closed.
let emitRoster: (state: RosterState) => void = () => {};
const rosterHistory = openRosterHistory(project, {
  onChange: (state) => emitRoster(state),
  graphs: cloneTeamGraphs,
});
void rosterHistory.sync().catch(logError);
// The team and the account's rosters. The channel swap happens only on an apply, so it is built per call.
const rosterRemote = openRosterRemote({
  history: rosterHistory,
  account,
  live: () => liveRoster({ project, channel, sessions: channelSessions }),
});

/** The roster member a name means, in its canonical spelling. */
function memberNamed(name: string) {
  const member = channel.roster().find((item) => item.name.toLowerCase() === name.toLowerCase());
  if (!member) throw new Error(`No agent ${name}`);
  return member;
}

/** Dream one agent: its own session writes the memory, then the session restarts without the old conversation. */
async function dreamAgent(name: string, reason: DreamReason = "manual") {
  const member = memberNamed(name);
  return runDream(
    member.name,
    {
      root: project.root,
      channel,
      drop: channelSessions.drop,
      ask: async (agent, prompt) => {
        await ready;
        const cwd = member.coordinator ? project.root : await ensureAgentWorktree(repo, agent);
        // The trace makes the sidebar show the agent as working while it dreams.
        trace.record({ agent, kind: "prompt", text: "Dream: pruning context" });
        try {
          return await channelSessions.run({ member, prompt, cwd });
        } finally {
          trace.record({ agent, kind: "stop", stopReason: "end_turn" });
        }
      },
    },
    reason,
  );
}

// Task writes stay at the project's home machine; the rest of the table serves as is.
const handlers: Handlers = {
  health: () => ({
    pid: process.pid,
    project: project.root,
    demo: isDemo || undefined,
    protocol: PROTOCOL_VERSION,
    unsandboxed,
  }),
  "notes/list": () => project.listNotes(),
  "files/list": () => project.listFileTree(),
  "files/ignored": (params) => project.listIgnored(params?.dir),
  "notes/read": ({ path }) => project.readNote(path),
  "summary/read": async () => ({ text: await readSummary(project.root) }),
  "summary/write": async ({ text }) => {
    const saved = await writeSummary(project.root, text);
    server.notify("summary/changed", { text: saved });
    return { text: saved };
  },
  "files/read": async ({ path, maxBytes = MAX_FILE_BYTES }) => {
    const { size, bytes } = await project.readFileBytes(path, Math.min(maxBytes, MAX_FILE_BYTES));
    return { size, base64: bytes?.toString("base64") };
  },
  "changes/log": () => changes.log(),
  "changes/read": async ({ commit, path }) => ({ diff: await changes.diff(commit, path) }),
  "notes/write": async ({ path, markdown, base }) => {
    // A citation to a paper that is not cached is refused, so a note cannot hold an invented reference.
    await literature.sources.assertCitable(markdown);
    return { markdown: await project.writeNote(path, markdown, base) };
  },
  "artefacts/list": () => artefacts.list(),
  "artefacts/read": ({ path }) => artefacts.read(path),
  ...widgetHandlers(widgets, (agent, text, id) =>
    channel.announceWidget(agent, text, id, channel.turnThread(agent)),
  ),
  "artefacts/write": async ({ path, html, base }) => ({ html: await artefacts.write(path, html, base) }),
  "pdfs/convert": ({ path }) => pdfConversions.convert(path),
  "pdfs/conversion": ({ path }) => pdfConversions.conversion(path),
  "graphs/site": async ({ name }) => ({ url: await graphSite(name) }),
  "graphs/handoff": async ({ name }) => {
    const { server } = await remoteContext([]);
    return { text: agentBlock(graphLabel(name), server), site: await graphSite(name) };
  },
  "graphs/makeToken": async ({ name }) => {
    const { server, api } = await signedIn([]);
    return { text: await giveToAgent(api, graphLabel(name), server) };
  },
  "graphs/list": () => graphs.list(),
  ...agentGraphHandlers(
    project.root,
    graphs,
    graphsAssignedTo,
    {
      http,
      gate: pageGate,
      project: project.root,
    },
    (agent, text, graph) => channel.announceGraph(agent, text, graph, channel.turnThread(agent)),
  ),
  "graphs/read": ({ name }) => graphs.read(name),
  "graphs/about": ({ name, about }) => graphs.about(name, about),
  "graphs/create": ({ name, personal }) => graphs.create(name, personal),
  "graphs/update": ({ name, id, patch }) => graphs.update(name, id, patch),
  "graphs/move": ({ name, id, to }) => graphs.move(name, id, to),
  "graphs/detach": ({ name, id }) => graphs.detach(name, id),
  "graphs/pdf": async ({ name, id }) => ({ path: await graphs.pdf(name, id) }),
  "graphs/sync": async ({ name }) => ({ output: await graphs.sync(name) }),
  "graphs/addPdf": ({ path, graph }) => graphs.addPdf(path, graph),
  "graphs/addFiles": ({ name, files }) =>
    graphs.addFiles(
      name,
      files.map((file) => ({ name: file.name, bytes: new Uint8Array(Buffer.from(file.base64, "base64")) })),
    ),
  "graphs/original": async ({ name, id }) => ({ path: await graphs.original(name, id) }),
  "agents/list": () => Object.keys(orchestrator.agents),
  "agents/roster": () => channel.roster(),
  "agents/catalog": async () => {
    const probe = (harness: "claude-code" | "codex") =>
      commandPresent(commandForHarness(harness).command)
        ? probeHarnessModels(harness, { cwd: project.root, logins: () => logins.read(), keys })
        : Promise.resolve([]);
    const [planLogins, keysStatus, openRouter, claudeModels, codexModels] = await Promise.all([
      logins.read().catch(() => []),
      Promise.all(
        Object.keys(PROVIDER_KEY_ENV).map(async (provider) => ({
          provider,
          source: (await keys.find(provider).catch(() => undefined))?.source ?? null,
        })),
      ),
      fetchCatalog().catch(() => []),
      probe("claude-code"),
      probe("codex"),
    ]);
    return buildHarnessCatalog({
      live: { "claude-code": claudeModels, codex: codexModels },
      present: commandPresent,
      logins: planLogins,
      keys: keysStatus,
      openRouter,
      opencodeGroups: readOpencodeGroups(),
    });
  },
  "agents/edit": ({ name, next }) =>
    saveAgentEdit({
      project,
      repo,
      channel,
      sessions: channelSessions,
      permissions: orchestrator.permissions,
      trace,
      synced: chatSync.active,
      name,
      draft: next,
    }),
  "agents/create": ({ next }) => saveAgentCreate({ project, channel, draft: next }),
  "roster/state": () => rosterRemote.state(),
  "roster/list": () => rosterRemote.list(),
  "roster/save": (params) => rosterRemote.save(params),
  "roster/pull": (params) => rosterRemote.pull(params),
  "roster/restore": ({ at }) =>
    rosterHistory.restore(at, liveRoster({ project, channel, sessions: channelSessions })),
  "agents/remove": ({ name }) => saveAgentRemove({ project, channel, sessions: channelSessions, name }),
  "agents/propose": async ({ by, draft, skills: wantedSkills, graphs: wantedGraphs, reason }) => {
    const thread = channel.turnThread(by);
    const available = await listSkills(project.root);
    const proposed = await agentProposals.propose(
      { by, draft, skills: wantedSkills, graphs: wantedGraphs, reason, thread },
      {
        members: channel.roster(),
        skills: available.filter((skill) => !skill.error).map((skill) => skillRef(skill.scope, skill.name)),
        graphs: (await graphs.list()).map((graph) => graph.name),
      },
    );
    channel.announceProposal(by, reason, proposed.id, thread);
    return proposed;
  },
  "agents/proposals": () => agentProposals.list(),
  "agents/proposals/accept": async ({ id, draft }) => {
    const proposal = agentProposals.get(id);
    if (proposal.status !== "pending") throw new Error(`Already ${proposal.status}`);
    const final = draft ?? proposal.draft;
    const roster = await saveAgentCreate({ project, channel, draft: final });
    if (proposal.skills.length > 0 || proposal.graphs.length > 0) {
      const profile = await readProfile(project.root, final.name.trim());
      await writeProfile(project.root, final.name.trim(), {
        ...profile,
        skills: normalizeSkills([...profile.skills, ...proposal.skills]),
        graphs: normalizeGraphs([...(profile.graphs ?? []), ...proposal.graphs]),
      });
      server.notify("profiles/changed", { agent: final.name.trim() });
    }
    await agentProposals.resolve(id, "created", final);
    return roster;
  },
  "agents/proposals/dismiss": async ({ id }) => {
    await agentProposals.resolve(id, "dismissed");
    return null;
  },
  "channel/history": () => channel.history(),
  "channel/send": async ({ text, attachments, thread }) => {
    const files = await stageAttachments(project.root, attachments ?? []);
    return { ...channel.send(text, files, thread), files };
  },
  "sync/status": async () => ({ ...chatSync.status(), signedIn: (await account()) !== undefined }),
  "sync/on": async () => {
    await turnSyncOn(project.root, await signedInOrThrow());
    await chatSync.reload();
    return chatSync.status();
  },
  "sync/off": async () => {
    await turnSyncOff(project.root);
    await chatSync.reload();
    return chatSync.status();
  },
  "sync/placement": () => chatSync.placement(),
  "sync/join": async ({ environment }) => {
    const signedIn = await signedInOrThrow();
    const target = chatSync.placement()?.machines.find((item) => item.id === environment && item.environment);
    if (!target) throw new Error("No such environment on this account");
    // Read the URL as written: `remote get-url` applies insteadOf rewrites, which can add credentials.
    const gitUrl = await runGit(repo, ["config", "--get", "remote.origin.url"])
      .then((url) => url.trim())
      .catch(() => undefined);
    await joinEnvironment(project.root, signedIn, target, gitUrl);
    return { name: target.name };
  },
  "sync/place": ({ agent, machine }) => {
    if (!channel.roster().some((member) => member.name === agent)) throw new Error(`No agent ${agent}`);
    return chatSync.place(agent, machine);
  },
  "sync/delete": async () => {
    await deleteSyncedCopy(project.root, await signedInOrThrow());
    await chatSync.reload();
    return chatSync.status();
  },
  "channel/settled": async () => {
    await channel.settled();
    return null;
  },
  "channel/ask": async ({ from, to, text, doneWhen, wait }) => ({
    answer: await channel.ask(from, to, text, { doneWhen, wait }),
  }),
  "channel/thread/open": ({ from, topic, participants, text, doneWhen, id, workflow, task }) => ({
    id: channel.startThread(from, topic, participants, text, { doneWhen, id, workflow, task }),
  }),
  "channel/thread/verdict": async ({ from, decision, feedback }) => ({
    note: await channel.giveVerdict(from, decision, feedback),
  }),
  "channel/thread/continue": ({ id }) => channel.continueThread(id),
  "cost/read": () => cost.state(tasks.state().tasks),
  // Stop closes the thread first, then cancels what was running in it.
  "channel/thread/stop": async ({ id }) => {
    const thread = id.replace(/^#/, "");
    for (const agent of channel.stopThread(thread)) {
      orchestrator.permissions.cancelAgent(agent);
      await channelSessions.interrupt(agent, thread);
    }
    return { id: thread };
  },
  "channel/thread/invite": ({ from, id, names, text }) => ({
    added: channel.inviteToThread(from, id, names, text),
  }),
  "channel/thread/edit": ({ from, id, topic, remove }) => ({
    id: channel.editThread(from, id, { topic, remove }),
  }),
  "channel/thread/close": ({ from, summary, id }) => ({ id: channel.endThread(from, summary, id) }),
  "channel/thread/read": ({ id, tail }) => ({ text: channel.readThread(id, tail) }),
  "channel/thread/list": ({ status }) => ({ text: channel.listThreads(status) }),
  // The graph reads this. Absent in lilac.toml is the star.
  "tasks/list": () => tasks.state(),
  "tasks/create": async (params) => {
    await requireGraphs(params.graphs);
    return tasks.create(params);
  },
  "tasks/update": async (params) => {
    await requireGraphs(params.graphs);
    const task = await tasks.update(params);
    if (task.code !== params.code) await cost.rename(params.code, task.code);
    return task;
  },
  "tasks/complete": (params) => tasks.complete(params),
  "tasks/reopen": ({ code }) => tasks.reopen(code),
  "tasks/remove": ({ code }) => tasks.remove(code),
  "tasks/report": (params) => tasks.report(params),
  "tasks/writeReport": (params) => tasks.writeReport(params),
  "tasks/writeBrief": (params) => tasks.writeBrief(params),
  "tasks/acceptBrief": (params) => tasks.acceptBrief(params),
  "tasks/dismissBrief": ({ code }) => tasks.dismissBrief(code),
  "tasks/checkReport": ({ code, agent }) => checkTaskReport(code, agent),
  "tasks/writeReview": (params) => tasks.writeReview(params),
  "tasks/propose": async (params) => {
    if (params.type === "new") await requireGraphs(params.graphs);
    return tasks.propose(params);
  },
  "tasks/accept": (params) => tasks.accept(params),
  "tasks/dismiss": ({ id }) => tasks.dismiss(id),
  "tasks/assign": (params) =>
    tasks.assign(
      params,
      channel.roster().map((member) => member.name),
    ),
  "tasks/unassign": (params) => tasks.unassign(params),
  "tasks/read": ({ code, archive, agent }) => {
    const all = tasks.state().tasks;
    if (code) return { text: renderTask(all, working(), code) };
    return { text: archive ? renderArchive(all) : renderTree(all, working(), agent) };
  },
  "channel/topology": () => channel.layout(),
  "channel/topology/set": async (next) => {
    const saved = await saveChannelTopology(project, next);
    channel.setTopology(saved);
    return saved;
  },
  "agents/add": async ({ agent }) => {
    await addStarterAgent(project, agent);
    orchestrator.reloadAgents();
    return Object.keys(orchestrator.agents);
  },
  "agents/tree": () => agentTree.list(),
  "agents/now": () => activity.list(),
  "agents/interrupt": async ({ agent, reason }) => {
    orchestrator.permissions.cancelAgent(agent);
    await channelSessions.interrupt(agent, undefined, reason);
    await orchestrator.interrupt(agent);
    return null;
  },
  "agents/analysis": async ({ name }) => {
    await seeded;
    const member = memberNamed(name);
    const stored = await readProfile(project.root, member.name);
    const assigned = (
      await Promise.all(
        stored.skills.map(async (ref) => {
          const { scope, name: skill } = parseSkillRef(ref);
          const read = await readSkill(project.root, scope, skill).catch(() => undefined);
          return read?.text ? { name: skill, description: read.description, text: read.text } : [];
        }),
      )
    ).flat();
    const available = (await listSkills(project.root)).filter((skill) => !skill.error);
    return analyzeContext({
      agent: member.name,
      harness: member.harness,
      model: member.model,
      sent: channel.contextOf(member.name),
      assigned,
      available,
      busy: channel.busy(member.name),
      lastDream: (await readDreams(project.root))[member.name],
    });
  },
  "agents/dream": ({ name }) => dreamAgent(name),
  ...memoryHandlers(project.root, channel, (name) => memberNamed(name).name),
  ...skillProposalHandlers(
    project.root,
    (name) => memberNamed(name).name,
    (event, agent) => server.notify(event, { agent }),
  ),
  "profiles/read": async ({ agent }) => {
    const profile = await readProfile(project.root, agent);
    return { ...profile, composed: await composedProfile(project.root, agent) };
  },
  "profiles/write": async ({ agent, traits, skills, graphs, body, ste }) => {
    await writeProfile(project.root, agent, { traits, skills, graphs, body, ste });
    server.notify("profiles/changed", { agent });
    const profile = await readProfile(project.root, agent);
    return { ...profile, composed: await composedProfile(project.root, agent) };
  },
  "command/send": async ({ text }) => {
    // Agent edits apply at once; the notes it changed are marked for review when the turn ends.
    await ready;
    const start = await review.snapshot();
    await orchestrator.route(text);
    const changed = await review.finish(start);
    if (Object.keys(changed).length > 0) server.notify("review/updated", { changed });
    return null;
  },
  "review/list": () => review.list(),
  "review/set": ({ path, before }) => {
    review.set(path, before);
    return null;
  },
  "permission/respond": ({ id, allow, always }) => {
    orchestrator.respond(id, allow, always);
    return null;
  },
  "permissions/read": async (params) => {
    const agent = params?.agent;
    const mode = orchestrator.permissions.modeFor(agent);
    const level = orchestrator.permissions.level;
    // Full access in Agent is the only pairing with a harness bypass. Ask and Plan stay read-only.
    const desired =
      agent && level === "full" && modeAllowsEdits(mode)
        ? acpModeId(harnessOf(agent), mode, level)
        : undefined;
    const live = agent
      ? await Promise.all([orchestrator.liveMode(agent), channelSessions.liveMode(agent)])
      : [];
    const bypass = liveBypass(desired, live);
    return {
      mode,
      level,
      ...(agent ? { agent } : {}),
      // Only the addressed member can be out of bypass. A project-wide read has no session to check.
      ...(agent && bypass !== undefined ? { bypass } : {}),
    };
  },
  "permissions/set": async ({ mode, level, persist, agent }) => {
    if (mode === undefined && level === undefined) throw new Error("mode or level is required");
    const keep = persist ?? true;
    if (mode !== undefined) {
      const parsed = parsePermissionMode(mode);
      if (!parsed) throw new Error("mode must be ask, plan, or agent");
      await orchestrator.permissions.setMode(parsed, keep, agent);
    }
    if (level !== undefined) {
      if (level !== "default" && level !== "full") throw new Error("level must be default or full");
      await orchestrator.permissions.setLevel(level, keep);
    }
    // OpenCode bakes permission into the process env, so a level change, or a mode change while full, restarts it.
    return publishAccess(agent, level !== undefined || orchestrator.permissions.level === "full");
  },
  "access/read": () => {
    const stored = readAccess(project.config.access, project.root);
    return { scope: stored.scope, dirs: stored.dirs, project: project.root };
  },
  "access/set": async (patch) => {
    const current = readAccess(project.config.access, project.root);
    const next = await nextAccess(project.root, current, patch);
    await saveAccess(project, next);
    // Claude, Codex, and OpenCode read the folder list when the process starts.
    await restartAgents();
    return { scope: next.scope, dirs: next.dirs, project: project.root };
  },
  "trace/list": () => trace.events,
  "questions/list": () => research.listQuestions(),
  // A question task is read by its codeword, and its work log may be named differently.
  "questions/get": ({ id }) => research.getQuestion(tasks.get(id)?.research ?? id),
  "questions/history": ({ id }) => research.history(id),
  "questions/addTask": async ({ questionId, summary }) => {
    // Only a question a person accepted gets work. Its branch is made on the first task.
    const question = await tasks.linkResearch(questionId);
    await research.ensureQuestion(question.research, question.text);
    const task = await research.addTask(question.research, summary);
    await map.sync();
    publishQuestion(question.research);
    return task;
  },
  "questions/addFinding": async ({ taskId, summary }) => {
    await literature.sources.assertCitable(summary);
    const finding = await research.addFinding(taskId, summary);
    await map.sync();
    publishQuestion(finding.question);
    return finding;
  },
  "graph/read": () => research.readGraph(),
  "map/read": async () => ({ markdown: await map.sync() }),
  "sources/list": async (params) => literature.sources.list(await graphsInReach(params?.agent)),
  "sources/cite": async ({ ids, agent }) => {
    const markdown = `{cite}\`${ids.join(",")}\``;
    await literature.sources.assertCitable(markdown, await graphsInReach(agent));
    return { markdown };
  },
  "literature/search": ({ query, backend }) => literature.search(query, backend),
  "literature/add": async ({ ref, graph, agent }) =>
    cached(await literature.add(ref, await checkReach(graph, agent))),
  "literature/importBibtex": async ({ path, text, graph, agent }) => {
    const bibtex = text ?? (path ? await project.readNote(path) : "");
    const added = await literature.importBibtex(bibtex, await checkReach(graph, agent));
    await announceSources();
    return added;
  },
  "context/links/list": () => links.list(),
  "context/links/add": async ({ url }) => {
    void links.fetch(await links.add(url));
    return links.list();
  },
  "context/links/remove": async ({ url }) => {
    await links.remove(url);
    return links.list();
  },
  "context/links/refresh": async ({ url }) => {
    for (const link of url ? [{ url }] : await links.list()) void links.fetch(link.url);
    return links.list();
  },
  "runs/list": () => runs.list(),
  "runs/start": async (params) => {
    await ready;
    return runs.start(params);
  },
  "runs/stop": ({ id }) => runs.stop(id),
  "runs/log": ({ id, full }) => runs.log(id, full),
  "skills/list": async () => {
    await seeded;
    return listLibrary(project.root);
  },
  "skills/read": ({ name, scope }) => readSkill(project.root, scope, name),
  "skills/create": async (draft) => {
    await seeded;
    return createSkill(project.root, draft);
  },
  "skills/import": async ({ path: from, scope }) => {
    await seeded;
    return importSkills(project.root, from, scope);
  },
  "skills/copy": ({ name, from, to }) => copySkill(project.root, name, from, to),
  "skills/remove": ({ name, scope }) => removeSkill(project.root, name, scope),
  "settings/read": () => ({
    // The resolved launch command, so an agent that names only a provider still shows what it runs.
    agents: Object.keys(project.config.agents ?? {}).map((name) => {
      const { command, args = [] } = orchestrator.agents[name];
      return { name, command: [command, ...args].join(" ") };
    }),
    network: policy,
  }),
  "transcripts/read": () => ({
    on: transcripts?.enabled() ?? false,
    folder: transcripts?.folder ?? "",
  }),
  "transcripts/set": ({ on }) => {
    if (!transcripts) throw new Error("The demo does not save transcripts");
    return { on: transcripts.setEnabled(on), folder: transcripts.folder };
  },
  "models/list": () => fetchCatalog(),
  // The UI asks on purpose (and again after a sign in), so this one always probes. Launches reuse the result.
  "logins/status": () => logins.refresh(),
  "logins/begin": ({ service }) => loginSessions.begin(service),
  "logins/wait": ({ id }) => loginSessions.wait(id),
  "logins/cancel": ({ id }) => {
    loginSessions.cancel(id);
    return null;
  },
  ...shellHandlers(terminals, (method, params) => server.notify(method, params), terminalReady),
  "keys/status": async () =>
    Promise.all(
      Object.entries(PROVIDER_KEY_ENV).map(async ([provider, envVar]) => ({
        provider,
        envVar,
        source: (await keys.find(provider).catch(() => undefined))?.source ?? null,
      })),
    ),
  "keys/set": async ({ provider, key }) => {
    if (!PROVIDER_KEY_ENV[provider] && !isStoredSecretName(provider))
      throw new Error(`Unknown key: ${provider}`);
    await keys.set(provider, key);
    return null;
  },
  "mcp/list": () => mcp.list(),
  "mcp/save": async (draft) => ({ servers: await mcp.save(draft) }),
  "mcp/remove": async ({ name, scope }) => ({ servers: await mcp.remove(name, scope) }),
  "mcp/test": ({ name, scope }) => mcp.test(name, scope),
  "mcp/signin": async ({ name, scope, harness }) => {
    await terminalReady;
    return mcp.signIn(name, scope, harness, terminals);
  },
  "budget/read": async () => (await spend.read().catch(() => undefined)) ?? null,
  "sandbox/wrap": ({ argv }) => {
    if (!sandbox) throw new Error("The sandbox is off");
    const refusal = shellWalkRefusal(argv);
    if (refusal) throw new Error(refusal);
    return sandbox.wrap(argv);
  },
};
const server = startServer(keepTasksAtHome(handlers, () => chatSync.atHome()));

emitChannel = (event) => {
  server.notify("channel/event", event);
  // A line written here goes out at once, not at the sync loop's next round.
  if (event.kind === "message") chatSync.nudge();
};
publishSync = (status) => server.notify("sync/updated", status);
publishPlacement = (placement) => server.notify("sync/placed", placement);
emitTasks = (state) => server.notify("tasks/updated", state);
emitProposals = (all) => server.notify("agents/proposals/updated", all);
emitRoster = (state) => server.notify("roster/changed", state);
// An older project's NOTES.md becomes the summary when that is clean. The file itself stays.
await adoptNotes(project.root);
await server.listening;
mark("listening");

// A cached paper appears in the sources list and in citation hovers without a reload.
async function announceSources() {
  server.notify("sources/updated", await literature.sources.list());
}
async function announceLinks() {
  server.notify("context/links/updated", await links.list());
  await announceSources();
}
// Every source, quote, link and number of a Task's report, checked against the graphs the caller may use.
async function checkTaskReport(code: string, agent?: string) {
  const report = tasks.get(code)?.researchReport;
  if (!report) throw new Error(`${codeword(code)} has no report to check`);
  const texts = await literature.sources.readTexts(await graphsInReach(agent));
  return checkEvidence(report.text, {
    sourceText: (id) => texts.get(id),
    // A link goes through the core's http and the sandbox's network rules, like a linked source.
    linkOpens: async (url) => !!(await http.get(url, pageGate)),
  });
}
// The graphs a channel member may use: its profile's and the library. A call that names no member is the
// person's, and reaches every graph (`undefined`).
// Besides its profile's, an agent reaches the graphs handed to the open tasks it is on.
async function graphsInReach(agent?: string) {
  return agent ? graphsFor(await graphsAssignedTo(agent)) : undefined;
}
// What an agent was given, without the library: its profile's graphs and its open tasks'.
async function graphsAssignedTo(agent: string) {
  const assigned = (await readProfile(project.root, agent)).graphs ?? [];
  return [...new Set([...assigned, ...graphsOnTasks(tasks.state().tasks, agent)])];
}
// A graph handed to a task, by a person or in a proposal, must exist.
async function requireGraphs(names: readonly string[] = []) {
  const known = (await graphs.list()).map((graph) => graph.name);
  const missing = names.find((name) => !known.includes(name));
  if (missing) throw new Error(`No graph ${missing}. Available: ${known.join(", ") || "none"}`);
}
// The graph a caller asked to add to, or `undefined` for the library. A member may not use a graph its profile lacks.
async function checkReach(graph?: string, agent?: string) {
  if (!graph) return undefined;
  const reach = await graphsInReach(agent);
  return reach ? checkGraphReach(graph, reach) : normalizeGraphs([graph])[0];
}
async function cached<T extends { added: boolean }>(result: T) {
  if (result.added) await announceSources();
  return result;
}

// Every agent dreams at least once a day, and early when it is idle and its context is mostly full.
// A busy agent, an empty one, or an open user request is skipped and tried again next tick.
const dreamTick = async () => {
  if (channel.userRequestOpen()) return;
  const members = channel.roster();
  const due = dueForDream(
    members.map((member) => member.name),
    await readDreams(project.root),
    Date.now(),
    (name) => {
      const member = members.find((item) => item.name === name);
      return member
        ? contextTokens(channel.contextOf(name)) / contextWindow(member.harness, member.model).tokens
        : 0;
    },
  );
  for (const { name, reason } of due) await dreamAgent(name, reason).catch(logError);
};
const dreamTimer = setInterval(() => void dreamTick(), Math.min(DREAM_INTERVAL_MS, 10 * 60 * 1000));
dreamTimer.unref();

publishQuestion = (id) => server.notify("questions/updated", { id });
publishActivity = (nodes) => server.notify("agents/activity", nodes);
publishNow = (activities) => server.notify("agents/now", activities);
map.onUpdate((markdown) => server.notify("map/updated", { markdown }));

if (isDemo) {
  seedDemoTrace(trace);
  if (!(await runs.list()).some((run) => run.name === DEMO_RUN.name)) await runs.start(DEMO_RUN);
}

// Stream every trace event to the UI as it happens.
trace.subscribe((event) => server.notify("trace/event", event));
// An approved plan switched that member to Agent: same push as picking Agent in the composer.
// No OpenCode restart: that would end the turn the user just approved.
orchestrator.permissions.onLeavePlan = (agent) => void publishAccess(agent, false).catch(logError);
// An edit made outside the editor (an agent writing the file) reloads the open note.
project.onNoteChange((path, markdown) => server.notify("notes/changed", { path, markdown }));
// Same for artefacts, which agents write as plain files. The UI re-reads the one that changed.
artefacts.onChange((path) => server.notify("artefacts/changed", { path }));
// Same for graph clones, which `lilac graph` and agents edit as plain files.
graphs.onChange((name) => server.notify("graphs/changed", { name }));
void graphs.syncAll();
