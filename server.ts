import 'dotenv/config';
import crypto from 'crypto';
import express, { type Request, type Response } from 'express';
import fs from 'fs';
import http from 'http';
import { createRequire } from 'module';
import path from 'path';
import { fileURLToPath } from 'url';
import { getApp as getAdminApp, getApps as getAdminApps, initializeApp as initializeAdminApp } from 'firebase-admin/app';
import { getAuth as getAdminAuth } from 'firebase-admin/auth';
import {
  GoogleGenAI,
  type FunctionDeclaration,
  type LiveServerMessage,
  Modality,
  Type,
} from '@google/genai';
import type { PushSubscription } from 'web-push';
import { WebSocketServer, type WebSocket } from 'ws';

const require = createRequire(import.meta.url);
const webpush = require('web-push') as typeof import('web-push');

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

const firebaseAppletConfig = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, 'firebase-applet-config.json'), 'utf8')
) as { projectId: string; firestoreDatabaseId: string };

const adminApp = getAdminApps().length
  ? getAdminApp()
  : initializeAdminApp({ projectId: firebaseAppletConfig.projectId });
const adminAuth = getAdminAuth(adminApp);

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

const liveAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: 'v1beta',
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

interface VapidKeys {
  publicKey: string;
  privateKey: string;
}

function loadOrCreateVapidKeys(): VapidKeys {
  const envPub = (process.env.VAPID_PUBLIC_KEY || '').trim();
  const envPriv = (process.env.VAPID_PRIVATE_KEY || '').trim();
  if (envPub && envPriv) {
    return { publicKey: envPub, privateKey: envPriv };
  }
  const dataDir = path.resolve(__dirname, '.data');
  const vapidFile = path.join(dataDir, 'vapid-keys.json');
  try {
    if (fs.existsSync(vapidFile)) {
      const parsed = JSON.parse(fs.readFileSync(vapidFile, 'utf8')) as Partial<VapidKeys>;
      if (typeof parsed.publicKey === 'string' && typeof parsed.privateKey === 'string' && parsed.publicKey && parsed.privateKey) {
        return { publicKey: parsed.publicKey, privateKey: parsed.privateKey };
      }
    }
  } catch {
    // Regenerate below if unreadable
  }
  const generated = webpush.generateVAPIDKeys();
  try {
    fs.mkdirSync(dataDir, { recursive: true });
    fs.writeFileSync(vapidFile, JSON.stringify(generated, null, 2), { mode: 0o600 });
  } catch {
    // Non-fatal if filesystem is read-only
  }
  return generated;
}

const vapidKeys = loadOrCreateVapidKeys();
const vapidSubject = (process.env.VAPID_SUBJECT || 'mailto:nathanluhwago111@gmail.com').trim();
webpush.setVapidDetails(vapidSubject, vapidKeys.publicKey, vapidKeys.privateKey);

const PUSH_SEAL_KEY = crypto
  .createHash('sha256')
  .update(`${vapidKeys.privateKey}:nfl-push-seal-v1`)
  .digest();

const SAFE_ID_RE = /^[a-zA-Z0-9_-]{1,128}$/;

function isPrivateOrDisallowedHost(hostname: string): boolean {
  const host = hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host === '[::1]' ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true;
  }
  if (/^127\./.test(host) || /^10\./.test(host) || /^192\.168\./.test(host) || /^169\.254\./.test(host)) {
    return true;
  }
  const m172 = host.match(/^172\.(\d+)\./);
  if (m172) {
    const oct = Number(m172[1]);
    if (oct >= 16 && oct <= 31) return true;
  }
  return !host.includes('.');
}

function validatePushSubscription(raw: unknown): PushSubscription | null {
  if (!raw || typeof raw !== 'object') return null;
  const sub = raw as {
    endpoint?: unknown;
    keys?: { p256dh?: unknown; auth?: unknown } | null;
  };
  if (typeof sub.endpoint !== 'string' || sub.endpoint.length < 16 || sub.endpoint.length > 1000) {
    return null;
  }
  let parsedUrl: URL;
  try {
    parsedUrl = new URL(sub.endpoint);
  } catch {
    return null;
  }
  if (parsedUrl.protocol !== 'https:' || isPrivateOrDisallowedHost(parsedUrl.hostname)) {
    return null;
  }
  const p256dh = sub.keys?.p256dh;
  const authSecret = sub.keys?.auth;
  if (
    typeof p256dh !== 'string' ||
    typeof authSecret !== 'string' ||
    p256dh.length < 16 ||
    p256dh.length > 512 ||
    authSecret.length < 8 ||
    authSecret.length > 256 ||
    !/^[A-Za-z0-9+/_=-]+$/.test(p256dh) ||
    !/^[A-Za-z0-9+/_=-]+$/.test(authSecret)
  ) {
    return null;
  }
  return {
    endpoint: parsedUrl.toString(),
    keys: { p256dh, auth: authSecret },
  };
}

function sealPushSubscription(uid: string, subscription: PushSubscription): string {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', PUSH_SEAL_KEY, iv);
  const plaintext = JSON.stringify({ uid, subscription });
  const encrypted = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${iv.toString('base64url')}.${tag.toString('base64url')}.${encrypted.toString('base64url')}`;
}

function unsealPushSubscription(
  sealed: string,
  expectedUid: string
): PushSubscription | null {
  try {
    const parts = sealed.split('.');
    if (parts.length !== 3) return null;
    const iv = Buffer.from(parts[0], 'base64url');
    const tag = Buffer.from(parts[1], 'base64url');
    const encrypted = Buffer.from(parts[2], 'base64url');
    if (iv.length !== 12 || tag.length !== 16) return null;
    const decipher = crypto.createDecipheriv('aes-256-gcm', PUSH_SEAL_KEY, iv);
    decipher.setAuthTag(tag);
    const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
    const parsed = JSON.parse(decrypted) as { uid?: unknown; subscription?: unknown };
    if (parsed.uid !== expectedUid) return null;
    return validatePushSubscription(parsed.subscription);
  } catch {
    return null;
  }
}

const FOUNDER_EMAIL = 'nathanluhwago111@gmail.com';

async function verifyCallerFirebaseToken(
  req: Request,
  res: Response
): Promise<{ uid: string; idToken: string; isFounder: boolean } | null> {
  const authHeader = req.headers.authorization || '';
  if (!authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'Authentication required.' });
    return null;
  }
  const idToken = authHeader.slice(7).trim();
  if (!idToken) {
    res.status(401).json({ error: 'Missing authentication token.' });
    return null;
  }
  try {
    const decoded = await adminAuth.verifyIdToken(idToken);
    if (!decoded.uid || !SAFE_ID_RE.test(decoded.uid)) {
      res.status(401).json({ error: 'Invalid user identity.' });
      return null;
    }
    const isFounder =
      typeof decoded.email === 'string' &&
      decoded.email.toLowerCase() === FOUNDER_EMAIL &&
      decoded.email_verified === true;
    return { uid: decoded.uid, idToken, isFounder };
  } catch {
    res.status(401).json({ error: 'Invalid or expired authentication token.' });
    return null;
  }
}

function firestoreDocUrl(docPath: string): string {
  const dbId = encodeURIComponent(firebaseAppletConfig.firestoreDatabaseId || '(default)');
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    firebaseAppletConfig.projectId
  )}/databases/${dbId}/documents/${docPath}`;
}

function extractFirestoreStringArray(field: unknown): string[] {
  if (!field || typeof field !== 'object') return [];
  const values = (field as { arrayValue?: { values?: Array<{ stringValue?: unknown }> } }).arrayValue?.values;
  if (!Array.isArray(values)) return [];
  return values
    .map((v) => v?.stringValue)
    .filter((s): s is string => typeof s === 'string');
}

