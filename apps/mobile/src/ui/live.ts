import { create } from 'zustand';

/** What a value is while a finger turns it. Only the line that says it listens, not the whole page. */
export const useLive = create<{ text: string | undefined }>(() => ({ text: undefined }));

export function showLive(text: string | undefined): void {
  if (useLive.getState().text !== text) useLive.setState({ text });
}
