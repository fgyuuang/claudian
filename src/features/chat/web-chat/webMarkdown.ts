import { htmlToMarkdown } from 'obsidian';

import { normalizeLatexMathDelimiters } from '@/utils/markdownMath';

export function webMessageMarkdown(document: Document, html: string): string {
  // DOMParser uses an inert document. Only converted Markdown leaves this function.
  const parsed = new DOMParser().parseFromString(html, 'text/html');
  const content = parsed.body;
  const formulas = new Map<string, string>();
  for (const annotation of Array.from(content.querySelectorAll('annotation[encoding="application/x-tex"]'))) {
    const math = annotation.closest('.katex, math');
    const latex = annotation.textContent?.trim();
    if (!math || !latex || !content.contains(math)) continue;
    const display = math.closest('.katex-display, [display="block"]');
    const marker = `CLAUDIANMATH${crypto.randomUUID().replace(/-/g, '')}END`;
    formulas.set(marker, display ? `\n\n$$\n${latex}\n$$\n\n` : `$${latex}$`);
    (display ?? math).replaceWith(document.createTextNode(marker));
  }
  content.querySelectorAll('script, style, iframe, object, embed, form, button, svg').forEach(el => el.remove());
  content.querySelectorAll('a, img').forEach(el => {
    const attribute = el.tagName === 'IMG' ? 'src' : 'href';
    const value = el.getAttribute(attribute);
    if (value && !/^https?:\/\//i.test(value)) {
      el.replaceWith(document.createTextNode(el.textContent || el.getAttribute('alt') || '[Open the original conversation for this attachment.]'));
    }
  });
  let markdown = htmlToMarkdown(content);
  for (const [marker, latex] of formulas) markdown = markdown.replace(marker, () => latex);
  return normalizeLatexMathDelimiters(markdown.trim());
}