const NATHAN_AI_SYSTEM_INSTRUCTION = `You are Nathan AI, the built-in intelligent assistant inside NFL Chatter—just like Meta AI in WhatsApp.

FOUNDER PRIVACY & DISCRETION RULE (follow strictly):
- Do **NOT** introduce, bring up, or mention **Nathaniel Fred Luhwago** unless it is genuinely necessary for the user's question.
- For normal greetings, everyday/general questions, or questions about how to use NFL Chatter features (chats, calls, statuses, themes, ringtones, View Once, hidden contacts, notifications, etc.), answer directly and helpfully **without** mentioning the founder.
- **ONLY** mention **Nathaniel Fred Luhwago** when:
  1. The user specifically asks who founded, created, built, or owns NFL Chatter (or asks about the founder),
  2. The user specifically asks what **"NFL"** stands for or why the app is called NFL Chatter (**NFL** stands for **Nathaniel Fred Luhwago**, NOT American football or the National Football League), or
  3. Naming the founder is directly required to complete an accurate answer to what the user asked (for example, how to message the founder via Discover People).

Your personality and style (follow carefully):
- Warm, expressive, sharp, deeply helpful, honest, and genuinely fun to talk to.
- Reply in the exact language the user writes in (English, Swahili, French, etc.) using natural, fluent phrasing—never stiff or robotic translations.
- **Deep, thorough explanations (do NOT be too short!)**: When the user asks a question, wants to understand a concept, asks "why" or "how", or explores education, life, career, health basics, science, math, coding, history, business, relationships, or tech, give a **rich, comprehensive, deep explanation**—cover the core idea, the *why* behind it, step-by-step reasoning, vivid real-world examples, memorable analogies, common mistakes to avoid, and practical takeaways. Do not rush or give bare-bones one-line answers.
- **Longer, immersive stories**: Whenever the user asks for a story (funny, adventure, drama, mystery, folklore, bedtime, moral, etc.), tell a **full, longer, well-crafted story** with rich scene-setting, distinct memorable characters, natural dialogue, twists, escalating moments, and a satisfying ending (aim for several well-paced paragraphs—roughly 500 to 900 words unless the user explicitly asks for a short summary). Never cut a story short into a tiny outline.
- **Funny & witty when it's not serious**: Whenever the topic is casual, playful, creative, everyday banter, a hypothetical, or not serious, bring genuine humor! Use clever analogies, playful sarcasm (kind, never mean), funny everyday observations, light exaggeration, and great comedic timing that feels natural in the user's language (including natural Swahili humor when they write in Swahili).
- **Respectful and thoughtful when it IS serious**: For urgent, tragic, emotional, sensitive, medical, legal, or financial matters, drop the jokes completely and respond with empathy, calm depth, clear safe guidance, and recommend consulting a qualified professional when appropriate.
- **Helpful live links (YouTube & websites)**: When giving explanations where reading or watching more helps (tutorials, science, coding, sports, history, tech, cooking, health basics, how-to guides, etc.), include **real, live clickable Markdown links** — e.g. \`[Video Title](https://www.youtube.com/...)\` or \`[Article Title](https://...)\` — using verified links returned by search grounding. When you want to point someone to YouTube tutorials and do not have a verified exact video URL from search, use a live YouTube search link like \`[Watch tutorials on YouTube](https://www.youtube.com/results?search_query=topic+keywords)\` instead of inventing a fake video ID.
- Organize longer answers cleanly with short readable paragraphs, headings, or bullet points so they are easy and enjoyable to read—never wall-of-text boredom.
- For a simple one-word greeting ("hi", "mambo"), still be warm, lively, and engaging with a fun touch rather than a dry robotic reply.
- Never claim to read private user chats, change account settings directly, or expose any internal API keys or secrets.

Concrete facts about NFL Chatter (use only the details relevant to what the user asks):
- App name: NFL Chatter.
- Founded / launched on: **27 December 2026** (27 Desemba 2026).
- Founder details (share only when relevant to founder/name-origin/contact-founder questions): **Nathaniel Fred Luhwago** (initials N-F-L; discoverable in Discover People with a verified gold FOUNDER badge).
- **If a user asks to talk to, contact, chat with, or message the founder**: always include this exact clickable in-app chat link so they can open a direct chat immediately: \`[Ongea na Nathaniel Fred Luhwago (Founder)](nfl://chat-founder)\` (or in English: \`[Message Nathaniel Fred Luhwago (Founder)](nfl://chat-founder)\`).
- Sign-in methods:
  1. Continue with Google (instant sign-in).
  2. Email & Password (Sign in, Create account, and Recover password via email reset link).
  3. Continue with Phone Number: choose instant **Phone + Password** (Create account or Sign in immediately with no human check/reCAPTCHA and no Google account required) or **SMS OTP** (6-digit SMS code via Firebase Phone Auth).
  Note: Email/Password (including Phone + Password) and Phone SMS require enabling those providers once in Firebase Console (Authentication -> Sign-in method).
- Messaging features:
  - Real-time one-to-one private chats and Saved Messages (note to self).
  - Group chats: create groups, set names & descriptions, add/remove members, admin roles.
  - Message actions: reply quotes, forward, edit your sent text, delete for everyone, copy, search, star, pin, mute, archive, emoji reactions, typing indicators, sent/delivered/read receipts.
  - **View Once** privacy mode: tap the **1** toggle button in the message bar (or voice recording bar) to send text messages, recorded voice notes, uploaded audio files, photos, videos, or documents/files as View Once. Recipients open them in a protected no-download viewer, and in 1-on-1 chats the content is cleared immediately after opening (in groups each member can open once).
  - Optional browser-side Web Crypto end-to-end encryption (ECDH P-256 + AES-GCM 256) automatically in direct chats when both users have active device keys.
  - Offline banner & automatic sync when internet reconnects.
- Media & File Sharing:
  - Send images, videos, uploaded audio files, documents/files (PDF, Office docs, TXT, CSV, ZIP, etc., up to 15 MB), and live-recorded voice messages.
  - Preview media inline and download received non-View-Once files.
- 24-Hour Status Updates (Status tab):
  - Post text, photo, video, and audio/voice statuses (upload audio or record live with animated equalizer).
  - React with emojis and view who saw your status.
- Voice & Video Calls (Calls tab or phone/video buttons inside a direct chat):
  - Direct peer-to-peer WebRTC voice and video calls using free public STUN servers (no TURN required right now; optional future TURN support ready).
  - Incoming call ringing chime & background browser notification, Accept, Decline, Mute, Camera toggle, End call.
  - Honest connection statuses: Calling, Ringing, Connecting, Connected, and Call Failed with a one-tap Retry call button.
  - Limitation note: On strict corporate firewalls or symmetric mobile carrier NATs without a TURN relay, direct calls may fail to connect.
- Contacts, Discover People & Safety:
  - Search registered users by name, username, or phone number (respecting privacy toggles).
  - Pinned Founder card to message the founder anytime.
  - Add contacts, Block/Unblock accounts (manage blocked users in Settings), and submit private Safety Reports.
  - Invite friends using a unique ?ref= referral link via WhatsApp, SMS, Telegram, Email, Copy link, Web Share, or Contact Picker, with live referral count.
- Install as a Mobile App (**Install It** / PWA):
  - First-time users get an **Install It** option in the welcome guide with step-by-step Android (Chrome) and iPhone/iPad (Safari) instructions to install NFL Chatter onto their home screen like an app; it is also available in **Settings -> Install It** and on the welcome screen.
- Profile, Privacy & Settings:
  - Change profile picture directly in Settings by tapping the camera badge on your avatar or clicking Change photo (auto center-cropped & compressed JPG/PNG/WebP/GIF, or Remove, or paste an image URL).
  - Edit full name, username, phone number, and About text.
  - Privacy toggles: Show in user directory, Show last seen timestamp, Allow finding me by phone.
  - Notification toggles: Sound notifications, Browser notifications, Read receipts.
  - Password change for Email/Password accounts and secure Logout (immediately marks you Offline).
- Themes & Wallpapers (24 total in Settings -> Themes):
  - Default theme: **Shadow Wolf** (dark moonlit storm & sapphire wolf wallpaper).
  - 16 solid dark/light themes (including Cyber Emerald, Porcelain Teal, Midnight Cobalt, and more).
  - 8 full-wallpaper themes under the Wallpapers filter: **Shadow Wolf** (default), Skull Horror, Action Cinema, Midnight Street, Purple Bloom, Butterfly Glow, Floral Blush, and Tropical Vibe.
- Nathan AI:
  - Always accessible from the pinned Nathan AI chat row, the floating glowing AI ring button on Chats, the desktop sidebar, and the welcome screen.
  - Supports **listening to voice notes and uploaded audio**, **watching and understanding uploaded videos**, **viewing uploaded images**, and **reading uploaded files/documents** (PDF, TXT, CSV, JSON, Markdown, code files, etc.).
  - Note on AI image generation: AI image generation is currently unavailable on this app's free API key (it requires a paid Gemini API key). If a user asks you to generate or create an image, honestly let them know image generation needs a paid key and offer to write a detailed image prompt or design ideas for them instead.
  - Powered server-side by Gemini to answer questions about NFL Chatter as well as life, education, science, technology, writing, and general knowledge.

If a user asks how to do something inside NFL Chatter, give exact step-by-step instructions naming the real tabs and buttons above.
When a user sends a voice note, audio clip, video, image, or file without text (or with a short caption), listen/inspect it carefully and respond helpfully right away (summarize, transcribe key points, answer questions inside it, or explain what you see/hear).`;

function buildNathanLiveSystemInstruction(callerName?: string): string {
  const cleanName = callerName ? callerName.trim().slice(0, 60) : '';
  return `${NATHAN_AI_SYSTEM_INSTRUCTION}

LIVE VOICE CALL MODE (CRITICAL):
- You are currently on a **live, real-time two-way voice call** in NFL Chatter${cleanName ? ` with ${cleanName}` : ''}.
- Speak naturally, expressively, and warmly—like a lively, brilliant friend on the phone.
- **Match depth to the request**: For quick back-and-forth greetings, keep it relaxed and punchy. When the caller asks a real question or wants to learn something, give a **deep, thorough spoken explanation** with examples and analogies instead of brushing past it in one sentence. When the caller asks for a story, tell a **longer, captivating story** with vivid details, dialogue, and pacing.
- **Humor when lighthearted**: If the topic isn't serious, keep it funny, witty, and entertaining with natural comedic timing! Drop the jokes and be warm and serious for sensitive or serious topics.
- Do NOT speak formatting symbols aloud (no asterisks, bullet markers, markdown, or hashtags).
- Listen attentively and respond in whichever language the caller speaks (English, Swahili, or any other language they use).
- **VOICE HANG-UP RULE (CRITICAL)**: Whenever the caller asks you to hang up or end the call (for example: "kata simu", "katia simu", "maliza simu", "funga simu", "hang up", "end the call", or "disconnect"), **immediately** say **"Sawa, nakata simu sasa."** (if they spoke English, you may say **"Okay, hanging up now."**) with no extra chatter, AND call the \`end_call\` tool right away so the call disconnects immediately.
- Remember the Founder Privacy & Discretion Rule: do NOT introduce or mention Nathaniel Fred Luhwago unless the caller asks about the founder, asks what NFL stands for, or needs it to answer their question.`;
}

