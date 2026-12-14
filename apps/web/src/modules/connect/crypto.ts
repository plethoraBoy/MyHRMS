import type {
  ConnectDeviceRow,
  ConnectEnvelope,
  ConnectWrappedKey,
} from "@workspace/api-client/client";

/**
 * MyHRMS Connect v1 envelope crypto (see docs/MYHRMS_CONNECT.md ADR-001).
 * RSA-OAEP/SHA-256 (3072-bit) device keys wrap a fresh AES-256-GCM data key
 * per message/attachment. Private keys exist only in this browser profile;
 * the server receives public keys, wrapped data keys, and ciphertext.
 */
const STORAGE_KEY = "myhrms-connect-device-v1";
const ALG = "RSA-OAEP-256+AES-256-GCM";

export interface StoredDevice {
  deviceId: string;
  fingerprint: string;
  privateJwk: JsonWebKey;
}

export interface Recipient {
  user_id: string;
  device_id: string;
  public_key_jwk: Record<string, unknown>;
}

function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

export function storedDevice(): StoredDevice | null {
  const raw = storage()?.getItem(STORAGE_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as StoredDevice;
  } catch {
    return null;
  }
}

function bytesToB64(bytes: Uint8Array): string {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

function b64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const bin = atob(b64);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}

async function fingerprintOf(publicKey: CryptoKey): Promise<string> {
  const spki = new Uint8Array(await crypto.subtle.exportKey("spki", publicKey));
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", spki));
  return Array.from(digest, (b) => b.toString(16).padStart(2, "0")).join("");
}

export async function setupDevice(
  register: (body: {
    device_name?: string;
    public_key_jwk: Record<string, unknown>;
    fingerprint: string;
  }) => Promise<ConnectDeviceRow>,
): Promise<StoredDevice> {
  const existing = storedDevice();
  if (existing) return existing;
  const pair = await crypto.subtle.generateKey(
    { name: "RSA-OAEP", modulusLength: 3072, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" },
    true,
    ["encrypt", "decrypt"],
  );
  const publicJwk = (await crypto.subtle.exportKey("jwk", pair.publicKey)) as Record<string, unknown>;
  const privateJwk = await crypto.subtle.exportKey("jwk", pair.privateKey);
  const fingerprint = await fingerprintOf(pair.publicKey);
  const device = await register({
    device_name: "Web browser",
    public_key_jwk: { kty: publicJwk.kty, n: publicJwk.n, e: publicJwk.e, alg: "RSA-OAEP-256", ext: true },
    fingerprint,
  });
  const stored: StoredDevice = { deviceId: device.id, fingerprint, privateJwk };
  storage()?.setItem(STORAGE_KEY, JSON.stringify(stored));
  return stored;
}

async function importPrivate(stored: StoredDevice): Promise<CryptoKey> {
  return crypto.subtle.importKey(
    "jwk",
    stored.privateJwk,
    { name: "RSA-OAEP", hash: "SHA-256" },
    true,
    ["decrypt"],
  );
}

async function wrapDek(dek: CryptoKey, recipients: Recipient[]): Promise<ConnectWrappedKey[]> {
  const raw = await crypto.subtle.exportKey("raw", dek);
  return Promise.all(
    recipients.map(async (r) => {
      const pub = await crypto.subtle.importKey(
        "jwk",
        r.public_key_jwk as JsonWebKey,
        { name: "RSA-OAEP", hash: "SHA-256" },
        false,
        ["encrypt"],
      );
      const wrapped = new Uint8Array(await crypto.subtle.encrypt({ name: "RSA-OAEP" }, pub, raw));
      return { user_id: r.user_id, device_id: r.device_id, wrapped_dek_b64: bytesToB64(wrapped) };
    }),
  );
}

async function seal(
  payload: Uint8Array<ArrayBuffer>,
): Promise<{ dek: CryptoKey; nonce: Uint8Array<ArrayBuffer>; ciphertext: Uint8Array<ArrayBuffer> }> {
  const dek = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]);
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, dek, payload),
  );
  return { dek, nonce, ciphertext };
}

