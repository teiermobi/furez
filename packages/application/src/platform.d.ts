/** Timers: present in Node and Electron; declared here so the package needs neither DOM nor Node typings. */
declare function setTimeout(callback: () => void, milliseconds: number): unknown;
