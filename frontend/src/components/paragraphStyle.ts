import { Extension } from "@tiptap/core";

const TYPES = ["paragraph", "heading"];
const LEN = /^\d{1,3}(\.\d+)?(px|pt|rem|em)$/;
const attr = (name: string, css: string) => ({
  default: null,
  parseHTML: (el: HTMLElement) => {
    const v = (el.style as unknown as Record<string, string>)[name];
    return v && LEN.test(v) ? v : null;
  },
  renderHTML: (attrs: Record<string, string | null>) => (attrs[name] ? { style: `${css}: ${attrs[name]}` } : {}),
});

// Paragraph-level indent (left margin) and space before/after, stored as inline styles on paragraphs and headings.
export const ParagraphStyle = Extension.create({
  name: "paragraphStyle",
  addGlobalAttributes() {
    return [{
      types: TYPES,
      attributes: {
        marginLeft: attr("marginLeft", "margin-left"),
        marginTop: attr("marginTop", "margin-top"),
        marginBottom: attr("marginBottom", "margin-bottom"),
      },
    }];
  },
  addCommands() {
    const target = (editor: { isActive: (n: string) => boolean }) => (editor.isActive("heading") ? "heading" : "paragraph");
    return {
      changeIndent: (delta: number) => ({ editor, chain }: { editor: any; chain: () => any }) => {
        const t = target(editor);
        const cur = parseFloat(editor.getAttributes(t).marginLeft ?? "0") || 0;
        const next = Math.max(0, Math.min(10, cur + delta));
        return chain().updateAttributes(t, { marginLeft: next ? `${next}em` : null }).run();
      },
      setParagraphSpacing: (before: string | null, after: string | null) => ({ editor, chain }: { editor: any; chain: () => any }) =>
        chain().updateAttributes(target(editor), { marginTop: before, marginBottom: after }).run(),
    } as never;
  },
});
