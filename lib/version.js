/**
 * Minimal semver comparison for the update check.
 *
 * The harness ships prerelease builds (0.2.2-rc.5), so a plain string compare is
 * wrong: 0.2.2-rc.5 must be older than 0.2.2, and rc.10 newer than rc.9.
 */

/** Parse a semver-ish string into comparable parts; null when malformed. */
export function parseVersion(value) {
	if (typeof value !== "string") return null;
	const matched = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*))?(?:\+[0-9A-Za-z-]+(?:\.[0-9A-Za-z-]+)*)?$/.exec(value.trim());
	if (!matched) return null;
	return {
		major: Number(matched[1]),
		minor: Number(matched[2]),
		patch: Number(matched[3]),
		pre: matched[4] === undefined ? null : matched[4].split(".")
	};
}

/** Order prerelease identifiers the way semver does (numeric below alphanumeric). */
function compareIdentifiers(a, b) {
	const aNumeric = /^\d+$/.test(a);
	const bNumeric = /^\d+$/.test(b);
	if (aNumeric && bNumeric) return Number(a) - Number(b);
	if (aNumeric) return -1;
	if (bNumeric) return 1;
	return a < b ? -1 : a > b ? 1 : 0;
}

/** Compare two versions; NaN when either is malformed. */
export function compareVersions(a, b) {
	const left = parseVersion(a);
	const right = parseVersion(b);
	if (!left || !right) return Number.NaN;
	if (left.major !== right.major) return left.major - right.major;
	if (left.minor !== right.minor) return left.minor - right.minor;
	if (left.patch !== right.patch) return left.patch - right.patch;
	if (left.pre === null && right.pre === null) return 0;
	// A release outranks any of its prereleases.
	if (left.pre === null) return 1;
	if (right.pre === null) return -1;
	const length = Math.max(left.pre.length, right.pre.length);
	for (let index = 0; index < length; index += 1) {
		const x = left.pre[index];
		const y = right.pre[index];
		if (x === undefined) return -1;
		if (y === undefined) return 1;
		const diff = compareIdentifiers(x, y);
		if (diff !== 0) return diff;
	}
	return 0;
}

/** True when `candidate` is strictly newer than `current`. */
export function isNewerVersion(candidate, current) {
	const diff = compareVersions(candidate, current);
	return Number.isFinite(diff) && diff > 0;
}
