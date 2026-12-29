export {};

declare class AudioWorkletProcessor {
  readonly port: MessagePort;
}
declare function registerProcessor(name: string, processor: typeof AudioWorkletProcessor): void;

class DictationCapture extends AudioWorkletProcessor {
  private block = new Int16Array(1_600);
  private offset = 0;
  private stopped = false;

  constructor() {
    super();
    this.port.onmessage = () => {
      this.stopped = true;
      if (this.offset) this.port.postMessage(this.block.slice(0, this.offset));
      this.port.postMessage(null);
    };
  }

  process(inputs: Float32Array[][]): boolean {
    if (this.stopped) return false;
    const channel = inputs[0]?.[0];
    if (!channel) return true;
    for (const sample of channel) {
      this.block[this.offset++] = Math.round(Math.max(-1, Math.min(1, sample)) * 32_767);
      if (this.offset === this.block.length) {
        this.port.postMessage(this.block);
        this.offset = 0;
      }
    }
    return true;
  }
}

registerProcessor("dictation-capture", DictationCapture);
