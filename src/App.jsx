import { useEffect, useRef, useState } from 'react';
import {
  AudioLines,
  BadgeCheck,
  BrainCircuit,
  Gauge,
  KeyRound,
  Loader2,
  Music2,
  Sparkles,
  UploadCloud
} from 'lucide-react';
import { analyzeAudioFile } from './audioAnalysis.js';

const API_URL = import.meta.env.VITE_API_URL || '';

export default function App() {
  const [file, setFile] = useState(null);
  const [audioUrl, setAudioUrl] = useState('');
  const [embeddedMetadata, setEmbeddedMetadata] = useState(null);
  const [clientAnalysis, setClientAnalysis] = useState(null);
  const [aiAnalysis, setAiAnalysis] = useState(null);
  const [status, setStatus] = useState('idle');
  const [error, setError] = useState('');
  const canvasRef = useRef(null);

  useEffect(() => {
    if (!file) return undefined;
    const url = URL.createObjectURL(file);
    setAudioUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [file]);

  useEffect(() => {
    if (!clientAnalysis || !canvasRef.current) return;
    drawWaveform(canvasRef.current, clientAnalysis.waveform || []);
  }, [clientAnalysis]);

  async function handleFile(nextFile) {
    if (!nextFile) return;

    setFile(nextFile);
    setEmbeddedMetadata(null);
    setClientAnalysis(null);
    setAiAnalysis(null);
    setError('');
    setStatus('reading');

    try {
      const [browserAnalysis, waveform] = await Promise.all([analyzeAudioFile(nextFile), buildWaveform(nextFile)]);
      const enrichedAnalysis = { ...browserAnalysis, waveform };
      setClientAnalysis(enrichedAnalysis);

      const metadata = await fetchEmbeddedMetadata(nextFile).catch(() => ({
        file: {
          name: nextFile.name,
          type: nextFile.type || 'unknown',
          size: nextFile.size
        },
        format: {
          duration: enrichedAnalysis.duration,
          sampleRate: enrichedAnalysis.sampleRate,
          numberOfChannels: enrichedAnalysis.channels,
          bitrate: enrichedAnalysis.file.estimatedBitrate
        },
        tags: {},
        warning: 'Embedded metadata API is unavailable, so only browser-decoded metadata is shown.'
      }));

      setEmbeddedMetadata(metadata);
      setStatus('thinking');

      const ai = await fetchAiAnalysis(enrichedAnalysis, metadata).catch(() => buildBrowserFallback(enrichedAnalysis, metadata));
      setAiAnalysis(ai);
      setStatus('complete');
    } catch (analysisError) {
      setError(analysisError instanceof Error ? analysisError.message : String(analysisError));
      setStatus('error');
    }
  }

  const busy = status === 'reading' || status === 'thinking';

  return (
    <main className="shell">
      <section className="workspace">
        <div className="brand-bar">
          <div>
            <p className="eyebrow">Groq Cloud AI audio intelligence</p>
            <h1>GenreDetect</h1>
          </div>
          <div className={`status-pill ${status}`}>
            {busy ? <Loader2 size={16} className="spin" /> : <BadgeCheck size={16} />}
            {statusLabel(status)}
          </div>
        </div>

        <div className="analysis-grid">
          <section className="upload-panel">
            <label
              className="dropzone"
              onDragOver={(event) => event.preventDefault()}
              onDrop={(event) => {
                event.preventDefault();
                handleFile(event.dataTransfer.files?.[0]);
              }}
            >
              <input
                type="file"
                accept="audio/*,.mp3,.wav,.flac,.m4a,.aac,.ogg"
                onChange={(event) => handleFile(event.target.files?.[0])}
              />
              <UploadCloud size={42} />
              <span>{file ? file.name : 'Drop an audio file or click to upload'}</span>
              <small>MP3, WAV, FLAC, M4A, AAC, and OGG files are supported.</small>
            </label>

            {audioUrl && (
              <div className="player-strip">
                <audio controls src={audioUrl} />
              </div>
            )}

            <canvas ref={canvasRef} width="1100" height="260" className="waveform" />

            {error && <div className="error-box">{error}</div>}
          </section>

          <section className="result-panel">
            <div className="panel-title">
              <BrainCircuit size={21} />
              <h2>AI Readout</h2>
            </div>
            {aiAnalysis ? <AiReadout ai={aiAnalysis} /> : <EmptyReadout busy={busy} />}
          </section>
        </div>

        {clientAnalysis && (
          <section className="metrics-band">
            <Metric icon={<Music2 />} label="Genre" value={aiAnalysis?.result?.genre || 'Analyzing'} />
            <Metric icon={<Gauge />} label="BPM" value={aiAnalysis?.result?.bpm || clientAnalysis.tempo.bpm} />
            <Metric icon={<KeyRound />} label="Key" value={aiAnalysis?.result?.key || clientAnalysis.key.name} />
            <Metric icon={<AudioLines />} label="RMS" value={`${clientAnalysis.loudness.rmsDb} dB`} />
          </section>
        )}

        {(embeddedMetadata || clientAnalysis) && (
          <section className="metadata-grid">
            <MetadataPanel title="Technical Metadata" rows={technicalRows(clientAnalysis, embeddedMetadata)} />
            <MetadataPanel title="Embedded Tags" rows={tagRows(embeddedMetadata)} />
            <MetadataPanel title="Signal Features" rows={featureRows(clientAnalysis)} />
          </section>
        )}
      </section>
    </main>
  );
}

function AiReadout({ ai }) {
  const result = ai.result || {};

  return (
    <div className="ai-readout">
      {ai.warning && <p className="warning">{ai.warning}</p>}
      <div className="genre-lockup">
        <Sparkles size={24} />
        <div>
          <span>{result.genre || 'Unknown genre'}</span>
          <small>{confidenceText(result.confidence)}</small>
        </div>
      </div>
      <div className="chips">
        {(result.subgenres || []).map((subgenre) => (
          <span key={subgenre}>{subgenre}</span>
        ))}
      </div>
      <TextList title="Mood" items={[result.mood].filter(Boolean)} />
      <TextList title="Instruments" items={result.instruments || []} />
      <TextList title="Production Notes" items={result.productionNotes || []} />
      <TextList title="Caveats" items={result.caveats || []} />
    </div>
  );
}

function EmptyReadout({ busy }) {
  return (
    <div className="empty-readout">
      {busy ? <Loader2 size={34} className="spin" /> : <BrainCircuit size={34} />}
      <p>{busy ? 'Analyzing audio features and asking Groq...' : 'Upload a track to begin.'}</p>
    </div>
  );
}

function Metric({ icon, label, value }) {
  return (
    <div className="metric">
      {icon}
      <span>{label}</span>
      <strong>{value}</strong>
    </div>
  );
}

function MetadataPanel({ title, rows }) {
  return (
    <section className="metadata-panel">
      <h3>{title}</h3>
      <dl>
        {rows.length ? (
          rows.map(([label, value]) => (
            <div key={label}>
              <dt>{label}</dt>
              <dd>{formatValue(value)}</dd>
            </div>
          ))
        ) : (
          <div>
            <dt>Status</dt>
            <dd>No values found</dd>
          </div>
        )}
      </dl>
    </section>
  );
}

function TextList({ title, items }) {
  if (!items.length) return null;

  return (
    <div className="text-list">
      <h3>{title}</h3>
      {items.map((item) => (
        <p key={item}>{item}</p>
      ))}
    </div>
  );
}

async function fetchEmbeddedMetadata(file) {
  const formData = new FormData();
  formData.append('audio', file);

  const response = await fetch(`${API_URL}/api/metadata`, {
    method: 'POST',
    body: formData
  });

  if (!response.ok) {
    const fallback = await response.json().catch(() => ({}));
    throw new Error(fallback.error || 'Could not parse audio metadata.');
  }

  return response.json();
}

async function fetchAiAnalysis(clientAnalysis, embeddedMetadata) {
  const response = await fetch(`${API_URL}/api/ai-analyze`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ clientAnalysis, embeddedMetadata })
  });

  if (!response.ok) {
    const fallback = await response.json().catch(() => ({}));
    throw new Error(fallback.error || 'AI analysis failed.');
  }

  return response.json();
}

