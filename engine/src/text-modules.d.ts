// Markdown imported `with { type: "text" }` (the skill files): Bun inlines it as a string.
declare module "*.md" {
	const text: string;
	export default text;
}
