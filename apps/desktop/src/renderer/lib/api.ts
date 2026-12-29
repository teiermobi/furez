import { useEffect } from 'react';
import type { AppError, Channel, EventName, Events, Input, Outputs, Reply } from '../../shared/api';

/** An error from main, carried through TanStack Query. */
export class AppFailure extends Error {
  constructor(readonly error: AppError) {
    super(error.message);
  }
}

/** Calls main. Resolves with the value or throws AppFailure (for queries and mutations). */
export async function call<C extends Channel>(
  channel: C,
  ...input: Input<C> extends undefined ? [] : [Input<C>]
): Promise<Outputs[C]> {
  const reply = (await window.frs.invoke(channel, input[0])) as Reply<Outputs[C]>;
  if (!reply.ok) throw new AppFailure(reply.error);
  return reply.value;
}

/** Same, but returns the reply instead of throwing: for flows that show the error in place. */
export async function attempt<C extends Channel>(
  channel: C,
  ...input: Input<C> extends undefined ? [] : [Input<C>]
): Promise<Reply<Outputs[C]>> {
  return (await window.frs.invoke(channel, input[0])) as Reply<Outputs[C]>;
}

export function useEvent<E extends EventName>(name: E, listener: (payload: Events[E]) => void): void {
  useEffect(
    () =>
      window.frs.on(name, (payload) => {
        listener(payload as Events[E]);
      }),
    [name, listener],
  );
}

export function errorText(error: unknown): string {
  if (error instanceof AppFailure) return error.error.message;
  if (error instanceof Error) return error.message;
  return 'Unbekannter Fehler';
}

export function pathsOf(files: FileList | readonly File[]): string[] {
  return Array.from(files, (file) => window.frs.pathForFile(file)).filter(Boolean);
}
