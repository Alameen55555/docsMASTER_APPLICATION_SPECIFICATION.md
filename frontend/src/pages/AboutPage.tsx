import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { PageShell } from "../components/PageShell";
import { ReplaceableImage } from "../components/ReplaceableImage";
import { api } from "../context/AuthContext";

interface Info {
  version: string;
  releaseDate: string;
  owner: string;
  supportContact: string;
  updatedDate: string;
}

const CARDS = ["Lifecycle", "Advanced Scheduling", "Risks and Issues", "Actions", "Portfolio", "Executive Reporting", "AI Insights"];

export function AboutPage() {
  const [info, setInfo] = useState<Info | null>(null);
  useEffect(() => {
    api("/api/about").then((r) => r.json()).then(setInfo).catch(() => setInfo(null));
  }, []);

  return (
    <PageShell title="Lumen Integrated Project Management Platform">
      <p className="subtitle">Simplifying Project Management. Strengthening Collaboration. Enabling Better Decisions.</p>
      <section aria-labelledby="welcome"><h2 id="welcome">Welcome</h2>
        <p>Welcome to LIPMP, an integrated environment for planning, executing and reporting on projects.</p></section>
      <section aria-labelledby="photo"><h2 id="photo">Featured Photograph</h2><ReplaceableImage /></section>
      <section aria-labelledby="mission"><h2 id="mission">Our Mission</h2>
        <p>To provide Lumen Public Sector with an integrated, intelligent, user-friendly project management environment supporting consistent execution, collaboration, and informed decisions.</p></section>
      <section aria-labelledby="caps"><h2 id="caps">Platform Capabilities</h2>
        <ul className="cards">{CARDS.map((c) => <li key={c}>{c}</li>)}</ul></section>
      <section aria-labelledby="start"><h2 id="start">Getting Started</h2>
        <ul>
          <li><Link to="/">Create Project</Link></li>
          <li><Link to="/project-schedule">Open Schedule</Link></li>
          <li><Link to="/portfolio">View Portfolio</Link></li>
          <li><Link to="/reporting">Generate Report</Link></li>
          <li><Link to="/pm-acronyms">Browse PM Acronyms</Link></li>
        </ul></section>
      <section aria-labelledby="appinfo"><h2 id="appinfo">Application Information</h2>
        {info ? (
          <dl>
            <dt>Version</dt><dd>{info.version}</dd>
            <dt>Release date</dt><dd>{info.releaseDate}</dd>
            <dt>Owner</dt><dd>{info.owner}</dd>
            <dt>Support contact</dt><dd>{info.supportContact}</dd>
            <dt>Updated</dt><dd>{info.updatedDate}</dd>
          </dl>
        ) : <p>Application information unavailable.</p>}</section>
    </PageShell>
  );
}
