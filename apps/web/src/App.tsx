import { useEffect, useState, type FormEvent } from "react";
import type {
  AuthUser,
  HealthResponse,
  InvestigationReport,
  LogSource,
  PatchProposal,
  PullRequestRecord,
  Repository,
  WorkflowRun,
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
  fetchCurrentUser,
  fetchLogSources,
  fetchRepositories,
  fetchWorkspaces,
  issuePrApprovalToken,
  loginUser,
  logoutUser,
  registerUser,
  runPatchSandboxTests,
  selectAndIndexRepository,
} from "./api-client";

const SAMPLE_LOG_CONTENT = JSON.stringify({
  timestamp: "2026-12-01T10:01:00.000Z",
  level: "error",
  service: "checkout",
  traceId: "tr-demo-1",
  message: "authorizePayment threw Amount must be positive",
});

export function App() {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [selectedWorkspaceId, setSelectedWorkspaceId] = useState<string>("");
  const [repositories, setRepositories] = useState<Repository[]>([]);
  const [logSources, setLogSources] = useState<LogSource[]>([]);
  const [activeRun, setActiveRun] = useState<WorkflowRun | null>(null);
  const [report, setReport] = useState<InvestigationReport | null>(null);
  const [patch, setPatch] = useState<PatchProposal | null>(null);
  const [prToken, setPrToken] = useState<string | null>(null);
  const [pullRequest, setPullRequest] = useState<PullRequestRecord | null>(null);

  const [authMode, setAuthMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [workspaceName, setWorkspaceName] = useState("");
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
        // Ignore initial probe when offline
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    if (!selectedWorkspaceId) return;
    let active = true;
    Promise.all([
      fetchRepositories(selectedWorkspaceId),
      fetchLogSources(selectedWorkspaceId),
    ])
      .then(([repos, sources]) => {
        if (!active) return;
        setRepositories(repos);
        setLogSources(sources);
      })
      .catch(() => {
        // Ignore workspace resource refresh errors
      });
    return () => {
      active = false;
    };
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
        setRepositories([indexed]);
        setStatusMessage(
          `Indexed ${indexed.fullName} at ${indexed.indexedCommitSha?.slice(0, 7) ?? "head"}`,
        );
      }
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "GitHub setup failed");
    }
  }

  async function handleUploadLogs(): Promise<void> {
    if (!selectedWorkspaceId) return;
    setFormError(null);
    try {
      const source = await createAndUploadSyntheticLogs({
        workspaceId: selectedWorkspaceId,
        name: "Synthetic Checkout Logs",
        sourceFile: "checkout.jsonl",
        content: SAMPLE_LOG_CONTENT,
      });
      setLogSources((prev) => [source, ...prev]);
      setStatusMessage("Uploaded and redacted synthetic log dataset.");
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Log upload failed");
    }
  }

  async function handleRunInvestigation(event: FormEvent): Promise<void> {
    event.preventDefault();
    setFormError(null);
    const repo = repositories.find((r) => r.selected) ?? repositories[0];
    const logSource = logSources[0];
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
        timeFrom: "2026-12-01T09:55:00.000Z",
        timeTo: "2026-12-01T10:10:00.000Z",
      });
      setActiveRun(result.run);
      setReport(result.report);
      setPatch(null);
      setPrToken(null);
      setPullRequest(null);
      setStatusMessage(`Investigation completed: ${result.run.state}`);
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
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Approval failed");
    }
  }

  async function handleRunSandbox(): Promise<void> {
    if (!patch) return;
    setFormError(null);
    try {
      const exec = await runPatchSandboxTests(patch.id);
      setStatusMessage(`Sandbox execution: ${exec.status}`);
    } catch (err) {
      setFormError(
        err instanceof Error ? err.message : "Sandbox execution blocked/disabled",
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
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Draft PR failed");
    }
  }

  return (
    <main
      style={{
        fontFamily: "system-ui, sans-serif",
        maxWidth: 880,
        margin: "2.5rem auto",
        padding: "0 1rem",
      }}
    >
      <h1>TracePilot</h1>
      <p>
        Evidence-backed incident investigation, isolated sandbox validation, and
        approval-gated draft PR workflow.
      </p>

      <section
        style={{
          marginTop: "1rem",
          padding: "1rem",
          border: "1px solid #d0d7de",
          borderRadius: 8,
        }}
      >
        <h2>System Status</h2>
        {healthError && <p role="alert">API unavailable: {healthError}</p>}
        {!healthError && !health && <p>Checking API health...</p>}
        {health && (
          <p>
            API: <strong>{health.status}</strong> ({health.service}{" "}
            {health.version}) — DB:{" "}
            <strong>{health.dependencies?.database?.status ?? "unknown"}</strong>
          </p>
        )}
      </section>

      <section
        style={{
          marginTop: "1rem",
          padding: "1rem",
          border: "1px solid #d0d7de",
          borderRadius: 8,
        }}
      >
        {!user ? (
          <>
            <h2>{authMode === "login" ? "Sign In" : "Create Account"}</h2>
            {formError && (
              <p role="alert" style={{ color: "#cf222e" }}>
                {formError}
              </p>
            )}
            <form
              onSubmit={(e) => void handleAuthSubmit(e)}
              style={{ display: "grid", gap: "0.75rem", maxWidth: 360 }}
            >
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
              <button type="submit">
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
          </>
        ) : (
          <>
            <div
              style={{
                display: "flex",
                justifyContent: "space-between",
                alignItems: "center",
              }}
            >
              <h2>Workspaces ({user.displayName})</h2>
              <button type="button" onClick={() => void handleLogout()}>
                Sign Out
              </button>
            </div>
            {statusMessage && (
              <p style={{ color: "#1a7f37" }}>{statusMessage}</p>
            )}
            {formError && (
              <p role="alert" style={{ color: "#cf222e" }}>
                {formError}
              </p>
            )}

            <form
              onSubmit={(e) => void handleCreateWorkspace(e)}
              style={{ display: "flex", gap: "0.5rem", marginBottom: "1rem" }}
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

            {workspaces.length > 0 && (
              <div style={{ marginBottom: "1rem" }}>
                <label>
                  Active workspace:{" "}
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
            )}

            {selectedWorkspaceId && (
              <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap", marginBottom: "1rem" }}>
                <button
                  type="button"
                  onClick={() => void handleConnectAndIndexRepo()}
                >
                  Connect & Index Demo Repo ({repositories.length})
                </button>
                <button type="button" onClick={() => void handleUploadLogs()}>
                  Upload Synthetic Logs ({logSources.length})
                </button>
              </div>
            )}

            {selectedWorkspaceId && (
              <form
                onSubmit={(e) => void handleRunInvestigation(e)}
                style={{
                  display: "grid",
                  gap: "0.5rem",
                  padding: "0.75rem",
                  background: "#f6f8fa",
                  borderRadius: 6,
                }}
              >
                <h3>Start Incident Investigation</h3>
                <input
                  type="text"
                  value={incidentTitle}
                  onChange={(e) => setIncidentTitle(e.target.value)}
                  required
                />
                <input
                  type="text"
                  value={incidentQuestion}
                  onChange={(e) => setIncidentQuestion(e.target.value)}
                  required
                />
                <button type="submit">Run Investigation</button>
              </form>
            )}

            {report && (
              <div style={{ marginTop: "1.5rem" }}>
                <h3>Investigation Report</h3>
                <p>{report.summary}</p>
                <h4>Observed Facts</h4>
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
                      <strong>{h.isLeading ? "[Leading] " : "[Alt] "}{h.title}</strong>:{" "}
                      {h.description} ({h.confidenceRationale})
                    </li>
                  ))}
                </ul>
                <h4>Unknowns</h4>
                <ul>
                  {report.unknowns.map((u, idx) => (
                    <li key={idx}>
                      {u.description} — Next: {u.nextDiagnosticStep}
                    </li>
                  ))}
                </ul>

                {!patch && activeRun?.state === "report_ready" && (
                  <button
                    type="button"
                    onClick={() => void handleProposePatch()}
                  >
                    Propose Patch
                  </button>
                )}
              </div>
            )}

            {patch && (
              <div style={{ marginTop: "1.5rem" }}>
                <h3>Patch Proposal ({patch.status})</h3>
                <p>{patch.diffSummary}</p>
                <pre
                  style={{
                    background: "#0d1117",
                    color: "#c9d1d9",
                    padding: "0.75rem",
                    borderRadius: 6,
                    overflowX: "auto",
                  }}
                >
                  {patch.diffContent}
                </pre>
                <div style={{ display: "flex", gap: "0.5rem", flexWrap: "wrap" }}>
                  {patch.status === "proposed" && (
                    <button
                      type="button"
                      onClick={() => void handleApprovePatch()}
                    >
                      Approve Patch
                    </button>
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
                        onClick={() => void handleIssuePrTokenAndCreatePr()}
                      >
                        Approve & Create Draft PR
                      </button>
                    </>
                  )}
                </div>
                {prToken && (
                  <p>
                    Single-use approval token issued and consumed for Draft PR.
                  </p>
                )}
                {pullRequest && (
                  <p>
                    Draft PR created:{" "}
                    <a href={pullRequest.url} target="_blank" rel="noreferrer">
                      {pullRequest.url}
                    </a>
                  </p>
                )}
              </div>
            )}
          </>
        )}
      </section>
    </main>
  );
}
