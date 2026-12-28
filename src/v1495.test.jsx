import { afterEach, describe, expect, it, vi } from 'vitest';
import { deliver, shareFile } from './export/exports.js';
import { getState, setPendingShare } from './store.js';

const file = () => new File(['x'], 'moss-crepe-spec.pdf', { type: 'application/pdf' });

function mockShare(share) {
  Object.defineProperty(navigator, 'canShare', { value: () => true, configurable: true });
  Object.defineProperty(navigator, 'share', { value: share, configurable: true });
}

afterEach(() => {
  delete navigator.canShare;
  delete navigator.share;
  setPendingShare(null);
});

describe('1.49.5: a shared file goes out once', () => {
  it('hands over the file alone: a title would be a second item on an iPhone', async () => {
    const share = vi.fn(async () => {});
    mockShare(share);
    await deliver(new Blob(['x'], { type: 'application/pdf' }), 'moss-crepe-spec.pdf');
    expect(share).toHaveBeenCalledTimes(1);
    expect(Object.keys(share.mock.calls[0][0])).toEqual(['files']);
    expect(share.mock.calls[0][0].files.map((f) => f.name)).toEqual(['moss-crepe-spec.pdf']);
  });

  it('does the same on the second tap, when the phone let the first one lapse', async () => {
    const share = vi.fn().mockRejectedValueOnce(Object.assign(new Error('late'), { name: 'NotAllowedError' })).mockResolvedValue();
    mockShare(share);
    const f = file();
    expect(await shareFile(f)).toBe(false);
    expect(getState().pendingShare).toEqual({ file: f });
    expect(await shareFile(getState().pendingShare.file)).toBe(true);
    expect(share.mock.calls.map(([d]) => Object.keys(d))).toEqual([['files'], ['files']]);
  });
});
