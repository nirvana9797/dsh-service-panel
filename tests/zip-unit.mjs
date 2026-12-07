/**
 * Unit tests for the zip writer.
 *
 * The archive has to survive a trip through Windows Explorer, 7-Zip or unzip,
 * so the assertions here are about structure rather than bytes: the signatures,
 * the flag that makes a Chinese name readable, the CRC and sizes in both
 * headers, and the DOS date. readZipNames is the reader under test - it walks
 * the central directory the same way an unzip tool does.
 */
import {
	ZIP_MAX_ENTRY_BYTES,
	ZIP_MAX_TOTAL_BYTES,
	buildZip,
	crc32,
	readZipNames
} from "../lib/zip.js";

let passed = 0;
let failed = 0;
function check(name, condition, detail) {
	if (condition) {
		passed += 1;
		return;
	}
	failed += 1;
	console.log("FAIL " + name + (detail === undefined ? "" : ": " + detail));
}

function codeOf(fn) {
	try {
		fn();
	} catch (error) {
		return error.code;
	}
	return "no-throw";
}

// --- crc32 -------------------------------------------------------------------
check("the crc32 of 123456789 is the reference value", crc32(Buffer.from("123456789")) === 0xcbf43926, crc32(Buffer.from("123456789")).toString(16));
check("the crc32 of empty input is zero", crc32(Buffer.alloc(0)) === 0, crc32(Buffer.alloc(0)));
check("the crc32 is unsigned", crc32(Buffer.from("\u0000\u0000\u0000\u0000")) === 0x2144df1c, crc32(Buffer.from("\u0000\u0000\u0000\u0000")).toString(16));
check("the crc32 accepts a string", crc32("abc") === crc32(Buffer.from("abc")), crc32("abc"));

// --- one entry, read back ----------------------------------------------------
{
	const archive = buildZip([{ name: "a.txt", data: "hello" }], { date: new Date(2024, 4, 15, 13, 45, 30) });
	check("the local header signature is first", archive.readUInt32LE(0) === 0x04034b50, archive.readUInt32LE(0).toString(16));
	check("the utf-8 flag is set", (archive.readUInt16LE(6) & 0x0800) !== 0, archive.readUInt16LE(6).toString(16));
	check("the method is deflate", archive.readUInt16LE(8) === 8, archive.readUInt16LE(8));
	check("the crc in the local header matches", archive.readUInt32LE(14) === crc32(Buffer.from("hello")), archive.readUInt32LE(14));
	check("the uncompressed size is right", archive.readUInt32LE(22) === 5, archive.readUInt32LE(22));
	check("a single entry reads back", readZipNames(archive).join(",") === "a.txt", readZipNames(archive));
	const eocd = archive.length - 22;
	check("the archive ends with the eocd record", archive.readUInt32LE(eocd) === 0x06054b50, archive.readUInt32LE(eocd).toString(16));
	check("the eocd counts one entry", archive.readUInt16LE(eocd + 10) === 1, archive.readUInt16LE(eocd + 10));
	check("the eocd points at the central directory", archive.readUInt32LE(eocd + 16) + archive.readUInt32LE(eocd + 12) === eocd, [archive.readUInt32LE(eocd + 16), archive.readUInt32LE(eocd + 12)]);
}

// --- several entries keep their order and their names ------------------------
{
	const archive = buildZip([
		{ name: "diagnostics.txt", data: "report" },
		{ name: "manifest.json", data: "{\"a\":1}" },
		{ name: "日志/助手.log", data: "log line" }
	]);
	const names = readZipNames(archive);
	check("every entry is listed", names.length === 3, names);
	check("the order is the write order", names[0] === "diagnostics.txt" && names[1] === "manifest.json", names);
	check("a chinese name survives", names[2] === "日志/助手.log", names[2]);
}

