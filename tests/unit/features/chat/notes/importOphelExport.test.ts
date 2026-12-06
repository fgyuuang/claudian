import { strToU8, zipSync } from 'fflate';

import { readOphelPackage } from '@/features/chat/notes/importOphelExport';

it('keeps the Markdown and attachment paths from an Ophel archive', () => {
  const files = { 'note.md': strToU8('![](images/plot.png)'), 'images/plot.png': Uint8Array.of(3, 1, 4) };
  expect(readOphelPackage(zipSync(files))).toEqual(files);
});

it.each(['../outside.md', 'C:/outside.md', 'images/../bad.md', 'aux.md'])('rejects unsafe archive entry %s', name => {
  expect(() => readOphelPackage(zipSync({ [name]: strToU8('Unsafe') }))).toThrow('Invalid or duplicate archive entry');
});
