import type { AnyMessage, JsonRpcId, Stream } from "@agentclientprotocol/sdk/unstable";
import { plainObjectOrNull } from "../../shared/plain-object";

const PROMPT_METHOD = "session/prompt";

export class AcpPromptFrames {
  private readonly frames = new WeakSet<object>();
  private prompt: { id: JsonRpcId; answered: boolean; usage: unknown } | null = null;

  wrap(stream: Stream): Stream {
    const writer = stream.writable.getWriter();
    return {
      writable: new WritableStream<AnyMessage>({
        write: (message) => {
          const outbound = plainObjectOrNull(message);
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
    const value = plainObjectOrNull(params);
    return value !== null && this.frames.has(value);
  }

  responseUsage(): unknown {
    return this.prompt?.usage;
  }

  private receive(message: unknown): void {
    const inbound = plainObjectOrNull(message);
    const prompt = this.prompt;
    if (!inbound || !prompt || prompt.answered) return;
    if (!("method" in inbound)) {
      if (inbound.id === prompt.id) {
        prompt.answered = true;
        prompt.usage = plainObjectOrNull(inbound.result)?.usage;
      }
      return;
    }
    const params = plainObjectOrNull(inbound.params);
    if (!("id" in inbound) && params) this.frames.add(params);
  }
}
