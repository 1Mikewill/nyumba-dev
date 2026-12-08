import { describe, it, expect } from 'vitest';
import { opsMatches, opsNotesHtml, opsColumnsHtml } from '../src/js/ops-board.js';

const statuses = [{ id: 'backlog', label: 'Backlog' }, { id: 'done', label: 'Done' }];
const items = [
  { id: 80, title: 'Inspected badge for stays', status: 'backlog', zone_name: 'Stays', kind: 'feature' },
  { id: 8, title: 'Real profile photos', status: 'done', zone_name: 'Agents', kind: 'feature' },
];

describe('ops board search', () => {
  it('matches a number exactly, in the ways people type it, or part of a title', () => {
    for (const query of ['80', 'WI-80', 'wi 80', 'inspected', '']) expect(opsMatches(items[0], query)).toBe(true);
    expect(opsMatches(items[0], '8')).toBe(false);
    expect(opsMatches(items[1], '8')).toBe(true);
  });
});

describe('ops board columns', () => {
  it('shows each number, and folds finished work until asked', () => {
    const folded = opsColumnsHtml(items, statuses);
    expect(folded).toContain('WI-80');
    expect(folded).toContain('Show 1 finished');
    expect(folded).not.toContain('Real profile photos');
    expect(opsColumnsHtml(items, statuses, { showDone: true })).toContain('Real profile photos');
  });

  it('looks inside the folded column when searching', () => {
    const html = opsColumnsHtml(items, statuses, { query: 'profile' });
    expect(html).toContain('Real profile photos');
    expect(html).not.toContain('Inspected badge');
  });

  it('shows notes only on an opened card', () => {
    expect(opsColumnsHtml(items, statuses)).toContain('Read notes');
    const open = opsColumnsHtml(items, statuses, { notesById: new Map([[80, '<div>why it matters</div>']]) });
    expect(open).toContain('Hide notes');
    expect(open).toContain('why it matters');
  });
});

describe('ops board notes', () => {
  it('lists written notes and commits as text, leaving status changes out', () => {
    const html = opsNotesHtml([
      { type: 'status_change', payload: { to: 'done' }, created_at: '2026-12-08' },
      { type: 'comment', payload: { message: 'Trust <script>alert(1)</script>' }, created_at: '2026-12-08' },
      { type: 'commit', payload: { sha: '1234567890abcdef' }, created_at: '2026-12-08' },
    ]);
    expect(html).toContain('Trust &lt;script&gt;');
    expect(html).not.toContain('<script>');
    expect(html).toContain('Commit 1234567');
    expect(html).not.toContain('done');
    expect(opsNotesHtml([])).toContain('No notes on this item yet.');
  });
});
