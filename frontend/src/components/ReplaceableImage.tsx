import { useCallback, useEffect, useState } from "react";
import { api, useAuth } from "../context/AuthContext";

const MAX_BYTES = 5 * 1024 * 1024;
const TYPES = ["image/png", "image/jpeg", "image/webp"];
const ADMIN_ROLES = ["System Administrator", "Portfolio Administrator"];

const DEFAULT_SVG =
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="500" viewBox="0 0 1200 500"><rect width="1200" height="500" fill="#eef1f5"/><text x="600" y="240" font-family="Arial" font-size="32" text-anchor="middle" fill="#334">Replaceable featured photograph</text><text x="600" y="290" font-family="Arial" font-size="20" text-anchor="middle" fill="#556">Temporary placeholder - no approved image supplied</text></svg>`,
  );

export function ReplaceableImage() {
  const { user } = useAuth();
  const isAdmin = !!user && ADMIN_ROLES.includes(user.role);
  const [state, setState] = useState<"default" | "custom" | "removed">("default");
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [pending, setPending] = useState<{ file: File; url: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const meta = await (await api("/api/about/image/meta")).json();
      const s = meta?.state === "custom" || meta?.state === "removed" ? meta.state : "default";
      setState(s);
      if (s === "custom") {
        const r = await api("/api/about/image");
        if (r.ok) setBlobUrl(URL.createObjectURL(await r.blob()));
      } else {
        setBlobUrl(null);
      }
    } catch {
      setState("default");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const onFile = (f: File | undefined) => {
    if (!f) return;
    if (!TYPES.includes(f.type)) return setError("Only PNG, JPEG or WebP images are allowed.");
    if (f.size > MAX_BYTES) return setError("Image must be 5 MB or smaller.");
    setError(null);
    setPending({ file: f, url: URL.createObjectURL(f) });
  };

  const save = async () => {
    if (!pending) return;
    setBusy(true);
    const r = await api("/api/about/image", { method: "PUT", body: pending.file, headers: { "Content-Type": pending.file.type } });
    setBusy(false);
    if (!r.ok) return setError((await r.json().catch(() => ({}))).error ?? "Upload failed");
    setPending(null);
    setError(null);
    await load();
  };

  const reset = async (mode: "restore" | "remove") => {
    setBusy(true);
    const r = await api(`/api/about/image?mode=${mode}`, { method: "DELETE" });
    setBusy(false);
    if (!r.ok) return setError((await r.json().catch(() => ({}))).error ?? "Request failed");
    setError(null);
    await load();
  };

  const shown = pending?.url ?? (state === "custom" ? blobUrl : state === "default" ? DEFAULT_SVG : null);
  return (
    <figure>
      {shown ? (
        <img src={shown} alt="Featured photograph for the platform" style={{ maxWidth: "100%" }} />
      ) : (
        <div className="notice">Image removed.</div>
      )}
      {state !== "custom" && (
        <figcaption>AI-generated or temporary placeholder. Any people shown are fictional and are not real employees.</figcaption>
      )}
      {isAdmin && (
        <div className="admin-controls">
          <label htmlFor="img-upload">Choose replacement image</label>
          <input id="img-upload" type="file" accept={TYPES.join(",")} onChange={(e) => onFile(e.target.files?.[0])} />
          {pending && (
            <>
              <button type="button" disabled={busy} onClick={save}>Save image</button>
              <button type="button" onClick={() => setPending(null)}>Cancel preview</button>
            </>
          )}
          <button type="button" disabled={busy} onClick={() => reset("restore")}>Restore default</button>
          <button type="button" disabled={busy} onClick={() => reset("remove")}>Remove image</button>
          <small>PNG, JPEG or WebP up to 5 MB. Changes apply to all users once saved.</small>
        </div>
      )}
      {error && <p role="alert" className="error">{error}</p>}
    </figure>
  );
}