async function buildWaveform(file) {
  const arrayBuffer = await file.arrayBuffer();
  const context = new AudioContext();
  const audioBuffer = await context.decodeAudioData(arrayBuffer.slice(0));
  await context.close();
  const channel = audioBuffer.getChannelData(0);
  const buckets = 180;
  const block = Math.floor(channel.length / buckets);

  return Array.from({ length: buckets }, (_, bucket) => {
    let peak = 0;
    const start = bucket * block;
    for (let index = start; index < start + block && index < channel.length; index += 1) {
      peak = Math.max(peak, Math.abs(channel[index]));
    }
    return peak;
  });
}

function drawWaveform(canvas, waveform) {
  const context = canvas.getContext('2d');
  const { width, height } = canvas;
  context.clearRect(0, 0, width, height);
  const gradient = context.createLinearGradient(0, 0, width, height);
  gradient.addColorStop(0, '#ffcf5a');
  gradient.addColorStop(0.45, '#42d392');
  gradient.addColorStop(1, '#4aa3ff');

  context.fillStyle = '#101923';
  context.fillRect(0, 0, width, height);
  context.strokeStyle = 'rgba(255,255,255,0.08)';
  context.beginPath();
  context.moveTo(0, height / 2);
  context.lineTo(width, height / 2);
  context.stroke();

  if (!waveform.length) return;

  const barWidth = width / waveform.length;
  context.fillStyle = gradient;

  waveform.forEach((value, index) => {
    const barHeight = Math.max(3, value * (height - 34));
    const x = index * barWidth;
    const y = (height - barHeight) / 2;
    context.fillRect(x, y, Math.max(2, barWidth - 2), barHeight);
  });
}

