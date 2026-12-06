import { Menu, setIcon } from 'obsidian';

const FORMATTING = 'Write in Simplified Chinese unless requested otherwise. Use Obsidian Markdown, with $...$ for inline math and $$ on separate lines for display math. Keep citations and links verifiable. Return a draft in chat for review without changing any files.';

export function formatObsidianPrompt(prompt: string): string {
  return `${prompt}\n\n${FORMATTING}`;
}

export const OBSIDIAN_PROMPTS = [
  {
    label: '论文精读 / Read paper',
    prompt: 'Read the linked paper or the selected passage. Summarize the research question, assumptions, method, evidence, and limitations. For each key finding cite the section, figure, theorem, or page if identifiable. Mark missing evidence.',
  },
  {
    label: '公式推导 / Derive formula',
    prompt: 'Derive the selected formula from the preceding definitions. Define every symbol, state the assumptions, and explain each nontrivial step. Leave unresolved steps explicit. End with a check using a simple case or units when applicable.',
  },
  {
    label: '整理学习笔记 / Draft study note',
    prompt: 'Turn the linked note or selected text into a study note with the main claim, definitions, a worked example, open questions, and source references. Preserve existing wiki links and list suggested links separately when their targets are unverified.',
  },
  {
    label: '题目复盘 / Review solution',
    prompt: 'Review the linked problem and my solution. Identify the first gap or error and explain why it matters. Give a corrected argument, a brief review checklist, and one related practice question. Distinguish facts in the source from your suggestions.',
  },
] as const;

export function addObsidianPromptMenu(parent: HTMLElement, insert: (prompt: string) => void): void {
  const button = parent.createEl('button', {
    attr: { type: 'button', 'aria-label': 'Obsidian prompts', 'aria-haspopup': 'menu' },
  });
  setIcon(button, 'list-plus');
  button.addEventListener('click', () => {
    const menu = new Menu();
    for (const { label, prompt } of OBSIDIAN_PROMPTS) {
      menu.addItem(item => item.setTitle(label).onClick(() => insert(formatObsidianPrompt(prompt))));
    }
    const rect = button.getBoundingClientRect();
    menu.showAtPosition({ x: rect.left, y: rect.top });
  });
}
