/**
 * Zero-dependency ZIP writer.
 *
 * The panel ships a diagnostics bundle: one report, a manifest and a few log
 * tails. A zip library would be a dependency for a plugin that exists to be
 * small, and node:zlib already hands us raw deflate, so only the records a flat
 * archive needs are written here: a local header per entry, one central
 * directory, one end-of-central-directory record.
 *
 * Names are written as UTF-8 with general purpose flag bit 11 set; without that
 * bit Windows unpacks a Chinese file name as mojibake.
 */
import { deflateRawSync } from "node:zlib";

/** Largest single entry payload we accept, before compression. */
export const ZIP_MAX_ENTRY_BYTES = 512 * 1024;
/** Largest sum of all entry payloads we accept, before compression. */
export const ZIP_MAX_TOTAL_BYTES = 2 * 1024 * 1024;

const LOCAL_SIGNATURE = 0x04034b50;
const CENTRAL_SIGNATURE = 0x02014b50;
const EOCD_SIGNATURE = 0x06054b50;
/** 2.0: the version that introduced deflate. */
const VERSION_NEEDED = 20;
/** Bit 11: the entry name is UTF-8, not the legacy code page. */
const FLAG_UTF8 = 0x0800;
const METHOD_DEFLATE = 8;
const MIN_YEAR = 1980;
const MAX_YEAR = 2107;
const MAX_NAME_BYTES = 255;

const CRC_TABLE = (function () {
	const table = new Uint32Array(256);
	for (let index = 0; index < 256; index += 1) {
		let value = index;
		for (let bit = 0; bit < 8; bit += 1) {
			value = (value & 1) === 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
		}
		table[index] = value >>> 0;
	}
	return table;
})();

function zipError(code, message) {
	const error = new Error(message);
	error.code = code;
	return error;
}

/** CRC-32 of a buffer, as the unsigned 32 bit number a zip header stores. */
export function crc32(buffer) {
	const bytes = Buffer.isBuffer(buffer) ? buffer : Buffer.from(buffer === undefined ? "" : buffer);
	let crc = 0xffffffff;
	for (let index = 0; index < bytes.length; index += 1) {
		crc = CRC_TABLE[(crc ^ bytes[index]) & 0xff] ^ (crc >>> 8);
	}
	return (crc ^ 0xffffffff) >>> 0;
}

/**
 * Entry names are checked rather than trusted: an absolute path or a ".."
 * segment would let the archive write outside the folder a user unpacks it
 * into, and a trailing slash would create a directory entry this writer does
 * not model.
 */
function normalizeEntryName(raw) {
	if (typeof raw !== "string") throw zipError("invalid-entry-name", "entry name must be a string");
	const name = raw.replace(/\\/g, "/");
	if (name.trim() === "") throw zipError("invalid-entry-name", "entry name is empty");
	if (name.length > MAX_NAME_BYTES || Buffer.byteLength(name, "utf8") > MAX_NAME_BYTES) {
		throw zipError("invalid-entry-name", "entry name is longer than " + MAX_NAME_BYTES + " bytes: " + name);
	}
	if (name.endsWith("/")) throw zipError("invalid-entry-name", "directory entries are not supported: " + name);
	if (name.startsWith("/") || /^[A-Za-z]:/.test(name)) {
		throw zipError("invalid-entry-name", "absolute paths are not allowed: " + name);
	}
	const segments = name.split("/");
	if (segments.indexOf("..") !== -1) throw zipError("invalid-entry-name", "parent segments are not allowed: " + name);
	return name;
}

function toPayload(data) {
	if (Buffer.isBuffer(data)) return data;
	if (data instanceof Uint8Array) return Buffer.from(data);
	if (typeof data === "string") return Buffer.from(data, "utf8");
	return Buffer.from(data === undefined || data === null ? "" : String(data), "utf8");
}

function usableDate(value, fallback) {
	return value instanceof Date && !Number.isNaN(value.getTime()) ? value : fallback;
}

/** Local time, because the panel shows the same timestamp the user sees. */
function dosDateTime(date) {
	const time = (date.getHours() << 11) | (date.getMinutes() << 5) | (date.getSeconds() >> 1);
	// The DOS year field has five bits starting at 1980, so 2107 is the ceiling.
	const year = Math.min(MAX_YEAR, Math.max(MIN_YEAR, date.getFullYear()));
	const day = ((year - MIN_YEAR) << 9) | ((date.getMonth() + 1) << 5) | date.getDate();
	return { time: time & 0xffff, date: day & 0xffff };
}

/**
 * Build a zip archive from in-memory entries.
 *
 * @param {Array<{name: string, data: Buffer|string, date?: Date}>} entries
 * @param {{date?: Date}} [options] default date for entries that carry none
 * @returns {Buffer}
 */
