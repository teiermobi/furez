/** A recipe opened with the app (AirDrop, Files, Mail) arrives as the address of a file: it goes to the import. */
export function redirectSystemPath({ path }: { path: string }): string {
  return /^(file|content):/i.test(path) ? `/add?file=${encodeURIComponent(path)}` : path;
}
