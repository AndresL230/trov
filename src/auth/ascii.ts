// ASCII-only case folding for the addresses and domains that decide who gets in (TROV_ADMINS, TROV_SIGNUP_ALLOW;
// docs/architecture/auth-identity-people.md › Superadmins from config, Who may sign up). JavaScript's `toLowerCase`
// folds Unicode too: the Kelvin sign (U+212A) becomes an ASCII `k`, so a listed `kim@acme.com` and a profile's
// `\u212Aim@acme.com` would compare equal. These compare A-Z only, and anything outside ASCII is refused before it is
// compared (an entry is ignored with a logged warning; a profile address never matches). Invitation matching uses
// SQLite's NOCASE, which is ASCII-only already.

/** Is every character of `s` ASCII (U+0000 to U+007F)? */
export const isAscii = (s: string): boolean => /^[\x00-\x7f]*$/.test(s);

/** `s` with A-Z lowercased and every other character left as it is. */
export const asciiLower = (s: string): string => s.replace(/[A-Z]/g, (c) => String.fromCharCode(c.charCodeAt(0) + 32));

/** An address or domain as it is compared: ASCII-lowercased, or null when it holds anything outside ASCII. */
export const asciiKey = (s: string | null | undefined): string | null => (s && isAscii(s) ? asciiLower(s) : null);