export async function encryptText(plaintext: string, recipients: Recipient[]): Promise<ConnectEnvelope> {
  const { dek, nonce, ciphertext } = await seal(new TextEncoder().encode(plaintext));
  return {
    v: 1,
    alg: ALG,
    nonce_b64: bytesToB64(nonce),
    ciphertext_b64: bytesToB64(ciphertext),
    wrapped_keys: await wrapDek(dek, recipients),
  };
}

export async function encryptBytes(
  data: Uint8Array<ArrayBuffer>,
  metaJson: string,
  recipients: Recipient[],
): Promise<ConnectEnvelope> {
  const dek = await crypto.subtle.generateKey({ name: "AES-GCM", length: 256 }, true, ["encrypt", "decrypt"]);
  const wrapped_keys = await wrapDek(dek, recipients);
  const nonce = crypto.getRandomValues(new Uint8Array(12));
  const ciphertext = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, dek, data));
  const metaNonce = crypto.getRandomValues(new Uint8Array(12));
  const metaCiphertext = new Uint8Array(
    await crypto.subtle.encrypt({ name: "AES-GCM", iv: metaNonce }, dek, new TextEncoder().encode(metaJson)),
  );
  return {
    v: 1,
    alg: ALG,
    nonce_b64: bytesToB64(nonce),
    ciphertext_b64: bytesToB64(ciphertext),
    meta_nonce_b64: bytesToB64(metaNonce),
    meta_ciphertext_b64: bytesToB64(metaCiphertext),
    wrapped_keys,
  };
}

async function unsealDek(env: ConnectEnvelope, stored: StoredDevice): Promise<CryptoKey> {
  const mine = env.wrapped_keys.find((w) => w.device_id === stored.deviceId);
  if (!mine) throw new Error("This message was not encrypted for this device");
  const priv = await importPrivate(stored);
  const raw = await crypto.subtle.decrypt({ name: "RSA-OAEP" }, priv, b64ToBytes(mine.wrapped_dek_b64));
  return crypto.subtle.importKey("raw", raw, { name: "AES-GCM" }, false, ["decrypt"]);
}

export async function decryptText(env: ConnectEnvelope, stored: StoredDevice): Promise<string> {
  const dek = await unsealDek(env, stored);
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: b64ToBytes(env.nonce_b64) },
    dek,
    b64ToBytes(env.ciphertext_b64 ?? ""),
  );
  return new TextDecoder().decode(plain);
}

export async function decryptMeta(env: ConnectEnvelope, stored: StoredDevice): Promise<string> {
  if (!env.meta_nonce_b64 || !env.meta_ciphertext_b64) return "";
  const dek = await unsealDek(env, stored);
  const metaPlain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: b64ToBytes(env.meta_nonce_b64) },
    dek,
    b64ToBytes(env.meta_ciphertext_b64),
  );
  return new TextDecoder().decode(metaPlain);
}

export async function decryptBytes(
  env: ConnectEnvelope,
  stored: StoredDevice,
): Promise<{ bytes: Uint8Array<ArrayBuffer>; meta: string }> {
  const dek = await unsealDek(env, stored);
  const plain = await crypto.subtle.decrypt(
    { name: "AES-GCM", iv: b64ToBytes(env.nonce_b64) },
    dek,
    b64ToBytes(env.ciphertext_b64 ?? ""),
  );
  let meta = "";
  if (env.meta_nonce_b64 && env.meta_ciphertext_b64) {
    const metaPlain = await crypto.subtle.decrypt(
      { name: "AES-GCM", iv: b64ToBytes(env.meta_nonce_b64) },
      dek,
      b64ToBytes(env.meta_ciphertext_b64),
    );
    meta = new TextDecoder().decode(metaPlain);
  }
  return { bytes: new Uint8Array(plain), meta };
}
