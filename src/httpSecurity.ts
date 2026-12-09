/**
 * Small, dependency-free security helpers for the HTTP server.
 */
import crypto from 'crypto';

/**
 * Validate an X-Twilio-Signature header.
 * Twilio signs: full request URL + each POST parameter name and value, sorted by name,
 * HMAC-SHA1 with the account auth token, base64 encoded.
 * https://www.twilio.com/docs/usage/security#validating-requests
 */
export function validateTwilioSignature(
    authToken: string,
    signature: string,
    url: string,
    params: Record<string, unknown>,
): boolean {
    if (!authToken || !signature) return false;
    const data = Object.keys(params)
        .sort()
        .reduce((acc, key) => acc + key + String(params[key] ?? ''), url);
    const expected = crypto.createHmac('sha1', authToken).update(Buffer.from(data, 'utf-8')).digest('base64');
    const a = Buffer.from(expected);
    const b = Buffer.from(signature);
    return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** Parse a Cookie header into a name → value map. */
export function parseCookies(header: string | undefined): Record<string, string> {
    const out: Record<string, string> = {};
    if (!header) return out;
    for (const part of header.split(';')) {
        const idx = part.indexOf('=');
        if (idx < 0) continue;
        const name = part.slice(0, idx).trim();
        const value = part.slice(idx + 1).trim();
        if (!name) continue;
        try {
            out[name] = decodeURIComponent(value);
        } catch {
            out[name] = value;
        }
    }
    return out;
}
