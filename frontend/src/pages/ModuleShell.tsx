import { useState } from "react";
import { PageShell, FormField } from "../components/PageShell";
import { RichTextEditor } from "../components/RichTextEditor";
import { useProjects } from "../context/ProjectContext";

const SECTIONS: Record<string, string[]> = {
  Initiation: ["Project Intake", "SIR Intake", "Charter", "Project Information", "Stakeholders", "Kickoff", "Initial Risks", "Authorization"],
  Planning: ["Scope", "WBS", "Schedule Planning", "Resource Planning", "Risk Management Plan", "Communications Plan", "Quality Management", "Change Management Plan", "Project Baseline"],
  Execution: ["Overview", "Risks", "Issues", "Action Items", "Milestones", "Change Requests", "Decisions", "Meeting Notes"],
  Reporting: ["Executive Status", "Detailed Status", "Milestones", "Risk/Issue", "Actions", "Schedule Performance", "Portfolio", "Closure", "Benefits Realization"],
  Portfolio: ["Dashboard", "Timeline"],
  Closure: ["Completion Checklist", "Customer Acceptance", "Final Deliverables", "Lessons Learned", "Closure Report", "Benefits Realization"],
  "Project Schedule": ["Grid", "Gantt", "Calendar", "Milestone", "Kanban", "Critical Path", "Portfolio Timeline"],
  "PM Acronyms": ["Search"],
};

export function ModuleShell({ title }: { title: string }) {
  const { selected } = useProjects();
  const [html, setHtml] = useState("<p>Try the shared rich-text editor.</p>");
  const sections = SECTIONS[title] ?? [];
  return (
    <PageShell title={title} shell>
      {selected ? <p>Project: {selected.id} · {selected.name}</p> : <p>No project selected.</p>}
      <h2>Planned sections</h2>
      <ul>{sections.map((s) => <li key={s}>{s}</li>)}</ul>
      <h2>Component preview</h2>
      <FormField label="Sample text field" id={`sample-${title}`}>
        <input id={`sample-${title}`} />
      </FormField>
      <RichTextEditor label={`${title} notes (demo, not saved)`} value={html} onChange={setHtml} />
    </PageShell>
  );
}
