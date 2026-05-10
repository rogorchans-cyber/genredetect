const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
const MAJOR_PROFILE = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR_PROFILE = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];

export async function analyzeAudioFile(file) {
  const arrayBuffer = await file.arrayBuffer();
  const audioContext = new AudioContext();
  const audioBuffer = await audioContext.decodeAudioData(arrayBuffer.slice(0));
  await audioContext.close();

  const mono = mixToMono(audioBuffer);
  const duration = audioBuffer.duration;
  const sampleRate = audioBuffer.sampleRate;
  const loudness = getLoudness(mono);
  const tempo = estimateTempo(mono, sampleRate);
  const key = estimateKey(mono, sampleRate);
  const spectral = estimateSpectralStats(mono, sampleRate);

  return {
    duration,
    sampleRate,
    channels: audioBuffer.numberOfChannels,
    decodedSamples: audioBuffer.length,
    tempo,
    key,
    loudness,
    spectral,
    file: {
      name: file.name,
      size: file.size,
      type: file.type || 'unknown',
      estimatedBitrate: Math.round((file.size * 8) / duration)
    }
  };
}

function mixToMono(audioBuffer) {
  const output = new Float32Array(audioBuffer.length);

  for (let channel = 0; channel < audioBuffer.numberOfChannels; channel += 1) {
    const data = audioBuffer.getChannelData(channel);
    for (let index = 0; index < data.length; index += 1) {
      output[index] += data[index] / audioBuffer.numberOfChannels;
    }
  }

  return output;
}

function getLoudness(samples) {
  let sumSquares = 0;
  let peak = 0;

  for (const sample of samples) {
    const absolute = Math.abs(sample);
    peak = Math.max(peak, absolute);
    sumSquares += sample * sample;
  }

  const rms = Math.sqrt(sumSquares / samples.length);

  return {
    rms: round(rms, 5),
    rmsDb: round(db(rms), 1),
    peak: round(peak, 5),
    peakDb: round(db(peak), 1),
    dynamicRangeDb: round(db(peak) - db(rms), 1)
  };
}

function estimateTempo(samples, sampleRate) {
  const targetRate = 11025;
  const reduced = downsample(samples, sampleRate, targetRate);
  const frameSize = 1024;
  const hop = 512;
  const energies = [];

  for (let start = 0; start + frameSize < reduced.length; start += hop) {
    let energy = 0;
    for (let index = start; index < start + frameSize; index += 1) {
      energy += reduced[index] * reduced[index];
    }
    energies.push(Math.sqrt(energy / frameSize));
  }

  const novelty = energies.map((energy, index) => Math.max(0, energy - (energies[index - 1] || 0)));
  const minBpm = 65;
  const maxBpm = 190;
  let best = { bpm: 0, score: 0 };

  for (let bpm = minBpm; bpm <= maxBpm; bpm += 1) {
    const lag = Math.round((60 * targetRate) / (bpm * hop));
    let score = 0;
    for (let index = lag; index < novelty.length; index += 1) {
      score += novelty[index] * novelty[index - lag];
    }
    if (score > best.score) best = { bpm, score };
  }

  return {
    bpm: best.bpm,
    confidence: round(best.score / Math.max(0.0001, novelty.reduce((sum, value) => sum + value * value, 0)), 3)
  };
}