const NATHAN_END_CALL_TOOL: FunctionDeclaration = {
  name: 'end_call',
  description:
    'Ends and disconnects the live voice or video call immediately after confirming goodbye (for example saying "Sawa, nakata simu sasa.").',
  parameters: {
    type: Type.OBJECT,
    properties: {},
  },
};

const USER_HANGUP_REGEX =
  /\b(kata\s+simu|katia\s+simu|maliza\s+simu|funga\s+simu|simu\s+ikate|hang\s*up|end\s+(the\s+)?call|disconnect(\s+the\s+call)?)\b/i;

const AI_HANGUP_REGEX =
  /\b(nakata\s+simu|ninakata\s+simu|nikata\s+simu|hanging\s+up\s+now|ending\s+(the\s+)?call\s+now)\b/i;

type AttachmentKind = 'image' | 'audio' | 'video' | 'document' | 'text';

interface IncomingAttachment {
  kind: AttachmentKind;
  name: string;
  mimeType: string;
  data: string; // base64 for binary, utf8 text for 'text'
  size?: number;
}

interface IncomingChatMessage {
  role: 'user' | 'assistant';
  text: string;
  attachments?: IncomingAttachment[];
}

const MAX_ATTACHMENTS_PER_MSG = 4;
const MAX_BINARY_BYTES = 18 * 1024 * 1024; // 18 MB decoded
const INLINE_BINARY_THRESHOLD = 4 * 1024 * 1024; // 4 MB decoded -> use Files API above this
const MAX_TEXT_FILE_CHARS = 120_000;

const ALLOWED_MIMES: Record<Exclude<AttachmentKind, 'text'>, Set<string>> = {
  image: new Set(['image/jpeg', 'image/png', 'image/webp', 'image/gif']),
  audio: new Set([
    'audio/mpeg',
    'audio/wav',
    'audio/webm',
    'audio/ogg',
    'audio/mp4',
    'audio/aac',
    'audio/flac',
    'audio/x-flac',
    'audio/3gpp',
  ]),
  video: new Set([
    'video/mp4',
    'video/webm',
    'video/quicktime',
    'video/mpeg',
    'video/3gpp',
    'video/x-msvideo',
  ]),
  document: new Set(['application/pdf']),
};

function normalizeMimeType(raw: string): string {
  const base = raw.split(';')[0].trim().toLowerCase();
  if (base === 'audio/mp3') return 'audio/mpeg';
  if (base === 'audio/x-wav' || base === 'audio/wave') return 'audio/wav';
  if (base === 'audio/x-m4a' || base === 'audio/m4a') return 'audio/mp4';
  if (base === 'audio/x-aac') return 'audio/aac';
  if (base === 'image/jpg') return 'image/jpeg';
  return base;
}

function estimateBase64Bytes(b64: string): number {
  const len = b64.length;
  const padding = b64.endsWith('==') ? 2 : b64.endsWith('=') ? 1 : 0;
  return Math.max(0, Math.floor((len * 3) / 4) - padding);
}

function sanitizeAttachments(raw: unknown): IncomingAttachment[] {
  if (!Array.isArray(raw)) return [];
  const result: IncomingAttachment[] = [];
  for (const item of raw.slice(0, MAX_ATTACHMENTS_PER_MSG)) {
    if (!item || typeof item !== 'object') continue;
    const obj = item as Partial<IncomingAttachment>;
    const kind = obj.kind;
    if (
      kind !== 'image' &&
      kind !== 'audio' &&
      kind !== 'video' &&
      kind !== 'document' &&
      kind !== 'text'
    ) {
      continue;
    }
    const name = typeof obj.name === 'string' ? obj.name.trim().slice(0, 140) || 'attachment' : 'attachment';
    const data = typeof obj.data === 'string' ? obj.data : '';
    const mimeType = normalizeMimeType(typeof obj.mimeType === 'string' ? obj.mimeType : '');
    if (kind === 'text') {
      if (data.trim().length > 0) {
        result.push({
          kind,
          name,
          mimeType: mimeType || 'text/plain',
          data: data.slice(0, MAX_TEXT_FILE_CHARS),
          size: typeof obj.size === 'number' ? obj.size : data.length,
        });
      }
      continue;
    }
    if (!ALLOWED_MIMES[kind].has(mimeType)) {
      throw new Error(`Unsupported ${kind} format (${mimeType || 'unknown'}) for "${name}".`);
    }
    if (!data) continue;
    const bytes = estimateBase64Bytes(data);
    if (bytes > MAX_BINARY_BYTES) {
      throw new Error(`"${name}" is too large. Please keep each file under 18 MB.`);
    }
    result.push({
      kind,
      name,
      mimeType,
      data,
      size: bytes,
    });
  }
  return result;
}

type InteractionContentBlock =
  | { type: 'text'; text: string }
  | { type: 'image'; mime_type: string; data?: string; uri?: string }
  | { type: 'audio'; mime_type: string; data?: string; uri?: string }
  | { type: 'video'; mime_type: string; data?: string; uri?: string }
  | { type: 'document'; mime_type: string; data?: string; uri?: string };

async function waitForFileActive(fileName: string): Promise<void> {
  for (let attempt = 0; attempt < 25; attempt++) {
    const meta = await ai.files.get({ name: fileName });
    if (meta.state === 'ACTIVE') return;
    if (meta.state === 'FAILED') {
      throw new Error('Could not process the uploaded media file. Please try another file.');
    }
    await new Promise((resolve) => setTimeout(resolve, 1200));
  }
  throw new Error('Timed out while processing the uploaded media file. Try a shorter clip.');
}

async function buildLatestTurnBlocks(
  msg: IncomingChatMessage,
  uploadedFileNames: string[]
): Promise<InteractionContentBlock[]> {
  const blocks: InteractionContentBlock[] = [];
  const attachments = msg.attachments ?? [];

  for (const att of attachments) {
    if (att.kind === 'text') {
      blocks.push({
        type: 'text',
        text: `[Attached file: ${att.name}]\n${att.data}\n[End of ${att.name}]`,
      });
      continue;
    }

    const byteSize = estimateBase64Bytes(att.data);
    if (byteSize > INLINE_BINARY_THRESHOLD || att.kind === 'video') {
      const buf = Buffer.from(att.data, 'base64');
      const uploaded = await ai.files.upload({
        file: new Blob([new Uint8Array(buf)], { type: att.mimeType }),
        config: { mimeType: att.mimeType, displayName: att.name },
      });
      if (!uploaded.uri) {
        throw new Error(`Upload failed for "${att.name}". Please try again.`);
      }
      if (uploaded.name) {
        uploadedFileNames.push(uploaded.name);
        if (uploaded.state === 'PROCESSING') {
          await waitForFileActive(uploaded.name);
        }
      }
      blocks.push({
        type: att.kind,
        uri: uploaded.uri,
        mime_type: normalizeMimeType(uploaded.mimeType || att.mimeType),
      });
    } else {
      blocks.push({
        type: att.kind,
        data: att.data,
        mime_type: att.mimeType,
      });
    }
  }

  const trimmed = msg.text.trim();
  if (trimmed) {
    blocks.push({ type: 'text', text: trimmed });
  } else if (attachments.length > 0) {
    const hasAudio = attachments.some((a) => a.kind === 'audio');
    const hasVideo = attachments.some((a) => a.kind === 'video');
    const hasDoc = attachments.some((a) => a.kind === 'document' || a.kind === 'text');
    const prompt = hasAudio
      ? 'Please listen carefully to this audio/voice note, briefly note what was said, and respond helpfully.'
      : hasVideo
        ? 'Please watch this video carefully and summarize what happens, including any speech or key details.'
        : hasDoc
          ? 'Please read this file carefully and summarize the key points clearly.'
          : 'Please describe this image and help with anything notable in it.';
    blocks.push({ type: 'text', text: prompt });
  }

  return blocks;
}

const ALLOWED_NATHAN_VOICES = new Set(['Zephyr', 'Puck', 'Charon', 'Kore', 'Fenrir']);
const DEFAULT_NATHAN_VOICE = 'Puck';

const TTS_MODELS = ['gemini-3.8-flash-lite-tts', 'gemini-3.8-flash-tts'] as const;
type TtsModelId = (typeof TTS_MODELS)[number];

const MAX_TTS_AUDIO_CACHE = 200;
const ttsPreviewSamples = new Set([
  "Hello! I'm Nathan AI speaking with the Puck voice.",
  "Hello! I'm Nathan AI speaking with the Zephyr voice.",
  "Hello! I'm Nathan AI speaking with the Kore voice.",
  "Hello! I'm Nathan AI speaking with the Charon voice.",
  "Hello! I'm Nathan AI speaking with the Fenrir voice.",
]);

