// Structured JSON logger that redacts secrets. Callers should log ids, sizes and
// statuses, not user content. Redaction is a safety net, not a licence to log secrets.

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40, silent: 100 };

let knownSecrets = [];

/** Register exact secret values (API keys, tokens) so they are scrubbed from every log line and error. */
export function registerSecrets(values) {
  knownSecrets = [...new Set(values.filter((v) => typeof v === 'string' && v.length >= 8))];
}

const PATTERNS = [
  /\bsk-[A-Za-z0-9_-]{16,}/g, // OpenAI / DeepSeek style
  /\bAIza[0-9A-Za-z_-]{20,}/g, // Google API keys
  /\bgsk_[A-Za-z0-9]{16,}/g, // Groq
  /\bgh[pousr]_[A-Za-z0-9]{20,}/g, // GitHub tokens
  /\bgithub_pat_[A-Za-z0-9_]{20,}/g, // GitHub fine-grained tokens
  /\bBearer\s+[A-Za-z0-9._~+/-]{12,}=*/gi,
];

/** Remove known secrets and secret-shaped strings from any text. */
export function redact(input) {
  let s = typeof input === 'string' ? input : String(input);
  for (const secret of knownSecrets) s = s.split(secret).join('[REDACTED]');
  for (const re of PATTERNS) s = s.replace(re, '[REDACTED]');
  return s;
}

export function createLogger({ level = 'info', sink = console } = {}) {
  const threshold = LEVELS[level] ?? LEVELS.info;

  function emit(lvl, msg, fields) {
    if (LEVELS[lvl] < threshold) return;
    let line;
    try {
      line = JSON.stringify({ ts: new Date().toISOString(), level: lvl, msg, ...fields });
    } catch {
      line = JSON.stringify({ ts: new Date().toISOString(), level: lvl, msg });
    }
    const out = redact(line);
    if (lvl === 'error') sink.error(out);
    else if (lvl === 'warn') sink.warn(out);
    else sink.log(out);
  }

  return {
    debug: (msg, fields) => emit('debug', msg, fields),
    info: (msg, fields) => emit('info', msg, fields),
    warn: (msg, fields) => emit('warn', msg, fields),
    error: (msg, fields) => emit('error', msg, fields),
  };
}

export const silentLogger = createLogger({ level: 'silent' });
