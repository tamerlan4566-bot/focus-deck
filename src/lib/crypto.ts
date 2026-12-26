import { gunzipSync, gzipSync, strFromU8, strToU8 } from 'fflate';
import type { WorkspaceDoc } from '../types';

const ALPHABET = '0123456789ABCDEFGHJKMNPQRSTVWXYZ';
const encoder = new TextEncoder();
const decoder = new TextDecoder();

function toBase64(bytes: Uint8Array): string {
  let binary = '';
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    binary += String.fromCharCode(...bytes.subarray(i, i + step));
  }
  return btoa(binary);
}

function fromBase64(value: string): Uint8Array {
  const binary = atob(value);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) out[i] = binary.charCodeAt(i);
  return out;
}

export function normalizeCode(input: string): string {
  return input
    .toUpperCase()
    .replace(/[^0-9A-Z]/g, '')
    .replace(/O/g, '0')
    .replace(/[IL]/g, '1');
}

export function formatCode(input: string): string {
  const norm = normalizeCode(input);
  return norm.replace(/(.{4})/g, '$1-').replace(/-$/, '');
}

export function generateWorkspaceCode(): string {
  const bytes = new Uint8Array(24);
  crypto.getRandomValues(bytes);
  let out = '';
  for (let i = 0; i < 24; i++) out += ALPHABET[bytes[i] % 32];
  return formatCode(out);
}

export function isValidCode(input: string): boolean {
  const norm = normalizeCode(input);
  return norm.length >= 16 && norm.length <= 64;
}

function hex(bytes: Uint8Array): string {
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

export interface WorkspaceCrypto {
  normalized: string;
  topic: string;
  key: CryptoKey;
}

/**
 * Workspace code -> MQTT topic (public, opaque) + AES-256-GCM key.
 * Both values are domain-separated SHA-256 hashes of the high-entropy code.
 */
export async function deriveWorkspace(input: string): Promise<WorkspaceCrypto> {
  const normalized = normalizeCode(input);
  if (!isValidCode(normalized)) throw new Error('Код пространства слишком короткий');
  const topicDigest = await crypto.subtle.digest('SHA-256', encoder.encode(`focusdeck:v2:topic:${normalized}`));
  const keyDigest = await crypto.subtle.digest('SHA-256', encoder.encode(`focusdeck:v2:enc:${normalized}`));
  const key = await crypto.subtle.importKey('raw', keyDigest, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
  const topic = `focusdeck/v2/${hex(new Uint8Array(topicDigest)).slice(0, 40)}`;
  return { normalized, topic, key };
}

export interface Envelope {
  v: 2;
  from: string;
  ts: number;
  iv: string;
  data: string;
}

export async function encryptDoc(doc: WorkspaceDoc, code: string, from: string): Promise<string> {
  const { topic, key } = await deriveWorkspace(code);
  const packed = gzipSync(strToU8(JSON.stringify(doc)), { level: 6 });
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const cipher = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: encoder.encode(topic), tagLength: 128 },
    key,
    packed,
  );
  const envelope: Envelope = {
    v: 2,
    from,
    ts: Date.now(),
    iv: toBase64(iv),
    data: toBase64(new Uint8Array(cipher)),
  };
  return JSON.stringify(envelope);
}

export function isWorkspaceDoc(value: unknown): value is WorkspaceDoc {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  const collections = ['links', 'finds', 'plan', 'sessions', 'watches', 'radarEvents'];
  for (const name of collections) {
    const col = v[name];
    if (!col || typeof col !== 'object' || Array.isArray(col)) return false;
  }
  // `apps` is optional for backward compatibility with 1.0.x documents;
  // if present it must be a collection object.
  if (v.apps !== undefined) {
    if (!v.apps || typeof v.apps !== 'object' || Array.isArray(v.apps)) return false;
  }
  const settings = v.settings as Record<string, unknown> | undefined;
  if (!settings || typeof settings !== 'object' || !settings._m) return false;
  return v.schema === 2;
}

export async function decryptEnvelope(
  raw: string,
  code: string,
): Promise<{ from: string; ts: number; doc: WorkspaceDoc }> {
  const envelope = JSON.parse(raw) as Envelope;
  if (!envelope || envelope.v !== 2 || typeof envelope.data !== 'string' || typeof envelope.iv !== 'string') {
    throw new Error('Неподдерживаемый формат сообщения');
  }
  const { topic, key } = await deriveWorkspace(code);
  const plain = await crypto.subtle.decrypt(
    {
      name: 'AES-GCM',
      iv: fromBase64(envelope.iv) as BufferSource,
      additionalData: encoder.encode(topic),
      tagLength: 128,
    },
    key,
    fromBase64(envelope.data) as BufferSource,
  );
  const unzipped = gunzipSync(new Uint8Array(plain));
  const doc = JSON.parse(strFromU8(unzipped)) as unknown;
  if (!isWorkspaceDoc(doc)) throw new Error('Повреждённые данные рабочего пространства');
  return { from: envelope.from, ts: envelope.ts, doc };
}

export async function sha256Hex(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', encoder.encode(value));
  return hex(new Uint8Array(digest));
}
