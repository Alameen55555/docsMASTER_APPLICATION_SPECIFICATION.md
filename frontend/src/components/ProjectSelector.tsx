import { useState } from "react";
import { useProjects } from "../context/ProjectContext";

export function ProjectSelector() {
  const { projects, selected, recent, search, select, create, error } = useProjects();
  const [q, setQ] = useState("");
  const [name, setName] = useState("");

  return (
    <section aria-label="Project selector" className="selector">
      <label htmlFor="proj-search">Search projects</label>
      <input
        id="proj-search"
        value={q}
        onChange={(e) => {
          setQ(e.target.value);
          void search(e.target.value);
        }}
      />
      <label htmlFor="proj-select">Current project</label>
      <select id="proj-select" value={selected?.id ?? ""} onChange={(e) => e.target.value && select(e.target.value)}>
        <option value="">— Select a project —</option>
        {projects.map((p) => (
          <option key={p.id} value={p.id}>
            {p.id} · {p.name}
          </option>
        ))}
      </select>
      {recent.length > 0 && (
        <div>
          <span>Recent: </span>
          {recent.map((id) => (
            <button key={id} type="button" className="chip" onClick={() => select(id)}>
              {id}
            </button>
          ))}
        </div>
      )}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (name.trim()) {
            void create(name.trim());
            setName("");
          }
        }}
      >
        <label htmlFor="proj-new">New project name</label>
        <input id="proj-new" value={name} onChange={(e) => setName(e.target.value)} />
        <button type="submit">Create project</button>
      </form>
      {error && <p role="alert" className="error">{error}</p>}
    </section>
  );
}
