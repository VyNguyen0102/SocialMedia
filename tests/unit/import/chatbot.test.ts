import { expect, it } from 'vitest';
import {
  buildChatbotPrompt,
  chatbotProblems,
  parseAnswer,
  type ChatbotInput,
} from '../../../src/shared/import/chatbot';
import { IMPORT_COLUMNS } from '../../../src/shared/import/columns';

const input = (values: Partial<ChatbotInput> = {}): ChatbotInput => ({
  ...{ topic: 'summer sale', count: '10', accounts: [], postLanguage: 'en' },
  ...{ startDate: '', endDate: '' },
  ...values,
});

it.each(['en', 'vi'] as const)('TC-1, 11: explains every column (%s)', (language) => {
  const prompt = buildChatbotPrompt(input(), language);
  for (const name of IMPORT_COLUMNS) expect(prompt).toMatch(new RegExp(`^- ${name}: .+`, 'm'));
  expect(prompt).toContain('YYYY-MM-DD HH:mm');
  expect(prompt).toContain("'|'");
  expect(prompt).toContain('\\n');
  expect(prompt).toContain(IMPORT_COLUMNS.join(', '));
});

it('TC-2 to TC-9: puts the values in as typed', () => {
  const full = input({
    ...{ topic: '{{count}} $& deal $1', accounts: ['Shop B', '#sale'], postLanguage: 'vi' },
    ...{ startDate: '2027-01-05', endDate: '2027-01-10' },
  });
  const prompt = buildChatbotPrompt(full, 'en');
  expect(prompt.split('{{count}} $& deal $1')).toHaveLength(2);
  expect(prompt.replace('{{count}}', '')).not.toMatch(/\{\{|\}\}/);
  expect(prompt).toContain('Write all post text in Vietnamese');
  expect(prompt).toContain('character for character: Shop B|#sale');
  expect(prompt).toContain('between 2027-01-05 00:00 and 2027-01-10 23:59');

  const empty = buildChatbotPrompt(input({ topic: ' ' }), 'en');
  expect(empty).toContain('Choose varied topics yourself');
  expect(empty).toContain('Leave the accounts column empty');
  expect(empty).toContain('Leave schedule_time blank');
  expect(empty).not.toContain('23:59');
});

it('TC-6, 10: checks the number and the dates', () => {
  const check = (values: Partial<ChatbotInput>) => chatbotProblems(input(values), '2026-12-29');
  for (const count of ['', '0', '-1', '2.5', '1001'])
    expect(check({ count })).toEqual(['badCount']);
  for (const count of ['1', '10', '1000']) expect(check({ count })).toEqual([]);
  expect(check({ startDate: '2027-01-01' })).toEqual(['oneDate']);
  expect(check({ startDate: '2027-01-02', endDate: '2027-01-01' })).toEqual(['endBeforeStart']);
  expect(check({ startDate: '2026-12-28', endDate: '2027-01-01' })).toEqual(['startInPast']);
});

it('TC-12, 13: reads the answer', () => {
  const header = IMPORT_COLUMNS.join('\t');
  const table = `${header}\nHi\\nyou\t\t\tA\t2027-01-06 09:00\nTwo\t\t\t\t\n`;
  const expected = [
    {
      row: 2,
      cells: {
        text: 'Hi\nyou',
        link: '',
        media: '',
        accounts: 'A',
        schedule_time: '2027-01-06 09:00',
      },
    },
    { row: 3, cells: { text: 'Two', link: '', media: '', accounts: '', schedule_time: '' } },
  ];
  expect(parseAnswer(`Sure!\n\`\`\`tsv\n${table}\`\`\`\nEnjoy`)).toEqual(expected);
  expect(parseAnswer(`Sure!\n${table}\nEnjoy the posts`)).toEqual(expected);
  expect(parseAnswer('text\tlink\tmedia\taccounts\tfoo\na\tb\tc\td\te')).toEqual({
    ...{ code: 'badColumns', missing: ['schedule_time'], unknown: ['foo'] },
  });
  expect(parseAnswer(header)).toEqual({ code: 'noRows' });
});
