import { describe, expect, it } from 'vitest';
import { AuthError, DriveError } from '../drive/client';
import { friendlyError } from './friendly';

describe('friendlyError', () => {
  it('explains the common failures in plain words', () => {
    expect(friendlyError(new TypeError('Failed to fetch'))).toMatch(/Couldn't reach Google Drive.*safe on this device/);
    expect(friendlyError(new AuthError())).toMatch(/sign in again/);
    expect(friendlyError(new DriveError('Drive API 403: The user\'s Drive storage quota has been exceeded. storageQuotaExceeded', 403))).toMatch(/Drive is full/);
    expect(friendlyError(new DriveError('Drive API 404: File not found', 404))).toMatch(/no longer in Google Drive/);
    expect(friendlyError(new DriveError('Drive API 503: x', 503))).toMatch(/Trying again shortly/);
    expect(friendlyError(new DriveError('Drive API 400: Bad Request', 400))).toMatch(/Something went wrong/);
  });
  it('keeps messages that are already readable', () => {
    expect(friendlyError(new Error('The section this page was in no longer exists.'))).toBe('The section this page was in no longer exists.');
  });
});
