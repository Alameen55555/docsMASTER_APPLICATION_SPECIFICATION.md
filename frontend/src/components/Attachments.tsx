import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../context/AuthContext";
import { useProjects } from "../context/ProjectContext";

interface FileRow { id: number; name: string; size: number; at: string; uploadedBy: string }

const MAX = 2 * 1024 * 1024;
const ACCEPT = ".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.csv,.txt,.png,.jpg,.jpeg,.gif,.zip";
const kb = (n: number) => (n >= 1048576 ? `${(n / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

function toBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

// Files attached to a section of the selected project (e.g. "execution:risk").
export function Attachments({ section, label = "Files" }: { section: string; label?: string }) {
  const { selected } = useProjects();
  const pid = selected?.id;
  const [files, setFiles] = useState<FileRow[]>([]);
  const [canWrite, setCanWrite] = useState(false);
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const url = `/api/projects/${pid}/files`;

  const load = useCallback(() => {
    if (!pid) return;
    api(`${url}?section=${encodeURIComponent(section)}`).then(async (r) => setFiles(r.ok ? await r.json() : [])).catch(() => setFiles([]));
  }, [pid, section, url]);

  useEffect(() => {
    load();
    if (pid) api(`/api/projects/${pid}/access`).then(async (r) => setCanWrite(r.ok && (await r.json()).access === "write")).catch(() => setCanWrite(false));
  }, [pid, load]);

  if (!pid) return null;

  const upload = async (file: File | undefined) => {
    if (!file) return;
    setMsg("");
    if (file.size > MAX) { setMsg("File is too large (max 2 MB)."); return; }
    setBusy(true);
    try {
      const r = await api(url, { method: "POST", body: JSON.stringify({ section, name: file.name, content: toBase64(await file.arrayBuffer()) }) });
      if (!r.ok) setMsg((await r.json().catch(() => ({}))).error ?? "Upload failed");
      else { setMsg(`Uploaded ${file.name}`); load(); }
    } catch { setMsg("Upload failed"); }
    setBusy(false);
    if (input.current) input.current.value = "";
  };

  const download = async (f: FileRow) => {
    const r = await api(`${url}/${f.id}`);
    if (!r.ok) { setMsg("Download failed"); return; }
    const a = document.createElement("a");
    a.href = URL.createObjectURL(await r.blob());
    a.download = f.name;
    a.click();
    URL.revokeObjectURL(a.href);
  };

  const remove = async (f: FileRow) => {
    if (!window.confirm(`Delete ${f.name}?`)) return;
    const r = await api(`${url}/${f.id}`, { method: "DELETE" });
    if (r.ok) load(); else setMsg("Delete failed");
  };

  return (
    <section className="attachments" aria-label={`${label} attachments`}>
      <h2>{label}</h2>
      {canWrite && (
        <p>
          <label className="btn-small">
            {busy ? "Uploading…" : "Add file"}
            <input ref={input} type="file" accept={ACCEPT} disabled={busy} hidden onChange={(e) => upload(e.target.files?.[0])} />
          </label>
          <span className="hint"> PDF, Office, CSV, text, image or zip · max 2 MB</span>
        </p>
      )}
      {msg && <p role="status">{msg}</p>}
      {files.length === 0 ? <p className="hint">No files attached yet.</p> : (
        <ul className="file-list">
          {files.map((f) => (
            <li key={f.id}>
              <button onClick={() => download(f)}>{f.name}</button>
              <span className="hint"> {kb(f.size)} · {f.uploadedBy} · {new Date(f.at).toLocaleDateString()}</span>
              {canWrite && <button className="danger" aria-label={`Delete ${f.name}`} onClick={() => remove(f)}>Delete</button>}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
