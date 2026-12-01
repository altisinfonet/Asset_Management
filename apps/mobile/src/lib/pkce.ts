import * as Crypto from 'expo-crypto';
import { base64ToBase64Url, base64UrlFromBytes } from './base64url';

export interface PkcePair {
  /** 43 characters of base64url (256 random bits): RFC 7636 section 4.1. Never leaves the phone before the code exchange. */
  verifier: string;
  /** BASE64URL(SHA-256(verifier)): what the sign-in request carries (method S256). */
  challenge: string;
}

/** A fresh PKCE pair for one sign-in (M3-AUTH-01): random from the OS, SHA-256 by expo-crypto. */
export async function createPkcePair(): Promise<PkcePair> {
  const verifier = base64UrlFromBytes(Crypto.getRandomBytes(32));
  const digest = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, verifier, {
    encoding: Crypto.CryptoEncoding.BASE64,
  });
  return { verifier, challenge: base64ToBase64Url(digest) };
}
