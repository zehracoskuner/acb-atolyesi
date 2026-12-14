import { beforeEach, describe, expect, it, vi } from 'vitest';
import { openResultShare, saveResultGallery } from '../src/resultExportNativeActions';

const native = vi.hoisted(() => ({
  platform: 'ios', permission: vi.fn(), save: vi.fn(), create: vi.fn(), available: vi.fn(), share: vi.fn(),
}));
vi.mock('react-native', () => ({ AppState: { currentState: 'active' }, Platform: { get OS() { return native.platform; } } }));
vi.mock('expo-media-library', () => ({ requestPermissionsAsync: native.permission, saveToLibraryAsync: native.save }));
vi.mock('expo-media-library/next', () => ({ Asset: { create: native.create } }));
vi.mock('expo-sharing', () => ({ isAvailableAsync: native.available, shareAsync: native.share }));

const image = { name: 'etkinlik-hatirasi.png', url: 'file:///local/event.png', width: 1080, height: 1920 };

describe('native result PNG delivery', () => {
  beforeEach(() => { vi.resetAllMocks(); native.platform = 'ios'; });

  it('offers saving in Files if permission to add a photo is denied', async () => {
    native.permission.mockResolvedValue({ granted: false });
    await expect(saveResultGallery([image], vi.fn())).rejects.toThrow('PNG’yi Dosyalar’a kaydedebilirsin');
    expect(native.permission).toHaveBeenCalledWith(true);
    expect(native.save).not.toHaveBeenCalled();
  });

  it('checks the result after the permission prompt and before writing', async () => {
    native.permission.mockResolvedValue({ granted: true });
    await expect(saveResultGallery([image], vi.fn().mockRejectedValue(new Error('Sonuç değişti')))).rejects.toThrow('Sonuç değişti');
    expect(native.save).not.toHaveBeenCalled();
  });

  it('adds to the Android gallery without asking to read photos', async () => {
    native.platform = 'android';
    const verify = vi.fn();
    await expect(saveResultGallery([image], verify)).resolves.toBe('PNG galeriye kaydedildi.');
    expect(native.permission).not.toHaveBeenCalled();
    expect(verify).toHaveBeenCalledBefore(native.create);
    expect(native.create).toHaveBeenCalledWith(image.url);
  });

  it('hands off a PNG and makes no publication claim when the sheet closes', async () => {
    native.available.mockResolvedValue(true);
    native.share.mockResolvedValue(undefined);
    const verify = vi.fn();
    await expect(openResultShare(image, verify)).resolves.toBeUndefined();
    expect(verify).toHaveBeenCalledBefore(native.share);
    expect(native.share).toHaveBeenCalledWith(image.url, expect.objectContaining({ mimeType: 'image/png', UTI: 'public.png' }));
  });
});
