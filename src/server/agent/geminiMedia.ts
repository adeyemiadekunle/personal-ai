import { GoogleGenAI } from "@google/genai";

// Shared module-scope Gemini clients (API key stays strictly server-side).
const ai = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  httpOptions: {
    headers: {
      "User-Agent": "aistudio-build"
    }
  }
});

// Audio transcription (gemini-3.5-transcribe) & TTS (gemini-3.8-flash-lite-tts) require v1beta.
const audioAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY,
  apiVersion: "v1beta",
  httpOptions: {
    headers: {
      "User-Agent": "aistudio-build"
    }
  }
});

const ALLOWED_AUDIO_MIMES = new Set([
  "audio/webm",
  "audio/ogg",
  "audio/mp4",
  "audio/mpeg",
  "audio/mp3",
  "audio/wav"
]);

export function normalizeAudioMime(rawMime: string): string | null {
  const base = rawMime.split(";")[0]?.trim().toLowerCase() ?? "";
  if (ALLOWED_AUDIO_MIMES.has(base)) {
    return base === "audio/mpeg" ? "audio/mp3" : base;
  }
  return null;
}

export async function transcribeVoiceAudio(params: {
  base64Audio: string;
  mimeType: string;
}): Promise<string> {
  if (!process.env.GEMINI_API_KEY) {
    throw new Error("GEMINI_API_KEY is not configured on the host server.");
  }

  const normalizedMime = normalizeAudioMime(params.mimeType);
  if (!normalizedMime) {
    throw new Error(`Unsupported audio format "${params.mimeType}". Use WebM, OGG, MP4, MP3, or WAV.`);
  }

  const cleaned = params.base64Audio.trim();
  if (!cleaned || cleaned.length > 8_000_000 || !/^[A-Za-z0-9+/=]+$/.test(cleaned)) {
    throw new Error("Invalid or oversized audio recording payload (max 6 MB).");
  }

  const interaction = await audioAi.interactions.create({
    model: "gemini-3.5-transcribe",
    input: [
      {
        type: "audio",
        data: cleaned,
        mime_type: normalizedMime
      },
      {
        type: "text",
        text: "Transcribe this spoken prompt accurately. Output only the clean transcript text without commentary."
      }
    ],
    store: false
  });

  return (interaction.output_text ?? "").trim();
}

export async function synthesizeSpeechWav(text: string): Promise<{
  base64Wav: string;
  mimeType: "audio/wav";
}> {
  if (!process.env.GEMINI_API_KEY) {
    throw new Error("GEMINI_API_KEY is not configured on the host server.");
  }

  // Strip heavy markdown syntax and bound speech length to keep TTS snappy
  const speakable = text
    .replace(/```[\s\S]*?```/g, " Code block omitted. ")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/[#*_~>\[\]()]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 1200);

  if (!speakable) {
    throw new Error("No speakable text provided.");
  }

  const interaction = await audioAi.interactions.create({
    model: "gemini-3.8-flash-lite-tts",
    input: [
      {
        type: "text",
        text: speakable,
        annotations: [
          {
            type: "speech_metadata",
            style: "Clear, calm, concise personal assistant"
          }
        ]
      }
    ],
    response_format: { type: "audio" },
    generation_config: {
      speech_config: [
        {
          language: "en-US",
          voice: "Kore"
        }
      ]
    },
    store: false
  });

  const audio = interaction.output_audio;
  if (!audio?.data) {
    throw new Error("Voice synthesis did not return audio output.");
  }

  return {
    base64Wav: audio.data,
    mimeType: "audio/wav"
  };
}

export async function extractPdfDocumentText(params: {
  name: string;
  base64Pdf: string;
}): Promise<string> {
  if (!process.env.GEMINI_API_KEY) {
    throw new Error("GEMINI_API_KEY is not configured on the host server to extract PDF contents.");
  }

  const cleaned = params.base64Pdf.trim();
  if (!cleaned || cleaned.length > 6_000_000 || !/^[A-Za-z0-9+/=]+$/.test(cleaned)) {
    throw new Error(`PDF "${params.name}" is invalid or exceeds the 4 MB upload limit.`);
  }

  const interaction = await ai.interactions.create({
    model: "gemini-helium",
    input: [
      {
        type: "document",
        mime_type: "application/pdf",
        data: cleaned
      },
      {
        type: "text",
        text: "Extract the text, tables, and key structure from this PDF faithfully in plain text / Markdown. Do not add external commentary."
      }
    ],
    store: false
  });

  return (interaction.output_text ?? "").trim().slice(0, 32_000);
}
