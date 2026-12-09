const express = require('express');
const path = require('path');

const app = express();
app.use(express.json());
app.use(express.static(__dirname));

// 1. TRACCAR HOTSPOT CONFIGURATION
const TRACCAR_URL = 'http://192.168.213.230:8082';
const TRACCAR_TOKEN = '2ac788b5-cfeb-42a6-84cd-1f38e0413b01';
const SIM_SLOT = 0; // SIM 1

// Temporary in-memory store for OTPs
const otpStore = new Map();

// Helper to ensure phone numbers always have +91
function formatIndianNumber(phone) {
  const cleaned = String(phone).replace(/\D/g, '');
  if (cleaned.length === 10) return `+91${cleaned}`;
  if (cleaned.startsWith('91') && cleaned.length === 12) return `+${cleaned}`;
  return String(phone).startsWith('+') ? String(phone) : `+${cleaned}`;
}

// 2. SEND OTP ENDPOINT
app.post('/send-otp', async (req, res) => {
  const rawPhone = req.body.phone;
  if (!rawPhone) {
    return res.status(400).json({ error: 'Phone number is required' });
  }

  const phone = formatIndianNumber(rawPhone);

  // 60-second cooldown to protect your SIM's 100 SMS/day limit
  const existing = otpStore.get(phone);
  if (existing && Date.now() < existing.cooldownUntil) {
    return res.status(429).json({ error: 'Please wait 60 seconds before requesting a new OTP' });
  }

  const otp = Math.floor(100000 + Math.random() * 900000).toString();

  // Save OTP (valid for 5 minutes)
  otpStore.set(phone, {
    otp,
    expiresAt: Date.now() + 5 * 60 * 1000,
    cooldownUntil: Date.now() + 60 * 1000
  });

  try {
    const response = await fetch(TRACCAR_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Authorization': TRACCAR_TOKEN
      },
      body: JSON.stringify({
        to: phone,
        message: `ParkShow OTP Is ${otp}`,
        slot: SIM_SLOT
      })
    });

    if (!response.ok) {
      throw new Error(`Traccar returned status ${response.status}`);
    }

    res.json({ success: true, message: 'OTP sent successfully' });
  } catch (error) {
    console.error('OTP Send Error:', error.message);
    res.status(500).json({ error: 'Failed to send OTP. Ensure phone hotspot and Traccar are ON.' });
  }
});

// 3. VERIFY OTP ENDPOINT
app.post('/verify-otp', (req, res) => {
  const { phone: rawPhone, code } = req.body;
  if (!rawPhone || !code) {
    return res.status(400).json({ error: 'Phone number and OTP code are required' });
  }

  const phone = formatIndianNumber(rawPhone);
  const record = otpStore.get(phone);

  if (!record) {
    return res.status(400).json({ error: 'No OTP found for this number' });
  }

  if (Date.now() > record.expiresAt) {
    otpStore.delete(phone);
    return res.status(400).json({ error: 'OTP expired. Please request a new one.' });
  }

  if (record.otp !== String(code).trim()) {
    return res.status(400).json({ error: 'Incorrect OTP' });
  }

  otpStore.delete(phone);
  res.json({ success: true, message: 'OTP verified successfully!' });
});

app.listen(3000, () => {
  console.log('ParkShow OTP Server running on http://localhost:3000');
});