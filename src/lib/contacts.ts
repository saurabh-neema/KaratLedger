export interface ImportedContact {
  name: string;
  mobileNumber: string;
  address: string;
}

interface NativeContactAddress {
  addressLine?: string[];
  city?: string;
  region?: string;
  postalCode?: string;
  country?: string;
}

interface NativeContactRecord {
  name?: string[];
  tel?: string[];
  address?: (NativeContactAddress | string)[];
}

interface ContactsManager {
  getProperties?: () => Promise<string[]>;
  select: (
    properties: string[],
    options?: { multiple?: boolean },
  ) => Promise<NativeContactRecord[]>;
}

type NavigatorWithContacts = Navigator & {
  contacts?: ContactsManager;
};

/**
 * Normalizes phone numbers imported from a mobile Contact Book or vCard.
 * Strips formatting symbols and reduces +91 / 0091 / leading-0 Indian mobile numbers
 * to a clean 10-digit number while preserving other valid numbers.
 */
export function normalizeContactPhone(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';

  const digits = trimmed.replace(/\D/g, '');
  if (digits.length === 12 && digits.startsWith('91')) {
    return digits.slice(2);
  }
  if (digits.length === 14 && digits.startsWith('0091')) {
    return digits.slice(4);
  }
  if (digits.length === 11 && digits.startsWith('0')) {
    return digits.slice(1);
  }
  return digits;
}

/**
 * Formats a Contact Picker API ContactAddress object (or string) into a readable single-line address.
 */
export function formatNativeContactAddress(addr: NativeContactAddress | string | undefined): string {
  if (!addr) return '';
  if (typeof addr === 'string') return addr.trim();
  const parts: string[] = [];
  if (Array.isArray(addr.addressLine)) {
    for (const line of addr.addressLine) {
      if (line && line.trim()) parts.push(line.trim());
    }
  }
  if (addr.city?.trim()) parts.push(addr.city.trim());
  if (addr.region?.trim()) parts.push(addr.region.trim());
  if (addr.postalCode?.trim()) parts.push(addr.postalCode.trim());
  if (addr.country?.trim()) parts.push(addr.country.trim());
  return parts.join(', ');
}

/**
 * Returns true if the browser exposes the Web Contact Picker API (supported on Android Chrome).
 */
export function isNativeContactPickerSupported(): boolean {
  if (typeof navigator === 'undefined') return false;
  const nav = navigator as NavigatorWithContacts;
  return Boolean(nav.contacts && typeof nav.contacts.select === 'function');
}

/**
 * Opens the device's native Contact Book using the Web Contact Picker API.
 * Returns null if the user cancels the picker without selecting a contact.
 */
export async function pickFromNativeContactBook(): Promise<ImportedContact | null> {
  if (!isNativeContactPickerSupported()) {
    throw new Error('NATIVE_CONTACTS_UNSUPPORTED');
  }

  const nav = navigator as NavigatorWithContacts;
  const manager = nav.contacts!;

  let requestedProps = ['name', 'tel', 'address'];
  if (typeof manager.getProperties === 'function') {
    try {
      const supported = await manager.getProperties();
      const filtered = requestedProps.filter((p) => supported.includes(p));
      if (filtered.length > 0) {
        requestedProps = filtered;
      }
    } catch {
      // Fallback to requesting ['name', 'tel'] if getProperties fails
      requestedProps = ['name', 'tel'];
    }
  }

  const results = await manager.select(requestedProps, { multiple: false });
  if (!results || results.length === 0) {
    return null;
  }

  const first = results[0];
  const name = (first.name?.[0] || '').trim();
  const rawTel = first.tel?.find((t) => t && t.trim().length > 0) || '';
  const mobileNumber = normalizeContactPhone(rawTel);
  const address = formatNativeContactAddress(first.address?.[0]);

  return { name, mobileNumber, address };
}

