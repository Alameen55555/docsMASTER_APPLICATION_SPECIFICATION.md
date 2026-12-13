import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";

import { api } from "./AuthContext";

export interface Project {
  id: string;
  name: string;
  manager: string;
  customer: string;
  status: string;
  health: string;
  progress: number;
  sponsor?: string | null;
  priority?: string | null;
  startDate?: string | null;
  targetDate?: string | null;
  programName?: string | null;
  portfolioName?: string | null;
  description?: string | null;
  justification?: string | null;
  objectives?: string | null;
  scope?: string | null;
}

export type ProjectPatch = Partial<Omit<Project, "id" | "manager">>;

interface Ctx {
  projects: Project[];
  selected: Project | null;
  recent: string[];
  search: (q: string) => Promise<void>;
  select: (id: string) => void;
  create: (name: string) => Promise<void>;
  update: (id: string, patch: ProjectPatch) => Promise<boolean>;
  archive: (id: string) => Promise<void>;
  error: string | null;
}

const ProjectContext = createContext<Ctx | null>(null);
const SEL_KEY = "lipmp.selectedProject";
const REC_KEY = "lipmp.recentProjects";

export function ProjectProvider({ children }: { children: ReactNode }) {
  const [projects, setProjects] = useState<Project[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(localStorage.getItem(SEL_KEY));
  const [recent, setRecent] = useState<string[]>(JSON.parse(localStorage.getItem(REC_KEY) ?? "[]"));
  const [error, setError] = useState<string | null>(null);

  const search = useCallback(async (q: string) => {
    try {
      const r = await api(`/api/projects?q=${encodeURIComponent(q)}`);
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      setProjects(await r.json());
      setError(null);
    } catch {
      setError("Unable to load projects. Is the API running?");
    }
  }, []);

  useEffect(() => {
    void search("");
  }, [search]);

  const select = (id: string) => {
    setSelectedId(id);
    localStorage.setItem(SEL_KEY, id);
    const next = [id, ...recent.filter((x) => x !== id)].slice(0, 5);
    setRecent(next);
    localStorage.setItem(REC_KEY, JSON.stringify(next));
  };

  const create = async (name: string) => {
    const r = await api("/api/projects", { method: "POST", body: JSON.stringify({ name }) });
    if (!r.ok) {
      setError((await r.json()).error ?? "Create failed");
      return;
    }
    const p: Project = await r.json();
    await search("");
    select(p.id);
  };

  const update = async (id: string, patch: ProjectPatch) => {
    const r = await api(`/api/projects/${id}`, { method: "PATCH", body: JSON.stringify(patch) });
    if (!r.ok) {
      setError((await r.json()).error ?? "Update failed");
      return false;
    }
    setError(null);
    await search("");
    return true;
  };

  const archive = async (id: string) => {
    const r = await api(`/api/projects/${id}`, { method: "DELETE" });
    if (!r.ok) {
      setError((await r.json()).error ?? "Archive failed");
      return;
    }
    setError(null);
    await search("");
  };

  const selected = projects.find((p) => p.id === selectedId) ?? null;
  return (
    <ProjectContext.Provider value={{ projects, selected, recent, search, select, create, update, archive, error }}>
      {children}
    </ProjectContext.Provider>
  );
}

export function useProjects() {
  const c = useContext(ProjectContext);
  if (!c) throw new Error("useProjects must be used inside ProjectProvider");
  return c;
}
