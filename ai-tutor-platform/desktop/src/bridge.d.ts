import type { TutorBridge } from "../electron/preload";

declare global {
  interface Window {
    tutor: TutorBridge;
  }
}
export {};
