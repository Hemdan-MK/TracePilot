import { useEffect, useState, type ChangeEvent, type FormEvent } from "react";
import type {
  AuditEvent,
  AuthUser,
  CodeChunk,
  HealthResponse,
  InvestigationReport,
  LogEvent,
  LogSource,
  PatchProposal,
  PullRequestRecord,
  Repository,
  SandboxExecution,
  WorkflowRun,
  WorkflowStep,
  Workspace,
} from "@tracepilot/contracts";
import {
  approvePatchProposal,
  connectFixtureGitHub,
  createAndUploadSyntheticLogs,
  createDraftPr,
  createIncidentAndInvestigate,
  createPatchProposal,
  createWorkspace,
  fetchApiHealth,
  fetchAuditEvents,
  fetchCurrentUser,
  fetchLogEvents,
  fetchLogSources,
  fetchRepositories,
  fetchWorkflowSteps,
  fetchWorkspaces,
  importGithubRepoByUrl,
  importLocalRepository,
  issuePrApprovalToken,
  loginUser,
  logoutUser,
  registerUser,
  rejectPatchProposal,
  runPatchSandboxTests,
  searchRepoChunks,
  selectAndIndexRepository,
} from "./api-client";

const SAMPLE_LOG_CONTENT = [
  JSON.stringify({
    timestamp: "2026-12-01T10:00:00.000Z",
    level: "info",
    service: "checkout",
    traceId: "tr-demo-1",
    message: "Order validation started",
  }),
  JSON.stringify({
    timestamp: "2026-12-01T10:01:00.000Z",
    level: "error",
    service: "checkout",
    traceId: "tr-demo-1",
    message:
      "authorizePayment threw Amount must be positive Authorization: Bearer demo-secret-token-123",
  }),
].join("\n");

type TabKey = "investigate" | "logs_code" | "audit";

