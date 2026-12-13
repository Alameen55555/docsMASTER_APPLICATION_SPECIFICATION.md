import { useEffect, useState } from "react";
import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { Color, FontFamily, TextStyle } from "@tiptap/extension-text-style";
import Highlight from "@tiptap/extension-highlight";
import TextAlign from "@tiptap/extension-text-align";
import { Table, TableCell, TableHeader, TableRow } from "@tiptap/extension-table";
import DOMPurify from "dompurify";

interface Props {
  label: string;
  value: string;
  onChange?: (html: string) => void;
  readOnly?: boolean;
}

export function sanitize(html: string) {
  return DOMPurify.sanitize(html, { USE_PROFILES: { html: true } });
}

const FONTS = ["Arial", "Times New Roman", "Courier New", "Georgia", "Verdana"];

function Toolbar({ editor, label }: { editor: Editor; label: string }) {
  const btn = (title: string, action: () => void, active = false, disabled = false) => (
    <button key={title} type="button" title={title} aria-label={title} aria-pressed={active} disabled={disabled} onClick={action}>
      {title}
    </button>
  );
  const chain = () => editor.chain().focus();
  const [setup, setSetup] = useState(false);
  const [rows, setRows] = useState(3);
  const [cols, setCols] = useState(3);
  const [header, setHeader] = useState(true);
  const clamp = (n: number, max: number) => Math.min(max, Math.max(1, Math.floor(n) || 1));
  const inTable = editor.isActive("table");
  return (
    <div role="toolbar" aria-label={`${label} formatting`} className="toolbar">
      <select
        aria-label="Paragraph style"
        value={[1, 2, 3].find((l) => editor.isActive("heading", { level: l })) ?? 0}
        onChange={(e) => {
          const l = Number(e.target.value);
          if (l === 0) chain().setParagraph().run();
          else chain().toggleHeading({ level: l as 1 | 2 | 3 }).run();
        }}
      >
        <option value={0}>Paragraph</option>
        <option value={1}>Heading 1</option>
        <option value={2}>Heading 2</option>
        <option value={3}>Heading 3</option>
      </select>
      <select
        aria-label="Font family"
        defaultValue=""
        onChange={(e) => (e.target.value ? chain().setFontFamily(e.target.value).run() : chain().unsetFontFamily().run())}
      >
        <option value="">Default font</option>
        {FONTS.map((f) => <option key={f}>{f}</option>)}
      </select>
      {btn("Bold", () => chain().toggleBold().run(), editor.isActive("bold"))}
      {btn("Italic", () => chain().toggleItalic().run(), editor.isActive("italic"))}
      {btn("Underline", () => chain().toggleUnderline().run(), editor.isActive("underline"))}
      {btn("Strikethrough", () => chain().toggleStrike().run(), editor.isActive("strike"))}
      {btn("Bulleted list", () => chain().toggleBulletList().run(), editor.isActive("bulletList"))}
      {btn("Numbered list", () => chain().toggleOrderedList().run(), editor.isActive("orderedList"))}
      {btn("Indent", () => chain().sinkListItem("listItem").run())}
      {btn("Outdent", () => chain().liftListItem("listItem").run())}
      {btn("Align left", () => chain().setTextAlign("left").run())}
      {btn("Align center", () => chain().setTextAlign("center").run())}
      {btn("Align right", () => chain().setTextAlign("right").run())}
      {btn("Justify", () => chain().setTextAlign("justify").run())}
      {btn("Undo", () => chain().undo().run())}
      {btn("Redo", () => chain().redo().run())}
      {btn("Clear formatting", () => chain().unsetAllMarks().clearNodes().run())}
      <label>
        Font color <input type="color" onChange={(e) => chain().setColor(e.target.value).run()} />
      </label>
      <label>
        Highlight <input type="color" onChange={(e) => chain().setHighlight({ color: e.target.value }).run()} />
      </label>
      {btn("Link", () => {
        const url = window.prompt("Link URL (https://...)");
        if (url === null) return;
        if (url === "") chain().unsetLink().run();
        else if (/^(https?:|mailto:)/i.test(url)) chain().setLink({ href: url }).run();
      }, editor.isActive("link"))}
      {btn("Table", () => setSetup((s) => !s), setup)}
      {setup && (
        <div className="table-panel" role="group" aria-label="Table options">
        <span className="table-setup" role="group" aria-label="Table size">
          <label>Rows <input type="number" min={1} max={50} value={rows} onChange={(e) => setRows(clamp(e.target.valueAsNumber, 50))} /></label>
          <label>Columns <input type="number" min={1} max={20} value={cols} onChange={(e) => setCols(clamp(e.target.valueAsNumber, 20))} /></label>
          <label><input type="checkbox" checked={header} onChange={(e) => setHeader(e.target.checked)} /> Header row</label>
          <button type="button" onClick={() => { chain().insertTable({ rows, cols, withHeaderRow: header }).run(); }}>Insert table</button>
        </span>
      <span className="table-tools" role="group" aria-label="Table tools" title={inTable ? undefined : "Click inside a table to use these"}>
        {btn("Add column", () => chain().addColumnAfter().run(), false, !inTable)}
        {btn("Add row", () => chain().addRowAfter().run(), false, !inTable)}
        {btn("Delete column", () => chain().deleteColumn().run(), false, !inTable)}
        {btn("Delete row", () => chain().deleteRow().run(), false, !inTable)}
        {btn("Delete table", () => chain().deleteTable().run(), false, !inTable)}
      </span>
        </div>
      )}
    </div>
  );
}

export function RichTextEditor({ label, value, onChange, readOnly = false }: Props) {
  const id = `rte-${label.replace(/\W+/g, "-").toLowerCase()}`;
  const editor = useEditor({
    extensions: [
      StarterKit.configure({ link: { openOnClick: false, autolink: false, protocols: ["http", "https", "mailto"] } }),
      TextStyle,
      Color,
      FontFamily,
      Highlight.configure({ multicolor: true }),
      TextAlign.configure({ types: ["heading", "paragraph"] }),
      Table,
      TableRow,
      TableHeader,
      TableCell,
    ],
    content: sanitize(value),
    editable: !readOnly,
    shouldRerenderOnTransaction: true,
    editorProps: { attributes: { id, role: "textbox", "aria-multiline": "true", "aria-label": label, class: "editor" } },
    onUpdate: ({ editor: e }) => onChange?.(e.getHTML()),
  });

  useEffect(() => {
    editor?.setEditable(!readOnly);
  }, [editor, readOnly]);

  // Sync externally supplied content (template applied, conflict reload) without echoing it back.
  useEffect(() => {
    if (editor && value !== editor.getHTML()) editor.commands.setContent(sanitize(value), { emitUpdate: false });
  }, [editor, value]);

  return (
    <div className="rte">
      <label htmlFor={id}>{label}</label>
      {editor && !readOnly && <Toolbar editor={editor} label={label} />}
      <EditorContent editor={editor} />
    </div>
  );
}
