import { PageShell } from "../components/PageShell";
import { useProjects } from "../context/ProjectContext";

export function HomePage() {
  const { selected } = useProjects();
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
            <dt>Status</dt><dd>{selected.status}</dd>
            <dt>Health</dt><dd>{selected.health}</dd>
            <dt>Schedule progress</dt><dd><progress max={100} value={selected.progress} /> {selected.progress}%</dd>
          </dl>
          <p className="notice" role="note">
            Milestones, risks, issues, actions, decisions and document shortcuts will appear here once those modules are built (later phases).
          </p>
        </section>
      )}
    </PageShell>
  );
}
