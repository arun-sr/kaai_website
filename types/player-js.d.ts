/** Minimal types for player.js 0.1.0 (https://github.com/embedly/player.js), used to control the Bunny Stream iframe. */
declare module "player.js" {
  export interface PlayerTimeUpdate {
    seconds: number;
    duration: number;
  }
  export class Player {
    constructor(element: HTMLIFrameElement | string);
    on(event: "ready" | "play" | "pause" | "ended" | "seeked", cb: () => void): void;
    on(event: "timeupdate" | "progress", cb: (data: PlayerTimeUpdate) => void): void;
    on(event: "error", cb: (err: { code?: number; msg?: string }) => void): void;
    off(event: string): void;
    setCurrentTime(seconds: number): void;
    getCurrentTime(cb: (seconds: number) => void): void;
    getDuration(cb: (seconds: number) => void): void;
    supports(kind: "method" | "event", name: string): boolean;
  }
  const playerjs: { Player: typeof Player };
  export default playerjs;
}
