export interface SeedAcronym { acronym: string; fullTerm: string; definition: string; category: string; related: string[]; status?: string }

// General project-management terms, seeded for review. SIR is not defined by the specification, so no meaning is guessed.
export const ACRONYM_SEED: SeedAcronym[] = [
  { acronym: "PM", fullTerm: "Project Management", definition: "The application of knowledge, skills, tools and techniques to deliver a project's objectives. Also used for Project Manager, the person accountable for the project.", category: "General", related: ["PMO", "PPM"] },
  { acronym: "PMO", fullTerm: "Project Management Office", definition: "A group that defines and maintains project management standards and supports projects and portfolios.", category: "Governance", related: ["PM", "PPM"] },
  { acronym: "PPM", fullTerm: "Project Portfolio Management", definition: "The centralized management of a collection of projects and programs to meet strategic objectives.", category: "Governance", related: ["PMO", "KPI"] },
  { acronym: "WBS", fullTerm: "Work Breakdown Structure", definition: "A hierarchical decomposition of the total scope of work into smaller, manageable deliverables and work packages.", category: "Scope and Schedule", related: ["SOW", "CPM"] },
  { acronym: "SOW", fullTerm: "Statement of Work", definition: "A document describing the work, deliverables and timeline a supplier is to provide.", category: "Scope and Schedule", related: ["WBS"] },
  { acronym: "SIR", fullTerm: "(definition to be confirmed)", definition: "No definition has been supplied. A system administrator must enter the Lumen meaning before this entry is reviewed.", category: "Lumen-specific", related: [], status: "Needs definition" },
  { acronym: "RAID", fullTerm: "Risks, Assumptions, Issues, Dependencies", definition: "A log used to track the main items that can affect a project's success.", category: "Risk and Control", related: ["RACI"] },
  { acronym: "RACI", fullTerm: "Responsible, Accountable, Consulted, Informed", definition: "A matrix that assigns each task or deliverable a level of involvement for each role or person.", category: "Governance", related: ["RAID"] },
  { acronym: "KPI", fullTerm: "Key Performance Indicator", definition: "A measurable value showing how effectively an objective is being achieved.", category: "Performance", related: ["SPI", "CPI"] },
  { acronym: "ECD", fullTerm: "Estimated Completion Date", definition: "The date by which an item such as a risk, issue or action is expected to be completed.", category: "Scope and Schedule", related: ["CPM"] },
  { acronym: "EAC", fullTerm: "Estimate at Completion", definition: "The expected total cost of a project when the work is finished.", category: "Cost", related: ["ETC", "CPI"] },
  { acronym: "ETC", fullTerm: "Estimate to Complete", definition: "The expected cost to finish the remaining work.", category: "Cost", related: ["EAC"] },
  { acronym: "CPM", fullTerm: "Critical Path Method", definition: "A scheduling technique that finds the longest chain of dependent tasks, which determines the shortest possible project duration.", category: "Scope and Schedule", related: ["WBS", "SPI"] },
  { acronym: "SPI", fullTerm: "Schedule Performance Index", definition: "Earned value divided by planned value. A value below 1 means the work is behind schedule.", category: "Performance", related: ["CPI", "KPI"] },
  { acronym: "CPI", fullTerm: "Cost Performance Index", definition: "Earned value divided by actual cost. A value below 1 means the work is over budget.", category: "Performance", related: ["SPI", "EAC"] },
  { acronym: "UAT", fullTerm: "User Acceptance Testing", definition: "Testing by intended users to confirm a solution meets their needs before it is accepted.", category: "Quality", related: ["SOW"] },
];

const q = (s: string) => `'${s.replace(/'/g, "''")}'`;
export const acronymSeedSql = () =>
  ACRONYM_SEED.map((a) =>
    `INSERT INTO acronyms (acronym, full_term, definition, category, related, reference_url, review_status) VALUES (${q(a.acronym)}, ${q(a.fullTerm)}, ${q(a.definition)}, ${q(a.category)}, ${q(JSON.stringify(a.related))}, '', ${q(a.status ?? "Seeded - needs review")})`);
