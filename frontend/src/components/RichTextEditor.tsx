import { useRef, useState } from "react";
import DOMPurify from "dompurify";

interface Props {
  label: string;
  value: string;
  onChange?: (html: string) => void;
  readOnly?: boolean;
}

const COMMANDS: { cmd: string; label: string; arg?: string }[] = [
  { cmd: "bold", label: "Bold" },
  { cmd: "italic", label: "Italic" },
  { cmd: "underline", label: "Underline" },
  { cmd: "strikeThrough", label: "Strikethrough" },
  { cmd: "insertUnorderedList", label: "Bulleted list" },
  { cmd: "insertOrderedList", label: "Numbered list" },
  { cmd: "indent", label: "Indent" },
  { cmd: "outdent", label: "Outdent" },
  { cmd: "justifyLeft", label: "Align left" },
  { cmd: "justifyCenter", label: "Align center" },
  { cmd: "justifyRight", label: "Align right" },
  { cmd: "justifyFull", label: "Justify" },
  { cmd: "undo", label: "Undo" },
  { cmd: "redo", label: "Redo" },
  { cmd: "removeFormat", label: "Clear formatting" },
];

export function sanitize(html: string) {
  return DOMPurify.sanitize(html, { USE_PROFILES: { html: true } });
}

export function RichTextEditor({ label, value, onChange, readOnly = false }: Props) {
  const ref = useRef<HTMLDivElement>(null);
  const [dirty, setDirty] = useState(false);
  const id = `rte-${label.replace(/\W+/g, "-").toLowerCase()}`;

  const exec = (cmd: string, arg?: string) => {
    ref.current?.focus();
    document.execCommand(cmd, false, arg);
  };

  return (
    <div className="rte">
      <label id={`${id}-label`}>{label}</label>
      {!readOnly && (
        <div role="toolbar" aria-label={`${label} formatting`} className="toolbar">
          <select aria-label="Paragraph style" onChange={(e) => exec("formatBlock", e.target.value)} defaultValue="P">
            <option value="P">Paragraph</option>
            <option value="H1">Heading 1</option>
            <option value="H2">Heading 2</option>
            <option value="H3">Heading 3</option>
          </select>
          <select aria-label="Font family" onChange={(e) => exec("fontName", e.target.value)} defaultValue="Arial">
            <option>Arial</option>
            <option>Times New Roman</option>
            <option>Courier New</option>
          </select>
          <select aria-label="Font size" onChange={(e) => exec("fontSize", e.target.value)} defaultValue="3">
            {[1, 2, 3, 4, 5, 6, 7].map((n) => (
              <option key={n} value={n}>{`Size ${n}`}</option>
            ))}
          </select>
          {COMMANDS.map((c) => (
            <button key={c.cmd} type="button" title={c.label} aria-label={c.label} onClick={() => exec(c.cmd, c.arg)}>
              {c.label}
            </button>
          ))}
          <label>
            Font color <input type="color" onChange={(e) => exec("foreColor", e.target.value)} />
          </label>
          <label>
            Highlight <input type="color" onChange={(e) => exec("hiliteColor", e.target.value)} />
          </label>
          <button
            type="button"
            title="Insert link"
            onClick={() => {
              const url = window.prompt("Link URL (https://...)");
              if (url && /^(https?:|mailto:)/i.test(url)) exec("createLink", url);
            }}
          >
            Link
          </button>
          <button
            type="button"
            title="Insert table"
            onClick={() =>
              exec("insertHTML", "<table border='1'><tbody><tr><td>&nbsp;</td><td>&nbsp;</td></tr><tr><td>&nbsp;</td><td>&nbsp;</td></tr></tbody></table><p></p>")
            }
          >
            Table
          </button>
        </div>
      )}
      <div
        ref={ref}
        id={id}
        role="textbox"
        aria-multiline="true"
        aria-labelledby={`${id}-label`}
        aria-readonly={readOnly}
        contentEditable={!readOnly}
        suppressContentEditableWarning
        spellCheck
        className="editor"
        dangerouslySetInnerHTML={{ __html: sanitize(value) }}
        onInput={() => setDirty(true)}
        onBlur={() => {
          if (ref.current && onChange) {
            onChange(sanitize(ref.current.innerHTML));
            setDirty(false);
          }
        }}
      />
      {dirty && <small role="status">Unsaved changes (saved when the editor loses focus)</small>}
    </div>
  );
}
