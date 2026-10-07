/**
 * --help for the operator scripts the HANDOFF checklist names. Checked before anything else runs:
 * help opens no store, reads no config or key, makes no RPC call and writes nothing but stdout.
 */
export function helpRequested(argv: readonly string[], text: string): boolean {
  if (!argv.includes("--help") && !argv.includes("-h")) return false;
  process.stdout.write(text.endsWith("\n") ? text : `${text}\n`);
  return true;
}
