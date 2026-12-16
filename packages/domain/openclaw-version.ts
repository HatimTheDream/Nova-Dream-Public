/** Regular stable discovery only. OpenClaw correction numbers follow the
 * corresponding base release, unlike SemVer prereleases. Patches above 32
 * belong to extended-stable. See docs.openclaw.ai/install/development-channels.
 * This is never evidence of runtime, protocol or installer compatibility. */
export function regularOpenClawVersion(value: string): readonly number[] | undefined {
  if (typeof value !== 'string' || value.length > 24) return;
  const match = /^v?([1-9]\d{3})\.([1-9]|1[0-2])\.([1-9]|[12]\d|3[0-2])(?:-([1-9]\d{0,5}))?$/.exec(value);
  if (!match) return;
  return [Number(match[1]), Number(match[2]), Number(match[3]), Number(match[4] ?? 0)];
}

export function newerAgentVersion(candidate: string, installed: string): boolean {
  const a = regularOpenClawVersion(candidate), b = regularOpenClawVersion(installed);
  if (!a || !b) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
}

export function regularOpenClawNotes(version: string) {
  if (!regularOpenClawVersion(version) || version.startsWith('v')) return;
  return `https://github.com/openclaw/openclaw/releases/tag/v${version}`;
}
