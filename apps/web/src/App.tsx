import { useEffect, useState, type FormEvent } from "react";
import type {
  AuthUser,
  HealthResponse,
  Workspace,
} from "@tracepilot/contracts";
import {
  createWorkspace,
  fetchApiHealth,
  fetchCurrentUser,
  fetchWorkspaces,
  loginUser,
  logoutUser,
  registerUser,
} from "./api-client";

export function App() {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [healthError, setHealthError] = useState<string | null>(null);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [workspaces, setWorkspaces] = useState<Workspace[]>([]);
  const [authMode, setAuthMode] = useState<"login" | "register">("login");
  const [email, setEmail] = useState("");
  const [displayName, setDisplayName] = useState("");
  const [password, setPassword] = useState("");
  const [workspaceName, setWorkspaceName] = useState("");
  const [formError, setFormError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetchApiHealth()
      .then((result) => {
        if (active) setHealth(result);
      })
      .catch((err: unknown) => {
        if (active) {
          setHealthError(err instanceof Error ? err.message : "Failed to reach API");
        }
      });

    fetchCurrentUser()
      .then(async (currentUser) => {
        if (!active) return;
        setUser(currentUser);
        if (currentUser) {
          const list = await fetchWorkspaces();
          if (active) setWorkspaces(list);
        }
      })
      .catch(() => {
        // Ignore initial session probe failure when API is offline
      });

    return () => {
      active = false;
    };
  }, []);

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
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Authentication failed");
    }
  }

  async function handleCreateWorkspace(event: FormEvent): Promise<void> {
    event.preventDefault();
    setFormError(null);
    try {
      const created = await createWorkspace({ name: workspaceName });
      setWorkspaces((prev) => [created, ...prev]);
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
  }

  return (
    <main style={{ fontFamily: "system-ui, sans-serif", maxWidth: 720, margin: "3rem auto", padding: "0 1rem" }}>
      <h1>TracePilot</h1>
      <p>Evidence-backed incident investigation and safe patch validation platform.</p>

      <section style={{ marginTop: "1.5rem", padding: "1rem", border: "1px solid #d0d7de", borderRadius: 8 }}>
        <h2>System Status</h2>
        {healthError && <p role="alert">API status unavailable: {healthError}</p>}
        {!healthError && !health && <p>Checking API health...</p>}
        {health && (
          <p>
            API: <strong>{health.status}</strong> ({health.service} {health.version}) — DB:{" "}
            <strong>{health.dependencies?.database?.status ?? "unknown"}</strong>
          </p>
        )}
      </section>

      <section style={{ marginTop: "1.5rem", padding: "1rem", border: "1px solid #d0d7de", borderRadius: 8 }}>
        {!user ? (
          <>
            <h2>{authMode === "login" ? "Sign In" : "Create Account"}</h2>
            {formError && <p role="alert" style={{ color: "#cf222e" }}>{formError}</p>}
            <form onSubmit={(e) => void handleAuthSubmit(e)} style={{ display: "grid", gap: "0.75rem", maxWidth: 360 }}>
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
              onClick={() => setAuthMode(authMode === "login" ? "register" : "login")}
              style={{ marginTop: "0.75rem" }}
            >
              {authMode === "login" ? "Need an account? Register" : "Already have an account? Sign In"}
            </button>
          </>
        ) : (
          <>
            <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
              <h2>Workspaces ({user.displayName})</h2>
              <button type="button" onClick={() => void handleLogout()}>
                Sign Out
              </button>
            </div>
            {formError && <p role="alert" style={{ color: "#cf222e" }}>{formError}</p>}
            <form onSubmit={(e) => void handleCreateWorkspace(e)} style={{ display: "flex", gap: "0.5rem", marginBottom: "1rem" }}>
              <input
                type="text"
                placeholder="New workspace name"
                value={workspaceName}
                onChange={(e) => setWorkspaceName(e.target.value)}
                required
              />
              <button type="submit">Create Workspace</button>
            </form>
            {workspaces.length === 0 ? (
              <p>No workspaces yet.</p>
            ) : (
              <ul>
                {workspaces.map((ws) => (
                  <li key={ws.id}>
                    <strong>{ws.name}</strong> (<code>{ws.slug}</code>) — role: {ws.role ?? "member"}
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </section>
    </main>
  );
}
