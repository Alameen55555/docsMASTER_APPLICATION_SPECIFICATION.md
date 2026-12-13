import { PageShell } from "../components/PageShell";
import { useProjects } from "../context/ProjectContext";

const SECTIONS: Record<string, string[]> = {
  Execution: ["Overview", "Risks", "Issues", "Action Items", "Milestones", "Change Requests", "Decisions", "Meeting Notes"],
  Reporting: ["Executive Status", "Detailed Status", "Milestones", "Risk/Issue", "Actions", "Schedule Performance", "Portfolio", "Closure", "Benefits Realization"],
  Portfolio: ["Dashboard", "Timeline"],
  Closure: ["Completion Checklist", "Customer Acceptance", "Final Deliverables", "Lessons Learned", "Closure Report", "Benefits Realization"],
  "Project Schedule": ["Grid", "Gantt", "Calendar", "Milestone", "Kanban", "Critical Path", "Portfolio Timeline"],
  "PM Acronyms": ["Search"],
};

export function ModuleShell({ title }: { title: string }) {
  const { selected } = useProjects();
  const sections = SECTIONS[title] ?? [];
  return (
    <PageShell title={title} shell>
      {selected ? <p>Project: {selected.id} · {selected.name}</p> : <p>No project selected.</p>}
      <h2>Planned sections</h2>
      <ul>{sections.map((s) => <li key={s}>{s}</li>)}</ul>
    </PageShell>
  );
}
