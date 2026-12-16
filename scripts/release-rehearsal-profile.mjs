/** Select a completion reader from the authenticated running build before
 * maintenance. A missing receipt is never a signal to try another reader. */
import { isDeepStrictEqual as same } from 'node:util';
import { RETAINED_BINDINGS_STARTUP_HELPERS, startupQualificationMarker } from './release-delivery-startup-retained.mjs';

// The pinned installer's observes_prior_capture() is specific to 2.28.39.
// Add a build only after checking both the producer and its stopped source.
// This table alone cannot qualify a new target or a helper family.
export const retainedPriors = Object.freeze({
  '2.28.39': Object.freeze({ build: '1.0.412', reader: 'capture' }),
  '2.28.50': Object.freeze({ build: '1.0.423', reader: 'ordinary' }),
  '2.29.0': Object.freeze({ build: '1.0.424', reader: 'ordinary' }),
  '2.36.4': Object.freeze({ build: '1.0.445', reader: 'ordinary' }),
  '2.36.5': Object.freeze({ build: '1.0.446', reader: 'ordinary' }),
  '2.42.1': Object.freeze({ build: '1.0.481', reader: 'ordinary' }),
});

function requireProfile(profile) {
  const version = profile?.version;
  if (typeof version !== 'string' || !Object.hasOwn(retainedPriors, version)
      || !same(profile, { version, ...retainedPriors[version] })) {
    throw Error('full-rehearsal-startup-profile-unqualified');
  }
  return profile;
}

export function startupReturnProfile({ base, review }) {
  if (!same(review.helperHashes, RETAINED_BINDINGS_STARTUP_HELPERS)) return undefined;
  const marker = startupQualificationMarker(review);
  if (marker?.kind !== 'schema-60-same-runtime' || review.format !== 1
      || review.kind !== 'operator-rehearsal-review' || review.agentVersion !== marker.agentVersion
      || base.agentVersion !== marker.agentVersion || review.novaVersion !== base.priorVersion) {
    throw Error('full-rehearsal-startup-source-changed');
  }
  const version = base.priorVersion;
  return requireProfile({ version, build: base.priorBuildVersion, reader: retainedPriors[version]?.reader });
}

function receiptNames(capture) {
  const names = [];
  for (const attempt of [1, 2, 3]) {
    const roles = ['capacity', 'fork-observed', 'started', 'process', 'ready'];
    if (attempt < 3) roles.push('closed');
    if (capture) {
      roles.push('capture-before');
      if (attempt < 3) roles.push('capture-closed', 'capture-writer');
    }
    names.push(...roles.map(role => `startup-${attempt}-${role}.json`));
  }
  return names.sort();
}

const sha = value => typeof value === 'string' && /^[a-f0-9]{64}$/.test(value);

export function verifyReturnedStartups(observation, values, detail) {
  if (!same(values.stageResult?.helperHashes, RETAINED_BINDINGS_STARTUP_HELPERS)) {
    if (Object.hasOwn(values, 'startupProfile')) throw Error('full-rehearsal-startup-helpers-changed');
    return;
  }
  const capture = requireProfile(values.startupProfile).reader === 'capture';
  const rows = observation.relatedStartupReceiptHashes;
  if (!rows || !same(Object.keys(rows).sort(), receiptNames(capture))
      || !Object.values(rows).every(sha)
      || values.stageResult.reviewSha256 !== detail.reviewSha256
      || (capture ? !sha(detail.nativeCaptureSourceSha256) : Object.hasOwn(detail, 'nativeCaptureSourceSha256'))) {
    throw Error('full-rehearsal-startup-records-changed');
  }
  const refs = [1, 2, 3].map(attempt => ({ attempt, receiptSha256: rows[`startup-${attempt}-capacity.json`] }));
  if (!Array.isArray(detail.startupCapacityBudgets) || detail.startupCapacityBudgets.length !== 3
      || !refs.every(({ attempt, receiptSha256 }, i) => detail.startupCapacityBudgets[i]?.attempt === attempt
        && detail.startupCapacityBudgets[i].receiptSha256 === receiptSha256)
      || !same(refs, observation.actualStartupCapacityReceiptRefs)) {
    throw Error('full-rehearsal-startup-budgets-changed');
  }
}
