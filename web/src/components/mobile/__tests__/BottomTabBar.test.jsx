import React from 'react';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { render, screen } from '@testing-library/react';
import BottomTabBar, { TAB_BAR_HEIGHT } from '../BottomTabBar.jsx';

// #870: a <button> does not inherit the page font, so the tab labels fell back
// to the user-agent font (Arial in Chromium) instead of Archivo. The real
// fonts.css is loaded so `var(--font-sans)` resolves the way it does in the
// app; its @font-face rules are dropped because jsdom cannot load font files
// and does not need them to compute font-family.
const FONTS_CSS = readFileSync(
  join(import.meta.dirname, '../../../fonts.css'),
  'utf8'
).replace(/@font-face\s*{[^}]*}/g, '');

const LABELS = ['Today', 'Train', 'Progress', 'Body'];

let sheet;
beforeAll(() => {
  sheet = document.createElement('style');
  sheet.textContent = FONTS_CSS;
  document.head.append(sheet);
});
afterAll(() => sheet.remove());

function renderedLabels() {
  render(<BottomTabBar activeTab="today" onTabChange={() => {}} />);
  // Each tab is a button holding an icon span, then the label span.
  return screen
    .getAllByRole('button')
    .map((button) => button.querySelectorAll(':scope > span')[1]);
}

describe('BottomTabBar', () => {
  it('sets every tab label in Archivo (#870, criterion 1)', () => {
    // All four in one assertion, so a failure lists every label's font.
    const seen = renderedLabels().map((label) => [
      label.textContent,
      window.getComputedStyle(label).fontFamily,
    ]);
    expect(seen).toEqual(
      LABELS.map((text) => [text, expect.stringMatching(/^Archivo,/)])
    );
  });

  it('keeps the label size, weight and the 64px bar (#870, criterion 2)', () => {
    const labels = renderedLabels();
    expect(labels).toHaveLength(4);
    for (const label of labels) {
      expect(label).toHaveStyle({ fontSize: '11px', fontWeight: '700' });
    }
    expect(TAB_BAR_HEIGHT).toBe(64);
    for (const button of screen.getAllByRole('button')) {
      expect(button).toHaveStyle({ height: '64px' });
    }
  });
});
