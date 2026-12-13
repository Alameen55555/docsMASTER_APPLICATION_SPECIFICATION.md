import sanitizeHtml from "sanitize-html";

const LENGTH = /^\d{1,3}(\.\d+)?(px|pt|rem|em)$/;
const COLOR = [/^#[0-9a-f]{3,8}$/i, /^rgb\(\s*\d+\s*,\s*\d+\s*,\s*\d+\s*\)$/i];

// Allow-list matching what the editor can produce; everything else (scripts, handlers, javascript: URLs) is removed.
export function sanitizeRich(html: string): string {
  return sanitizeHtml(html, {
    allowedTags: [
      "p", "br", "h1", "h2", "h3", "strong", "b", "em", "i", "u", "s", "ul", "ol", "li", "a", "blockquote", "code", "pre", "hr",
      "table", "thead", "tbody", "tr", "th", "td", "colgroup", "col", "span", "mark", "sup", "sub",
    ],
    allowedAttributes: {
      a: ["href", "title", "target", "rel"],
      th: ["colspan", "rowspan"],
      td: ["colspan", "rowspan"],
      "*": ["style"],
    },
    allowedStyles: {
      "*": {
        color: COLOR,
        "background-color": COLOR,
        "text-align": [/^(left|right|center|justify)$/],
        "font-family": [/^[\w\s,"'-]+$/],
        "font-size": [LENGTH],
        "line-height": [/^\d(\.\d+)?$/, LENGTH],
        "margin-left": [LENGTH],
        "margin-top": [LENGTH],
        "margin-bottom": [LENGTH],
      },
    },
    allowedSchemes: ["http", "https", "mailto"],
    allowProtocolRelative: false,
    transformTags: { a: sanitizeHtml.simpleTransform("a", { rel: "noopener noreferrer" }) },
  });
}