function decodeQuotedPrintable(input: string): string {
  const joined = input.replace(/=\r?\n/g, '');
  const bytes: number[] = [];
  for (let i = 0; i < joined.length; i++) {
    if (joined[i] === '=' && i + 2 < joined.length && /^[0-9A-Fa-f]{2}$/.test(joined.slice(i + 1, i + 3))) {
      bytes.push(parseInt(joined.slice(i + 1, i + 3), 16));
      i += 2;
    } else {
      bytes.push(joined.charCodeAt(i));
    }
  }
  try {
    return new TextDecoder('utf-8').decode(new Uint8Array(bytes));
  } catch {
    return joined;
  }
}

function unescapeVCardValue(val: string): string {
  return val
    .replace(/\\n/gi, ', ')
    .replace(/\\,/g, ',')
    .replace(/\\;/g, ';')
    .replace(/\\\\/g, '\\')
    .trim();
}

/**
 * Parses standard vCard (.vcf) contact files exported from Android Contacts,
 * Google Contacts, or iOS Contacts (supports vCard 2.1, 3.0, and 4.0 and multi-contact files).
 */
export function parseVCardText(vcfText: string): ImportedContact[] {
  if (!vcfText || !vcfText.trim()) return [];

  // Normalize line endings and unfold RFC 2426/6350 folded lines + quoted-printable soft breaks
  const normalized = vcfText
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/=\n/g, '=')
    .replace(/\n[ \t]/g, '');

  const rawBlocks = normalized.split(/BEGIN:VCARD/i).slice(1);
  const contacts: ImportedContact[] = [];

  for (const rawBlock of rawBlocks) {
    const endIdx = rawBlock.search(/END:VCARD/i);
    const block = endIdx >= 0 ? rawBlock.slice(0, endIdx) : rawBlock;
    const lines = block
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);

    let fullName = '';
    let structuredName = '';
    const phones: { value: string; isMobile: boolean }[] = [];
    let address = '';

    for (const line of lines) {
      const colonIdx = line.indexOf(':');
      if (colonIdx === -1) continue;

      const rawKey = line.slice(0, colonIdx);
      let rawVal = line.slice(colonIdx + 1);
      const upperKey = rawKey.toUpperCase();

      // Strip optional group prefix (e.g., item1.TEL)
      const propParts = upperKey.split(';');
      const propName = propParts[0].includes('.') ? propParts[0].split('.').pop() || '' : propParts[0];
      const isQuotedPrintable = propParts.some((p) => p.includes('QUOTED-PRINTABLE'));

      if (isQuotedPrintable) {
        rawVal = decodeQuotedPrintable(rawVal);
      }

      if (propName === 'FN') {
        const cleaned = unescapeVCardValue(rawVal);
        if (cleaned) fullName = cleaned;
      } else if (propName === 'N') {
        // N:Family;Given;Additional;Prefix;Suffix
        const parts = rawVal.split(';').map((p) => unescapeVCardValue(p));
        const ordered = [parts[3], parts[1], parts[2], parts[0], parts[4]].filter(Boolean).join(' ').trim();
        if (ordered) structuredName = ordered;
      } else if (propName === 'TEL') {
        const cleanedPhone = normalizeContactPhone(rawVal);
        if (cleanedPhone) {
          const isMobile = propParts.some(
            (p) => p.includes('CELL') || p.includes('MOBILE') || p.includes('PREF'),
          );
          phones.push({ value: cleanedPhone, isMobile });
        }
      } else if (propName === 'ADR' && !address) {
        // ADR:POBox;Extended;Street;Locality;Region;PostalCode;Country
        const parts = rawVal
          .split(';')
          .map((p) => unescapeVCardValue(p))
          .filter(Boolean);
        if (parts.length > 0) {
          address = parts.join(', ');
        }
      }
    }

    const name = fullName || structuredName;
    const bestPhone = phones.find((p) => p.isMobile)?.value || phones[0]?.value || '';

    if (name || bestPhone) {
      contacts.push({
        name,
        mobileNumber: bestPhone,
        address,
      });
    }
  }

  return contacts;
}
