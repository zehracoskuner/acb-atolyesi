import { describe, expect, it, vi } from 'vitest';
import { defaultResultAppearance, plainResultTheme, resolveResultTheme, resultAppearance, resultCoverFrame, resultMotionAllowed,
  resultShareFrame, resultThemeAvailable, resultThemeInventory, resultThemes } from '../../shared/liveWritingResultThemes.js';
import { mountResultMotion, watchResultMotion } from '../../shared/liveWritingResultMotion.js';

const rain = 'yagmur-sokagi';
const snow = 'kar-gecesi';
const files = {
  [rain]: { web: { still: 'still', motion: 'motion' }, share: { '4x5': 'frame' } },
  [snow]: { mobile: { preview: 'preview', motion: 'motion' } },
};

describe('result themes', () => {
  it('requires a local still for each platform and keeps the existing default', () => {
    expect(resultThemeAvailable(plainResultTheme, 'mobile', files)).toBe(true);
    expect(resultThemeAvailable(rain, undefined, files)).toBe(true);
    expect(resultThemeAvailable(rain, 'web', files)).toBe(true);
    expect(resultThemeAvailable(rain, 'mobile', files)).toBe(false);
    expect(resultThemeAvailable(snow, 'mobile', files)).toBe(false);
    const available = id => resultThemeAvailable(id, 'web', files);
    expect(resolveResultTheme(defaultResultAppearance, rain, available)).toBe(rain);
    expect(resolveResultTheme({ themeId: 'plain' }, rain, available)).toBe('plain');
    expect(resolveResultTheme({ themeId: snow }, rain, available)).toBe('plain');
    expect(resolveResultTheme({ themeId: rain }, null, () => false)).toBe('plain');
    expect(resultAppearance({ themeId: 'https://example.invalid/still', motion: false })).toEqual({ themeId: null, motion: false });
  });

  it('reports the inventory separately from the share frame and keeps focal crops in bounds', () => {
    const inventory = resultThemeInventory(files);
    expect(inventory.map(row => row.id)).toEqual(resultThemes.map(theme => theme.id).filter(id => id !== plainResultTheme));
    expect(inventory.find(row => row.id === rain)).toEqual({ id: rain,
      web: { still: true, preview: false, motion: true },
      mobile: { still: false, preview: false, motion: false }, share: ['4x5'] });
    expect(resultShareFrame(rain, '4x5', files)).toBe('frame');
    expect(resultShareFrame(rain, '9x16', files)).toBeNull();
    expect(resultCoverFrame(400, 800, 1080, 1920, [.25, .5])).toEqual({ width: 450, height: 800, left: -12.5, top: 0 });
    expect(resultCoverFrame(0, 800, 1080, 1920, [.5, .5])).toBeNull();
  });
});

function browserFixture() {
  const doc = new EventTarget();
  const win = new EventTarget();
  const media = Object.assign(new EventTarget(), { matches: false });
  win.matchMedia = vi.fn(() => media);
  doc.defaultView = win;
  doc.hidden = false;
  const videos = [];
  const container = { ownerDocument: doc, appendChild(video) { video.parentNode = this; } };
  doc.createElement = vi.fn(() => {
    const video = Object.assign(new EventTarget(), {
      style: { opacity: '0' }, canPlayType: vi.fn(() => 'probably'), setAttribute: vi.fn(), pause: vi.fn(),
      load: vi.fn(), play: vi.fn(async () => {}), remove() { this.parentNode = null; },
      removeAttribute(name) { delete this[name]; },
    });
    videos.push(video);
    return video;
  });
  return { doc, win, media, videos, container };
}

describe('result motion fallback', () => {
  const allowed = { stillReady: true, hasMotion: true, motion: true, active: true, reduced: false };
  it.each([{ motion: false }, { active: false }, { reduced: true }, { stillReady: false }, { hasMotion: false }])(
    'keeps the still when %j', override => {
      expect(resultMotionAllowed({ ...allowed, ...override })).toBe(false);
    });

  it('shows only playing video, releases a broken file and honors visibility, reduced motion and cleanup', () => {
    const { doc, win, media, videos, container } = browserFixture();
    const stop = watchResultMotion(container, '/fixture.mp4', 'mp4', '50% 40%',
      (active, reduced) => resultMotionAllowed({ ...allowed, active, reduced }));
    const first = videos[0];
    expect(first).toMatchObject({ muted: true, loop: true, playsInline: true, src: '/fixture.mp4' });
    expect(first.style.opacity).toBe('0');
    first.dispatchEvent(new Event('playing'));
    expect(first.style.opacity).toBe('1');
    first.dispatchEvent(new Event('waiting'));
    expect(first.style.opacity).toBe('0');
    first.dispatchEvent(new Event('error'));
    expect(first).not.toHaveProperty('src');
    expect(first.pause).toHaveBeenCalledOnce();
    expect(first.load).toHaveBeenCalledOnce();
    doc.hidden = true;
    doc.dispatchEvent(new Event('visibilitychange'));
    expect(videos).toHaveLength(1);
    media.matches = true;
    doc.hidden = false;
    doc.dispatchEvent(new Event('visibilitychange'));
    expect(videos).toHaveLength(1);
    media.matches = false;
    media.dispatchEvent(new Event('change'));
    expect(videos).toHaveLength(2);
    win.dispatchEvent(new Event('pagehide'));
    expect(videos[1].parentNode).toBeNull();
    win.dispatchEvent(new Event('pageshow'));
    expect(videos).toHaveLength(3);
    stop();
    expect(videos[2].parentNode).toBeNull();
    doc.dispatchEvent(new Event('visibilitychange'));
    expect(videos).toHaveLength(3);
  });

  it('leaves the still in place if the browser cannot start a video', async () => {
    const { doc, container, videos } = browserFixture();
    const create = doc.createElement.getMockImplementation();
    doc.createElement.mockImplementation(() => {
      const video = create();
      video.play.mockRejectedValue(new Error('fixture autoplay denied'));
      return video;
    });
    mountResultMotion(container, '/fixture.webm', 'webm');
    await Promise.resolve();
    expect(videos[0].parentNode).toBeNull();
  });
});
