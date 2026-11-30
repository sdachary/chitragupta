import { getSupabase, getSupabaseAdmin } from '../../utils/supabase.js';
import { errorResponse } from '../../utils/errors.js';

// Generate a cryptographically secure 6-digit OTP
function generateOTP() {
  const array = new Uint32Array(1);
  crypto.getRandomValues(array);
  // Generate 6-digit number: 100000-999999
  return String(100000 + (array[0] % 900000));
}

// In production, integrate with an SMS provider like Twilio, MSG91, etc.
async function sendSMS(phoneNumber, message) {
  // Placeholder for SMS provider integration
  console.log(`SMS to ${phoneNumber}: ${message}`);
  // Example with Twilio:
  // const twilio = require('twilio')(accountSid, authToken);
  // await twilio.messages.create({ body: message, from: fromNumber, to: phoneNumber });
  return { success: true };
}

export async function sendPhoneOTPHandler(c) {
  try {
    const user = c.get('user');
    const body = await c.req.json();
    const { phone_number } = body;

    if (!phone_number) {
      return errorResponse(c, 'INVALID_INPUT', { message: 'Phone number is required' });
    }

    // Validate phone number format (Indian mobile: 10 digits)
    const phoneRegex = /^[6-9]\d{9}$/;
    if (!phoneRegex.test(phone_number)) {
      return errorResponse(c, 'INVALID_INPUT', { message: 'Invalid Indian mobile number format' });
    }

    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const otp = generateOTP();
    const expiresAt = new Date(Date.now() + 10 * 60 * 1000).toISOString(); // 10 minutes

    // Store OTP in user_otps table (create if needed)
    const { error } = await db
      .from('user_otps')
      .upsert({
        user_id: user.userId,
        phone_number,
        otp,
        purpose: 'phone_verification',
        expires_at: expiresAt,
        attempts: 0,
      }, { onConflict: 'user_id,phone_number,purpose' });

    if (error) return errorResponse(c, 'INTERNAL_ERROR', { message: error.message });

    // Send SMS
    const message = `Your Chitragupta verification code is ${otp}. Valid for 10 minutes. Do not share.`;
    await sendSMS(phone_number, message);

    return c.json({ message: 'OTP sent successfully', expires_at: expiresAt });
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function verifyPhoneOTPHandler(c) {
  try {
    const user = c.get('user');
    const body = await c.req.json();
    const { phone_number, otp } = body;

    if (!phone_number || !otp) {
      return errorResponse(c, 'INVALID_INPUT', { message: 'Phone number and OTP are required' });
    }

    if (!/^\d{6}$/.test(otp)) {
      return errorResponse(c, 'INVALID_INPUT', { message: 'Invalid OTP format' });
    }

    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { data: record, error } = await db
      .from('user_otps')
      .select('*')
      .eq('user_id', user.userId)
      .eq('phone_number', phone_number)
      .eq('purpose', 'phone_verification')
      .single();

    if (error || !record) {
      return errorResponse(c, 'INVALID_INPUT', { message: 'OTP not found or expired' });
    }

    if (new Date(record.expires_at) < new Date()) {
      return errorResponse(c, 'INVALID_INPUT', { message: 'OTP has expired' });
    }

    if (record.attempts >= 3) {
      return errorResponse(c, 'INVALID_INPUT', { message: 'Too many attempts. Please request a new OTP.' });
    }

    if (record.otp !== otp) {
      // Increment attempts
      await db
        .from('user_otps')
        .update({ attempts: record.attempts + 1 })
        .eq('id', record.id);
      return errorResponse(c, 'INVALID_INPUT', { message: 'Invalid OTP' });
    }

    // OTP verified - update user's phone number and mark verified
    await db
      .from('users')
      .update({ phone_number, phone_verified: true })
      .eq('id', user.userId);

    // Delete the used OTP
    await db.from('user_otps').delete().eq('id', record.id);

    return c.json({ message: 'Phone number verified successfully', phone_verified: true });
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}

export async function getPhoneStatusHandler(c) {
  try {
    const user = c.get('user');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    const { data } = await db
      .from('users')
      .select('phone_number, phone_verified')
      .eq('id', user.userId)
      .maybeSingle();
    return c.json({ phone_number: data?.phone_number || null, phone_verified: data?.phone_verified || false });
  } catch (e) {
    return c.json({ phone_number: null, phone_verified: false });
  }
}

export async function removePhoneHandler(c) {
  try {
    const user = c.get('user');
    const db = getSupabaseAdmin(c.env) || getSupabase(c.env);
    await db
      .from('users')
      .update({ phone_number: null, phone_verified: false })
      .eq('id', user.userId);
    return c.json({ message: 'Phone number removed' });
  } catch (e) {
    return errorResponse(c, 'INTERNAL_ERROR', { message: e.message });
  }
}