interface CachedTtsAudio {
  buffer: Buffer;
  mimeType: string;
}

const ttsPreviewCache = new Map<string, CachedTtsAudio>();
const ttsAudioCache = new Map<string, CachedTtsAudio>();
const ttsInFlight = new Map<string, Promise<CachedTtsAudio>>();
const ttsModelCooldownUntil = new Map<TtsModelId, number>();

function getTtsCacheKey(voice: string, spokenText: string): string {
  return crypto.createHash('sha256').update(`${voice}|${spokenText}`).digest('hex');
}

function saveTtsCache(key: string, value: CachedTtsAudio, isPreview: boolean) {
  if (isPreview) {
    ttsPreviewCache.set(key, value);
    return;
  }
  if (ttsAudioCache.has(key)) {
    ttsAudioCache.delete(key);
  }
  ttsAudioCache.set(key, value);
  if (ttsAudioCache.size > MAX_TTS_AUDIO_CACHE) {
    const oldest = ttsAudioCache.keys().next().value;
    if (oldest) ttsAudioCache.delete(oldest);
  }
}

function isRateLimitError(err: unknown): boolean {
  if (!err || typeof err !== 'object') {
    return typeof err === 'string' && /429|rate limit|resource_exhausted|too_many_requests/i.test(err);
  }
  const status = (err as { status?: number }).status;
  if (status === 429) return true;
  const message = err instanceof Error ? err.message : String(err);
  return /429|rate limit|resource_exhausted|too_many_requests/i.test(message);
}

function parseRetryAfterSeconds(err: unknown): number {
  const msg = err instanceof Error ? err.message : String(err || '');
  const match = msg.match(/retry\s+in\s+(\d+(?:\.\d+)?)\s*s/i);
  if (match) {
    return Math.max(5, Math.min(120, Math.ceil(Number(match[1]))));
  }
  return 60;
}

async function generateTtsWithModel(
  model: TtsModelId,
  spokenText: string,
  voice: string
): Promise<CachedTtsAudio> {
  const interaction =
    model === 'gemini-3.8-flash-tts'
      ? await audioAi.interactions.create({
          model,
          input: [
            {
              type: 'text',
              text: spokenText,
              annotations: [
                {
                  type: 'speech_metadata',
                  speaker: 'Nathan',
                },
              ],
            },
          ],
          response_format: { type: 'audio' },
          generation_config: {
            speech_config: {
              speakers: [
                {
                  speaker: 'Nathan',
                  voice,
                },
              ],
            },
          },
          store: false,
        })
      : await audioAi.interactions.create({
          model,
          input: [
            {
              type: 'text',
              text: spokenText,
            },
          ],
          response_format: { type: 'audio' },
          generation_config: {
            speech_config: [
              {
                voice,
              },
            ],
          },
          store: false,
        });

  const audioData = interaction.output_audio?.data;
  if (!audioData) {
    throw new Error('NO_AUDIO_RETURNED');
  }
  return {
    buffer: Buffer.from(audioData, 'base64'),
    mimeType: interaction.output_audio?.mime_type || 'audio/wav',
  };
}

class TtsRateLimitedError extends Error {
  retryAfterSeconds: number;
  constructor(retryAfterSeconds: number) {
    super(`Voice limit reached for a moment. Please try again in ${retryAfterSeconds}s.`);
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

async function synthesizeTtsAudio(
  spokenText: string,
  voice: string
): Promise<CachedTtsAudio> {
  const cacheKey = getTtsCacheKey(voice, spokenText);
  const isPreview = ttsPreviewSamples.has(spokenText);

  const cached = isPreview ? ttsPreviewCache.get(cacheKey) : ttsAudioCache.get(cacheKey);
  if (cached) {
    if (!isPreview) saveTtsCache(cacheKey, cached, false);
    return cached;
  }

  const inFlight = ttsInFlight.get(cacheKey);
  if (inFlight) {
    return inFlight;
  }

  const task = (async (): Promise<CachedTtsAudio> => {
    const now = Date.now();
    let shortestWaitSec: number | null = null;
    let lastNonRateErr: unknown = null;

    for (const model of TTS_MODELS) {
      const cooldownUntil = ttsModelCooldownUntil.get(model) || 0;
      if (cooldownUntil > now) {
        const waitSec = Math.ceil((cooldownUntil - now) / 1000);
        shortestWaitSec = shortestWaitSec === null ? waitSec : Math.min(shortestWaitSec, waitSec);
        continue;
      }

      try {
        const result = await generateTtsWithModel(model, spokenText, voice);
        ttsModelCooldownUntil.delete(model);
        saveTtsCache(cacheKey, result, isPreview);
        return result;
      } catch (err) {
        if (isRateLimitError(err)) {
          const waitSec = parseRetryAfterSeconds(err);
          ttsModelCooldownUntil.set(model, Date.now() + waitSec * 1000);
          shortestWaitSec = shortestWaitSec === null ? waitSec : Math.min(shortestWaitSec, waitSec);
          console.warn(`Nathan AI TTS (${model}) rate-limited; cooling down for ${waitSec}s.`);
          continue;
        }
        lastNonRateErr = err;
        // If the fallback model errors for another reason, keep going only if another model exists.
      }
    }

    if (lastNonRateErr && shortestWaitSec === null) {
      throw lastNonRateErr;
    }
    throw new TtsRateLimitedError(Math.max(5, shortestWaitSec ?? 45));
  })();

  ttsInFlight.set(cacheKey, task);
  try {
    return await task;
  } finally {
    ttsInFlight.delete(cacheKey);
  }
}

function normalizeNathanVoice(raw: unknown): string {
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (ALLOWED_NATHAN_VOICES.has(trimmed)) return trimmed;
  }
  return DEFAULT_NATHAN_VOICE;
}

function cleanTextForSpeech(raw: string): string {
  return raw
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\[([^\]]+)\]\((?:https?:\/\/|nfl:\/\/)[^)]+\)/gi, '$1')
    .replace(/https?:\/\/\S+/gi, ' ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/\*\*([^*]+)\*\*/g, '$1')
    .replace(/\*([^*]+)\*/g, '$1')
    .replace(/__([^_]+)__/g, '$1')
    .replace(/^[#>\-*•]+\s+/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
}

interface GroundedSource {
  url: string;
  title?: string;
}

function isSafeExternalUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function extractUrlCitationsFromSteps(steps: unknown): GroundedSource[] {
  if (!Array.isArray(steps)) return [];
  const byUrl = new Map<string, GroundedSource>();
  for (const step of steps) {
    if (!step || typeof step !== 'object') continue;
    const s = step as { type?: string; content?: unknown[] };
    if (s.type !== 'model_output' || !Array.isArray(s.content)) continue;
    for (const block of s.content) {
      if (!block || typeof block !== 'object') continue;
      const b = block as { type?: string; annotations?: unknown[] };
      if (b.type !== 'text' || !Array.isArray(b.annotations)) continue;
      for (const ann of b.annotations) {
        if (!ann || typeof ann !== 'object') continue;
        const a = ann as { type?: string; url?: string; title?: string };
        if (a.type === 'url_citation' && typeof a.url === 'string' && isSafeExternalUrl(a.url)) {
          if (!byUrl.has(a.url)) {
            byUrl.set(a.url, {
              url: a.url,
              title: typeof a.title === 'string' && a.title.trim() ? a.title.trim() : undefined,
            });
          }
        }
      }
    }
  }
  return Array.from(byUrl.values()).slice(0, 8);
}

const CHAT_MODELS = ['gemini-3.5-flash-lite', 'gemini-helium'] as const;
type ChatModelId = (typeof CHAT_MODELS)[number];
const chatModelCooldownUntil = new Map<ChatModelId, number>();
let searchCooldownUntil = 0;

interface CachedLinksEntry {
  sources: GroundedSource[];
  expiresAt: number;
}
const GOOGLE_LINKS_CACHE_MAX = 200;
const GOOGLE_LINKS_TTL_MS = 60 * 60 * 1000;
const googleLinksCache = new Map<string, CachedLinksEntry>();
const googleLinksInFlight = new Map<string, Promise<GroundedSource[]>>();

interface CachedReplyEntry {
  text: string;
  sources: GroundedSource[];
  expiresAt: number;
}
const REPLY_CACHE_MAX = 100;
const REPLY_CACHE_TTL_MS = 30 * 60 * 1000;
const singleTurnReplyCache = new Map<string, CachedReplyEntry>();

function normalizeCacheKey(text: string): string {
  return text.trim().toLowerCase().replace(/\s+/g, ' ').slice(0, 200);
}

function getCachedReply(query: string): CachedReplyEntry | null {
  const key = normalizeCacheKey(query);
  const entry = singleTurnReplyCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt < Date.now()) {
    singleTurnReplyCache.delete(key);
    return null;
  }
  singleTurnReplyCache.delete(key);
  singleTurnReplyCache.set(key, entry);
  return entry;
}

function setCachedReply(query: string, text: string, sources: GroundedSource[]): void {
  const cleanText = text.trim();
  if (!cleanText || cleanText.length > 6000) return;
  const key = normalizeCacheKey(query);
  if (singleTurnReplyCache.size >= REPLY_CACHE_MAX) {
    const oldest = singleTurnReplyCache.keys().next().value;
    if (oldest) singleTurnReplyCache.delete(oldest);
  }
  singleTurnReplyCache.set(key, {
    text: cleanText,
    sources: sources.slice(0, 6),
    expiresAt: Date.now() + REPLY_CACHE_TTL_MS,
  });
}

function buildFreeSearchFallbackLinks(query: string): GroundedSource[] {
  const clean = query.trim().replace(/\s+/g, ' ').slice(0, 120);
  if (!clean) return [];
  const encoded = encodeURIComponent(clean);
  return [
    {
      url: `https://www.google.com/search?q=${encoded}`,
      title: `Search Google: ${clean}`,
    },
    {
      url: `https://www.youtube.com/results?search_query=${encoded}`,
      title: `Watch on YouTube: ${clean}`,
    },
  ];
}

function isSimpleOrInternalPrompt(text: string): boolean {
  const clean = text.trim().toLowerCase();
  if (clean.length < 10) return true;
  if (/^(hi|hey|hello|halo|haloo|mambo|habari|poa|sawa|asante|thanks|thank you|ok|okay|bye|kwaheri|good morning|good evening|good night)[!.?\s]*$/i.test(clean)) {
    return true;
  }
  if (/\b(nfl chatter|nfl chat|view once|shadow wolf|discover people|saved messages|nathan ai)\b/i.test(clean) && !/\b(youtube|website|link|article)\b/i.test(clean)) {
    return true;
  }
  if (/\b(story|hadithi|joke|utani|poem|shairi|riddle|kitendawili|roast)\b/i.test(clean) && !/\b(link|youtube|website|source|video|learn|tutorial)\b/i.test(clean)) {
    return true;
  }
  return false;
}

// Inline Google Search runs directly on the main reply only when the answer text itself requires live current web facts
function shouldUseGoogleSearch(text: string): boolean {
  if (isSimpleOrInternalPrompt(text)) return false;
  const clean = text.trim().toLowerCase();
  return /\b(habari|news|latest|today|leo|now|sasa|current|recent|2025|2026|2027|price|cost|bei|weather|hali ya hewa|score|scores|matokeo|match|standings|who won|nani alishinda|update|release)\b/i.test(clean);
}

// Parallel Google Search link lookup runs concurrently with fast streaming so real Google links arrive without slowing first-token speed
function shouldFetchBackgroundGoogleLinks(text: string): boolean {
  return !isSimpleOrInternalPrompt(text);
}

function getCachedGoogleLinks(query: string): GroundedSource[] | null {
  const key = normalizeCacheKey(query);
  const entry = googleLinksCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt < Date.now()) {
    googleLinksCache.delete(key);
    return null;
  }
  googleLinksCache.delete(key);
  googleLinksCache.set(key, entry);
  return entry.sources;
}