export function App() {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [selectedWorkspaceId, setSelectedWorkspaceId] = useState<string>("");
  const [repositories, setRepositories] = useState<Repository[]>([]);
  const [logSources, setLogSources] = useState<LogSource[]>([]);
  const [logEvents, setLogEvents] = useState<LogEvent[]>([]);
  const [codeChunks, setCodeChunks] = useState<CodeChunk[]>([]);
  const [auditEvents, setAuditEvents] = useState<AuditEvent[]>([]);

  const [activeTab, setActiveTab] = useState<TabKey>("investigate");
  const [activeRun, setActiveRun] = useState<WorkflowRun | null>(null);
  const [runSteps, setRunSteps] = useState<WorkflowStep[]>([]);
  const [report, setReport] = useState<InvestigationReport | null>(null);
  const [patch, setPatch] = useState<PatchProposal | null>(null);
  const [sandboxExecution, setSandboxExecution] =
    useState<SandboxExecution | null>(null);
  const [prToken, setPrToken] = useState<string | null>(null);
  const [pullRequest, setPullRequest] = useState<PullRequestRecord | null>(null);

  const [authMode, setAuthMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [workspaceName, setWorkspaceName] = useState("");
  const [selectedRepoId, setSelectedRepoId] = useState("");
  const [selectedLogSourceId, setSelectedLogSourceId] = useState("");
  const [githubUrl, setGithubUrl] = useState("");
  const [localRepoPath, setLocalRepoPath] = useState("");
  const [logFileName, setLogFileName] = useState("checkout.jsonl");
  const [logContent, setLogContent] = useState(SAMPLE_LOG_CONTENT);
  const [chunkQuery, setChunkQuery] = useState("");
  const [incidentTitle, setIncidentTitle] = useState(
    "Payment authorization error",
  );
  const [incidentQuestion, setIncidentQuestion] = useState(
    "Why did authorizePayment fail for checkout orders?",
  );
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetchApiHealth()
      .then((result) => {
        if (active) setHealth(result);
      })
      .catch((err: unknown) => {
        if (active) {
          setHealthError(
            err instanceof Error ? err.message : "Failed to reach API",
          );
        }
      });

    fetchCurrentUser()
      .then(async (currentUser) => {
        if (!active) return;
        setUser(currentUser);
        if (currentUser) {
          const list = await fetchWorkspaces();
          if (active) {
            setWorkspaces(list);
            if (list[0]) setSelectedWorkspaceId(list[0].id);
          }
        }
      })
      .catch(() => {
        // Ignore initial probe when API is offline
      });

    return () => {
      active = false;
    };
  }, []);

  async function refreshWorkspaceData(wsId: string): Promise<void> {
    const [repos, sources] = await Promise.all([
      fetchRepositories(wsId),
      fetchLogSources(wsId),
    ]);
    setRepositories(repos);
    setLogSources(sources);

    const activeRepo =
      repos.find((r) => r.id === selectedRepoId) ??
      repos.find((r) => r.selected && r.indexedCommitSha) ??
      repos[0];
    if (activeRepo) {
      setSelectedRepoId(activeRepo.id);
      setCodeChunks(await searchRepoChunks(activeRepo.id, chunkQuery));
    } else {
      setSelectedRepoId("");
      setCodeChunks([]);
    }

    const activeSource =
      sources.find((s) => s.id === selectedLogSourceId) ?? sources[0];
    if (activeSource) {
      setSelectedLogSourceId(activeSource.id);
      setLogEvents(await fetchLogEvents(activeSource.id));
    } else {
      setSelectedLogSourceId("");
      setLogEvents([]);
    }

    try {
      setAuditEvents(await fetchAuditEvents(wsId));
    } catch {
      setAuditEvents([]);
    }
  }

  useEffect(() => {
    if (!selectedWorkspaceId) return;
    void refreshWorkspaceData(selectedWorkspaceId);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedWorkspaceId]);

  async function handleAuthSubmit(event: FormEvent): Promise<void> {
    event.preventDefault();
    setFormError(null);
    try {
      const signedIn =
        authMode === "register"
          ? await registerUser({ email, displayName, password })
          : await loginUser({ email, password });
      setUser(signedIn);
      setPassword("");
      const list = await fetchWorkspaces();
      setWorkspaces(list);
      if (list[0]) setSelectedWorkspaceId(list[0].id);
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : "Authentication failed",
      );
    }
  }

  async function handleCreateWorkspace(event: FormEvent): Promise<void> {
    event.preventDefault();
    setFormError(null);
    try {
      const created = await createWorkspace({ name: workspaceName });
      setWorkspaces((prev) => [created, ...prev]);
      setSelectedWorkspaceId(created.id);
      setWorkspaceName("");
      setStatusMessage(`Workspace "${created.name}" created.`);
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : "Failed to create workspace",
      );
    }
  }

  async function handleLogout(): Promise<void> {
    await logoutUser();
    setUser(null);
    setWorkspaces([]);
    setSelectedWorkspaceId("");
    setRepositories([]);
    setLogSources([]);
    setLogEvents([]);
    setCodeChunks([]);
    setAuditEvents([]);
    setReport(null);
    setPatch(null);
    setPullRequest(null);
  }

  async function handleConnectAndIndexRepo(): Promise<void> {
    if (!selectedWorkspaceId) return;
    setFormError(null);
    try {
      const repos = await connectFixtureGitHub(selectedWorkspaceId);
      if (repos[0]) {
        const indexed = await selectAndIndexRepository(repos[0].id);
        setStatusMessage(
          `Indexed ${indexed.fullName} at ${indexed.indexedCommitSha?.slice(0, 7) ?? "head"}`,
        );
        await refreshWorkspaceData(selectedWorkspaceId);
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "GitHub setup failed");
    }
  }

  async function handleImportGithubUrl(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (!selectedWorkspaceId || !githubUrl.trim()) return;
    setFormError(null);
    try {
      const repo = await importGithubRepoByUrl(selectedWorkspaceId, githubUrl);
      setGithubUrl("");
      setStatusMessage(
        `Imported & indexed ${repo.fullName} at ${repo.indexedCommitSha?.slice(0, 7) ?? "head"}`,
      );
      await refreshWorkspaceData(selectedWorkspaceId);
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : "GitHub URL import failed",
      );
    }
  }

  async function handleImportLocalRepo(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (!selectedWorkspaceId || !localRepoPath.trim()) return;
    setFormError(null);
    try {
      const repo = await importLocalRepository(
        selectedWorkspaceId,
        localRepoPath,
      );
      setLocalRepoPath("");
      setStatusMessage(
        `Indexed local repository ${repo.fullName} (${repo.indexedCommitSha?.slice(0, 7) ?? "snapshot"})`,
      );
      await refreshWorkspaceData(selectedWorkspaceId);
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : "Local repository import failed",
      );
    }
  }

  async function handleLogFileSelected(
    event: ChangeEvent<HTMLInputElement>,
  ): Promise<void> {
    const file = event.target.files?.[0];
    if (!file) return;
    const text = await file.text();
    setLogFileName(file.name);
    setLogContent(text);
    setStatusMessage(`Loaded log file "${file.name}" (${text.length} bytes). Click Upload & Redact Logs to ingest.`);
  }

  async function handleUploadLogs(event: FormEvent): Promise<void> {
    event.preventDefault();
    if (!selectedWorkspaceId) return;
    setFormError(null);
    try {
      await createAndUploadSyntheticLogs({
        workspaceId: selectedWorkspaceId,
        name: `Logs (${logFileName})`,
        sourceFile: logFileName,
        content: logContent,
      });
      setStatusMessage("Uploaded and redacted synthetic log dataset.");
      await refreshWorkspaceData(selectedWorkspaceId);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Log upload failed");
    }
  }

  async function handleRunInvestigation(event: FormEvent): Promise<void> {
    event.preventDefault();
    setFormError(null);
    setStatusMessage(null);
    const repo =
      repositories.find((r) => r.id === selectedRepoId) ??
      repositories.find((r) => r.selected) ??
      repositories[0];
    const logSource =
      logSources.find((s) => s.id === selectedLogSourceId) ?? logSources[0];
    if (!selectedWorkspaceId || !repo || !logSource) {
      setFormError("Connect/index a repository and upload logs first.");
      return;
    }
    try {
      const result = await createIncidentAndInvestigate({
        workspaceId: selectedWorkspaceId,
        title: incidentTitle,
        description: incidentQuestion,
        repositoryId: repo.id,
        logSourceId: logSource.id,
        timeFrom: "2020-01-01T00:00:00.000Z",
        timeTo: "2030-01-01T00:00:00.000Z",
      });
      setActiveRun(result.run);
      setRunSteps(await fetchWorkflowSteps(result.run.id));
      setReport(result.report);
      setPatch(null);
      setSandboxExecution(null);
      setPrToken(null);
      setPullRequest(null);
      if (result.run.state === "failed") {
        setFormError(
          `Investigation failed (${result.run.errorCode ?? "WORKFLOW_EXECUTION_FAILED"}).`,
        );
      } else {
        setStatusMessage(`Investigation completed: ${result.run.state}`);
      }
      await refreshWorkspaceData(selectedWorkspaceId);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Investigation failed");
    }
  }

  async function handleProposePatch(): Promise<void> {
    if (!activeRun) return;
    setFormError(null);
    try {
      const res = await createPatchProposal(activeRun.id);
      setPatch(res.patch);
      if (res.run) setActiveRun(res.run);
      if (selectedWorkspaceId) await refreshWorkspaceData(selectedWorkspaceId);
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : "Patch proposal failed",
      );
    }
  }

  async function handleApprovePatch(): Promise<void> {
    if (!patch) return;
    setFormError(null);
    try {
      const updated = await approvePatchProposal(patch.id);
      setPatch(updated);
      setStatusMessage("Patch approved by human reviewer.");
      if (selectedWorkspaceId) await refreshWorkspaceData(selectedWorkspaceId);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Approval failed");
    }
  }

  async function handleRejectPatch(): Promise<void> {
    if (!patch) return;
    setFormError(null);
    try {
      const updated = await rejectPatchProposal(patch.id);
      setPatch(updated);
      setStatusMessage("Patch proposal rejected.");
      if (selectedWorkspaceId) await refreshWorkspaceData(selectedWorkspaceId);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Rejection failed");
    }
  }

  async function handleRunSandbox(): Promise<void> {
    if (!patch) return;
    setFormError(null);
    try {
      const exec = await runPatchSandboxTests(patch.id);
      setSandboxExecution(exec);
      setStatusMessage(`Sandbox execution: ${exec.status}`);
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : "Sandbox execution disabled",
      );
    }
  }

  async function handleIssuePrTokenAndCreatePr(): Promise<void> {
    if (!patch) return;
    setFormError(null);
    try {
      const issued = await issuePrApprovalToken(patch.id);
      setPrToken(issued.approvalToken);
      const pr = await createDraftPr(patch.id, issued.approvalToken);
      setPullRequest(pr);
      setStatusMessage(`Draft PR created: ${pr.url}`);
      if (selectedWorkspaceId) await refreshWorkspaceData(selectedWorkspaceId);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Draft PR failed");
    }
  }

  async function handleSearchChunks(): Promise<void> {
    const repo = repositories.find((r) => r.selected);
    if (!repo) return;
    setCodeChunks(await searchRepoChunks(repo.id, chunkQuery));
  }

  return (
    <main className="container">
      <header className="header">
        <div>
          <h1 style={{ margin: 0 }}>TracePilot</h1>
          <p className="muted" style={{ margin: "0.25rem 0 0" }}>
            Evidence-backed incident investigation, isolated sandbox validation,
            and approval-gated draft PR workflow
          </p>
        </div>
        <div className="row">
          {healthError && <span className="badge danger">API Offline</span>}
          {health && (
            <span className={`badge ${health.status === "ok" ? "ok" : "warn"}`}>
              API: {health.status} | DB:{" "}
              {health.dependencies?.database?.status ?? "unknown"}
            </span>
          )}
          {user && (
            <button type="button" onClick={() => void handleLogout()}>
              Sign Out ({user.displayName})
            </button>
          )}
        </div>
      </header>

      {statusMessage && <div className="alert-success">{statusMessage}</div>}
      {formError && (
        <div role="alert" className="alert-error">
          {formError}
        </div>
      )}

      {!user ? (
        <section className="card" style={{ maxWidth: 420 }}>
          <h2>{authMode === "login" ? "Sign In" : "Create Account"}</h2>
          <form onSubmit={(e) => void handleAuthSubmit(e)} className="stack">
            <input
              type="email"
              placeholder="Email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
            {authMode === "register" && (
              <input
                type="text"
                placeholder="Display name"
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                required
              />
            )}
            <input
              type="password"
              placeholder="Password (min 8 chars)"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
            <button type="submit" className="primary">
              {authMode === "login" ? "Sign In" : "Register"}
            </button>
          </form>
          <button
            type="button"
            onClick={() =>
              setAuthMode(authMode === "login" ? "register" : "login")
            }
            style={{ marginTop: "0.75rem" }}
          >
            {authMode === "login"
              ? "Need an account? Register"
              : "Already have an account? Sign In"}
          </button>
        </section>
      ) : (
        <>
          <section className="card">
            <div className="row" style={{ justifyContent: "space-between" }}>
              <div className="row">
                <label>
                  <strong>Workspace:</strong>{" "}
                  <select
                    value={selectedWorkspaceId}
                    onChange={(e) => setSelectedWorkspaceId(e.target.value)}
                  >
                    {workspaces.map((ws) => (
                      <option key={ws.id} value={ws.id}>
                        {ws.name} ({ws.role ?? "member"})
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <form
                onSubmit={(e) => void handleCreateWorkspace(e)}
                className="row"
              >
                <input
                  type="text"
                  placeholder="New workspace name"
                  value={workspaceName}
                  onChange={(e) => setWorkspaceName(e.target.value)}
                  required
                />
                <button type="submit">Create Workspace</button>
              </form>
            </div>
          </section>

          {selectedWorkspaceId && (
            <>
              <div className="tabs">
                <button
                  type="button"
                  className={activeTab === "investigate" ? "active" : ""}
                  onClick={() => setActiveTab("investigate")}
                >
                  Investigate & Patch
                </button>
                <button
                  type="button"
                  className={activeTab === "logs_code" ? "active" : ""}
                  onClick={() => setActiveTab("logs_code")}
                >
                  Logs ({logEvents.length}) & Code ({codeChunks.length})
                </button>
                <button
                  type="button"
                  className={activeTab === "audit" ? "active" : ""}
                  onClick={() => setActiveTab("audit")}
                >
                  Audit Trail ({auditEvents.length})
                </button>
              </div>

              {activeTab === "investigate" && (
                <>
                  <section className="card" style={{ background: "#f0f6fc" }}>
                    <strong>Workflow Guide:</strong>{" "}
                    <span className="muted">
                      (1) Import a GitHub URL, index a local folder, or load the
                      demo repo → (2) Upload a <code>.log</code>/<code>.jsonl</code>{" "}
                      file → (3) Select the repo & log source and click{" "}
                      <strong>Run Investigation</strong> → (4) Review the
                      evidence-backed report, propose & approve a patch, and
                      create a Draft PR.
                    </span>
                  </section>
                  <div className="grid-2">
                    <section className="card">
                      <h3>1. Repository & Logs</h3>
                      <p className="muted">
                        Connect & index a repository at a fixed commit SHA, then
                        ingest & redact logs.
                      </p>
                      <div className="stack" style={{ marginBottom: "0.75rem" }}>
                        <form
                          onSubmit={(e) => void handleImportGithubUrl(e)}
                          className="row"
                        >
                          <input
                            type="text"
                            placeholder="GitHub URL (https://github.com/owner/repo)"
                            value={githubUrl}
                            onChange={(e) => setGithubUrl(e.target.value)}
                            style={{ flex: 1, minWidth: 200 }}
                          />
                          <button type="submit">Import GitHub URL</button>
                        </form>
                        <form
                          onSubmit={(e) => void handleImportLocalRepo(e)}
                          className="row"
                        >
                          <input
                            type="text"
                            placeholder="Local repo folder path (e.g. C:\\Projects\\my-app)"
                            value={localRepoPath}
                            onChange={(e) => setLocalRepoPath(e.target.value)}
                            style={{ flex: 1, minWidth: 200 }}
                          />
                          <button type="submit">Index Local Folder</button>
                        </form>
                        <div>
                          <button
                            type="button"
                            onClick={() => void handleConnectAndIndexRepo()}
                          >
                            Connect & Index Repo ({repositories.length})
                          </button>
                        </div>
                      </div>
                      {repositories.map((repo) => (
                        <div key={repo.id} className="muted">
                          <code>{repo.fullName}</code> —{" "}
                          <span className="badge ok">
                            {repo.indexingStatus}
                          </span>{" "}
                          {repo.indexedCommitSha && (
                            <code>{repo.indexedCommitSha.slice(0, 7)}</code>
                          )}
                        </div>
                      ))}

                      <form
                        onSubmit={(e) => void handleUploadLogs(e)}
                        className="stack"
                        style={{ marginTop: "0.75rem" }}
                      >
                        <label className="stack">
                          <span className="muted">
                            Upload a .log / .jsonl / .txt file (or paste below):
                          </span>
                          <input
                            type="file"
                            accept=".log,.txt,.jsonl,.json"
                            onChange={(e) => void handleLogFileSelected(e)}
                          />
                        </label>
                        <textarea
                          rows={4}
                          value={logContent}
                          onChange={(e) => setLogContent(e.target.value)}
                          aria-label="Log upload content"
                        />
                        <button type="submit">
                          Upload & Redact Logs ({logSources.length} sources)
                        </button>
                      </form>
                    </section>

                    <section className="card">
                      <h3>2. Start Incident Investigation</h3>
                      <form
                        onSubmit={(e) => void handleRunInvestigation(e)}
                        className="stack"
                      >
                        <label className="stack">
                          <span>Target Repository</span>
                          <select
                            value={selectedRepoId}
                            onChange={(e) => setSelectedRepoId(e.target.value)}
                          >
                            {repositories.length === 0 && (
                              <option value="">No repository indexed yet</option>
                            )}
                            {repositories.map((repo) => (
                              <option key={repo.id} value={repo.id}>
                                {repo.fullName} ({repo.indexingStatus})
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="stack">
                          <span>Log Source</span>
                          <select
                            value={selectedLogSourceId}
                            onChange={(e) =>
                              setSelectedLogSourceId(e.target.value)
                            }
                          >
                            {logSources.length === 0 && (
                              <option value="">No log source uploaded yet</option>
                            )}
                            {logSources.map((src) => (
                              <option key={src.id} value={src.id}>
                                {src.name}
                              </option>
                            ))}
                          </select>
                        </label>
                        <label className="stack">
                          <span>Incident Title</span>
                          <input
                            type="text"
                            value={incidentTitle}
                            onChange={(e) => setIncidentTitle(e.target.value)}
                            required
                          />
                        </label>
                        <label className="stack">
                          <span>Investigation Question</span>
                          <textarea
                            rows={3}
                            value={incidentQuestion}
                            onChange={(e) =>
                              setIncidentQuestion(e.target.value)
                            }
                            required
                          />
                        </label>
                        <button type="submit" className="primary">
                          Run Investigation
                        </button>
                      </form>
                      {activeRun && (
                        <div style={{ marginTop: "0.75rem" }}>
                          <strong>Workflow State:</strong>{" "}
                          <span className="badge ok">{activeRun.state}</span>
                          <div className="muted" style={{ marginTop: "0.4rem" }}>
                            Steps:{" "}
                            {runSteps.map((s) => `${s.stepKey} (${s.state})`).join(" → ")}
                          </div>
                        </div>
                      )}
                    </section>
                  </div>

                  {report && (
                    <section className="card">
                      <h3>3. Investigation Report</h3>
                      <p>{report.summary}</p>

                      <h4>Observed Facts (Evidence-Linked)</h4>
                      <ul>
                        {report.observedFacts.map((f, idx) => (
                          <li key={idx}>
                            {f.statement}{" "}
                            <code>[{f.evidenceIds.join(", ")}]</code>
                          </li>
                        ))}
                      </ul>

                      <h4>Hypotheses</h4>
                      <ul>
                        {report.hypotheses.map((h, idx) => (
                          <li key={idx}>
                            <span className={`badge ${h.isLeading ? "ok" : ""}`}>
                              {h.isLeading ? "Leading" : "Alternative"}
                            </span>{" "}
                            <strong>{h.title}</strong>: {h.description}{" "}
                            <span className="muted">
                              ({h.confidenceRationale})
                            </span>
                          </li>
                        ))}
                      </ul>

                      <h4>Unknowns & Next Diagnostic Steps</h4>
                      <ul>
                        {report.unknowns.map((u, idx) => (
                          <li key={idx}>
                            {u.description} — <em>{u.nextDiagnosticStep}</em>
                          </li>
                        ))}
                      </ul>

                      <h4>Retrieved Evidence ({report.evidenceItems.length})</h4>
                      <ul>
                        {report.evidenceItems.map((ev) => (
                          <li key={ev.id}>
                            <code>{ev.id}</code> ({ev.evidenceType}) —{" "}
                            <strong>{ev.sourceReference}</strong>:{" "}
                            <code>{ev.excerptRedacted}</code>
                          </li>
                        ))}
                      </ul>

                      {!patch && activeRun?.state === "report_ready" && (
                        <button
                          type="button"
                          className="primary"
                          onClick={() => void handleProposePatch()}
                        >
                          Propose Patch
                        </button>
                      )}
                    </section>
                  )}

                  {patch && (
                    <section className="card">
                      <h3>
                        4. Patch Proposal{" "}
                        <span
                          className={`badge ${patch.status === "approved" ? "ok" : patch.status === "rejected" ? "danger" : "warn"}`}
                        >
                          {patch.status}
                        </span>
                      </h3>
                      <p>{patch.diffSummary}</p>
                      <pre className="code-block">{patch.diffContent}</pre>
                      <div className="row">
                        {patch.status === "proposed" && (
                          <>
                            <button
                              type="button"
                              className="primary"
                              onClick={() => void handleApprovePatch()}
                            >
                              Approve Patch
                            </button>
                            <button
                              type="button"
                              onClick={() => void handleRejectPatch()}
                            >
                              Reject Patch
                            </button>
                          </>
                        )}
                        {patch.status === "approved" && (
                          <>
                            <button
                              type="button"
                              onClick={() => void handleRunSandbox()}
                            >
                              Run Sandbox Tests
                            </button>
                            <button
                              type="button"
                              className="primary"
                              onClick={() =>
                                void handleIssuePrTokenAndCreatePr()
                              }
                            >
                              Approve & Create Draft PR
                            </button>
                          </>
                        )}
                      </div>
                      {sandboxExecution && (
                        <p className="muted">
                          Sandbox: {sandboxExecution.status} (exit:{" "}
                          {String(sandboxExecution.exitCode)})
                        </p>
                      )}
                      {prToken && (
                        <p className="muted">
                          Single-use human approval token issued & consumed.
                        </p>
                      )}
                      {pullRequest && (
                        <p>
                          <strong>Draft PR Created:</strong>{" "}
                          <a
                            href={pullRequest.url}
                            target="_blank"
                            rel="noreferrer"
                          >
                            {pullRequest.url}
                          </a>
                        </p>
                      )}
                    </section>
                  )}
                </>
              )}

              {activeTab === "logs_code" && (
                <div className="grid-2">
                  <section className="card">
                    <h3>Redacted Log Events ({logEvents.length})</h3>
                    {logEvents.length === 0 ? (
                      <p className="muted">No log events ingested yet.</p>
                    ) : (
                      <ul>
                        {logEvents.map((evt) => (
                          <li key={evt.id}>
                            <span className="badge">{evt.severity}</span>{" "}
                            <code>
                              {evt.sourceFile}:{evt.sourceLine}
                            </code>{" "}
                            — {evt.messageRedacted}
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>

                  <section className="card">
                    <h3>Indexed Code Chunks ({codeChunks.length})</h3>
                    <div className="row" style={{ marginBottom: "0.75rem" }}>
                      <input
                        type="text"
                        placeholder="Search indexed code..."
                        value={chunkQuery}
                        onChange={(e) => setChunkQuery(e.target.value)}
                      />
                      <button
                        type="button"
                        onClick={() => void handleSearchChunks()}
                      >
                        Search
                      </button>
                    </div>
                    {codeChunks.map((chunk) => (
                      <div key={chunk.id} style={{ marginBottom: "0.75rem" }}>
                        <div className="muted">
                          <code>
                            {chunk.path}#L{chunk.startLine}-L{chunk.endLine}
                          </code>{" "}
                          ({chunk.commitSha.slice(0, 7)})
                        </div>
                        <pre className="code-block">{chunk.content}</pre>
                      </div>
                    ))}
                  </section>
                </div>
              )}

              {activeTab === "audit" && (
                <section className="card">
                  <h3>Workspace Audit Events ({auditEvents.length})</h3>
                  {auditEvents.length === 0 ? (
                    <p className="muted">No audit events available.</p>
                  ) : (
                    <ul>
                      {auditEvents.map((evt) => (
                        <li key={evt.id}>
                          <code>{evt.createdAt}</code> —{" "}
                          <strong>{evt.action}</strong> ({evt.resourceType}:{" "}
                          <code>{evt.resourceId}</code>) [req:{" "}
                          <code>{evt.requestId}</code>]
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              )}
            </>
          )}
        </>
      )}
    </main>
  );
}
