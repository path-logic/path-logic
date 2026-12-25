export enum WidgetCorner {
  BottomRight = 'bottom_right',
  BottomLeft = 'bottom_left',
  TopRight = 'top_right',
  TopLeft = 'top_left',
}

export enum WidgetTheme {
  Dark = 'dark',
  Light = 'light',
  Auto = 'auto',
}

export enum AppParadigm {
  WebDom = 'web_dom',
  WebCanvas3dWasm = 'web_canvas_3d_wasm',
  WebHybridDataApp = 'web_hybrid_data_app',
  NativeWindowsEgui = 'native_windows_egui',
  NativeAndroidEgui = 'native_android_egui',
  Generic = 'generic',
}

export enum AppCapability {
  DomInspection = 'dom_inspection',
  ComputedCss = 'computed_css',
  Canvas2d = 'canvas_2d',
  WebGl = 'webgl',
  WebGpu = 'webgpu',
  WasmRuntime = 'wasm_runtime',
  ConsoleLogs = 'console_logs',
  NetworkLogs = 'network_logs',
  NativeFramebuffer = 'native_framebuffer',
  CrashMinidump = 'crash_minidump',
  AndroidLogcat = 'android_logcat',
  TouchInput = 'touch_input',
}

export enum BugPlatform {
  Web = 'web',
  Wasm = 'wasm',
  Windows = 'windows',
  Android = 'android',
  Desktop = 'desktop',
  Unknown = 'unknown',
}

export enum BugPriority {
  P1 = 'p1',
  P2 = 'p2',
  P3 = 'p3',
  P4 = 'p4',
  P5 = 'p5',
}

export type WasmStateValue = string | number | boolean | null;
export type WasmStateRecord = Record<string, WasmStateValue>;

export interface WasmBridgeDiagnostics {
  memoryBytes?: number;
  memoryPages?: number;
  tableLength?: number;
  panicCount?: number;
  lastPanicMessage?: string;
  lastPanicLocation?: string;
  customState?: WasmStateRecord;
}

export interface WasmBridge {
  name: string;
  version?: string;
  memory?: WebAssembly.Memory;
  table?: WebAssembly.Table;
  getDiagnostics?: () => WasmBridgeDiagnostics | string;
  getStateSnapshot?: () => WasmStateRecord;
}

export interface HostAppProfile {
  platform: BugPlatform;
  paradigm: AppParadigm;
  capabilities: Array<AppCapability>;
  touchFriendly: boolean;
  summary: string;
}

export interface BugSmasherClient {
  registerWasmBridge(bridge: WasmBridge): () => void;
  getHostAppProfile(documentRef?: Document): HostAppProfile;
  destroy(): void;
}

export interface BugSmasherWidgetElement extends HTMLElement {
  setTheme(theme: WidgetTheme): void;
  open(): Promise<void>;
  close(): void;
  getPriority(): BugPriority;
  getHostAppProfile(): HostAppProfile | null;
  destroy(): void;
}

export interface BugSmasherWidgetConfig {
  endpoint: string;
  ingestKey: string;
  projectId?: string;
  appVersion?: string;
  platform?: BugPlatform;
  appParadigm?: AppParadigm;
  capabilities?: Array<AppCapability>;
  captureConsole?: boolean;
  captureNetwork?: boolean;
  captureWasm?: boolean;
  captureComputedCss?: boolean;
  corner?: WidgetCorner;
  theme?: WidgetTheme;
  label?: string;
  hotkey?: string;
  maxLogEntries?: number;
  maxNetworkEntries?: number;
}

export interface MountedBugSmasherWidget {
  client: BugSmasherClient;
  element: BugSmasherWidgetElement;
  destroy: () => void;
}

export function mountBugSmasherWidget(config: BugSmasherWidgetConfig): MountedBugSmasherWidget;
