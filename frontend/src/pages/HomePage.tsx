import { useState } from "react";
import { PageShell } from "../components/PageShell";
import { useProjects } from "../context/ProjectContext";

const STATUSES = ["Initiation", "Planning", "Execution", "Closure", "On Hold", "Closed"];
const HEALTHS = ["Green", "Yellow", "Red"];

export function HomePage() {
  const { selected, update, archive, error } = useProjects();
  const [progress, setProgress] = useState<string>("");
  return (
    <PageShell title="Project Home">
      {!selected ? (
        <p>Select or create a project to see its dashboard.</p>
      ) : (
        <section aria-label="Project dashboard">
          <h2>{selected.name}</h2>
          <dl className="grid">
            <dt>Project ID</dt><dd>{selected.id}</dd>
            <dt>Manager</dt><dd>{selected.manager}</dd>
            <dt>Customer</dt><dd>{selected.customer}</dd>
            <dt>Status</dt>
            <dd>
              <select aria-label="Status" value={selected.status} onChange={(e) => void update(selected.id, { status: e.target.value })}>
                {STATUSES.map((s) => <option key={s}>{s}</option>)}
              </select>
            </dd>
            <dt>Health</dt>
            <dd>
              <select aria-label="Health" value={selected.health} onChange={(e) => void update(selected.id, { health: e.target.value })}>
                {HEALTHS.map((s) => <option key={s}>{s}</option>)}
              </select>
            </dd>
            <dt>Schedule progress</dt>
            <dd>
              <progress max={100} value={selected.progress} /> {selected.progress}%{" "}
              <label htmlFor="prog">Set %</label>
              <input id="prog" type="number" min={0} max={100} value={progress} onChange={(e) => setProgress(e.target.value)} />
              <button type="button" onClick={() => progress !== "" && void update(selected.id, { progress: Number(progress) })}>Save</button>
            </dd>
          </dl>
          <button type="button" onClick={() => window.confirm(`Archive ${selected.name}?`) && void archive(selected.id)}>
            Archive project
          </button>
          {error && <p role="alert" className="error">{error}</p>}
          <p className="notice" role="note">
            Milestones, risks, issues, actions, decisions and document shortcuts will appear here once those modules are built (later phases).
          </p>
        </section>
      )}
    </PageShell>
  );
}
