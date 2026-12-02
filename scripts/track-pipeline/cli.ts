export function getArgument(name: string): string | undefined {
  const index = process.argv.indexOf(`--${name}`);
  return index >= 0 ? process.argv[index + 1] : undefined;
}

export function hasFlag(name: string): boolean {
  return process.argv.includes(`--${name}`);
}

export function getCircuitArgument(fallback?: string): string {
  const circuitId = getArgument('circuit') ?? fallback;
  if (!circuitId) throw new Error('Usage: --circuit <circuit_id>');
  return circuitId;
}
