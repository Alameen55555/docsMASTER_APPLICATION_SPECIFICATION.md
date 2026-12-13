import { useEffect, useRef, useState, type ReactNode } from "react";
import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import { Color, FontFamily, FontSize, LineHeight, TextStyle } from "@tiptap/extension-text-style";
import Highlight from "@tiptap/extension-highlight";
import TextAlign from "@tiptap/extension-text-align";
import Superscript from "@tiptap/extension-superscript";
import Subscript from "@tiptap/extension-subscript";
import { Table, TableCell, TableHeader, TableRow } from "@tiptap/extension-table";
import DOMPurify from "dompurify";
import { ParagraphStyle } from "./paragraphStyle";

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
const SIZES = ["8pt", "9pt", "10pt", "11pt", "12pt", "14pt", "16pt", "18pt", "20pt", "24pt", "28pt", "36pt", "48pt"];
const LINE_SPACINGS = ["1", "1.15", "1.5", "2", "2.5", "3"];
const GAPS = ["0pt", "6pt", "12pt", "18pt"];

// Dropdown button (Word-style ribbon group); closes on outside click or Escape.
function Menu({ label, children }: { label: string; children: (close: () => void) => ReactNode }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", down);
    document.addEventListener("keydown", key);
    return () => { document.removeEventListener("mousedown", down); document.removeEventListener("keydown", key); };
  }, [open]);
  return (
    <div className="menu" ref={ref}>
      <button type="button" aria-haspopup="true" aria-expanded={open} onClick={() => setOpen((o) => !o)}>{label} ▾</button>
      {open && <div className="menu-panel" role="group" aria-label={`${label} options`}>{children(() => setOpen(false))}</div>}
    </div>
  );
}