function estimateKey(samples, sampleRate) {
  const targetRate = 8000;
  const reduced = downsample(samples, sampleRate, targetRate);
  const pitchClassEnergy = new Array(12).fill(0);
  const windowSize = 2048;
  const maxFrames = 80;
  const step = Math.max(windowSize, Math.floor((reduced.length - windowSize) / maxFrames));

  for (let start = 0; start + windowSize < reduced.length; start += step) {
    for (let midi = 36; midi <= 84; midi += 1) {
      const frequency = 440 * 2 ** ((midi - 69) / 12);
      const energy = goertzelEnergy(reduced, start, windowSize, targetRate, frequency);
      pitchClassEnergy[midi % 12] += energy;
    }
  }

  const normalized = normalize(pitchClassEnergy);
  const major = bestProfileMatch(normalized, MAJOR_PROFILE, 'major');
  const minor = bestProfileMatch(normalized, MINOR_PROFILE, 'minor');
  const winner = major.score >= minor.score ? major : minor;

  return {
    name: `${NOTE_NAMES[winner.tonic]} ${winner.mode}`,
    tonic: NOTE_NAMES[winner.tonic],
    mode: winner.mode,
    confidence: round(Math.max(0, winner.score), 3),
    chroma: normalized.map((value) => round(value, 3))
  };
}

function estimateSpectralStats(samples, sampleRate) {
  const targetRate = 8000;
  const reduced = downsample(samples, sampleRate, targetRate);
  const windowSize = 2048;
  const maxFrames = 40;
  const step = Math.max(windowSize, Math.floor((reduced.length - windowSize) / maxFrames));
  let centroidTotal = 0;
  let centroidCount = 0;
  let zeroCrossings = 0;

  for (let index = 1; index < reduced.length; index += 1) {
    if ((reduced[index - 1] < 0 && reduced[index] >= 0) || (reduced[index - 1] >= 0 && reduced[index] < 0)) {
      zeroCrossings += 1;
    }
  }

  for (let start = 0; start + windowSize < reduced.length; start += step) {
    let weighted = 0;
    let total = 0;
    for (let bin = 1; bin <= 128; bin += 1) {
      const frequency = (bin * targetRate) / windowSize;
      const energy = goertzelEnergy(reduced, start, windowSize, targetRate, frequency);
      weighted += frequency * energy;
      total += energy;
    }
    if (total > 0) {
      centroidTotal += weighted / total;
      centroidCount += 1;
    }
  }

  return {
    centroidHz: Math.round(centroidTotal / Math.max(1, centroidCount)),
    zeroCrossingRate: round(zeroCrossings / reduced.length, 4)
  };
}

function downsample(samples, inputRate, outputRate) {
  if (outputRate >= inputRate) return samples;
  const ratio = inputRate / outputRate;
  const length = Math.floor(samples.length / ratio);
  const output = new Float32Array(length);

  for (let index = 0; index < length; index += 1) {
    output[index] = samples[Math.floor(index * ratio)];
  }

  return output;
}

function goertzelEnergy(samples, start, size, sampleRate, frequency) {
  const coefficient = 2 * Math.cos((2 * Math.PI * frequency) / sampleRate);
  let previous = 0;
  let previous2 = 0;

  for (let offset = 0; offset < size; offset += 1) {
    const sample = samples[start + offset] * hann(offset, size);
    const current = sample + coefficient * previous - previous2;
    previous2 = previous;
    previous = current;
  }

  return previous2 * previous2 + previous * previous - coefficient * previous * previous2;
}

function hann(index, size) {
  return 0.5 * (1 - Math.cos((2 * Math.PI * index) / (size - 1)));
}

function normalize(values) {
  const total = values.reduce((sum, value) => sum + value, 0) || 1;
  return values.map((value) => value / total);
}

function bestProfileMatch(chroma, profile, mode) {
  let best = { tonic: 0, mode, score: -Infinity };
  const normalizedProfile = normalize(profile);

  for (let tonic = 0; tonic < 12; tonic += 1) {
    let score = 0;
    for (let index = 0; index < 12; index += 1) {
      score += chroma[index] * normalizedProfile[(index - tonic + 12) % 12];
    }
    if (score > best.score) best = { tonic, mode, score };
  }

  return best;
}

function db(value) {
  return value > 0 ? 20 * Math.log10(value) : -Infinity;
}

function round(value, digits = 2) {
  if (!Number.isFinite(value)) return value;
  const factor = 10 ** digits;
  return Math.round(value * factor) / factor;
}
