import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import multer from 'multer';
import { parseBuffer } from 'music-metadata';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const app = express();
const port = Number(process.env.PORT || 8787);
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distPath = path.resolve(__dirname, '../dist');
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 80 * 1024 * 1024 }
});

app.use(cors({ origin: process.env.CLIENT_ORIGIN || true }));
app.use(express.json({ limit: '2mb' }));

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, groqConfigured: Boolean(process.env.GROQ_API_KEY) });
});

app.post('/api/metadata', upload.single('audio'), async (req, res) => {
  if (!req.file) {
    res.status(400).json({ error: 'Upload an audio file.' });
    return;
  }

  try {
    const metadata = await parseBuffer(req.file.buffer, {
      mimeType: req.file.mimetype,
      size: req.file.size
    });

    res.json({
      file: {
        name: req.file.originalname,
        type: req.file.mimetype || 'unknown',
        size: req.file.size
      },
      format: {
        container: metadata.format.container,
        codec: metadata.format.codec,
        duration: metadata.format.duration,
        bitrate: metadata.format.bitrate,
        sampleRate: metadata.format.sampleRate,
        bitsPerSample: metadata.format.bitsPerSample,
        numberOfChannels: metadata.format.numberOfChannels,
        lossless: metadata.format.lossless
      },
      tags: normalizeTags(metadata.common)
    });
  } catch (error) {
    res.status(422).json({
      error: 'Could not read embedded metadata from this file.',
      details: error instanceof Error ? error.message : String(error)
    });
  }
});

app.post('/api/ai-analyze', async (req, res) => {
  const { clientAnalysis, embeddedMetadata } = req.body || {};

  if (!clientAnalysis) {
    res.status(400).json({ error: 'Missing audio analysis payload.' });
    return;
  }

  if (!process.env.GROQ_API_KEY) {
    res.json({
      source: 'local-fallback',
      result: buildFallbackAnalysis(clientAnalysis, embeddedMetadata),
      warning: 'Add GROQ_API_KEY to .env to enable Groq Cloud AI analysis.'
    });
    return;
  }

  try {
    const groqResponse = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${process.env.GROQ_API_KEY}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        model: process.env.GROQ_MODEL || 'llama-3.3-70b-versatile',
        temperature: 0.2,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content:
              'You are an expert music information retrieval assistant. Return only valid JSON with keys: genre, subgenres, bpm, key, confidence, mood, instruments, metadataHighlights, productionNotes, caveats.'
          },
          {
            role: 'user',
            content: JSON.stringify({
              instruction:
                'Infer the likely genre, subgenres, BPM, musical key, mood, instrumentation, and useful metadata highlights from this extracted audio feature summary. Treat computed BPM/key as estimates and mention uncertainty when appropriate.',
              embeddedMetadata,
              clientAnalysis
            })
          }
        ]
      })
    });

    if (!groqResponse.ok) {
      const errorText = await groqResponse.text();
      res.status(502).json({ error: 'Groq Cloud request failed.', details: errorText });
      return;
    }

    const data = await groqResponse.json();
    const content = data.choices?.[0]?.message?.content || '{}';
    res.json({ source: 'groq', result: JSON.parse(content) });
  } catch (error) {
    res.status(500).json({
      error: 'AI analysis failed.',
      details: error instanceof Error ? error.message : String(error)
    });
  }
});

app.use(express.static(distPath));

app.get(/^(?!\/api).*/, (_req, res) => {
  res.sendFile(path.join(distPath, 'index.html'));
});

app.listen(port, () => {
  console.log(`GenreDetect API listening on http://localhost:${port}`);
});

function normalizeTags(common = {}) {
  const wanted = [
    'title',
    'artist',
    'album',
    'albumartist',
    'genre',
    'year',
    'date',
    'track',
    'disk',
    'bpm',
    'key',
    'composer',
    'label',
    'isrc'
  ];

  return wanted.reduce((tags, key) => {
    if (common[key] !== undefined && common[key] !== null && common[key] !== '') {
      tags[key] = common[key];
    }
    return tags;
  }, {});
}

function buildFallbackAnalysis(clientAnalysis, embeddedMetadata) {
  const genreTag = embeddedMetadata?.tags?.genre;
  const genre = Array.isArray(genreTag) ? genreTag[0] : genreTag;

  return {
    genre: genre || 'Unknown',
    subgenres: genre ? [genre] : [],
    bpm: clientAnalysis.tempo?.bpm || null,
    key: clientAnalysis.key?.name || null,
    confidence: genre ? 0.62 : 0.34,
    mood: inferMood(clientAnalysis),
    instruments: [],
    metadataHighlights: [
      `Duration: ${Math.round(clientAnalysis.duration || 0)} seconds`,
      `Sample rate: ${clientAnalysis.sampleRate || 'unknown'} Hz`,
      `Channels: ${clientAnalysis.channels || 'unknown'}`
    ],
    productionNotes: [
      `Integrated loudness estimate: ${clientAnalysis.loudness?.rmsDb ?? 'unknown'} dB RMS`,
      `Peak level estimate: ${clientAnalysis.loudness?.peakDb ?? 'unknown'} dBFS`
    ],
    caveats: [
      'Groq Cloud is not configured yet, so this is a local estimate using extracted features and embedded tags.'
    ]
  };
}

function inferMood(clientAnalysis) {
  const bpm = clientAnalysis.tempo?.bpm || 0;
  const brightness = clientAnalysis.spectral?.centroidHz || 0;

  if (bpm >= 128 && brightness > 2200) return 'high-energy, bright';
  if (bpm >= 110) return 'rhythmic, driving';
  if (bpm > 0 && bpm < 90) return 'slow, restrained';
  return 'balanced';
}