function technicalRows(client, metadata) {
  return [
    ['File', metadata?.file?.name || client?.file?.name],
    ['MIME Type', metadata?.file?.type || client?.file?.type],
    ['Size', bytes(metadata?.file?.size || client?.file?.size)],
    ['Duration', seconds(metadata?.format?.duration || client?.duration)],
    ['Container', metadata?.format?.container],
    ['Codec', metadata?.format?.codec],
    ['Bitrate', bitrate(metadata?.format?.bitrate || client?.file?.estimatedBitrate)],
    ['Sample Rate', `${metadata?.format?.sampleRate || client?.sampleRate} Hz`],
    ['Channels', metadata?.format?.numberOfChannels || client?.channels],
    ['Bits Per Sample', metadata?.format?.bitsPerSample],
    ['Lossless', metadata?.format?.lossless]
  ].filter(([, value]) => value !== undefined && value !== null && value !== 'undefined Hz');
}

function tagRows(metadata) {
  if (!metadata?.tags) return [];
  const rows = Object.entries(metadata.tags);
  if (metadata.warning) rows.push(['Warning', metadata.warning]);
  return rows;
}

function featureRows(client) {
  if (!client) return [];
  return [
    ['Estimated BPM', `${client.tempo.bpm} (${client.tempo.confidence} confidence)`],
    ['Estimated Key', `${client.key.name} (${client.key.confidence} confidence)`],
    ['RMS Loudness', `${client.loudness.rmsDb} dB`],
    ['Peak Level', `${client.loudness.peakDb} dBFS`],
    ['Dynamic Range', `${client.loudness.dynamicRangeDb} dB`],
    ['Spectral Centroid', `${client.spectral.centroidHz} Hz`],
    ['Zero Crossing Rate', client.spectral.zeroCrossingRate],
    ['Decoded Samples', client.decodedSamples]
  ];
}

function statusLabel(status) {
  const labels = {
    idle: 'Ready',
    reading: 'Reading audio',
    thinking: 'AI analysis',
    complete: 'Complete',
    error: 'Needs attention'
  };
  return labels[status] || status;
}

function confidenceText(confidence) {
  if (confidence === undefined || confidence === null) return 'Confidence pending';
  const percent = confidence <= 1 ? Math.round(confidence * 100) : Math.round(confidence);
  return `${percent}% confidence`;
}

function formatValue(value) {
  if (Array.isArray(value)) return value.join(', ');
  if (typeof value === 'object' && value !== null) return JSON.stringify(value);
  if (typeof value === 'boolean') return value ? 'Yes' : 'No';
  return value;
}

function bytes(value) {
  if (!value) return undefined;
  const units = ['B', 'KB', 'MB', 'GB'];
  let size = value;
  let unit = 0;
  while (size >= 1024 && unit < units.length - 1) {
    size /= 1024;
    unit += 1;
  }
  return `${size.toFixed(unit ? 1 : 0)} ${units[unit]}`;
}

function seconds(value) {
  if (!value) return undefined;
  const minutes = Math.floor(value / 60);
  const remainder = Math.round(value % 60).toString().padStart(2, '0');
  return `${minutes}:${remainder}`;
}

function bitrate(value) {
  if (!value) return undefined;
  return `${Math.round(value / 1000)} kbps`;
}

function buildBrowserFallback(clientAnalysis, embeddedMetadata) {
  const genreTag = embeddedMetadata?.tags?.genre;
  const genre = Array.isArray(genreTag) ? genreTag[0] : genreTag;
  const bpm = clientAnalysis.tempo?.bpm || null;
  const key = clientAnalysis.key?.name || null;
  const brightness = clientAnalysis.spectral?.centroidHz || 0;

  return {
    source: 'browser-fallback',
    warning: 'Backend AI is unavailable in this preview, so these are browser-only estimates. Add GROQ_API_KEY and make sure the API server is running for Groq analysis.',
    result: {
      genre: genre || inferGenreFromFeatures(bpm, brightness),
      subgenres: genre ? [genre] : [],
      bpm,
      key,
      confidence: genre ? 0.6 : 0.32,
      mood: inferMoodFromFeatures(bpm, brightness),
      instruments: [],
      productionNotes: [
        `RMS loudness estimate: ${clientAnalysis.loudness?.rmsDb} dB`,
        `Spectral centroid estimate: ${brightness} Hz`
      ],
      caveats: ['Genre is a rough local estimate without Groq Cloud AI or a trained audio classifier.']
    }
  };
}

function inferGenreFromFeatures(bpm, brightness) {
  if (bpm >= 128 && brightness > 2300) return 'Electronic / Dance';
  if (bpm >= 115 && brightness > 1800) return 'Pop / Dance';
  if (bpm >= 85 && bpm <= 105) return 'Hip-Hop / R&B';
  if (bpm > 0 && bpm < 85) return 'Ambient / Ballad';
  return 'Unknown';
}

function inferMoodFromFeatures(bpm, brightness) {
  if (bpm >= 128 && brightness > 2200) return 'high-energy, bright';
  if (bpm >= 110) return 'rhythmic, driving';
  if (bpm > 0 && bpm < 90) return 'slow, restrained';
  return 'balanced';
}