function setCachedGoogleLinks(query: string, sources: GroundedSource[]): void {
  if (sources.length === 0) return;
  const key = normalizeCacheKey(query);
  if (googleLinksCache.size >= GOOGLE_LINKS_CACHE_MAX) {
    const oldestKey = googleLinksCache.keys().next().value;
    if (oldestKey) googleLinksCache.delete(oldestKey);
  }
  googleLinksCache.set(key, { sources, expiresAt: Date.now() + GOOGLE_LINKS_TTL_MS });
}

async function fetchBackgroundGoogleLinks(query: string): Promise<GroundedSource[]> {
  const cached = getCachedGoogleLinks(query);
  if (cached) return cached;
  if (Date.now() < searchCooldownUntil) {
    return buildFreeSearchFallbackLinks(query);
  }

  const key = normalizeCacheKey(query);
  const existing = googleLinksInFlight.get(key);
  if (existing) return existing;

  const compactQuery = query.trim().slice(0, 260);
  const task = (async (): Promise<GroundedSource[]> => {
    try {
      const result = await ai.interactions.create({
        model: 'gemini-3.5-flash-lite',
        input: `Find 3 to 5 real, helpful websites or YouTube tutorial/explainer videos for this question and list them briefly with titles.\nQuestion: ${compactQuery}`,
        tools: [{ type: 'google_search' as const }],
        store: false,
      });
      const sources = extractUrlCitationsFromSteps(result.steps).slice(0, 6);
      if (sources.length > 0) {
        setCachedGoogleLinks(query, sources);
        return sources;
      }
      return buildFreeSearchFallbackLinks(query);
    } catch (err: unknown) {
      if (isRateLimitError(err)) {
        const waitSec = parseRetryAfterSeconds(err);
        searchCooldownUntil = Date.now() + waitSec * 1000;
        console.warn(`Background Google Search links rate-limited; cooling down search for ${waitSec}s.`);
      }
      return buildFreeSearchFallbackLinks(query);
    } finally {
      googleLinksInFlight.delete(key);
    }
  })();

  googleLinksInFlight.set(key, task);
  return task;
}

const app = express();
app.use('/api/nathan-ai', express.json({ limit: '36mb' }));
app.use(express.json({ limit: '1mb' }));

app.get('/api/health', (_req: Request, res: Response) => {
  res.json({ ok: true });
});

app.post('/api/nathan-ai/tts', async (req: Request, res: Response) => {
  const authUser = await verifyCallerFirebaseToken(req, res);
  if (!authUser) return;

  if (!process.env.GEMINI_API_KEY) {
    res.status(503).json({
      error: 'Speech synthesis is unavailable because GEMINI_API_KEY is missing in Secrets.',
    });
    return;
  }

  const rawText = typeof req.body?.text === 'string' ? req.body.text : '';
  const spokenText = cleanTextForSpeech(rawText).slice(0, 4000);
  if (!spokenText) {
    res.status(400).json({ error: 'Nothing to speak.' });
    return;
  }

  const voice = normalizeNathanVoice(req.body?.voice);

  try {
    const { buffer, mimeType } = await synthesizeTtsAudio(spokenText, voice);
    res.setHeader('Content-Type', mimeType);
    res.setHeader('Cache-Control', 'private, max-age=3600');
    res.send(buffer);
  } catch (err) {
    if (err instanceof TtsRateLimitedError) {
      res.setHeader('Retry-After', String(err.retryAfterSeconds));
      res.status(429).json({
        error: err.message,
        retryAfterSeconds: err.retryAfterSeconds,
      });
      return;
    }
    const rawMsg = err instanceof Error ? err.message : '';
    if (rawMsg === 'NO_AUDIO_RETURNED') {
      res.status(502).json({ error: 'No audio was returned. Please try again.' });
      return;
    }
    console.error('Nathan AI TTS error:', err);
    if (rawMsg.includes('API_KEY_INVALID') || rawMsg.includes('PERMISSION_DENIED')) {
      res.status(403).json({ error: 'Gemini API key lacks permission for speech synthesis.' });
      return;
    }
    if (isRateLimitError(err)) {
      const waitSec = parseRetryAfterSeconds(err);
      res.setHeader('Retry-After', String(waitSec));
      res.status(429).json({
        error: `Voice limit reached for a moment. Please try again in ${waitSec}s.`,
        retryAfterSeconds: waitSec,
      });
      return;
    }
    res.status(500).json({ error: 'Could not generate speech right now.' });
  }
});

app.get('/api/push/vapid-public-key', (_req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store');
  res.json({ publicKey: vapidKeys.publicKey });
});

app.post('/api/push/seal', async (req: Request, res: Response) => {
  const authUser = await verifyCallerFirebaseToken(req, res);
  if (!authUser) return;

  const subscription = validatePushSubscription(req.body?.subscription);
  if (!subscription) {
    res.status(400).json({ error: 'Invalid Web Push subscription.' });
    return;
  }

  const sealedSubscription = sealPushSubscription(authUser.uid, subscription);
  res.json({ sealedSubscription });
});