function Toolbar({ editor, label }: { editor: Editor; label: string }) {
  const btn = (title: string, action: () => void, active = false, disabled = false) => (
    <button key={title} type="button" title={title} aria-label={title} aria-pressed={active} disabled={disabled} onClick={action}>
      {title}
    </button>
  );
  const chain = () => editor.chain().focus();
  // Custom paragraph commands are registered by ParagraphStyle and are not in the typed command map.
  const para = () => chain() as unknown as { changeIndent: (d: number) => { run: () => void }; setParagraphSpacing: (b: string | null, a: string | null) => { run: () => void } };
  const [tableOpen, setTableOpen] = useState(false);
  const [rows, setRows] = useState(3);
  const [cols, setCols] = useState(3);
  const [header, setHeader] = useState(true);
  const clamp = (n: number, max: number) => Math.min(max, Math.max(1, Math.floor(n) || 1));
  const inTable = editor.isActive("table");
  const ts = editor.getAttributes("textStyle") as { fontSize?: string; fontFamily?: string; lineHeight?: string };
  const blockType = editor.isActive("heading") ? "heading" : "paragraph";
  const block = editor.getAttributes(blockType) as { marginTop?: string; marginBottom?: string };
  const inList = editor.isActive("bulletList") || editor.isActive("orderedList");

  return (
    <div role="toolbar" aria-label={`${label} formatting`} className="toolbar rte-toolbar">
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

      <Menu label="Font">{() => (
        <>
          <label>Font
            <select aria-label="Font family" value={ts.fontFamily ?? ""} onChange={(e) => (e.target.value ? chain().setFontFamily(e.target.value).run() : chain().unsetFontFamily().run())}>
              <option value="">Default font</option>
              {FONTS.map((f) => <option key={f}>{f}</option>)}
            </select>
          </label>
          <label>Size
            <select aria-label="Font size" value={ts.fontSize ?? ""} onChange={(e) => (e.target.value ? chain().setFontSize(e.target.value).run() : chain().unsetFontSize().run())}>
              <option value="">Default size</option>
              {SIZES.map((s) => <option key={s}>{s}</option>)}
            </select>
          </label>
          <div className="menu-row">
            {btn("Bold", () => chain().toggleBold().run(), editor.isActive("bold"))}
            {btn("Italic", () => chain().toggleItalic().run(), editor.isActive("italic"))}
            {btn("Underline", () => chain().toggleUnderline().run(), editor.isActive("underline"))}
            {btn("Strikethrough", () => chain().toggleStrike().run(), editor.isActive("strike"))}
            {btn("Superscript", () => chain().toggleSuperscript().run(), editor.isActive("superscript"))}
            {btn("Subscript", () => chain().toggleSubscript().run(), editor.isActive("subscript"))}
          </div>
          <label>Font color <input type="color" aria-label="Font color" onChange={(e) => chain().setColor(e.target.value).run()} /></label>
          <label>Highlight <input type="color" aria-label="Highlight" onChange={(e) => chain().setHighlight({ color: e.target.value }).run()} /></label>
          {btn("Clear formatting", () => chain().unsetAllMarks().clearNodes().run())}
        </>
      )}</Menu>

      <Menu label="Paragraph">{() => (
        <>
          <label>Line spacing
            <select aria-label="Line spacing" value={ts.lineHeight ?? ""} onChange={(e) => (e.target.value ? chain().setLineHeight(e.target.value).run() : chain().unsetLineHeight().run())}>
              <option value="">Default</option>
              {LINE_SPACINGS.map((s) => <option key={s}>{s}</option>)}
            </select>
          </label>
          <label>Space before
            <select aria-label="Space before" value={block.marginTop ?? ""} onChange={(e) => para().setParagraphSpacing(e.target.value || null, block.marginBottom ?? null).run()}>
              <option value="">Default</option>
              {GAPS.map((s) => <option key={s}>{s}</option>)}
            </select>
          </label>
          <label>Space after
            <select aria-label="Space after" value={block.marginBottom ?? ""} onChange={(e) => para().setParagraphSpacing(block.marginTop ?? null, e.target.value || null).run()}>
              <option value="">Default</option>
              {GAPS.map((s) => <option key={s}>{s}</option>)}
            </select>
          </label>
        </>
      )}</Menu>

      <Menu label="Align">{() => (
        <div className="menu-row">
          {btn("Align left", () => chain().setTextAlign("left").run(), editor.isActive({ textAlign: "left" }))}
          {btn("Align center", () => chain().setTextAlign("center").run(), editor.isActive({ textAlign: "center" }))}
          {btn("Align right", () => chain().setTextAlign("right").run(), editor.isActive({ textAlign: "right" }))}
          {btn("Justify", () => chain().setTextAlign("justify").run(), editor.isActive({ textAlign: "justify" }))}
        </div>
      )}</Menu>

      <Menu label="Indent">{() => (
        <>
          <div className="menu-row">
            {btn("Increase indent", () => (inList ? chain().sinkListItem("listItem").run() : para().changeIndent(2).run()))}
            {btn("Decrease indent", () => (inList ? chain().liftListItem("listItem").run() : para().changeIndent(-2).run()))}
          </div>
          <div className="menu-row">
            {btn("Bulleted list", () => chain().toggleBulletList().run(), editor.isActive("bulletList"))}
            {btn("Numbered list", () => chain().toggleOrderedList().run(), editor.isActive("orderedList"))}
          </div>
        </>
      )}</Menu>

      <Menu label="Insert">{(close) => (
        <>
          {btn("Table", () => { setTableOpen((s) => !s); close(); }, tableOpen)}
          {btn("Link", () => {
            const url = window.prompt("Link URL (https://...)");
            close();
            if (url === null) return;
            if (url === "") chain().unsetLink().run();
            else if (/^(https?:|mailto:)/i.test(url)) chain().setLink({ href: url }).run();
          }, editor.isActive("link"))}
          {btn("Horizontal line", () => { chain().setHorizontalRule().run(); close(); })}
          {btn("Quote", () => { chain().toggleBlockquote().run(); close(); }, editor.isActive("blockquote"))}
        </>
      )}</Menu>

      {btn("Undo", () => chain().undo().run())}
      {btn("Redo", () => chain().redo().run())}

      {tableOpen && (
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
      FontSize,
      LineHeight,
      Highlight.configure({ multicolor: true }),
      TextAlign.configure({ types: ["heading", "paragraph"] }),
      Superscript,
      Subscript,
      ParagraphStyle,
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
