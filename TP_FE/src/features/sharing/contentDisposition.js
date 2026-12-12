// Content-Disposition 헤더에서 저장할 파일 이름을 꺼낸다.
// BE(PLAN-003·004)는 두 가지를 같이 보낸다:
//   filename="=?UTF-8?Q?=EC=A0=9C=EC=A3=BC_...xlsx?="; filename*=UTF-8''%EC%A0%9C%EC%A3%BC%20...xlsx
// 순서: filename*(RFC 5987) → filename(RFC 2047 인코딩 포함) → 기본 이름.

const EXT_FILENAME = /filename\*\s*=\s*([^;]+)/i;
const PLAIN_FILENAME = /(?:^|;)\s*filename\s*=\s*("(?:[^"\\]|\\.)*"|[^;]*)/i;
const ENCODED_WORD = /^=\?([^?]+)\?([QB])\?([^?]*)\?=$/i;

function stripQuotes(value) {
  const trimmed = value.trim();
  if (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) {
    return trimmed.slice(1, -1).replace(/\\(.)/g, "$1");
  }
  return trimmed;
}

// filename*=UTF-8''%EC%A0... (언어 태그가 있어도 된다: UTF-8'ko'...)
function decodeExtValue(raw) {
  const value = stripQuotes(raw);
  const match = /^([^']*)'[^']*'(.*)$/.exec(value);
  if (!match) return null;
  const [, charset, encoded] = match;
  if (charset && charset.toLowerCase() !== "utf-8") return null;
  try {
    return decodeURIComponent(encoded);
  } catch {
    return null;
  }
}

function bytesToUtf8(bytes) {
  return new TextDecoder("utf-8", { fatal: true }).decode(new Uint8Array(bytes));
}

// =?UTF-8?Q?...?= : "_" 는 공백, "=XX" 는 바이트
function decodeQ(text) {
  const bytes = [];
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "_") bytes.push(0x20);
    else if (ch === "=" && /^[0-9A-F]{2}$/i.test(text.slice(i + 1, i + 3))) {
      bytes.push(parseInt(text.slice(i + 1, i + 3), 16));
      i += 2;
    } else bytes.push(ch.charCodeAt(0));
  }
  return bytesToUtf8(bytes);
}

function decodeB(text) {
  const binary = atob(text);
  return bytesToUtf8(Array.from(binary, (ch) => ch.charCodeAt(0)));
}

function decodeEncodedWord(value) {
  const match = ENCODED_WORD.exec(value);
  if (!match) return value;
  const [, charset, encoding, text] = match;
  if (charset.toLowerCase() !== "utf-8") return null;
  try {
    return encoding.toUpperCase() === "Q" ? decodeQ(text) : decodeB(text);
  } catch {
    return null;
  }
}

// 경로 구분자·제어 문자는 빼서 "a/b" 같은 이름이 폴더로 해석되지 않게 한다.
function sanitize(name) {
  const cleaned = Array.from(name.replace(/[\\/]/g, "_"))
    .filter((ch) => ch.charCodeAt(0) >= 0x20)
    .join("")
    .trim();
  return cleaned || null;
}

export function filenameFromContentDisposition(header, fallback) {
  if (typeof header !== "string" || !header) return fallback;

  const ext = EXT_FILENAME.exec(header);
  const fromExt = ext && decodeExtValue(ext[1]);
  if (fromExt && sanitize(fromExt)) return sanitize(fromExt);

  const plain = PLAIN_FILENAME.exec(header);
  const fromPlain = plain && decodeEncodedWord(stripQuotes(plain[1]));
  if (fromPlain && sanitize(fromPlain)) return sanitize(fromPlain);

  return fallback;
}
