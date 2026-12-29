import { DICTATION_SAMPLE_RATE as rate } from "../shared/dictation.js";

const frame = rate / 50;

function energy(samples: Int16Array, start: number, end: number): number {
  let sum = 0;
  let squares = 0;
  for (let i = start; i < end; i++) {
    sum += samples[i];
    squares += samples[i] * samples[i];
  }
  const count = end - start;
  return squares / count - (sum / count) ** 2;
}

export function* speechSegments(samples: Int16Array): Generator<Float32Array> {
  let start = 0;
  while (start < samples.length) {
    let end = Math.min(samples.length, start + 30 * rate);
    if (end < samples.length) {
      let quietest = Infinity;
      for (let offset = start + 22 * rate; offset < start + 28 * rate; offset += frame) {
        const level = energy(samples, offset, offset + 5 * frame);
        if (level <= quietest) {
          quietest = level;
          end = offset + 2 * frame;
        }
      }
    }
    let first = end;
    let last = start;
    let voiced = 0;
    for (let i = start; i < end; i += frame) {
      if (energy(samples, i, Math.min(i + frame, end)) < 48 ** 2) continue;
      first = Math.min(first, i);
      last = i + frame;
      voiced++;
    }
    if (voiced >= 4) {
      const from = Math.max(start, first - rate / 4);
      const pcm = new Float32Array(Math.min(end, last + rate / 4) - from);
      for (let i = 0; i < pcm.length; i++) pcm[i] = samples[from + i] / 32_768;
      yield pcm;
    }
    start = end;
  }
}
