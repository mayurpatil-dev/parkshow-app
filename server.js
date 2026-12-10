const express = require('express');
const crypto = require('crypto');
const path = require('path');

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '10kb' }));
app.use(express.static(__dirname));

const TRACCAR_URL = process.env.TRACCAR_URL;
const TRACCAR_TOKEN = process.env.TRACCAR_TOKEN;
const SIM_SLOT = Number(process.env.SIM_SLOT || 0);
const OTP_TTL_SECONDS = 5 * 60;
const OTP_COOLDOWN_SECONDS = 60;
const MAX_VERIFY_ATTEMPTS = 5;
const localOtpStore = new Map();

function normalizePhone(value) {
  const cleaned = String(value || '').replace(/\D/g, '');
  if (cleaned.length === 10) return `+91${cleaned}`;
  if (cleaned.length === 12 && cleaned.startsWith('91')) return `+${cleaned}`;
  if (String(value || '').startsWith('+') && cleaned.length >= 10) return `+${cleaned}`;
  throw new Error('Enter a valid Indian mobile number.');
}

function redisConfigured() {
  return Boolean(process.env.UPSTASH_REDIS_REST_URL && process.env.UPSTASH_REDIS_REST_TOKEN);
}

async function redisCommand(...command) {
  const url = process.env.UPSTASH_REDIS_REST_URL;
  const token = process.env.UPSTASH_REDIS_REST_TOKEN;
  const response = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(command)
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || payload.error) {
    throw new Error(payload.error || `Redis request failed (${response.status})`);
  }
  return payload.result;
}

function otpKey(phone) {
  return `parkshow:otp:${phone}`;
}

async function getOtpRecord(phone) {
  if (redisConfigured()) {
    const value = await redisCommand('GET', otpKey(phone));
    return value ? JSON.parse(value) : null;
  }
  // Local-only fallback. Vercel production must use Upstash Redis.
  if (process.env.VERCEL) {
    throw new Error('OTP storage is not configured. Add Upstash Redis environment variables.');
  }
  const record = localOtpStore.get(phone);
  if (record && Date.now() >= record.expiresAt) {
    localOtpStore.delete(phone);
    return null;
  }
  return record || null;
}

async function setOtpRecord(phone, record) {
  if (redisConfigured()) {
    const ttl = Math.max(1, Math.ceil((record.expiresAt - Date.now()) / 1000));
    await redisCommand('SET', otpKey(phone), JSON.stringify(record), 'EX', String(ttl));
    return;
  }
  if (process.env.VERCEL) {
    throw new Error('OTP storage is not configured. Add Upstash Redis environment variables.');
  }
  localOtpStore.set(phone, record);
}

async function deleteOtpRecord(phone) {
  if (redisConfigured()) {
    await redisCommand('DEL', otpKey(phone));
    return;
  }
  localOtpStore.delete(phone);
}

app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    service: 'ParkShow OTP API',
    otpStorage: redisConfigured() ? 'upstash' : (process.env.VERCEL ? 'missing' : 'local-memory')
  });
});

app.post('/send-otp', async (req, res) => {
  let phone;
  try {
    phone = normalizePhone(req.body && req.body.phone);
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }

  if (!TRACCAR_URL || !TRACCAR_TOKEN) {
    return res.status(500).json({ error: 'SMS gateway is not configured on the server.' });
  }
  if (process.env.VERCEL && !redisConfigured()) {
    return res.status(500).json({ error: 'OTP storage is not configured. Add Upstash Redis environment variables in Vercel.' });
  }

  try {
    const existing = await getOtpRecord(phone);
    if (existing && Date.now() < existing.cooldownUntil) {
      const wait = Math.ceil((existing.cooldownUntil - Date.now()) / 1000);
      return res.status(429).json({ error: `Please wait ${wait} seconds before requesting a new OTP.` });
    }

    const otp = String(crypto.randomInt(100000, 1000000));
    const smsResponse = await fetch(TRACCAR_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: TRACCAR_TOKEN
      },
      body: JSON.stringify({
        to: phone,
        message: `ParkShow OTP Is ${otp}`,
        slot: SIM_SLOT
      }),
      signal: AbortSignal.timeout(12000)
    });

    if (!smsResponse.ok) {
      const responseText = await smsResponse.text().catch(() => '');
      console.error('Traccar SMS error:', smsResponse.status, responseText.slice(0, 300));
      return res.status(502).json({ error: `SMS gateway returned status ${smsResponse.status}.` });
    }

    const now = Date.now();
    await setOtpRecord(phone, {
      otp,
      expiresAt: now + OTP_TTL_SECONDS * 1000,
      cooldownUntil: now + OTP_COOLDOWN_SECONDS * 1000,
      attempts: 0
    });

    return res.json({ success: true, message: 'OTP sent successfully.' });
  } catch (error) {
    console.error('OTP send error:', error.message);
    return res.status(500).json({ error: error.message || 'Unable to send OTP.' });
  }
});

app.post('/verify-otp', async (req, res) => {
  let phone;
  try {
    phone = normalizePhone(req.body && req.body.phone);
  } catch (error) {
    return res.status(400).json({ error: error.message });
  }

  const code = String((req.body && req.body.code) || '').trim();
  if (!/^\d{6}$/.test(code)) {
    return res.status(400).json({ error: 'Enter a valid 6-digit OTP.' });
  }
  if (process.env.VERCEL && !redisConfigured()) {
    return res.status(500).json({ error: 'OTP storage is not configured. Add Upstash Redis environment variables in Vercel.' });
  }

  try {
    const record = await getOtpRecord(phone);
    if (!record) {
      return res.status(400).json({ error: 'No active OTP found. Please request a new one.' });
    }
    if (Date.now() > record.expiresAt) {
      await deleteOtpRecord(phone);
      return res.status(400).json({ error: 'OTP expired. Please request a new one.' });
    }
    if (record.attempts >= MAX_VERIFY_ATTEMPTS) {
      await deleteOtpRecord(phone);
      return res.status(429).json({ error: 'Too many incorrect attempts. Request a new OTP.' });
    }
    if (record.otp !== code) {
      record.attempts += 1;
      await setOtpRecord(phone, record);
      const remaining = MAX_VERIFY_ATTEMPTS - record.attempts;
      return res.status(400).json({ error: `Incorrect OTP. ${remaining} attempt(s) remaining.` });
    }

    await deleteOtpRecord(phone);
    return res.json({ success: true, message: 'OTP verified successfully.' });
  } catch (error) {
    console.error('OTP verification error:', error.message);
    return res.status(500).json({ error: error.message || 'Unable to verify OTP.' });
  }
});

// Vercel serverless entry point. For local testing, run `npm start`.
if (require.main === module) {
  const port = Number(process.env.PORT || 3000);
  app.listen(port, () => console.log(`ParkShow server running at http://localhost:${port}`));
}

module.exports = app;
