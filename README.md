# GenreDetect

AI-assisted audio analysis for genre, BPM, key, and technical metadata.

## Setup

1. Install dependencies:

```bash
npm install
```

2. Create `.env` from `.env.example` and add your Groq Cloud API key:

```bash
cp .env.example .env
```

3. Start the app:

```bash
npm run dev
```

The frontend runs on `http://localhost:5173` and the API runs on `http://localhost:8787`.

## How It Works

The browser decodes the uploaded audio and estimates BPM, key, loudness, peak level, spectral centroid, zero-crossing rate, channels, sample rate, and duration. The backend parses embedded tags with `music-metadata` and sends the extracted feature summary to Groq Cloud for genre classification, confidence scoring, and production-style notes.
