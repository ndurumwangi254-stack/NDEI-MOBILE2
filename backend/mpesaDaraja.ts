import crypto from 'node:crypto';

export interface MpesaRuntimeConfig {
  configured: boolean;
  env: 'sandbox' | 'production';
  baseUrl: string;
  consumerKey: string;
  consumerSecret: string;
  shortcode: string;
  partyB: string;
  passkey: string;
  transactionType: 'CustomerPayBillOnline' | 'CustomerBuyGoodsOnline';
  missingFields: string[];
  shortcodeMasked: string;
}

const PLACEHOLDER_VALUES = new Set([
  '',
  'MY_MPESA_CONSUMER_KEY',
  'MY_MPESA_CONSUMER_SECRET',
  'MY_MPESA_SHORTCODE',
  'MY_MPESA_PASSKEY',
  'MY_MPESA_TILL_OR_STORE_NUMBER',
]);

function readEnvClean(key: string): string {
  const val = (process.env[key] || '').trim();
  return PLACEHOLDER_VALUES.has(val) ? '' : val;
}

export function getMpesaConfig(): MpesaRuntimeConfig {
  const rawEnv = (process.env.MPESA_ENV || 'sandbox').trim().toLowerCase();
  const env: 'sandbox' | 'production' = rawEnv === 'production' ? 'production' : 'sandbox';
  const baseUrl =
    env === 'production'
      ? 'https://api.safaricom.co.ke'
      : 'https://sandbox.safaricom.co.ke';

  const consumerKey = readEnvClean('MPESA_CONSUMER_KEY');
  const consumerSecret = readEnvClean('MPESA_CONSUMER_SECRET');
  const shortcode = readEnvClean('MPESA_SHORTCODE');
  const passkey = readEnvClean('MPESA_PASSKEY');
  const tillNumber = readEnvClean('MPESA_TILL_NUMBER');

  const rawType = (process.env.MPESA_TRANSACTION_TYPE || '').trim();
  const transactionType: 'CustomerPayBillOnline' | 'CustomerBuyGoodsOnline' =
    rawType === 'CustomerBuyGoodsOnline' ? 'CustomerBuyGoodsOnline' : 'CustomerPayBillOnline';

  const missingFields: string[] = [];
  if (!consumerKey) missingFields.push('MPESA_CONSUMER_KEY');
  if (!consumerSecret) missingFields.push('MPESA_CONSUMER_SECRET');
  if (!shortcode) missingFields.push('MPESA_SHORTCODE');
  if (!passkey) missingFields.push('MPESA_PASSKEY');

  const displayCode = tillNumber || shortcode;
  const shortcodeMasked =
    displayCode.length >= 4
      ? `${displayCode.slice(0, 2)}•••${displayCode.slice(-2)}`
      : displayCode
      ? '••••'
      : '';

  return {
    configured: missingFields.length === 0,
    env,
    baseUrl,
    consumerKey,
    consumerSecret,
    shortcode,
    partyB: transactionType === 'CustomerBuyGoodsOnline' && tillNumber ? tillNumber : shortcode,
    passkey,
    transactionType,
    missingFields,
    shortcodeMasked,
  };
}

export function normalizeKenyanMpesaPhone(rawPhone: string): string {
  const digits = rawPhone.replace(/[\s\-()+]/g, '');
  if (/^254(7|1)\d{8}$/.test(digits)) {
    return digits;
  }
  if (/^0(7|1)\d{8}$/.test(digits)) {
    return `254${digits.slice(1)}`;
  }
  if (/^(7|1)\d{8}$/.test(digits)) {
    return `254${digits}`;
  }
  throw new Error(
    'Enter a valid Kenyan M-Pesa phone number (e.g. 0712345678, 0112345678, or 254712345678).'
  );
}

