import { useState } from "react";

const MAX_BYTES = 5 * 1024 * 1024;
const TYPES = ["image/png", "image/jpeg", "image/webp"];

const DEFAULT_SVG =
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="500" viewBox="0 0 1200 500"><rect width="1200" height="500" fill="#eef1f5"/><text x="600" y="240" font-family="Arial" font-size="32" text-anchor="middle" fill="#334">Replaceable featured photograph</text><text x="600" y="290" font-family="Arial" font-size="20" text-anchor="middle" fill="#556">Temporary placeholder - no approved image supplied</text></svg>`,
  );

export function ReplaceableImage() {
  const [src, setSrc] = useState<string | null>(DEFAULT_SVG);
  const [error, setError] = useState<string | null>(null);
  // Phase 1: no backend persistence or role check yet; controls are local-only previews.
  const [isAdminPreview] = useState(true);

  const onFile = (f: File | undefined) => {
    if (!f) return;
    if (!TYPES.includes(f.type)) return setError("Only PNG, JPEG or WebP images are allowed.");
    if (f.size > MAX_BYTES) return setError("Image must be 5 MB or smaller.");
    setError(null);
    setSrc(URL.createObjectURL(f));
  };

  return (
    <figure>
      {src ? (
        <img src={src} alt="Placeholder image area for a collaborative team photograph; replace with an approved image." style={{ maxWidth: "100%" }} />
      ) : (
        <div className="notice">Image removed.</div>
      )}
      <figcaption>
        AI-generated or temporary placeholder. Any people shown are fictional and are not real employees.
      </figcaption>
      {isAdminPreview && (
        <div className="admin-controls">
          <label htmlFor="img-upload">Upload replacement (preview only)</label>
          <input id="img-upload" type="file" accept={TYPES.join(",")} onChange={(e) => onFile(e.target.files?.[0])} />
          <button type="button" onClick={() => setSrc(DEFAULT_SVG)}>Restore default</button>
          <button type="button" onClick={() => setSrc(null)}>Remove</button>
          <small>Changes are not saved yet; server-side persistence and admin permissions arrive in Phase 2/3.</small>
        </div>
      )}
      {error && <p role="alert" className="error">{error}</p>}
    </figure>
  );
}
