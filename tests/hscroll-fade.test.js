import { describe, it, expect } from 'vitest';
import { updateFade } from '../src/js/hscroll-fade.js';

const strip = (scrollWidth, clientWidth, scrollLeft) => ({ scrollWidth, clientWidth, scrollLeft, dataset: {} });

describe('scroll-aware edge fades', () => {
  it('fades nothing when the strip fits', () => {
    const el = strip(600, 600, 0);
    updateFade(el);
    expect(el.dataset.fade).toBeUndefined();
  });

  it('fades only the far side at the start', () => {
    const el = strip(1200, 600, 0);
    updateFade(el);
    expect(el.dataset.fade).toBe('end');
  });

  it('fades both sides in the middle', () => {
    const el = strip(1200, 600, 300);
    updateFade(el);
    expect(el.dataset.fade).toBe('both');
  });

  it('fades only the near side at the end, and clears when it fits again', () => {
    const el = strip(1200, 600, 600);
    updateFade(el);
    expect(el.dataset.fade).toBe('start');
    el.scrollWidth = 600; el.scrollLeft = 0;
    updateFade(el);
    expect(el.dataset.fade).toBeUndefined();
  });
});
