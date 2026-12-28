import { DICTATION_SAMPLE_RATE as rate } from "../shared/dictation.js";

const frame = rate / 50;

function energy(samples: Int16Array, start: number, end: number): number {
  let sum = 0;
  for (let i = start; i < end; i++) sum += samples[i] * samples[i];
  return sum / (end - start);
}

export function* speechSegments(samples: Int16Array): Generator<Float32Array> {
  let start = 0;
  while (start < samples.length) {
    let end = Math.min(samples.length, start + 28 * rate);
    if (end < samples.length) {
      let quietest = Infinity;
      for (let offset = end - 6 * rate; offset < start + 28 * rate; offset += frame) {
        const level = energy(samples, offset, Math.min(offset + 5 * frame, samples.length));
        if (level <= quietest) {
          quietest = level;
          end = Math.min(samples.length, offset + 2 * frame);
        }
      }
    }
    let first = end;
    let last = start;
    let voiced = 0;
    for (let i = start; i < end; i += frame) {
      if (energy(samples, i, Math.min(i + frame, end)) < 64 ** 2) continue;
      first = Math.min(first, i);
      last = i + frame;
      voiced++;
    }
    if (voiced >= 6) {
      const from = Math.max(start, first - rate / 4);
      const pcm = new Float32Array(Math.min(end, last + rate / 4) - from);
      for (let i = 0; i < pcm.length; i++) pcm[i] = samples[from + i] / 32_768;
      yield pcm;
    }
    start = end;
  }
}
