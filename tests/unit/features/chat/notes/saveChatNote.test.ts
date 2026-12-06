import { formatChatNote } from '@/features/chat/notes/saveChatNote';

it('preserves the question and source, normalizes formulas, and keeps literal LaTeX in code', () => {
  const answer = 'Result \\(y\\)\n\n\\[\n\\frac{1}{2}\n\\]\n\n```tex\n\\(literal\\)\n```';
  expect(formatChatNote(answer, 'Find \\(x\\)', 'https://chatgpt.com/c/example')).toBe(
    '[Open original conversation](https://chatgpt.com/c/example)\n\n'
    + '## Question\n\nFind $x$\n\n## Answer\n\n'
    + 'Result $y$\n\n$$\n\\frac{1}{2}\n$$\n\n```tex\n\\(literal\\)\n```\n',
  );
});
