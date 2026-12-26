import type { AnyMessage, JsonRpcId, Stream } from "@agentclientprotocol/sdk/unstable";

const PROMPT_METHOD = "session/prompt";

function record(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : null;
}

export class AcpPromptFrames {
  private readonly frames = new WeakSet<object>();
  private prompt: { id: JsonRpcId; answered: boolean; usage: unknown } | null = null;

  wrap(stream: Stream): Stream {
    const writer = stream.writable.getWriter();
    return {
      writable: new WritableStream<AnyMessage>({
        write: (message) => {
          const outbound = record(message);
          if (outbound?.method === PROMPT_METHOD && "id" in outbound) {
            this.prompt = { id: outbound.id as JsonRpcId, answered: false, usage: undefined };
          }
          return writer.write(message);
        },
        close: () => writer.close(),
        abort: (reason) => writer.abort(reason),
      }),
      readable: stream.readable.pipeThrough(new TransformStream<AnyMessage, AnyMessage>({
        transform: (message, controller) => {
          this.receive(message);
          controller.enqueue(message);
        },
      })),
    };
  }

  owns(params: unknown): boolean {
    const value = record(params);
    return value !== null && this.frames.has(value);
  }

  responseUsage(): unknown {
    return this.prompt?.usage;
  }

  private receive(message: unknown): void {
    const inbound = record(message);
    const prompt = this.prompt;
    if (!inbound || !prompt || prompt.answered) return;
    if (!("method" in inbound)) {
      if (inbound.id === prompt.id) {
        prompt.answered = true;
        prompt.usage = record(inbound.result)?.usage;
      }
      return;
    }
    const params = record(inbound.params);
    if (!("id" in inbound) && params) this.frames.add(params);
  }
}
