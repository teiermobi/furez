import { describe, expect, it } from 'vitest';
import { errand, LONG_AWAY_MS, nextVisit, NOBODY, type VisitEvent, type VisitInput } from './visit';

const after = (...events: VisitEvent[]) => events.reduce(nextVisit, NOBODY);
const closed: VisitInput = { front: true, ready: true, stage: 'closed', fetching: false };
const open: VisitInput = { ...closed, stage: 'open' };
const came: VisitEvent = { is: 'came' };
const left: VisitEvent = { is: 'left', toCamera: false };

describe('the photos', () => {
  it('open for somebody who comes to their page, and for nobody else', () => {
    expect(errand(NOBODY, closed)).toBeUndefined();
    expect(errand(after(came), closed)).toBe('open');
    expect(errand(after(came), open)).toBeUndefined();
  });

  it('wait for a camera that is busy or not paired yet, and for an app in the background', () => {
    expect(errand(after(came), { ...closed, ready: false })).toBeUndefined();
    expect(errand(after(came), { ...closed, front: false })).toBeUndefined();
  });

  it('stay for a while when somebody goes to another page, and close then', () => {
    expect(errand(after(came, left), open)).toBeUndefined();
    expect(errand(after(came, left, { is: 'gone' }), open)).toBe('close');
    expect(errand(after(came, left, came, { is: 'gone' }), open)).toBeUndefined();
    // Nothing opens for somebody who has just left.
    expect(errand(after(came, left), closed)).toBeUndefined();
  });

  it('ask nobody for anything who has gone to another page before they were open', () => {
    for (const stage of ['bluetooth', 'away', 'network', 'permit', 'camera', 'confirm'] as const) {
      expect(errand(after(came, left), { ...open, stage })).toBe('close');
      expect(errand(after(came), { ...open, stage })).toBeUndefined();
    }
    expect(errand(after(came, left), { ...open, stage: 'resting' })).toBeUndefined();
  });

  it('close at once for the page that needs the camera for itself, but not in the middle of a picture', () => {
    const visit = after(came, { is: 'left', toCamera: true });
    expect(errand(visit, { ...open, fetching: true })).toBeUndefined();
    expect(errand(visit, open)).toBe('close');
  });

  it('do not open again when somebody has closed them, until they come back', () => {
    const visit = after(came, { is: 'ended' });
    expect(errand(visit, closed)).toBeUndefined();
    expect(errand(nextVisit(visit, came), closed)).toBe('open');
  });

  it('open again when the camera has new ones, and not when something is wrong', () => {
    expect(errand(after(came, { is: 'lost' }), closed)).toBe('open');
    const failed = after(came, { is: 'failed', kind: 'NETWORK_FAILED' });
    expect(errand(failed, closed)).toBeUndefined();
    expect(errand(nextVisit(failed, { is: 'front', away: 0 }), closed)).toBeUndefined();
  });

  it('open when Bluetooth was switched on in the meantime', () => {
    const visit = after(came, { is: 'failed', kind: 'BLUETOOTH_OFF' });
    expect(errand(visit, closed)).toBeUndefined();
    expect(errand(nextVisit(visit, { is: 'heard' }), closed)).toBe('open');
    // Nothing is opened for that reason when something else was wrong.
    expect(errand(after(came, { is: 'ended' }, { is: 'heard' }), closed)).toBeUndefined();
  });

  it('go on after a moment in another app, and not the next day', () => {
    expect(errand(after(came, { is: 'front', away: 60_000 }), closed)).toBe('open');
    expect(errand(after(came, { is: 'front', away: LONG_AWAY_MS + 1 }), closed)).toBeUndefined();
  });
});