// --- empty payload -----------------------------------------------------------
{
	const archive = buildZip([{ name: "empty.txt", data: "" }]);
	check("an empty entry is still listed", readZipNames(archive).join(",") === "empty.txt", readZipNames(archive));
	const eocd = archive.length - 22;
	const central = archive.readUInt32LE(eocd + 16);
	check("an empty entry has crc zero", archive.readUInt32LE(central + 16) === 0, archive.readUInt32LE(central + 16));
	check("an empty entry has size zero", archive.readUInt32LE(central + 24) === 0, archive.readUInt32LE(central + 24));
}

// --- compression actually happens --------------------------------------------
{
	const archive = buildZip([{ name: "repeat.txt", data: "a".repeat(4096) }]);
	const eocd = archive.length - 22;
	const central = archive.readUInt32LE(eocd + 16);
	const compressed = archive.readUInt32LE(central + 20);
	check("a repetitive entry shrinks", compressed < 4096, compressed);
	check("the stored size stays the original", archive.readUInt32LE(central + 24) === 4096, archive.readUInt32LE(central + 24));
}

// --- DOS date ----------------------------------------------------------------
{
	const archive = buildZip([{ name: "d.txt", data: "x" }], { date: new Date(2024, 4, 15, 13, 45, 30) });
	const date = archive.readUInt16LE(12);
	const time = archive.readUInt16LE(10);
	check("the year is counted from 1980", ((date >> 9) & 0x7f) + 1980 === 2024, date);
	check("the month is one based", ((date >> 5) & 0x0f) === 5, date);
	check("the day is stored", (date & 0x1f) === 15, date);
	check("the hour is stored", ((time >> 11) & 0x1f) === 13, time);
	check("the minute is stored", ((time >> 5) & 0x3f) === 45, time);
	check("the second is stored in two-second steps", (time & 0x1f) * 2 === 30, time);
}
{
	const archive = buildZip([{ name: "old.txt", data: "x" }], { date: new Date(1970, 0, 1, 0, 0, 0) });
	const date = archive.readUInt16LE(12);
	check("a date before 1980 clamps to 1980", ((date >> 9) & 0x7f) + 1980 === 1980, date);
	check("a clamped date keeps a valid month", ((date >> 5) & 0x0f) === 1, date);
	check("a clamped date keeps a valid day", (date & 0x1f) === 1, date);
}
{
	const archive = buildZip([{ name: "new.txt", data: "x" }], { date: new Date(2200, 5, 6, 1, 2, 3) });
	const date = archive.readUInt16LE(12);
	check("a date after 2107 clamps to 2107", ((date >> 9) & 0x7f) + 1980 === 2107, date);
}

// --- names -------------------------------------------------------------------
{
	const archive = buildZip([{ name: "logs\\helper.log", data: "x" }]);
	check("a backslash becomes a separator", readZipNames(archive)[0] === "logs/helper.log", readZipNames(archive));
}
check("an empty name is refused", codeOf(() => buildZip([{ name: "", data: "x" }])) === "invalid-entry-name");
check("a blank name is refused", codeOf(() => buildZip([{ name: "   ", data: "x" }])) === "invalid-entry-name");
check("a non-string name is refused", codeOf(() => buildZip([{ name: 42, data: "x" }])) === "invalid-entry-name");
check("a parent segment is refused", codeOf(() => buildZip([{ name: "../evil.txt", data: "x" }])) === "invalid-entry-name");
check("an inner parent segment is refused", codeOf(() => buildZip([{ name: "logs/../../evil.txt", data: "x" }])) === "invalid-entry-name");
check("an absolute unix path is refused", codeOf(() => buildZip([{ name: "/etc/passwd", data: "x" }])) === "invalid-entry-name");
check("an absolute windows path is refused", codeOf(() => buildZip([{ name: "C:/Windows/win.ini", data: "x" }])) === "invalid-entry-name");
check("a backslash absolute path is refused", codeOf(() => buildZip([{ name: "\\\\server\\share\\a.txt", data: "x" }])) === "invalid-entry-name");
check("a trailing slash is refused", codeOf(() => buildZip([{ name: "logs/", data: "" }])) === "invalid-entry-name");
check("a 256 byte name is refused", codeOf(() => buildZip([{ name: "a".repeat(256), data: "x" }])) === "invalid-entry-name");
check("a 255 byte name is accepted", readZipNames(buildZip([{ name: "a".repeat(255), data: "x" }]))[0].length === 255);
check("a name over 255 utf-8 bytes is refused", codeOf(() => buildZip([{ name: "中".repeat(90), data: "x" }])) === "invalid-entry-name");