export function getNairobiTimestamp(): string {
  const nairobiMs = Date.now() + 3 * 60 * 60 * 1000;
  const d = new Date(nairobiMs);
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    d.getUTCFullYear() +
    pad(d.getUTCMonth() + 1) +
    pad(d.getUTCDate()) +
    pad(d.getUTCHours()) +
    pad(d.getUTCMinutes()) +
    pad(d.getUTCSeconds())
  );
}

export function buildDarajaPassword(shortcode: string, passkey: string, timestamp: string): string {
  return Buffer.from(`${shortcode}${passkey}${timestamp}`, 'utf-8').toString('base64');
}

export function buildCallbackUrl(
  callbackToken: string,
  requestOriginHost?: string
): string {
  const envAppUrl = (process.env.APP_URL || '').trim().replace(/\/+$/, '');
  let base = '';
  if (
    envAppUrl &&
    envAppUrl !== 'MY_APP_URL' &&
    /^https:\/\/[a-zA-Z0-9.-]+(:\d+)?$/.test(envAppUrl)
  ) {
    base = envAppUrl;
  } else if (
    requestOriginHost &&
    !/^(localhost|127\.0\.0\.1|0\.0\.0\.0)(:\d+)?$/i.test(requestOriginHost) &&
    /^[a-zA-Z0-9.-]+(:\d+)?$/.test(requestOriginHost)
  ) {
    base = `https://${requestOriginHost}`;
  } else {
    base = 'https://ndeimobile-pos.example.com';
  }
  return `${base}/api/mpesa/callback?token=${encodeURIComponent(callbackToken)}`;
}

let cachedOAuthToken: { token: string; expiresAt: number; env: string } | null = null;

export async function getDarajaAccessToken(config: MpesaRuntimeConfig): Promise<string> {
  if (
    cachedOAuthToken &&
    cachedOAuthToken.env === config.env &&
    Date.now() < cachedOAuthToken.expiresAt
  ) {
    return cachedOAuthToken.token;
  }

  const credentials = Buffer.from(`${config.consumerKey}:${config.consumerSecret}`, 'utf-8').toString(
    'base64'
  );
  const resp = await fetch(`${config.baseUrl}/oauth/v1/generate?grant_type=client_credentials`, {
    method: 'GET',
    headers: {
      Authorization: `Basic ${credentials}`,
    },
    signal: AbortSignal.timeout(15_000),
  });

  const payload = (await resp.json().catch(() => ({}))) as {
    access_token?: string;
    expires_in?: string;
    errorMessage?: string;
  };

  if (!resp.ok || !payload.access_token) {
    throw new Error(
      payload.errorMessage || 'Failed to authenticate with Safaricom M-Pesa Daraja API.'
    );
  }

  const ttlSeconds = Math.max(60, (Number(payload.expires_in) || 3599) - 60);
  cachedOAuthToken = {
    token: payload.access_token,
    expiresAt: Date.now() + ttlSeconds * 1000,
    env: config.env,
  };
  return payload.access_token;
}

