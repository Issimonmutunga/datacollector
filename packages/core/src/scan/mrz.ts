/**
 * ICAO 9303 Machine Readable Zone parsing (TD1 ID cards, TD3 passports).
 * Check digits make these extractions near-certain, so MRZ fields are the
 * highest-confidence source the scan pipeline has — fully offline.
 */

export interface MrzData {
  format: "TD1" | "TD3";
  documentCode: string;
  issuingCountry: string;
  documentNumber: string;
  nationality: string;
  birthDate: string; // ISO
  sex: "M" | "F" | "X";
  expiryDate: string; // ISO
  surname: string;
  givenNames: string;
  /** Which check digits validated. */
  checks: { documentNumber: boolean; birthDate: boolean; expiryDate: boolean; composite: boolean };
  valid: boolean;
  lines: string[];
}

function charValue(c: string): number {
  if (c >= "0" && c <= "9") return c.charCodeAt(0) - 48;
  if (c >= "A" && c <= "Z") return c.charCodeAt(0) - 55;
  return 0; // '<'
}

export function mrzCheckDigit(s: string): number {
  const weights = [7, 3, 1];
  let sum = 0;
  for (let i = 0; i < s.length; i++) sum += charValue(s[i]!) * weights[i % 3]!;
  return sum % 10;
}

function checkOk(field: string, digit: string): boolean {
  return digit === "<" ? /^<+$/.test(field) : mrzCheckDigit(field) === Number(digit);
}

/** Clean an OCR line into MRZ alphabet. Returns null if it doesn't look like MRZ. */
export function cleanMrzLine(raw: string): string | null {
  const s = raw
    .toUpperCase()
    .replace(/[«‹＜]/g, "<")
    .replace(/\s+/g, "")
    .replace(/[^A-Z0-9<]/g, "");
  return s.length >= 28 && s.length <= 46 && (s.match(/</g)?.length ?? 0) >= 2 ? s : null;
}

function yymmdd(s: string, kind: "birth" | "expiry", now = new Date()): string | null {
  if (!/^\d{6}$/.test(s)) return null;
  const yy = +s.slice(0, 2);
  const mm = s.slice(2, 4);
  const dd = s.slice(4, 6);
  const cur = now.getUTCFullYear() % 100;
  const year = kind === "birth" ? (yy > cur ? 1900 + yy : 2000 + yy) : 2000 + yy;
  return `${year}-${mm}-${dd}`;
}

function names(field: string): { surname: string; givenNames: string } {
  const [sur = "", given = ""] = field.split("<<");
  return {
    surname: sur.replace(/<+/g, " ").trim(),
    givenNames: given.replace(/<+/g, " ").trim(),
  };
}

const normSex = (c: string): "M" | "F" | "X" => (c === "M" || c === "F" ? c : "X");

export function parseMrz(rawLines: string[], now = new Date()): MrzData | null {
  const lines = rawLines.map(cleanMrzLine).filter((l): l is string => !!l);

  // TD3: 2 × 44
  for (let i = 0; i + 1 < lines.length; i++) {
    const l1 = lines[i]!.padEnd(44, "<").slice(0, 44);
    const l2 = lines[i + 1]!.padEnd(44, "<").slice(0, 44);
    if (!l1.startsWith("P") || lines[i + 1]!.length < 42) continue;
    const docNum = l2.slice(0, 9);
    const birth = l2.slice(13, 19);
    const expiry = l2.slice(21, 27);
    const checks = {
      documentNumber: checkOk(docNum, l2[9]!),
      birthDate: checkOk(birth, l2[19]!),
      expiryDate: checkOk(expiry, l2[27]!),
      composite: checkOk(l2.slice(0, 10) + l2.slice(13, 20) + l2.slice(21, 43), l2[43]!),
    };
    const birthIso = yymmdd(birth, "birth", now);
    const expIso = yymmdd(expiry, "expiry", now);
    if (!birthIso || !expIso) continue;
    return {
      format: "TD3",
      documentCode: l1.slice(0, 2).replace(/</g, ""),
      issuingCountry: l1.slice(2, 5).replace(/</g, ""),
      documentNumber: docNum.replace(/</g, ""),
      nationality: l2.slice(10, 13).replace(/</g, ""),
      birthDate: birthIso,
      sex: normSex(l2[20]!),
      expiryDate: expIso,
      ...names(l1.slice(5)),
      checks,
      valid: checks.documentNumber && checks.birthDate && checks.expiryDate,
      lines: [l1, l2],
    };
  }

  // TD1: 3 × 30
  for (let i = 0; i + 2 < lines.length; i++) {
    const [a, b, c] = [lines[i]!, lines[i + 1]!, lines[i + 2]!];
    if (a.length < 28 || b.length < 28 || c.length < 20 || !/^[AIC]/.test(a)) continue;
    const l1 = a.padEnd(30, "<").slice(0, 30);
    const l2 = b.padEnd(30, "<").slice(0, 30);
    const l3 = c.padEnd(30, "<").slice(0, 30);
    const docNum = l1.slice(5, 14);
    const birth = l2.slice(0, 6);
    const expiry = l2.slice(8, 14);
    const checks = {
      documentNumber: checkOk(docNum, l1[14]!),
      birthDate: checkOk(birth, l2[6]!),
      expiryDate: checkOk(expiry, l2[14]!),
      composite: checkOk(l1.slice(5, 30) + l2.slice(0, 7) + l2.slice(8, 15) + l2.slice(18, 29), l2[29]!),
    };
    const birthIso = yymmdd(birth, "birth", now);
    const expIso = yymmdd(expiry, "expiry", now);
    if (!birthIso || !expIso) continue;
    return {
      format: "TD1",
      documentCode: l1.slice(0, 2).replace(/</g, ""),
      issuingCountry: l1.slice(2, 5).replace(/</g, ""),
      documentNumber: docNum.replace(/</g, ""),
      nationality: l2.slice(15, 18).replace(/</g, ""),
      birthDate: birthIso,
      sex: normSex(l2[7]!),
      expiryDate: expIso,
      ...names(l3),
      checks,
      valid: checks.documentNumber && checks.birthDate && checks.expiryDate,
      lines: [l1, l2, l3],
    };
  }
  return null;
}