// --- size limits -------------------------------------------------------------
check("the entry limit is 512 KiB", ZIP_MAX_ENTRY_BYTES === 512 * 1024, ZIP_MAX_ENTRY_BYTES);
check("the total limit is 2 MiB", ZIP_MAX_TOTAL_BYTES === 2 * 1024 * 1024, ZIP_MAX_TOTAL_BYTES);
check("an entry at the limit is accepted", readZipNames(buildZip([{ name: "big.bin", data: Buffer.alloc(ZIP_MAX_ENTRY_BYTES) }])).length === 1);
check("an entry over the limit is refused", codeOf(() => buildZip([{ name: "big.bin", data: Buffer.alloc(ZIP_MAX_ENTRY_BYTES + 1) }])) === "entry-too-large");
{
	// Four entries at the entry limit are under 2 MiB; five are over it.
	const entries = [];
	for (let index = 0; index < 5; index += 1) entries.push({ name: "part" + index + ".bin", data: Buffer.alloc(ZIP_MAX_ENTRY_BYTES) });
	check("a total over the limit is refused", codeOf(() => buildZip(entries)) === "bundle-too-large");
	const four = entries.slice(0, 4);
	check("a total at the limit is accepted", readZipNames(buildZip(four)).length === 4);
}

// --- readZipNames rejects junk ----------------------------------------------
check("an empty buffer is not a zip", codeOf(() => readZipNames(Buffer.alloc(0))) === "not-a-zip");
check("random bytes are not a zip", codeOf(() => readZipNames(Buffer.from("this is not a zip archive at all, really not"))) === "not-a-zip");
check("a non-buffer is not a zip", codeOf(() => readZipNames("nope")) === "not-a-zip");
{
	const archive = buildZip([{ name: "a.txt", data: "hello" }]);
	const broken = Buffer.from(archive);
	broken.writeUInt32LE(0x00000000, broken.length - 22);
	check("a missing eocd is not a zip", codeOf(() => readZipNames(broken)) === "not-a-zip");
	const truncated = archive.subarray(0, 30);
	check("a truncated archive is not a zip", codeOf(() => readZipNames(truncated)) === "not-a-zip");
}
{
	const archive = buildZip([{ name: "a.txt", data: "hello" }]);
	const eocd = archive.length - 22;
	const central = archive.readUInt32LE(eocd + 16);
	const tampered = Buffer.from(archive);
	tampered.writeUInt32LE(0xdeadbeef, central);
	check("a bad central signature is not a zip", codeOf(() => readZipNames(tampered)) === "not-a-zip");
}

// --- shape -------------------------------------------------------------------
check("no entries still makes a valid archive", readZipNames(buildZip([])).length === 0);
{
	const now = new Date();
	const archive = buildZip([{ name: "n.txt", data: "x" }], { date: now });
	const date = archive.readUInt16LE(12);
	check("the option date is used for every entry", ((date >> 9) & 0x7f) + 1980 === now.getFullYear(), date);
	check("the option day is stored", (date & 0x1f) === now.getDate(), date);
}
{
	// The entry date wins over the archive default.
	const archive = buildZip([{ name: "n.txt", data: "x", date: new Date(2020, 0, 2, 3, 4, 6) }], { date: new Date(2024, 0, 1) });
	const date = archive.readUInt16LE(12);
	check("an entry date wins over the default", ((date >> 9) & 0x7f) + 1980 === 2020, date);
}

if (failed > 0) {
	console.log("zip unit: " + failed + " failed, " + passed + " passed");
	process.exitCode = 1;
} else {
	console.log("zip unit: OK (" + passed + " assertions)");
}