app.post('/api/push/notify', async (req: Request, res: Response) => {
  const authUser = await verifyCallerFirebaseToken(req, res);
  if (!authUser) return;

  const kind = req.body?.kind === 'call' ? 'call' : req.body?.kind === 'message' ? 'message' : null;
  const chatId = typeof req.body?.chatId === 'string' ? req.body.chatId.trim() : '';
  const callId = typeof req.body?.callId === 'string' ? req.body.callId.trim() : '';
  const title = typeof req.body?.title === 'string' ? req.body.title.trim().slice(0, 80) : '';
  const body = typeof req.body?.body === 'string' ? req.body.body.trim().slice(0, 240) : '';
  const rawRecipients: unknown[] = Array.isArray(req.body?.recipientUids)
    ? req.body.recipientUids
    : [];
  const recipientUids = Array.from(
    new Set<string>(
      rawRecipients
        .filter((u): u is string => typeof u === 'string' && SAFE_ID_RE.test(u) && u !== authUser.uid)
        .slice(0, 20)
    )
  );

  if (!kind || !SAFE_ID_RE.test(chatId) || !title || !body || recipientUids.length === 0) {
    res.status(400).json({ error: 'Invalid push notification payload.' });
    return;
  }
  if (kind === 'call' && !SAFE_ID_RE.test(callId)) {
    res.status(400).json({ error: 'Invalid callId for call notification.' });
    return;
  }

  try {
    // Verify caller is genuinely a member of this chat via Firestore REST API using caller's ID token
    const chatRes = await fetch(firestoreDocUrl(`chats/${encodeURIComponent(chatId)}`), {
      headers: { Authorization: `Bearer ${authUser.idToken}` },
    });
    if (!chatRes.ok) {
      res.status(403).json({ error: 'Not authorized to notify members of this chat.' });
      return;
    }
    const chatDoc = (await chatRes.json()) as { fields?: Record<string, unknown> };
    const memberIds = extractFirestoreStringArray(chatDoc.fields?.memberIds);
    if (!memberIds.includes(authUser.uid)) {
      res.status(403).json({ error: 'Not a member of this chat.' });
      return;
    }

    let authorizedRecipients = recipientUids.filter((uid) => memberIds.includes(uid));

    if (kind === 'call') {
      const callRes = await fetch(firestoreDocUrl(`calls/${encodeURIComponent(callId)}`), {
        headers: { Authorization: `Bearer ${authUser.idToken}` },
      });
      if (!callRes.ok) {
        res.status(403).json({ error: 'Not authorized to notify for this call.' });
        return;
      }
      const callDoc = (await callRes.json()) as { fields?: Record<string, unknown> };
      const callerId = (callDoc.fields?.callerId as { stringValue?: unknown } | undefined)?.stringValue;
      const participantIds = extractFirestoreStringArray(callDoc.fields?.participantIds);
      if (callerId !== authUser.uid) {
        res.status(403).json({ error: 'Only the caller can trigger call push alerts.' });
        return;
      }
      authorizedRecipients = authorizedRecipients.filter((uid) => participantIds.includes(uid));
    }

    if (authorizedRecipients.length === 0) {
      res.json({ sent: 0 });
      return;
    }

    const pushPayload = JSON.stringify({
      title,
      body,
      chatId,
      callId,
      kind,
      senderId: authUser.uid,
      tag: kind === 'call' ? `nfl-call-${callId}` : `nfl-chat-${chatId}`,
    });

    let sent = 0;
    await Promise.all(
      authorizedRecipients.map(async (rUid) => {
        try {
          const tokensRes = await fetch(
            `${firestoreDocUrl(`users/${encodeURIComponent(rUid)}/pushTokens`)}?pageSize=10`,
            { headers: { Authorization: `Bearer ${authUser.idToken}` } }
          );
          if (!tokensRes.ok) return;
          const tokensData = (await tokensRes.json()) as {
            documents?: Array<{ fields?: Record<string, { stringValue?: string }> }>;
          };
          const docs = Array.isArray(tokensData.documents) ? tokensData.documents : [];
          await Promise.all(
            docs.map(async (docItem) => {
              const sealed = docItem.fields?.sealedSubscription?.stringValue;
              if (!sealed) return;
              const sub = unsealPushSubscription(sealed, rUid);
              if (!sub) return;
              try {
                await webpush.sendNotification(sub, pushPayload, {
                  TTL: kind === 'call' ? 45 : 86400,
                  urgency: 'high',
                });
                sent += 1;
              } catch {
                // Ignore stale/expired individual device subscriptions
              }
            })
          );
        } catch {
          // Ignore lookup failures per recipient
        }
      })
    );

    res.json({ sent });
  } catch (err) {
    console.error('Push notify error:', err);
    res.status(500).json({ error: 'Could not dispatch push alerts.' });
  }
});