export function buildZip(entries, options) {
	if (!Array.isArray(entries)) throw zipError("invalid-entry", "entries must be an array");
	const opts = options && typeof options === "object" ? options : {};
	const fallbackDate = usableDate(opts.date, new Date());
	const prepared = [];
	let totalBytes = 0;
	for (const entry of entries) {
		const name = normalizeEntryName(entry === undefined || entry === null ? undefined : entry.name);
		const payload = toPayload(entry.data);
		if (payload.length > ZIP_MAX_ENTRY_BYTES) {
			throw zipError("entry-too-large", name + " is " + payload.length + " bytes, limit is " + ZIP_MAX_ENTRY_BYTES);
		}
		totalBytes += payload.length;
		if (totalBytes > ZIP_MAX_TOTAL_BYTES) {
			throw zipError("bundle-too-large", "entries total " + totalBytes + " bytes, limit is " + ZIP_MAX_TOTAL_BYTES);
		}
		const nameBytes = Buffer.from(name, "utf8");
		const compressed = deflateRawSync(payload);
		const stamp = dosDateTime(usableDate(entry.date, fallbackDate));
		prepared.push({
			name: nameBytes,
			payload: payload,
			compressed: compressed,
			crc: crc32(payload),
			time: stamp.time,
			date: stamp.date
		});
	}

	const localParts = [];
	const centralParts = [];
	let offset = 0;
	for (const item of prepared) {
		const local = Buffer.alloc(30 + item.name.length);
		local.writeUInt32LE(LOCAL_SIGNATURE, 0);
		local.writeUInt16LE(VERSION_NEEDED, 4);
		local.writeUInt16LE(FLAG_UTF8, 6);
		local.writeUInt16LE(METHOD_DEFLATE, 8);
		local.writeUInt16LE(item.time, 10);
		local.writeUInt16LE(item.date, 12);
		local.writeUInt32LE(item.crc, 14);
		local.writeUInt32LE(item.compressed.length, 18);
		local.writeUInt32LE(item.payload.length, 22);
		local.writeUInt16LE(item.name.length, 26);
		local.writeUInt16LE(0, 28);
		item.name.copy(local, 30);

		const central = Buffer.alloc(46 + item.name.length);
		central.writeUInt32LE(CENTRAL_SIGNATURE, 0);
		central.writeUInt16LE(VERSION_NEEDED, 4); // version made by: MS-DOS, 2.0
		central.writeUInt16LE(VERSION_NEEDED, 6);
		central.writeUInt16LE(FLAG_UTF8, 8);
		central.writeUInt16LE(METHOD_DEFLATE, 10);
		central.writeUInt16LE(item.time, 12);
		central.writeUInt16LE(item.date, 14);
		central.writeUInt32LE(item.crc, 16);
		central.writeUInt32LE(item.compressed.length, 20);
		central.writeUInt32LE(item.payload.length, 24);
		central.writeUInt16LE(item.name.length, 28);
		central.writeUInt16LE(0, 30); // extra
		central.writeUInt16LE(0, 32); // comment
		central.writeUInt16LE(0, 34); // disk number start
		central.writeUInt16LE(0, 36); // internal attributes
		central.writeUInt32LE(0, 38); // external attributes
		central.writeUInt32LE(offset, 42);
		item.name.copy(central, 46);

		localParts.push(local, item.compressed);
		centralParts.push(central);
		offset += local.length + item.compressed.length;
	}

	const centralDirectory = Buffer.concat(centralParts);
	const end = Buffer.alloc(22);
	end.writeUInt32LE(EOCD_SIGNATURE, 0);
	end.writeUInt16LE(0, 4); // this disk
	end.writeUInt16LE(0, 6); // disk with the central directory
	end.writeUInt16LE(prepared.length, 8);
	end.writeUInt16LE(prepared.length, 10);
	end.writeUInt32LE(centralDirectory.length, 12);
	end.writeUInt32LE(offset, 16);
	end.writeUInt16LE(0, 20); // archive comment

	return Buffer.concat([...localParts, centralDirectory, end]);
}

function notAZip(reason) {
	return zipError("not-a-zip", "not a readable zip archive: " + reason);
}

/** Walk backwards to the end-of-central-directory record (max 64 KiB comment). */
function findEnd(buffer) {
	const lowest = Math.max(0, buffer.length - 22 - 0xffff);
	for (let offset = buffer.length - 22; offset >= lowest; offset -= 1) {
		if (buffer.readUInt32LE(offset) === EOCD_SIGNATURE) return offset;
	}
	throw notAZip("no end-of-central-directory record");
}

/**
 * Entry names of an archive, in central directory order. Test-only: it exists so
 * the writer can be checked without shelling out to unzip, and it refuses
 * anything it cannot walk instead of returning a half-read list.
 *
 * @param {Buffer} buffer
 * @returns {string[]}
 */
export function readZipNames(buffer) {
	if (!Buffer.isBuffer(buffer) || buffer.length < 22) throw notAZip("too short");
	const end = findEnd(buffer);
	const count = buffer.readUInt16LE(end + 10);
	const size = buffer.readUInt32LE(end + 12);
	const start = buffer.readUInt32LE(end + 16);
	if (start + size > end) throw notAZip("central directory is outside the archive");
	const names = [];
	let offset = start;
	for (let index = 0; index < count; index += 1) {
		if (offset + 46 > buffer.length) throw notAZip("truncated central directory");
		if (buffer.readUInt32LE(offset) !== CENTRAL_SIGNATURE) throw notAZip("bad central directory signature");
		const nameLength = buffer.readUInt16LE(offset + 28);
		const extraLength = buffer.readUInt16LE(offset + 30);
		const commentLength = buffer.readUInt16LE(offset + 32);
		const nameStart = offset + 46;
		if (nameStart + nameLength > buffer.length) throw notAZip("truncated entry name");
		names.push(buffer.subarray(nameStart, nameStart + nameLength).toString("utf8"));
		offset = nameStart + nameLength + extraLength + commentLength;
	}
	return names;
}
