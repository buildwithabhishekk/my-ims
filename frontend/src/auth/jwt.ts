import { jwtDecode } from "jwt-decode";
import type { User} from "./auth.api";

export interface AccessTokenPayload extends User{
    exp: number,
    iat?: number
};

export function decodeAccessToken(token: string | null): AccessTokenPayload | null {
    if (!token) return null;
    try {
        return jwtDecode<AccessTokenPayload>(token);
    } catch {
        return null;
    }
};

export function isTokenExpired(token: string | null, bufferSeconds = 30): boolean {
    const payload = decodeAccessToken(token);
    if (!payload?.exp) return true;

    // Convert Date.now() from ms to seconds and apply a small buffer before actual expiry
    return Date.now() / 1000 >= payload.exp - bufferSeconds;
}