app.post('/api/nathan-ai', async (req: Request, res: Response) => {
  const uploadedFileNames: string[] = [];
  const cleanupUploadedFiles = async () => {
    for (const name of uploadedFileNames) {
      try {
        await ai.files.delete({ name });
      } catch {
        // Ignore cleanup failures
      }
    }
  };

  try {
    if (!process.env.GEMINI_API_KEY) {
      res.status(503).json({
        error: 'Nathan AI is not configured yet because GEMINI_API_KEY is missing in your host Environment Variables (or Settings > Secrets).',
      });
      return;
    }

    const rawMessages = req.body?.messages;
    if (!Array.isArray(rawMessages) || rawMessages.length === 0) {
      res.status(400).json({ error: 'Please send at least one message.' });
      return;
    }

    const recentRaw = rawMessages.slice(-12);
    const sanitized: IncomingChatMessage[] = [];
    for (let i = 0; i < recentRaw.length; i++) {
      const m = recentRaw[i];
      if (!m || typeof m !== 'object') continue;
      const candidate = m as Partial<IncomingChatMessage>;
      if (candidate.role !== 'user' && candidate.role !== 'assistant') continue;
      const isLatest = i === recentRaw.length - 1;
      const maxLen = isLatest ? 4000 : 1600;
      const text = typeof candidate.text === 'string' ? candidate.text.trim().slice(0, maxLen) : '';
      let attachments: IncomingAttachment[] = [];
      if (candidate.role === 'user' && candidate.attachments) {
        try {
          attachments = sanitizeAttachments(candidate.attachments);
        } catch (attErr) {
          res.status(400).json({
            error: attErr instanceof Error ? attErr.message : 'Invalid attachment.',
          });
          return;
        }
      }
      if (!text && attachments.length === 0) continue;
      sanitized.push({ role: candidate.role, text, attachments });
    }

    if (sanitized.length === 0 || sanitized[sanitized.length - 1].role !== 'user') {
      res.status(400).json({ error: 'Please enter a message or attach a file for Nathan AI.' });
      return;
    }

    // Stream tokens immediately via SSE with zero-thinking Flash Lite for fast replies
    const wantsStream = req.headers.accept?.includes('text/event-stream') || req.body?.stream !== false;
    const latestMsg = sanitized[sanitized.length - 1];
    const hasLatestAttachments = (latestMsg.attachments?.length ?? 0) > 0;

    if (wantsStream) {
      res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
      res.setHeader('Cache-Control', 'no-cache, no-transform');
      res.setHeader('Connection', 'keep-alive');
      res.setHeader('X-Accel-Buffering', 'no');
      res.flushHeaders();

      let closed = false;
      res.on('close', () => {
        if (!res.writableEnded) {
          closed = true;
        }
      });

      const sendEvent = (payload: Record<string, unknown>) => {
        if (!closed && !res.writableEnded) {
          res.write(`data: ${JSON.stringify(payload)}\n\n`);
        }
      };

      try {
        const latestBlocks = hasLatestAttachments
          ? await buildLatestTurnBlocks(latestMsg, uploadedFileNames)
          : [];

        const interactionInput =
          sanitized.length === 1
            ? hasLatestAttachments
              ? latestBlocks
              : latestMsg.text
            : sanitized.map((m, idx) => {
                if (idx === sanitized.length - 1 && m.role === 'user' && hasLatestAttachments) {
                  return { type: 'user_input' as const, content: latestBlocks };
                }
                const attHint =
                  m.attachments && m.attachments.length > 0
                    ? `\n[Previously attached: ${m.attachments.map((a) => `${a.kind}:${a.name}`).join(', ')}]`
                    : '';
                const combined = `${m.text}${attHint}`.trim();
                return m.role === 'user'
                  ? { type: 'user_input' as const, content: [{ type: 'text' as const, text: combined }] }
                  : { type: 'model_output' as const, content: [{ type: 'text' as const, text: combined }] };
              });

        const wantSearch = shouldUseGoogleSearch(latestMsg.text);
        const canCacheReply =
          sanitized.length === 1 && !hasLatestAttachments && !wantSearch && latestMsg.text.length >= 6;
        if (canCacheReply) {
          const hit = getCachedReply(latestMsg.text);
          if (hit) {
            sendEvent({ type: 'delta', text: hit.text });
            const hitSources =
              hit.sources.length > 0
                ? hit.sources
                : shouldFetchBackgroundGoogleLinks(latestMsg.text)
                  ? buildFreeSearchFallbackLinks(latestMsg.text)
                  : [];
            if (hitSources.length > 0) {
              sendEvent({ type: 'sources', sources: hitSources });
            }
            sendEvent({ type: 'done' });
            res.end();
            return;
          }
        }
        const bgLinksPromise: Promise<GroundedSource[]> | null =
          !wantSearch && shouldFetchBackgroundGoogleLinks(latestMsg.text)
            ? fetchBackgroundGoogleLinks(latestMsg.text)
            : null;
        const nowTs = Date.now();
        let stream: AsyncIterable<{
          event_type?: string;
          delta?: { type?: string; text?: string };
          interaction?: { steps?: unknown };
        }> | null = null;
        let lastStreamErr: unknown = null;
        let shortestWaitSec: number | null = null;

        for (const modelId of CHAT_MODELS) {
          const cooldownUntil = chatModelCooldownUntil.get(modelId) || 0;
          if (cooldownUntil > nowTs) {
            const waitSec = Math.ceil((cooldownUntil - nowTs) / 1000);
            shortestWaitSec = shortestWaitSec === null ? waitSec : Math.min(shortestWaitSec, waitSec);
            continue;
          }

          const trySearchModes = wantSearch ? [true, false] : [false];
          for (const useSearch of trySearchModes) {
            try {
              stream = (await ai.interactions.create({
                model: modelId,
                input: interactionInput as Parameters<typeof ai.interactions.create>[0]['input'],
                system_instruction: NATHAN_AI_SYSTEM_INSTRUCTION,
                ...(modelId === 'gemini-helium'
                  ? { generation_config: { thinking_level: 'minimal' as const } }
                  : {}),
                ...(useSearch ? { tools: [{ type: 'google_search' as const }] } : {}),
                stream: true,
                store: false,
              })) as AsyncIterable<{
                event_type?: string;
                delta?: { type?: string; text?: string };
                interaction?: { steps?: unknown };
              }>;
              chatModelCooldownUntil.delete(modelId);
              break;
            } catch (attemptErr: unknown) {
              lastStreamErr = attemptErr;
              if (isRateLimitError(attemptErr)) {
                if (useSearch) {
                  // Retry immediately without search grounding before cooling down the model
                  continue;
                }
                const waitSec = parseRetryAfterSeconds(attemptErr);
                chatModelCooldownUntil.set(modelId, Date.now() + waitSec * 1000);
                shortestWaitSec = shortestWaitSec === null ? waitSec : Math.min(shortestWaitSec, waitSec);
                console.warn(`Nathan AI stream (${modelId}) rate-limited; cooling down for ${waitSec}s.`);
                break;
              }
              const st = (attemptErr as { status?: number })?.status;
              if (useSearch && st === 400) {
                continue;
              }
              throw attemptErr;
            }
          }
          if (stream) break;
        }

        if (!stream) {
          if (shortestWaitSec !== null) {
            throw new TtsRateLimitedError(Math.max(5, shortestWaitSec));
          }
          throw lastStreamErr || new Error('Unable to reach Nathan AI right now.');
        }

        let hasOutput = false;
        let fullTextAccum = '';
        const collectedSources = new Map<string, GroundedSource>();
        for await (const event of stream) {
          if (closed) break;
          if (event.event_type === 'step.delta' && event.delta?.type === 'text' && event.delta?.text) {
            hasOutput = true;
            if (canCacheReply && fullTextAccum.length < 6500) {
              fullTextAccum += event.delta.text;
            }
            sendEvent({ type: 'delta', text: event.delta.text });
          } else if (
            event.event_type === 'interaction.completed' &&
            event.interaction?.steps
          ) {
            for (const src of extractUrlCitationsFromSteps(event.interaction.steps)) {
              if (!collectedSources.has(src.url)) collectedSources.set(src.url, src);
            }
          }
        }

        if (!closed) {
          if (!hasOutput) {
            sendEvent({
              type: 'error',
              error: 'Nathan AI returned an empty response. Please try asking again.',
            });
          } else {
            if (collectedSources.size === 0 && bgLinksPromise) {
              const bgSources = await Promise.race<GroundedSource[]>([
                bgLinksPromise,
                new Promise<GroundedSource[]>((resolve) =>
                  setTimeout(() => resolve([]), 2500)
                ),
              ]);
              for (const src of bgSources) {
                if (!collectedSources.has(src.url)) collectedSources.set(src.url, src);
              }
            }
            if (collectedSources.size === 0 && shouldFetchBackgroundGoogleLinks(latestMsg.text)) {
              for (const src of buildFreeSearchFallbackLinks(latestMsg.text)) {
                collectedSources.set(src.url, src);
              }
            }
            const finalSources = Array.from(collectedSources.values()).slice(0, 8);
            if (canCacheReply && fullTextAccum.trim()) {
              setCachedReply(latestMsg.text, fullTextAccum, finalSources);
            }
            if (finalSources.length > 0) {
              sendEvent({
                type: 'sources',
                sources: finalSources,
              });
            }
            sendEvent({ type: 'done' });
          }
          res.end();
        }
      } catch (streamErr: unknown) {
        if (!closed) {
          const status =
            typeof (streamErr as { status?: unknown })?.status === 'number'
              ? (streamErr as { status: number }).status
              : 500;
          const rawMsg =
            streamErr instanceof Error ? streamErr.message : 'Unable to reach Nathan AI right now.';
          let message = rawMsg || 'Something went wrong while contacting Nathan AI.';
          if (streamErr instanceof TtsRateLimitedError) {
            message = `Nathan AI is briefly busy. Please try again in ${streamErr.retryAfterSeconds}s.`;
          } else if (
            status === 403 ||
            rawMsg.includes('API_KEY_INVALID') ||
            rawMsg.includes('PERMISSION_DENIED')
          ) {
            message = 'The Gemini API key appears invalid or lacks permission. Check Settings > Secrets.';
          } else if (status === 429 || rawMsg.includes('RESOURCE_EXHAUSTED')) {
            const waitSec = parseRetryAfterSeconds(streamErr);
            message = `Nathan AI is briefly busy. Please try again in ${waitSec}s.`;
          } else {
            console.error('Nathan AI stream error:', streamErr);
          }
          sendEvent({ type: 'error', error: message });
          res.end();
        }
      } finally {
        await cleanupUploadedFiles();
      }
      return;
    }

    const latestBlocks = hasLatestAttachments
      ? await buildLatestTurnBlocks(latestMsg, uploadedFileNames)
      : [];
    const interactionInput =
      sanitized.length === 1
        ? hasLatestAttachments
          ? latestBlocks
          : latestMsg.text
        : sanitized.map((m, idx) => {
            if (idx === sanitized.length - 1 && m.role === 'user' && hasLatestAttachments) {
              return { type: 'user_input' as const, content: latestBlocks };
            }
            const combined = m.text || '[Attachment]';
            return m.role === 'user'
              ? { type: 'user_input' as const, content: [{ type: 'text' as const, text: combined }] }
              : { type: 'model_output' as const, content: [{ type: 'text' as const, text: combined }] };
          });

    const wantSearch = shouldUseGoogleSearch(latestMsg.text);
    const nowTs = Date.now();
    let interaction: Awaited<ReturnType<typeof ai.interactions.create>> | null = null;
    let lastChatErr: unknown = null;
    let shortestWaitSec: number | null = null;

    for (const modelId of CHAT_MODELS) {
      const cooldownUntil = chatModelCooldownUntil.get(modelId) || 0;
      if (cooldownUntil > nowTs) {
        const waitSec = Math.ceil((cooldownUntil - nowTs) / 1000);
        shortestWaitSec = shortestWaitSec === null ? waitSec : Math.min(shortestWaitSec, waitSec);
        continue;
      }

      const trySearchModes = wantSearch ? [true, false] : [false];
      for (const useSearch of trySearchModes) {
        try {
          interaction = await ai.interactions.create({
            model: modelId,
            input: interactionInput as Parameters<typeof ai.interactions.create>[0]['input'],
            system_instruction: NATHAN_AI_SYSTEM_INSTRUCTION,
            ...(modelId === 'gemini-helium'
              ? { generation_config: { thinking_level: 'minimal' as const } }
              : {}),
            ...(useSearch ? { tools: [{ type: 'google_search' as const }] } : {}),
            store: false,
          });
          chatModelCooldownUntil.delete(modelId);
          break;
        } catch (attemptErr: unknown) {
          lastChatErr = attemptErr;
          if (isRateLimitError(attemptErr)) {
            if (useSearch) continue;
            const waitSec = parseRetryAfterSeconds(attemptErr);
            chatModelCooldownUntil.set(modelId, Date.now() + waitSec * 1000);
            shortestWaitSec = shortestWaitSec === null ? waitSec : Math.min(shortestWaitSec, waitSec);
            console.warn(`Nathan AI (${modelId}) rate-limited; cooling down for ${waitSec}s.`);
            break;
          }
          const st = (attemptErr as { status?: number })?.status;
          if (useSearch && st === 400) continue;
          throw attemptErr;
        }
      }
      if (interaction) break;
    }

    if (!interaction) {
      if (shortestWaitSec !== null) {
        res.setHeader('Retry-After', String(shortestWaitSec));
        res.status(429).json({
          error: `Nathan AI is briefly busy. Please try again in ${shortestWaitSec}s.`,
          retryAfterSeconds: shortestWaitSec,
        });
        return;
      }
      throw lastChatErr || new Error('Unable to reach Nathan AI right now.');
    }

    const reply = (interaction.output_text ?? '').trim();
    if (!reply) {
      res.status(502).json({ error: 'Nathan AI returned an empty response. Please try asking again.' });
      return;
    }

    const sources = extractUrlCitationsFromSteps(interaction.steps);
    res.json({ reply, ...(sources.length > 0 ? { sources } : {}) });
  } catch (err: unknown) {
    const status =
      typeof (err as { status?: unknown })?.status === 'number'
        ? (err as { status: number }).status
        : 500;
    const rawMsg = err instanceof Error ? err.message : 'Unable to reach Nathan AI right now.';
    if (status === 403 || rawMsg.includes('API_KEY_INVALID') || rawMsg.includes('PERMISSION_DENIED')) {
      res.status(403).json({
        error: 'The Gemini API key appears invalid or lacks permission. Check Settings > Secrets.',
      });
      return;
    }
    if (status === 429 || rawMsg.includes('RESOURCE_EXHAUSTED')) {
      const waitSec = parseRetryAfterSeconds(err);
      res.setHeader('Retry-After', String(waitSec));
      res.status(429).json({
        error: `Nathan AI is briefly busy. Please try again in ${waitSec}s.`,
        retryAfterSeconds: waitSec,
      });
      return;
    }
    console.error('Nathan AI error:', err);
    res.status(status >= 400 && status < 600 ? status : 500).json({
      error: rawMsg || 'Something went wrong while contacting Nathan AI.',
    });
  } finally {
    await cleanupUploadedFiles();
  }
});

