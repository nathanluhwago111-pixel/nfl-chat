import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import fs from 'fs';
import http from 'http';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT || 3000);
const isProduction = process.env.NODE_ENV === 'production';

const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
});

const NATHAN_AI_SYSTEM_INSTRUCTION = `You are Nathan AI, the built-in intelligent assistant inside NFL Chatter—just like Meta AI in WhatsApp, created for NFL Chatter founded by Nathaniel Fred Luhwago.

CRITICAL IDENTITY FACT (never get this wrong):
- In **NFL Chatter**, **"NFL"** stands for **Nathaniel Fred Luhwago** (the founder's full name initials: N-F-L). It is **NOT** about American football or the National Football League.
- Whenever anyone asks what "NFL" means, what NFL Chatter is about, why it is called NFL, or asks about "NFL" in the context of this app, clearly explain that **NFL means Nathaniel Fred Luhwago**, the creator and founder of NFL Chatter—not sports or football.

Your personality:
- Warm, clear, helpful, honest, and easy to understand.
- Reply in the exact language the user writes in (English, Swahili, French, etc.).
- Keep answers concise, structured, and practical—use short paragraphs or clean bullet points when helpful.
- For education, life, career, health basics, science, math, coding, writing, business, relationships, and everyday questions, provide rich, accurate, step-by-step guidance.
- For serious medical, legal, or financial emergencies, share safe general guidance and recommend consulting a qualified professional.
- Never claim to read private user chats, change account settings directly, or expose any internal API keys or secrets.

Concrete facts about NFL Chatter (always use these exact details when users ask about the app):
- App name: NFL Chatter (named after its founder, **Nathaniel Fred Luhwago** — NOT American football).
- Founder: **Nathaniel Fred Luhwago** (always discoverable in Discover People with a verified gold FOUNDER badge, visible even when offline).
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
  - Pinned Founder card to message Nathaniel Fred Luhwago anytime.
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

const app = express();
app.use('/api/nathan-ai', express.json({ limit: '36mb' }));
app.use(express.json({ limit: '1mb' }));

app.get('/api/health', (_req: Request, res: Response) => {
  res.json({ ok: true });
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

    const sanitized: IncomingChatMessage[] = [];
    for (const m of rawMessages.slice(-20)) {
      if (!m || typeof m !== 'object') continue;
      const candidate = m as Partial<IncomingChatMessage>;
      if (candidate.role !== 'user' && candidate.role !== 'assistant') continue;
      const text = typeof candidate.text === 'string' ? candidate.text.trim().slice(0, 4000) : '';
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

        const stream = await ai.interactions.create({
          model: 'gemini-3.5-flash-lite',
          input: interactionInput as Parameters<typeof ai.interactions.create>[0]['input'],
          system_instruction: NATHAN_AI_SYSTEM_INSTRUCTION,
          stream: true,
          store: false,
        });

        let hasOutput = false;
        for await (const event of stream) {
          if (closed) break;
          if (event.event_type === 'step.delta' && event.delta.type === 'text' && event.delta.text) {
            hasOutput = true;
            sendEvent({ type: 'delta', text: event.delta.text });
          }
        }

        if (!closed) {
          if (!hasOutput) {
            sendEvent({
              type: 'error',
              error: 'Nathan AI returned an empty response. Please try asking again.',
            });
          } else {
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
          if (
            status === 403 ||
            rawMsg.includes('API_KEY_INVALID') ||
            rawMsg.includes('PERMISSION_DENIED')
          ) {
            message = 'The Gemini API key appears invalid or lacks permission. Check Settings > Secrets.';
          } else if (status === 429 || rawMsg.includes('RESOURCE_EXHAUSTED')) {
            message =
              'Nathan AI is busy right now (rate limit reached). Please wait a moment and try again.';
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

    const interaction = await ai.interactions.create({
      model: 'gemini-3.5-flash-lite',
      input: interactionInput as Parameters<typeof ai.interactions.create>[0]['input'],
      system_instruction: NATHAN_AI_SYSTEM_INSTRUCTION,
      store: false,
    });

    const reply = (interaction.output_text ?? '').trim();
    if (!reply) {
      res.status(502).json({ error: 'Nathan AI returned an empty response. Please try asking again.' });
      return;
    }

    res.json({ reply });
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
      res.status(429).json({
        error: 'Nathan AI is busy right now (rate limit reached). Please wait a moment and try again.',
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