export async function initiateDarajaStkPush(params: {
  config: MpesaRuntimeConfig;
  phone: string;
  amount: number;
  accountReference: string;
  transactionDesc: string;
  callbackUrl: string;
}): Promise<{
  merchantRequestId: string;
  checkoutRequestId: string;
  responseCode: string;
  responseDescription: string;
  customerMessage: string;
}> {
  const token = await getDarajaAccessToken(params.config);
  const timestamp = getNairobiTimestamp();
  const password = buildDarajaPassword(params.config.shortcode, params.config.passkey, timestamp);

  const cleanRef =
    params.accountReference.replace(/[^a-zA-Z0-9\-]/g, '').slice(0, 12) || 'NdeiMobile';
  const cleanDesc =
    params.transactionDesc.replace(/[^a-zA-Z0-9 \-]/g, '').slice(0, 13) || 'Ndei POS Pay';

  const body = {
    BusinessShortCode: params.config.shortcode,
    Password: password,
    Timestamp: timestamp,
    TransactionType: params.config.transactionType,
    Amount: Math.max(1, Math.round(params.amount)),
    PartyA: params.phone,
    PartyB: params.config.partyB,
    PhoneNumber: params.phone,
    CallBackURL: params.callbackUrl,
    AccountReference: cleanRef,
    TransactionDesc: cleanDesc,
  };

  const resp = await fetch(`${params.config.baseUrl}/mpesa/stkpush/v1/processrequest`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20_000),
  });

  const data = (await resp.json().catch(() => ({}))) as {
    MerchantRequestID?: string;
    CheckoutRequestID?: string;
    ResponseCode?: string;
    ResponseDescription?: string;
    CustomerMessage?: string;
    errorMessage?: string;
  };

  if (!resp.ok || data.ResponseCode !== '0' || !data.CheckoutRequestID) {
    throw new Error(
      data.errorMessage ||
        data.ResponseDescription ||
        'Safaricom declined the M-Pesa STK Push request. Check shortcode & phone.'
    );
  }

  return {
    merchantRequestId: data.MerchantRequestID || '',
    checkoutRequestId: data.CheckoutRequestID,
    responseCode: data.ResponseCode,
    responseDescription: data.ResponseDescription || 'Success',
    customerMessage:
      data.CustomerMessage || 'M-Pesa payment prompt sent to customer phone.',
  };
}

export async function queryDarajaStkStatus(params: {
  config: MpesaRuntimeConfig;
  checkoutRequestId: string;
}): Promise<{
  status: 'pending' | 'paid' | 'failed' | 'cancelled';
  resultCode?: number;
  resultDesc?: string;
}> {
  const token = await getDarajaAccessToken(params.config);
  const timestamp = getNairobiTimestamp();
  const password = buildDarajaPassword(params.config.shortcode, params.config.passkey, timestamp);

  const resp = await fetch(`${params.config.baseUrl}/mpesa/stkpushquery/v1/query`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      BusinessShortCode: params.config.shortcode,
      Password: password,
      Timestamp: timestamp,
      CheckoutRequestID: params.checkoutRequestId,
    }),
    signal: AbortSignal.timeout(15_000),
  });

  const data = (await resp.json().catch(() => ({}))) as {
    ResultCode?: string | number;
    ResultDesc?: string;
    errorCode?: string;
    errorMessage?: string;
  };

  // Safaricom returns errorCode 500.001.1001 ("The transaction is being processed") while awaiting PIN
  if (data.errorCode === '500.001.1001' || data.ResultCode === undefined) {
    return {
      status: 'pending',
      resultDesc: data.errorMessage || 'Waiting for customer to enter M-Pesa PIN...',
    };
  }

  const code = Number(data.ResultCode);
  if (code === 0) {
    return {
      status: 'paid',
      resultCode: 0,
      resultDesc: data.ResultDesc || 'The service request is processed successfully.',
    };
  }
  if (code === 1032) {
    return {
      status: 'cancelled',
      resultCode: code,
      resultDesc: 'Customer cancelled the M-Pesa PIN prompt on their phone.',
    };
  }
  if (code === 1037) {
    return {
      status: 'failed',
      resultCode: code,
      resultDesc: 'M-Pesa prompt timed out. Ask customer to unlock phone and retry.',
    };
  }
  if (code === 1) {
    return {
      status: 'failed',
      resultCode: code,
      resultDesc: 'Insufficient M-Pesa balance on customer phone.',
    };
  }
  if (code === 2001) {
    return {
      status: 'failed',
      resultCode: code,
      resultDesc: 'Customer entered an incorrect M-Pesa PIN.',
    };
  }

  return {
    status: 'failed',
    resultCode: Number.isNaN(code) ? undefined : code,
    resultDesc: data.ResultDesc || 'M-Pesa payment was not completed.',
  };
}

export function verifyCallbackTokenEqual(expected: string, provided: string): boolean {
  const a = Buffer.from(expected, 'utf-8');
  const b = Buffer.from(provided, 'utf-8');
  return a.length > 0 && a.length === b.length && crypto.timingSafeEqual(a, b);
}
