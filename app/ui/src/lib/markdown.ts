// Model output → sanitised HTML. Model text is untrusted: everything goes through DOMPurify,
// links open externally (handled by the caller), and no raw HTML from the model survives.
import DOMPurify from "dompurify";
import { Marked } from "marked";

const marked = new Marked({
	gfm: true,
	breaks: false,
	async: false,
	renderer: {
		// Pictures aren't loaded in the bar (privacy and CSP), but they shouldn't vanish either:
		// show the alt text as a link to the picture.
		image({ href, text }) {
			const label = escapeHtml(text.trim() || "Picture");
			return /^https?:\/\//i.test(href) ? `<a href="${escapeHtml(href)}">${label}</a>` : `<span>${label}</span>`;
		},
	},
});

function escapeHtml(value: string): string {
	return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export function renderMarkdown(text: string): string {
	const html = marked.parse(text) as string;
	return DOMPurify.sanitize(html, {
		USE_PROFILES: { html: true },
		FORBID_TAGS: ["style", "img", "iframe", "form", "input", "button"],
		FORBID_ATTR: ["style"],
	});
}
