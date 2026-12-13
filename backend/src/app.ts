import express from "express";
import cors from "cors";

export interface Project {
  id: string;
  name: string;
  manager: string;
  customer: string;
  status: string;
  health: "Green" | "Yellow" | "Red";
  progress: number;
}

// Synthetic placeholder data only. Replaced by PostgreSQL in Phase 2.
const projects: Project[] = [
  { id: "PRJ-001", name: "Sample Network Implementation", manager: "Jordan Lee", customer: "Sample Agency A", status: "Execution", health: "Green", progress: 42 },
  { id: "PRJ-002", name: "Sample Site Migration", manager: "Sam Rivera", customer: "Sample Agency B", status: "Planning", health: "Yellow", progress: 15 },
];

const aboutInfo = {
  version: "0.1.0",
  releaseDate: "2026-12-12",
  owner: "Lumen Public Sector PMO (placeholder)",
  supportContact: "support@example.invalid",
  updatedDate: "2026-12-12",
};

export function createApp() {
  const app = express();
  app.use(cors({ origin: ["http://localhost:5173"] }));
  app.use(express.json({ limit: "100kb" }));

  app.get("/api/health", (_req, res) => res.json({ status: "ok" }));
  app.get("/api/about", (_req, res) => res.json(aboutInfo));
  app.get("/api/projects", (req, res) => {
    const q = String(req.query.q ?? "").toLowerCase();
    res.json(projects.filter((p) => !q || p.name.toLowerCase().includes(q) || p.id.toLowerCase().includes(q)));
  });
  app.get("/api/projects/:id", (req, res) => {
    const p = projects.find((x) => x.id === req.params.id);
    if (!p) return res.status(404).json({ error: "Project not found" });
    res.json(p);
  });
  app.post("/api/projects", (req, res) => {
    const name = typeof req.body?.name === "string" ? req.body.name.trim() : "";
    if (!name || name.length > 200) return res.status(400).json({ error: "A name of 1-200 characters is required" });
    const p: Project = {
      id: `PRJ-${String(projects.length + 1).padStart(3, "0")}`,
      name,
      manager: "Unassigned",
      customer: "TBD",
      status: "Initiation",
      health: "Green",
      progress: 0,
    };
    projects.push(p);
    res.status(201).json(p);
  });
  return app;
}
