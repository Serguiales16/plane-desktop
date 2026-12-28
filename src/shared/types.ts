export type Destination = "Personal" | "UPANGO" | `project:${string}`;
export type Priority = "none" | "urgent" | "high" | "medium" | "low";
export type FileData = { name: string; mime: string; data: string }; // raw base64, not data URL
export type Draft = {
  title: string;
  description: string;
  project: Destination;
  priority: Priority;
  date?: string;
  state?: string;
  labels?: string[];
  module?: string;
  assignee?: string;
  files?: FileData[];
};
export type Option = { id: string; name: string };
export type Project = Option & {
  identifier: string;
  states: Option[];
  labels: Option[];
  modules: Option[];
  members: Option[];
  defaultState?: string;
};
export type Catalog = Partial<Record<Destination, Project>>;
export type User = { id: string; name: string };
export type Hit = {
  id: string;
  title: string;
  project: Destination;
  url: string;
  key: string;
  state?: string;
  labels?: string[];
  date?: string;
  externalId?: string;
};
export type Action =
  | "capture"
  | "voice"
  | "main"
  | "search"
  | "clip"
  | "screen"
  | "settings"
  | "queue"
  | "today"
  | "offline";
export type Settings = {
  origin: string;
  workspace: string;
  profile: string;
  defaultProject: Destination;
  theme: "system" | "light" | "dark";
  startup: boolean;
  tray: boolean;
  keys: Record<string, string>;
  model: "base" | "small";
  device: string;
  vocab: string;
  silence: number;
  engine?: "local" | "openai";
};
export type Row = {
  id: string;
  draft: Draft;
  status:
    | "pending"
    | "sending"
    | "uncertain"
    | "login"
    | "error"
    | "attachment"
    | "done";
  remote?: Hit;
  message?: string;
  created: number;
  next?: number;
  attempts?: number;
  uploaded?: number;
  moduleDone?: boolean;
  projectId?: string;
};
export type Snapshot = {
  captureKey?: string;
  linked?: boolean;
  settings: Settings;
  user?: User;
  catalog: Catalog;
  rows: Row[];
  draft?: Draft;
  errors: string[];
  readyModels: string[];
  connected: boolean;
  updated?: number;
};
export type EventData = {
  action: Action | "cancel" | "refresh" | "progress";
  text?: string;
  file?: FileData;
  progress?: number;
};
export type McpRequest =
  | { action: "status" }
  | { action: "test"; scope: string; token?: string }
  | { action: "save" | "replace"; scope: string; token: string }
  | { action: "delete"; scope: string };
export type McpResult = {
  endpoint?: string;
  scope?: string;
  saved?: boolean;
  error?: "format" | "access" | "identity" | "permission" | "network"
    | "protocol" | "profile" | "storage" | "busy";
};
export interface Bridge {
  mcp(request: McpRequest): Promise<McpResult>;
  update(action: UpdateAction): Promise<UpdateStatus>;
  snapshot(): Promise<Snapshot>;
  configure(
    settings: Settings,
    deviceKey?: string,
  ): Promise<void>;
  save(draft: Draft | null): Promise<void>;
  submit(draft: Draft, id: string): Promise<string>;
  search(text: string, today: boolean): Promise<Hit[]>;
  retry(id: string): Promise<void>;
  discard(id: string): Promise<void>;
  open(url?: string): Promise<void>;
  browserLogin(): Promise<void>;
  external(): Promise<void>;
  compact(small: boolean): Promise<void>;
  close(): Promise<void>;
  pick(): Promise<FileData[]>;
  clip(): Promise<EventData>;
  screen(): Promise<void>;
  voice(samples: Float32Array): Promise<string>;
  cancelVoice(): Promise<void>;
  model(
    action: "download" | "import" | "delete",
    size: "small" | "base",
  ): Promise<void>;
  logout(): Promise<void>;
  listen(cb: (event: EventData) => void): () => void;
}
declare global {
  interface Window {
    plane: Bridge;
  }
}
export type UpdateAction =
  | "status"
  | "check"
  | "download"
  | "cancel"
  | "install"
  | "releases";
export type UpdateStatus = {
  current: string;
  phase:
    | "idle"
    | "checking"
    | "current"
    | "available"
    | "downloading"
    | "ready"
    | "installing";
  version?: string;
  size?: number;
  unsigned?: boolean;
  progress?: number;
  error?: string;
};
