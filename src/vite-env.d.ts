/// <reference types="vite/client" />

import type { DocentBridge } from "../shared/contracts";

declare global {
  interface Window {
    docent: DocentBridge;
  }
}
