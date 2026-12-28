import type { Response } from "express";

export interface StudioEvent {
  type:
    | "connected"
    | "job_updated"
    | "job_log"
    | "project_updated"
    | "clip_updated"
    | "candidates_updated"
    | "queue_snapshot";
  payload: unknown;
  ts: string;
}

class EventBus {
  private clients = new Set<Response>();

  subscribe(res: Response): () => void {
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });

    this.clients.add(res);
    this.sendTo(res, {
      type: "connected",
      payload: { ok: true },
      ts: new Date().toISOString(),
    });

    const keepAlive = setInterval(() => {
      try {
        res.write(": ping\n\n");
      } catch {
        this.clients.delete(res);
        clearInterval(keepAlive);
      }
    }, 20000);

    return () => {
      clearInterval(keepAlive);
      this.clients.delete(res);
    };
  }

  emit(type: StudioEvent["type"], payload: unknown): void {
    const evt: StudioEvent = {
      type,
      payload,
      ts: new Date().toISOString(),
    };
    for (const client of this.clients) {
      this.sendTo(client, evt);
    }
  }

  private sendTo(res: Response, evt: StudioEvent): void {
    try {
      res.write(`event: ${evt.type}\ndata: ${JSON.stringify(evt)}\n\n`);
    } catch {
      this.clients.delete(res);
    }
  }
}

export const eventBus = new EventBus();