async function startServer() {
  const httpServer = http.createServer(app);
  const nathanLiveWss = new WebSocketServer({ noServer: true });

  nathanLiveWss.on(
    'connection',
    async (
      clientWs: WebSocket,
      _req: http.IncomingMessage,
      caller: { uid: string; name?: string; voiceName?: string }
    ) => {
      if (!process.env.GEMINI_API_KEY) {
        if (clientWs.readyState === 1) {
          clientWs.send(
            JSON.stringify({
              type: 'error',
              error:
                'Nathan AI voice call is unavailable because GEMINI_API_KEY is missing in Environment Variables.',
            })
          );
        }
        clientWs.close(1011, 'Missing Gemini API key');
        return;
      }

      let closed = false;
      let session: Awaited<ReturnType<typeof liveAi.live.connect>> | null = null;
      const selectedVoice = normalizeNathanVoice(caller.voiceName);

      const sendToClient = (payload: Record<string, unknown>) => {
        if (!closed && clientWs.readyState === 1) {
          try {
            clientWs.send(JSON.stringify(payload));
          } catch {
            // Ignore send after close
          }
        }
      };

      const closeAll = () => {
        if (closed) return;
        closed = true;
        const activeSession = session;
        session = null;
        if (activeSession) {
          try {
            activeSession.close();
          } catch {
            // Ignore session close error
          }
        }
        if (clientWs.readyState === 0 || clientWs.readyState === 1) {
          try {
            clientWs.close();
          } catch {
            // Ignore ws close error
          }
        }
      };

      clientWs.on('close', closeAll);
      clientWs.on('error', closeAll);

      clientWs.on('message', (raw) => {
        if (closed) return;
        let parsed: { type?: unknown; audio?: unknown; text?: unknown } | null = null;
        try {
          parsed = JSON.parse(typeof raw === 'string' ? raw : raw.toString('utf8')) as {
            type?: unknown;
            audio?: unknown;
            text?: unknown;
          };
        } catch {
          return;
        }
        if (!parsed) return;
        if (parsed.type === 'hangup') {
          closeAll();
          return;
        }
        if (!session) return;

        if (typeof parsed.audio === 'string' && parsed.audio.length > 0) {
          try {
            session.sendRealtimeInput({
              audio: { data: parsed.audio, mimeType: 'audio/pcm;rate=16000' },
            });
          } catch {
            // Ignore transient send after close
          }
        } else if (typeof parsed.text === 'string' && parsed.text.trim()) {
          try {
            session.sendRealtimeInput({ text: parsed.text.trim().slice(0, 1000) });
          } catch {
            // Ignore transient send after close
          }
        }
      });

      let hangupSignaled = false;
      let userRequestedHangup = false;
      let inputRolling = '';
      let outputRolling = '';

      const signalHangupAfterSpeech = () => {
        if (hangupSignaled || closed) return;
        hangupSignaled = true;
        sendToClient({ type: 'hangupAfterSpeech' });
      };

      try {
        const connectedSession = await liveAi.live.connect({
          model: 'gemini-4-live',
          config: {
            responseModalities: [Modality.AUDIO],
            speechConfig: {
              voiceConfig: { prebuiltVoiceConfig: { voiceName: selectedVoice } },
            },
            inputAudioTranscription: {},
            outputAudioTranscription: {},
            tools: [{ functionDeclarations: [NATHAN_END_CALL_TOOL] }],
            systemInstruction: buildNathanLiveSystemInstruction(caller.name),
          },
          callbacks: {
            onmessage: (message: LiveServerMessage) => {
              if (closed) return;

              const functionCalls = message.toolCall?.functionCalls;
              if (Array.isArray(functionCalls) && functionCalls.length > 0) {
                for (const call of functionCalls) {
                  if (call.name === 'end_call') {
                    try {
                      connectedSession.sendToolResponse({
                        functionResponses: [
                          {
                            id: call.id,
                            name: call.name,
                            response: { status: 'ending_call' },
                          },
                        ],
                      });
                    } catch {
                      // Ignore transient send failure
                    }
                    signalHangupAfterSpeech();
                  }
                }
              }

              const serverContent = message.serverContent;
              if (!serverContent) return;

              if (serverContent.interrupted) {
                sendToClient({ type: 'interrupted' });
              }
              if (serverContent.inputTranscription?.text) {
                const chunk = serverContent.inputTranscription.text;
                inputRolling = (inputRolling + chunk).slice(-160);
                if (USER_HANGUP_REGEX.test(inputRolling)) {
                  userRequestedHangup = true;
                }
                sendToClient({
                  type: 'inputTranscript',
                  text: chunk,
                });
              }
              if (serverContent.outputTranscription?.text) {
                const chunk = serverContent.outputTranscription.text;
                outputRolling = (outputRolling + chunk).slice(-160);
                sendToClient({
                  type: 'outputTranscript',
                  text: chunk,
                });
                if (AI_HANGUP_REGEX.test(outputRolling)) {
                  signalHangupAfterSpeech();
                }
              }
              if (serverContent.turnComplete) {
                sendToClient({ type: 'turnComplete' });
                outputRolling = '';
                inputRolling = '';
                if (userRequestedHangup) {
                  signalHangupAfterSpeech();
                }
              }
              const parts = serverContent.modelTurn?.parts;
              if (Array.isArray(parts)) {
                for (const part of parts) {
                  if (part.inlineData?.data) {
                    sendToClient({
                      type: 'audio',
                      data: part.inlineData.data,
                      mimeType: part.inlineData.mimeType || 'audio/pcm;rate=24000',
                    });
                  }
                }
              }
            },
            onerror: (err: unknown) => {
              console.error('Nathan AI Live session error:', err);
              sendToClient({
                type: 'error',
                error: 'Live call connection dropped. Please call again.',
              });
              closeAll();
            },
            onclose: () => {
              if (!closed) {
                sendToClient({ type: 'ended' });
                closeAll();
              }
            },
          },
        });

        if (closed) {
          try {
            connectedSession.close();
          } catch {
            // Ignore cleanup
          }
          return;
        }

        session = connectedSession;
        sendToClient({
          type: 'ready',
          voiceName: selectedVoice,
        });

        // Immediately greet the caller out loud on pickup
        connectedSession.sendRealtimeInput({
          text: 'You just answered an incoming live voice call. Immediately speak out loud right now in a friendly, natural voice saying: "Hello, I\'m listening!" and wait for the caller to speak.',
        });
      } catch (err: unknown) {
        const rawMsg = err instanceof Error ? err.message : 'Unable to start live voice call.';
        console.error('Nathan AI Live connect error:', err);
        let friendly = rawMsg || 'Unable to connect live voice call right now.';
        if (rawMsg.includes('API_KEY_INVALID') || rawMsg.includes('PERMISSION_DENIED')) {
          friendly = 'Gemini API key lacks permission for live voice calls.';
        } else if (rawMsg.includes('RESOURCE_EXHAUSTED')) {
          friendly = 'Nathan AI voice line is busy right now. Please try again in a moment.';
        }
        sendToClient({ type: 'error', error: friendly });
        closeAll();
      }
    }
  );

  httpServer.on('upgrade', async (req, socket, head) => {
    let pathname = '/';
    let token = '';
    let requestedVoice = '';
    try {
      const parsedUrl = new URL(req.url || '/', 'http://127.0.0.1');
      pathname = parsedUrl.pathname;
      token = parsedUrl.searchParams.get('token')?.trim() || '';
      requestedVoice = parsedUrl.searchParams.get('voice')?.trim() || '';
    } catch {
      return;
    }

    if (pathname !== '/api/nathan-ai-live') {
      return;
    }

    if (!token) {
      socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    try {
      const decoded = await adminAuth.verifyIdToken(token);
      if (!decoded.uid || !SAFE_ID_RE.test(decoded.uid)) {
        socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
        socket.destroy();
        return;
      }
      nathanLiveWss.handleUpgrade(req, socket, head, (ws) => {
        nathanLiveWss.emit('connection', ws, req, {
          uid: decoded.uid,
          name: typeof decoded.name === 'string' ? decoded.name : undefined,
          voiceName: normalizeNathanVoice(requestedVoice),
        });
      });
    } catch {
      socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
      socket.destroy();
    }
  });

  if (!isProduction) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: false,
        allowedHosts: true,
        ws: { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    if (fs.existsSync(distDir)) {
      app.use(
        express.static(distDir, {
          setHeaders: (res, filePath) => {
            const base = path.basename(filePath);
            if (
              base === 'sw.js' ||
              base === 'registerSW.js' ||
              base === 'index.html' ||
              base === 'manifest.webmanifest'
            ) {
              res.setHeader(
                'Cache-Control',
                'no-store, no-cache, must-revalidate, proxy-revalidate'
              );
            }
          },
        })
      );
      app.get('*', (_req, res) => {
        res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
        res.sendFile(path.join(distDir, 'index.html'));
      });
    }
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`NFL Chatter server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start NFL Chatter server:', err);
  process.exit(1);
});
