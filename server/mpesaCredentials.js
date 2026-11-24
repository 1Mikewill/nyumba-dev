import { createCipheriv, createDecipheriv, randomBytes } from 'crypto';

const VERSION = 1;
const KEY_BYTES = 32;

function decodeMasterKey(value, keyId) {
  if (!value) throw new Error(`Paybill encryption key '${keyId}' is not configured`);
  const key = /^[\da-f]{64}$/i.test(value)
    ? Buffer.from(value, 'hex')
    : Buffer.from(value, 'base64');
  if (key.length !== KEY_BYTES) {
    throw new Error(`Paybill encryption key '${keyId}' must decode to 32 bytes`);
  }
  return key;
}

const environmentKeyProvider = {
  async getKey(keyId) {
    if (keyId === process.env.PAYBILL_KMS_MASTER_KEY_ID) {
      return decodeMasterKey(process.env.PAYBILL_KMS_MASTER_KEY, keyId);
    }
    if (keyId === process.env.PAYBILL_KMS_PREVIOUS_KEY_ID) {
      return decodeMasterKey(process.env.PAYBILL_KMS_PREVIOUS_KEY, keyId);
    }
    throw new Error(`Paybill encryption key '${keyId}' is unavailable`);
  },
};

let kmsProvider = environmentKeyProvider;

if (process.env.NODE_ENV === 'production') {
  const keyId = process.env.PAYBILL_KMS_MASTER_KEY_ID;
  if (!keyId || !process.env.PAYBILL_KMS_MASTER_KEY) {
    throw new Error('PAYBILL_KMS_MASTER_KEY_ID and PAYBILL_KMS_MASTER_KEY must be configured in production');
  }
  decodeMasterKey(process.env.PAYBILL_KMS_MASTER_KEY, keyId);
}

export function setKmsProvider(provider) {
  if (!provider || typeof provider.getKey !== 'function') {
    throw new TypeError('KMS provider must implement getKey(keyId)');
  }
  const previous = kmsProvider;
  kmsProvider = provider;
  return () => { kmsProvider = previous; };
}

function encryptWithKey(key, plaintext) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, nonce);
  const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  return {
    ciphertext: ciphertext.toString('base64'),
    nonce: nonce.toString('base64'),
    auth_tag: cipher.getAuthTag().toString('base64'),
  };
}

function decryptWithKey(key, envelope) {
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(envelope.nonce, 'base64'));
  decipher.setAuthTag(Buffer.from(envelope.auth_tag, 'base64'));
  return Buffer.concat([
    decipher.update(Buffer.from(envelope.ciphertext, 'base64')),
    decipher.final(),
  ]).toString('utf8');
}

export async function encryptSecret(plaintext) {
  if (typeof plaintext !== 'string' || !plaintext) throw new TypeError('Secret must be a non-empty string');
  const keyId = process.env.PAYBILL_KMS_MASTER_KEY_ID;
  if (!keyId) throw new Error('PAYBILL_KMS_MASTER_KEY_ID is not configured');
  const masterKey = await kmsProvider.getKey(keyId);
  if (!Buffer.isBuffer(masterKey) || masterKey.length !== KEY_BYTES) {
    throw new Error('Paybill key provider returned an invalid master key');
  }

  const dataKey = randomBytes(KEY_BYTES);
  const encrypted = encryptWithKey(dataKey, plaintext);
  const wrapped = encryptWithKey(masterKey, dataKey.toString('base64'));
  return {
    ...encrypted,
    wrapped_key: wrapped.ciphertext,
    wrap_nonce: wrapped.nonce,
    wrap_auth_tag: wrapped.auth_tag,
    key_id: keyId,
    version: VERSION,
  };
}

export async function decryptSecret(envelope) {
  if (!envelope || envelope.version !== VERSION || !envelope.key_id) {
    throw new Error('Unsupported or invalid Paybill secret envelope');
  }
  const masterKey = await kmsProvider.getKey(envelope.key_id);
  if (!Buffer.isBuffer(masterKey) || masterKey.length !== KEY_BYTES) {
    throw new Error('Paybill key provider returned an invalid master key');
  }
  const dataKeyBase64 = decryptWithKey(masterKey, {
    ciphertext: envelope.wrapped_key,
    nonce: envelope.wrap_nonce,
    auth_tag: envelope.wrap_auth_tag,
  });
  const dataKey = Buffer.from(dataKeyBase64, 'base64');
  if (dataKey.length !== KEY_BYTES) throw new Error('Invalid wrapped Paybill data key');
  return decryptWithKey(dataKey, envelope);
}

export function redactForLog(value) {
  if (value instanceof Error) {
    return {
      name: value.name,
      message: redactText(value.message),
      ...(value.code ? { code: value.code } : {}),
    };
  }
  if (typeof value === 'string') return redactText(value);
  if (Array.isArray(value)) return value.map(redactForLog);
  if (!value || typeof value !== 'object') return value;
  return Object.fromEntries(Object.entries(value).map(([key, item]) => [
    key,
    /consumer.?key|consumer.?secret|passkey|authorization|access.?token|password|credential|secret/i.test(key)
      ? '[REDACTED]'
      : redactForLog(item),
  ]));
}

function redactText(text) {
  return String(text).replace(
    /(consumer[_ -]?(?:key|secret)|passkey|authorization|access[_ -]?token|password|credential|secret)\s*[:=]\s*[^,\s]+/gi,
    '$1=[REDACTED]'
  );
}
