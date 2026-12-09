import { useEffect, useState } from "react";
import type { HealthResponse } from "@tracepilot/contracts";
import { fetchApiHealth } from "./api-client";

export function App() {
  const [health, setHealth] = useState<HealthResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    fetchApiHealth()
      .then((result) => {
        if (active) {
          setHealth(result);
        }
      })
      .catch((err: unknown) => {
        if (active) {
          setError(err instanceof Error ? err.message : "Failed to reach API");
        }
      });

    return () => {
      active = false;
    };
  }, []);

  return (
    <main style={{ fontFamily: "system-ui, sans-serif", maxWidth: 720, margin: "3rem auto", padding: "0 1rem" }}>
      <h1>TracePilot</h1>
      <p>Evidence-backed incident investigation and safe patch validation platform.</p>

      <section style={{ marginTop: "2rem", padding: "1rem", border: "1px solid #d0d7de", borderRadius: 8 }}>
        <h2>System Status</h2>
        {error && <p role="alert">API status unavailable: {error}</p>}
        {!error && !health && <p>Checking API health...</p>}
        {health && (
          <dl>
            <dt>Status</dt>
            <dd>{health.status}</dd>
            <dt>Service</dt>
            <dd>{health.service} ({health.version})</dd>
            <dt>Database</dt>
            <dd>{health.dependencies?.database?.status ?? "unknown"}</dd>
            <dt>Request ID</dt>
            <dd><code>{health.requestId}</code></dd>
          </dl>
        )}
      </section>
    </main>
  );
}
